import type { AnalysisMode } from "./schemas";

export type TextChunk = {
  chunkId: string;
  index: number;
  total: number;
  location: string;
  selectionReason: string;
  text: string;
};

const CHUNK_SIZE = 1800;
const CHUNK_OVERLAP = 180;

function createChunks(materialId: string, input: string) {
  const text = input.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  const chunks: Omit<TextChunk, "total" | "selectionReason">[] = [];
  let start = 0;

  while (start < text.length) {
    let end = Math.min(start + CHUNK_SIZE, text.length);
    if (end < text.length) {
      const paragraphBreak = text.lastIndexOf("\n\n", end);
      const sentenceBreak = Math.max(
        text.lastIndexOf("。", end),
        text.lastIndexOf("；", end),
        text.lastIndexOf("！", end),
        text.lastIndexOf("？", end),
      );
      const preferredBreak = Math.max(paragraphBreak, sentenceBreak);
      if (preferredBreak > start + CHUNK_SIZE * 0.55) end = preferredBreak + 1;
    }

    const chunkText = text.slice(start, end).trim();
    if (chunkText) {
      const index = chunks.length + 1;
      chunks.push({
        chunkId: `${materialId}_chunk_${String(index).padStart(3, "0")}`,
        index,
        location: `文本块 ${index}`,
        text: chunkText,
      });
    }

    if (end >= text.length) break;
    start = Math.max(start + 1, end - CHUNK_OVERLAP);
  }

  return chunks.map((chunk) => ({ ...chunk, total: chunks.length }));
}

const technicalKeywords = /定义|本质|原理|机制|公式|复杂度|查询成本|代价|误差|步骤|流程|对比|区别|优点|缺点|局限|边界|适用|假设|模型|索引|预测|修正/g;
const formulaPatterns = /(?:[A-Za-z][A-Za-z0-9_]*\s*[=≈≤≥]|O\s*\([^)]+\)|log\s*\(?[A-Za-z0-9_]+\)?|→|⟶|∑|ε|θ)/g;
const practiceKeywords = /任务|需求|实现|设计|实验|测试|方法|过程|代码|结果|反思|改进|负责|完成/g;
const contributionKeywords = /贡献|创新|提出|设计|实现|方法|实验|评估|结果|结论|负责|作者|性能|验证/g;

function matchCount(text: string, matcher: RegExp) {
  matcher.lastIndex = 0;
  return Array.from(text.matchAll(matcher)).length;
}

function knowledgeDensityScore(text: string, mode: AnalysisMode) {
  const technical = matchCount(text, technicalKeywords);
  const formulas = matchCount(text, formulaPatterns);
  const contextual = mode === "practice_evidence"
    ? matchCount(text, practiceKeywords)
    : mode === "contribution_evidence"
      ? matchCount(text, contributionKeywords)
      : 0;
  return technical * 2 + formulas * 5 + contextual;
}

export function selectChunks(materialId: string, text: string, mode: AnalysisMode) {
  const chunks = createChunks(materialId, text);
  const limit = 6;
  if (chunks.length <= limit) {
    return chunks.map((chunk) => ({ ...chunk, selectionReason: "full_coverage" }));
  }

  const selected = new Map<number, string>();
  selected.set(0, "document_structure");
  selected.set(chunks.length - 1, "conclusion_or_boundary");

  const ranked = chunks
    .map((chunk, index) => ({ index, score: knowledgeDensityScore(chunk.text, mode) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);

  for (const candidate of ranked) {
    if (selected.size >= 5) break;
    selected.set(candidate.index, "formula_and_mechanism");
  }

  for (let slot = 1; selected.size < limit; slot += 1) {
    const index = Math.round((slot * (chunks.length - 1)) / (limit - 1));
    selected.set(index, "representative_content");
  }

  return Array.from(selected.entries())
    .sort(([a], [b]) => a - b)
    .map(([index, selectionReason]) => ({ ...chunks[index], selectionReason }));
}
