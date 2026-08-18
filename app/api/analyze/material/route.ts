import { selectChunks } from "../../../../lib/ai/chunking";
import {
  buildDocumentSynthesisPrompt,
  buildMaterialEvidencePrompt,
  documentSynthesisSystemPrompt,
  materialEvidenceSystemPrompt,
} from "../../../../lib/ai/prompts";
import { callQwenJson } from "../../../../lib/ai/qwen";
import { synthesizeDocumentLocally } from "../../../../lib/ai/local-synthesis";
import {
  documentProfileSchema,
  materialAnalysisRequestSchema,
  materialEvidenceResultSchema,
  type AnalysisMode,
  type MaterialEvidenceResult,
} from "../../../../lib/ai/schemas";

function modeForEvidence(level: "learned" | "applied" | "created"): AnalysisMode {
  if (level === "applied") return "practice_evidence";
  if (level === "created") return "contribution_evidence";
  return "overview";
}

async function analyzeWithConcurrency<T, R>(items: T[], worker: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let cursor = 0;

  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index]);
    }
  }

  await Promise.all(Array.from({ length: Math.min(2, items.length) }, () => run()));
  return results;
}

export async function POST(request: Request) {
  const apiKey = process.env.DASHSCOPE_API_KEY;
  if (!apiKey) {
    return Response.json({ error: "尚未配置 DASHSCOPE_API_KEY。" }, { status: 503 });
  }

  try {
    const material = materialAnalysisRequestSchema.parse(await request.json());
    const mode = modeForEvidence(material.evidenceLevel);
    const selectedChunks = selectChunks(material.materialId, material.text, mode);
    if (!selectedChunks.length) {
      return Response.json({ error: "没有可供分析的文本。" }, { status: 400 });
    }

    const chunkAnalyses = await analyzeWithConcurrency(
      selectedChunks,
      (chunk): Promise<MaterialEvidenceResult> => callQwenJson({
        apiKey,
        systemPrompt: materialEvidenceSystemPrompt,
        userPrompt: buildMaterialEvidencePrompt(material, mode, chunk),
        schema: materialEvidenceResultSchema,
        maxCompletionTokens: 2600,
        operation: `knowledge_extraction:${chunk.chunkId}`,
      }),
    );

    const totalChunks = selectedChunks[0].total;
    let synthesis: "model" | "local_fallback" = "model";
    let profile;
    const synthesisArgs = {
      material,
      mode,
      totalChunks,
      selectedChunks,
      chunkAnalyses,
    };

    try {
      profile = await callQwenJson({
        apiKey,
        systemPrompt: `${documentSynthesisSystemPrompt}\n\n输出预算：knowledgeTopics 最多 8 项。优先完整保留核心主题的原理链路、公式和变量解释；其他列表最多 6 项。没有依据时允许空数组，禁止用套话填充。`,
        userPrompt: buildDocumentSynthesisPrompt(synthesisArgs),
        schema: documentProfileSchema,
        maxCompletionTokens: 4800,
        operation: "document_synthesis",
      });
    } catch (error) {
      synthesis = "local_fallback";
      const reason = error instanceof Error ? error.message : "模型合并输出无效";
      console.error("MindTrace document synthesis fallback", { reason });
      profile = synthesizeDocumentLocally({
        material,
        mode,
        totalChunks,
        selectedChunks,
        chunkAnalyses,
        fallbackReason: reason,
      });
    }

    return Response.json({
      profile,
      processing: {
        totalChunks,
        analyzedChunks: selectedChunks.length,
        strategy: mode === "overview" ? "overview" : mode === "practice_evidence" ? "practice_focused" : "contribution_comprehensive",
        synthesis,
      },
    });
  } catch (error) {
    console.error("MindTrace material analysis error", error);
    const message = error instanceof Error && error.message.includes("Qwen API 401")
      ? "Qwen API Key 无效或没有模型访问权限。"
      : "资料分析失败，请稍后重新尝试。";
    return Response.json({ error: message }, { status: 502 });
  }
}
