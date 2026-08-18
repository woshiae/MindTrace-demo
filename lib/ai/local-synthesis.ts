import {
  documentProfileSchema,
  type AnalysisMode,
  type DocumentProfile,
  type MaterialAnalysisRequest,
  type MaterialEvidenceResult,
} from "./schemas";
import type { TextChunk } from "./chunking";

function unique(items: string[]) {
  return Array.from(new Set(items.map((item) => item.trim()).filter(Boolean)));
}

function preferDetailed(current: string, candidate: string) {
  return candidate.trim().length > current.trim().length ? candidate : current;
}

function compactText(items: string[], limit: number) {
  return unique(items).join("；").slice(0, limit);
}

type KnowledgeTopic = DocumentProfile["knowledgeTopics"][number];

function mergeTopic(current: KnowledgeTopic, incoming: KnowledgeTopic) {
  current.definition = preferDetailed(current.definition, incoming.definition);
  current.coreIdea = preferDetailed(current.coreIdea, incoming.coreIdea);
  current.explanation = preferDetailed(current.explanation, incoming.explanation);
  current.mechanismSteps = unique([...current.mechanismSteps, ...incoming.mechanismSteps]).slice(0, 8);
  current.keyPoints = unique([...current.keyPoints, ...incoming.keyPoints]).slice(0, 8);
  current.examples = unique([...current.examples, ...incoming.examples]).slice(0, 4);
  current.boundaries = unique([...current.boundaries, ...incoming.boundaries]).slice(0, 5);
  current.formulas = [...current.formulas, ...incoming.formulas]
    .filter((formula, index, formulas) => formulas.findIndex((item) => item.expression.trim() === formula.expression.trim()) === index)
    .slice(0, 4);
  current.comparisons = [...current.comparisons, ...incoming.comparisons]
    .filter((comparison, index, comparisons) => comparisons.findIndex((item) => `${item.against}|${item.difference}` === `${comparison.against}|${comparison.difference}`) === index)
    .slice(0, 4);
  current.sourceReferences = [...current.sourceReferences, ...incoming.sourceReferences]
    .filter((source, index, sources) => sources.findIndex((item) => `${item.chunkId}|${item.location}` === `${source.chunkId}|${source.location}`) === index)
    .slice(0, 3);
  if (incoming.importance === "core") current.importance = "core";
}

export function synthesizeDocumentLocally(args: {
  material: MaterialAnalysisRequest;
  mode: AnalysisMode;
  totalChunks: number;
  selectedChunks: TextChunk[];
  chunkAnalyses: MaterialEvidenceResult[];
  fallbackReason: string;
}) {
  const { material, mode, totalChunks, selectedChunks, chunkAnalyses, fallbackReason } = args;
  const topics = new Map<string, KnowledgeTopic>();

  for (const analysis of chunkAnalyses) {
    for (const unit of analysis.knowledgeUnits) {
      const key = unit.title.trim().toLocaleLowerCase();
      const incoming: KnowledgeTopic = {
        title: unit.title,
        category: unit.category,
        importance: unit.importance,
        definition: unit.definition,
        coreIdea: unit.coreIdea,
        explanation: unit.explanation,
        mechanismSteps: unit.mechanismSteps,
        formulas: unit.formulas,
        keyPoints: unit.keyPoints,
        comparisons: unit.comparisons,
        examples: unit.examples,
        boundaries: unit.boundaries,
        sourceReferences: [{ ...unit.source, chunkId: analysis.chunkId }],
        confidence: unit.confidence,
      };
      const current = topics.get(key);
      if (current) mergeTopic(current, incoming);
      else topics.set(key, incoming);
    }
  }

  const conceptRelations = chunkAnalyses.flatMap((analysis) => analysis.conceptRelations.map((relation) => ({
    source: relation.source,
    target: relation.target,
    relation: relation.relation,
    explanation: relation.basis,
  }))).filter((relation, index, relations) => relations.findIndex((item) => (
    `${item.source}|${item.target}|${item.relation}` === `${relation.source}|${relation.target}|${relation.relation}`
  )) === index).slice(0, 8);

  const openQuestions = chunkAnalyses.flatMap((analysis) => analysis.openQuestions.map((question) => ({
    question: question.question,
    context: question.context,
    sourceChunkIds: [analysis.chunkId],
  }))).filter((question, index, questions) => questions.findIndex((item) => item.question === question.question) === index).slice(0, 6);

  const profile = {
    schemaVersion: "0.2" as const,
    materialId: material.materialId,
    documentProfile: {
      title: material.fileName.replace(/\.[^.]+$/, ""),
      documentType: material.documentType,
      analysisMode: mode,
      summary: compactText(chunkAnalyses.map((analysis) => analysis.summary), 420) || "已根据可读取的文本整理知识内容。",
    },
    coverageAssessment: {
      status: selectedChunks.length === totalChunks ? "sufficient" as const : "partial" as const,
      reason: selectedChunks.length === totalChunks
        ? "已分析全部文本块。"
        : `已优先分析 ${selectedChunks.length}/${totalChunks} 个包含核心概念、机制或公式的文本块。`,
      missingImportantSections: selectedChunks.length === totalChunks ? [] : ["未入选的文本块尚未参与本次知识整理。"],
    },
    knowledgeTopics: Array.from(topics.values())
      .sort((a, b) => Number(b.importance === "core") - Number(a.importance === "core"))
      .slice(0, 8),
    conceptRelations,
    openQuestions,
    uncertainties: [
      ...chunkAnalyses.flatMap((analysis) => analysis.uncertainties).slice(0, 3),
      { issue: "文档合并使用了本地降级策略", reason: fallbackReason.slice(0, 180) },
    ].slice(0, 4),
  };

  return documentProfileSchema.parse(profile);
}
