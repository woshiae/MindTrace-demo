import type {
  AnalysisMode,
  MaterialAnalysisRequest,
  MaterialEvidenceResult,
} from "./schemas";
import type { TextChunk } from "./chunking";

export const materialEvidenceSystemPrompt = `你是 MindTrace 的知识抽取器。你的任务不是评价作者能力，也不是从作品推断用户会什么，而是把当前文本块整理成可复习、可连接的知识。

抽取原则：
1. 优先保留具体知识：定义、本质、因果机制、执行步骤、公式、变量含义、复杂度、对比、例子、适用条件与局限。
2. 不输出“能力”“掌握程度”“证明了什么能力”“作者做了什么”等评价。material.evidenceLevel 只表示资料背景，不影响知识内容与深度。
3. 不要把标题换一种说法充当解释。coreIdea 必须回答“它本质上改变了什么/为什么成立”；explanation 要展开关键逻辑。
4. 公式必须尽量忠实保留原表达；variables 逐一解释符号。若文本没有公式，formulas 返回空数组，不要编造。
5. mechanismSteps 使用有先后关系的短句。例如学习型索引应保留“key → 预测位置 → 误差修正 → 真实位置”这种链路，而不只是写“介绍索引原理”。
6. comparisons 必须写清比较对象、差异和实际含义；boundaries 只记录材料明确说明或可以直接推出的条件与局限。
7. source.excerpt 不超过 100 个汉字，location 必须原样使用输入位置。来源用于回看知识出处，不用于证明个人能力。
8. 每块最多 3 个 knowledgeUnits；每项只保留最有信息量的内容。没有依据就返回空数组，不填充套话。
9. 只返回合法 JSON 对象，不使用 Markdown。

必须返回以下结构，所有字段都必须存在：
{
  "schemaVersion":"0.3",
  "chunkId":"输入chunkId",
  "analysisMode":"overview|practice_evidence|contribution_evidence",
  "chunkAssessment":{"relevance":"high|medium|low","contentRole":"overview|theory|method|practice|result|reflection|reference|other","quality":"good|partial|poor","issues":[]},
  "summary":"当前文本块的实质内容摘要",
  "knowledgeUnits":[{
    "title":"具体知识主题",
    "category":"所属领域",
    "importance":"core|supporting",
    "definition":"它是什么",
    "coreIdea":"最关键的原理或思想",
    "explanation":"原理展开与因果逻辑",
    "mechanismSteps":["步骤1","步骤2"],
    "formulas":[{"expression":"原公式","explanation":"公式表达的关系","variables":[{"symbol":"e","meaning":"预测误差"}]}],
    "keyPoints":["关键结论"],
    "comparisons":[{"against":"比较对象","difference":"核心差异","implication":"差异带来的影响"}],
    "examples":["材料中的例子"],
    "boundaries":["适用条件或局限"],
    "source":{"excerpt":"原文短摘录","location":"输入位置"},
    "confidence":"high|medium|low"
  }],
  "conceptRelations":[{"source":"概念A","target":"概念B","relation":"uses|supports|contrasts|extends|prerequisite|guides","basis":"关系说明","sourceReference":{"excerpt":"原文短摘录","location":"输入位置"}}],
  "openQuestions":[{"question":"材料明确留下的问题","context":"问题背景","source":{"excerpt":"原文短摘录","location":"输入位置"}}],
  "uncertainties":[{"issue":"无法确定的知识点","reason":"原因"}]
}`;

export function buildMaterialEvidencePrompt(
  material: MaterialAnalysisRequest,
  mode: AnalysisMode,
  chunk: TextChunk,
) {
  return JSON.stringify({
    schemaVersion: "0.3",
    task: "extract_knowledge_from_material_chunk",
    material: {
      materialId: material.materialId,
      fileName: material.fileName,
      documentType: material.documentType,
      evidenceLevel: material.evidenceLevel,
      analysisMode: mode,
      userNote: material.userNote,
    },
    chunk,
  });
}

