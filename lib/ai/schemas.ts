import { z } from "zod";

export const documentTypeSchema = z.enum([
  "paper",
  "course_material",
  "slides",
  "assignment",
  "project",
  "other",
]);

export const evidenceLevelSchema = z.enum(["learned", "applied", "created"]);
export const analysisModeSchema = z.enum([
  "overview",
  "practice_evidence",
  "contribution_evidence",
]);
export const confidenceSchema = z.enum(["high", "medium", "low"]);

type ConceptRelation = "uses" | "supports" | "contrasts" | "extends" | "prerequisite" | "guides";

function normalizeConceptRelation(value: string): ConceptRelation {
  const relation = value.trim().toLowerCase();
  if (relation === "uses" || relation.includes("使用") || relation.includes("应用")) return "uses";
  if (relation === "contrasts" || relation.includes("对比") || relation.includes("区别") || relation.includes("相反")) return "contrasts";
  if (relation === "extends" || relation.includes("扩展") || relation.includes("延伸") || relation.includes("深化")) return "extends";
  if (relation === "prerequisite" || relation.includes("前置") || relation.includes("基础") || relation.includes("先决")) return "prerequisite";
  if (relation === "guides" || relation.includes("指导") || relation.includes("引导") || relation.includes("决定")) return "guides";
  return "supports";
}

const conceptRelationSchema = z.string().min(1).transform(normalizeConceptRelation);

export const materialAnalysisRequestSchema = z.object({
  materialId: z.string().min(1),
  fileName: z.string().min(1).max(260),
  documentType: documentTypeSchema,
  evidenceLevel: evidenceLevelSchema,
  userNote: z.string().max(1000).default(""),
  text: z.string().min(20).max(1_000_000),
});

const sourceReferenceSchema = z.object({
  excerpt: z.string(),
  location: z.string(),
});

const formulaSchema = z.object({
  expression: z.string(),
  explanation: z.string(),
  variables: z.array(z.object({
    symbol: z.string(),
    meaning: z.string(),
  })),
});

const comparisonSchema = z.object({
  against: z.string(),
  difference: z.string(),
  implication: z.string(),
});

export const materialEvidenceResultSchema = z.object({
  schemaVersion: z.literal("0.3"),
  chunkId: z.string(),
  analysisMode: analysisModeSchema,
  chunkAssessment: z.object({
    relevance: z.enum(["high", "medium", "low"]),
    contentRole: z.enum([
      "overview",
      "theory",
      "method",
      "practice",
      "result",
      "reflection",
      "reference",
      "other",
    ]),
    quality: z.enum(["good", "partial", "poor"]),
    issues: z.array(z.string()),
  }),
  summary: z.string(),
  knowledgeUnits: z.array(z.object({
    title: z.string(),
    category: z.string(),
    importance: z.enum(["core", "supporting"]),
    definition: z.string(),
    coreIdea: z.string(),
    explanation: z.string(),
    mechanismSteps: z.array(z.string()),
    formulas: z.array(formulaSchema),
    keyPoints: z.array(z.string()),
    comparisons: z.array(comparisonSchema),
    examples: z.array(z.string()),
    boundaries: z.array(z.string()),
    source: sourceReferenceSchema,
    confidence: confidenceSchema,
  })),
  conceptRelations: z.array(z.object({
    source: z.string(),
    target: z.string(),
    relation: conceptRelationSchema,
    basis: z.string(),
    sourceReference: sourceReferenceSchema,
  })),
  openQuestions: z.array(z.object({
    question: z.string(),
    context: z.string(),
    source: sourceReferenceSchema,
  })),
  uncertainties: z.array(z.object({
    issue: z.string(),
    reason: z.string(),
  })),
});

export const documentProfileSchema = z.object({
  schemaVersion: z.literal("0.2"),
  materialId: z.string(),
  documentProfile: z.object({
    title: z.string(),
    documentType: documentTypeSchema,
    analysisMode: analysisModeSchema,
    summary: z.string(),
  }),
  coverageAssessment: z.object({
    status: z.enum(["sufficient", "partial", "insufficient"]),
    reason: z.string(),
    missingImportantSections: z.array(z.string()),
  }),
  knowledgeTopics: z.array(z.object({
    title: z.string(),
    category: z.string(),
    importance: z.enum(["core", "supporting"]),
    definition: z.string(),
    coreIdea: z.string(),
    explanation: z.string(),
    mechanismSteps: z.array(z.string()),
    formulas: z.array(formulaSchema),
    keyPoints: z.array(z.string()),
    comparisons: z.array(comparisonSchema),
    examples: z.array(z.string()),
    boundaries: z.array(z.string()),
    sourceReferences: z.array(sourceReferenceSchema.extend({ chunkId: z.string() })),
    confidence: confidenceSchema,
  })),
  conceptRelations: z.array(z.object({
    source: z.string(),
    target: z.string(),
    relation: conceptRelationSchema,
    explanation: z.string(),
  })),
  openQuestions: z.array(z.object({
    question: z.string(),
    context: z.string(),
    sourceChunkIds: z.array(z.string()),
  })),
  uncertainties: z.array(z.object({ issue: z.string(), reason: z.string() })),
});

export const materialAnalysisResponseSchema = z.object({
  profile: documentProfileSchema,
  processing: z.object({
    totalChunks: z.number().int().positive(),
    analyzedChunks: z.number().int().positive(),
    strategy: z.enum(["overview", "practice_focused", "contribution_comprehensive"]),
    synthesis: z.enum(["model", "local_fallback"]).default("model"),
  }),
});

export type MaterialAnalysisRequest = z.infer<typeof materialAnalysisRequestSchema>;
export type MaterialEvidenceResult = z.infer<typeof materialEvidenceResultSchema>;
export type DocumentProfile = z.infer<typeof documentProfileSchema>;
export type MaterialAnalysisResponse = z.infer<typeof materialAnalysisResponseSchema>;
export type EvidenceLevel = z.infer<typeof evidenceLevelSchema>;
export type AnalysisMode = z.infer<typeof analysisModeSchema>;
