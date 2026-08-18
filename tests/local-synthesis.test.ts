import assert from "node:assert/strict";
import test from "node:test";
import { synthesizeDocumentLocally } from "../lib/ai/local-synthesis";
import type { MaterialEvidenceResult } from "../lib/ai/schemas";

const chunkAnalysis: MaterialEvidenceResult = {
  schemaVersion: "0.3",
  chunkId: "material_chunk_001",
  analysisMode: "overview",
  chunkAssessment: { relevance: "high", contentRole: "theory", quality: "good", issues: [] },
  summary: "学习型索引用模型预测键的位置，并通过误差搜索找到真实位置。",
  knowledgeUnits: [{
    title: "学习型索引的查询机制",
    category: "AI for DB",
    importance: "core",
    definition: "使用模型近似键到存储位置映射的索引。",
    coreIdea: "把逐层缩小范围改为根据数据分布直接预测大致位置。",
    explanation: "模型预测并不替代最终查找，预测误差仍需通过局部搜索修正。",
    mechanismSteps: ["输入 key", "预测位置", "修正误差", "找到真实位置"],
    formulas: [{
      expression: "T_lookup = T_locate + T_predict + T_search(e)",
      explanation: "一次查询由模型定位、预测计算和误差修正组成。",
      variables: [
        { symbol: "T_locate", meaning: "找到相应模型、分段或子节点" },
        { symbol: "T_predict", meaning: "执行模型计算" },
        { symbol: "T_search(e)", meaning: "根据预测误差 e 修正位置" },
      ],
    }],
    keyPoints: ["预测通常接近 O(1)"],
    comparisons: [{ against: "传统树索引", difference: "直接预测位置而非逐层缩小范围", implication: "查询成本取决于模型定位和预测误差" }],
    examples: [],
    boundaries: ["误差越大，修正搜索成本越高"],
    source: { excerpt: "key 到预测位置，再进行误差修正", location: "文本块 1" },
    confidence: "high",
  }],
  conceptRelations: [],
  openQuestions: [],
  uncertainties: [],
};

test("builds a schema-valid knowledge-centered fallback profile", () => {
  const profile = synthesizeDocumentLocally({
    material: {
      materialId: "material",
      fileName: "learned-index-note.md",
      documentType: "paper",
      evidenceLevel: "learned",
      userNote: "",
      text: "这是一段足够长的学习型索引示例资料文本，用于测试知识整理的本地合并结果。",
    },
    mode: "overview",
    totalChunks: 2,
    selectedChunks: [{
      chunkId: "material_chunk_001",
      index: 1,
      total: 2,
      location: "文本块 1",
      selectionReason: "formula_and_mechanism",
      text: "示例文本",
    }],
    chunkAnalyses: [chunkAnalysis],
    fallbackReason: "模型 JSON 被截断",
  });

  assert.equal(profile.documentProfile.title, "learned-index-note");
  assert.equal(profile.coverageAssessment.status, "partial");
  assert.equal(profile.knowledgeTopics[0].title, "学习型索引的查询机制");
  assert.equal(profile.knowledgeTopics[0].formulas[0].variables[2].symbol, "T_search(e)");
  assert.deepEqual(profile.knowledgeTopics[0].mechanismSteps, ["输入 key", "预测位置", "修正误差", "找到真实位置"]);
  assert.match(profile.uncertainties.at(-1)?.reason ?? "", /JSON 被截断/);
});