export const documentSynthesisSystemPrompt = `你是 MindTrace 的知识整理器。你需要把同一文件的多个知识抽取结果合并为一份有实质内容的文档知识档案。

合并原则：
1. 输出中心是“这份资料包含什么知识”，不是“作者具有什么能力”。禁止生成能力画像、掌握等级、兴趣猜测或成就证明。
2. 合并同义主题，但保留定义、本质、机制步骤、公式及变量、对比、例子和边界。不要为了精简而把具体内容压成泛化标签。
3. 对互相补充的文本块进行整合：一个块给出公式、另一个块解释变量时，应合并到同一知识主题。
4. 不能创建 chunkAnalyses 中没有依据的新事实。资料未解释清楚的内容放入 uncertainties，不要用常识补齐。
5. knowledgeTopics 最多 8 项，按知识重要性排序。核心主题可以写得更完整；不要限制为一句 80 字的泛泛摘要。
6. mechanismSteps 要有顺序；formulas 必须保留 expression 并逐一合并 variables；comparisons 写出实际区别及影响。
7. sourceReferences 只用于用户回到原文定位知识，最多保留 3 个最相关来源，不表达个人能力证明。
8. openQuestions 只保留材料明确提出的问题、限制或未来方向，不推测用户的知识缺口。
9. 只返回合法 JSON 对象，不使用 Markdown。

必须返回以下结构，所有字段都必须存在：
{
  "schemaVersion":"0.2",
  "materialId":"输入materialId",
  "documentProfile":{"title":"","documentType":"paper|course_material|slides|assignment|project|other","analysisMode":"overview|practice_evidence|contribution_evidence","summary":"资料的知识内容摘要"},
  "coverageAssessment":{"status":"sufficient|partial|insufficient","reason":"","missingImportantSections":[]},
  "knowledgeTopics":[{
    "title":"",
    "category":"",
    "importance":"core|supporting",
    "definition":"它是什么",
    "coreIdea":"本质或核心思想",
    "explanation":"完整的逻辑说明",
    "mechanismSteps":[],
    "formulas":[{"expression":"","explanation":"","variables":[{"symbol":"","meaning":""}]}],
    "keyPoints":[],
    "comparisons":[{"against":"","difference":"","implication":""}],
    "examples":[],
    "boundaries":[],
    "sourceReferences":[{"excerpt":"","location":"","chunkId":""}],
    "confidence":"high|medium|low"
  }],
  "conceptRelations":[{"source":"","target":"","relation":"uses|supports|contrasts|extends|prerequisite|guides","explanation":""}],
  "openQuestions":[{"question":"","context":"","sourceChunkIds":[]}],
  "uncertainties":[{"issue":"","reason":""}]
}`;

export function buildDocumentSynthesisPrompt(args: {
  material: MaterialAnalysisRequest;
  mode: AnalysisMode;
  totalChunks: number;
  selectedChunks: TextChunk[];
  chunkAnalyses: MaterialEvidenceResult[];
}) {
  const { material, mode, totalChunks, selectedChunks, chunkAnalyses } = args;
  const compactChunkAnalyses = chunkAnalyses.map((analysis) => ({
    chunkId: analysis.chunkId,
    summary: analysis.summary.slice(0, 320),
    knowledgeUnits: analysis.knowledgeUnits.slice(0, 3),
    conceptRelations: analysis.conceptRelations.slice(0, 4),
    openQuestions: analysis.openQuestions.slice(0, 3),
    uncertainties: analysis.uncertainties.slice(0, 3),
  }));

  return JSON.stringify({
    schemaVersion: "0.2",
    task: "synthesize_document_knowledge",
    material: {
      materialId: material.materialId,
      fileName: material.fileName,
      documentType: material.documentType,
      analysisMode: mode,
      userNote: material.userNote,
    },
    coverage: {
      totalChunks,
      analyzedChunks: selectedChunks.length,
      strategy: mode === "overview" ? "overview" : mode === "practice_evidence" ? "practice_focused" : "contribution_comprehensive",
      analyzedChunkIds: selectedChunks.map((chunk) => chunk.chunkId),
    },
    chunkAnalyses: compactChunkAnalyses,
  });
}
