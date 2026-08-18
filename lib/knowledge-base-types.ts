export type KnowledgeSource = {
  id: string;
  title: string;
  filename: string;
  status: "pending" | "processing" | "ready" | "error";
  chunk_count: number;
  char_count: number;
  metadata: Record<string, unknown>;
  error?: string | null;
};

export type KnowledgeGraphCounts = {
  sources: number;
  chunks: number;
  concepts: number;
  relations: number;
  mentions: number;
};

export type KnowledgeConcept = {
  id: string;
  canonical_name: string;
  aliases: string[];
  kind: string;
  definition: string;
  core_idea: string;
  explanation: string;
  mechanism_steps: string[];
  formulae: Array<{ expression: string; explanation?: string; variables?: string[] }>;
  key_points: string[];
  examples: string[];
  boundaries: string[];
  confidence: string;
  abstraction_level: "core" | "supporting" | "detail";
  importance_score: number;
  conflict_variants?: Array<Record<string, unknown>>;
  provenance?: Record<string, unknown>;
};

export type KnowledgeRelation = {
  id: string;
  source_concept_id: string;
  target_concept_id: string;
  source_name: string;
  target_name: string;
  relation_type: string;
  explanation: string;
  confidence: string;
  provenance?: Record<string, unknown>;
};

export type KnowledgeMention = {
  id: string;
  source_id: string;
  chunk_id: string;
  excerpt: string;
  page_start: number | null;
  page_end: number | null;
  char_start: number | null;
  char_end: number | null;
  bbox: Array<{
    ref?: string;
    page_no: number;
    bbox: number[];
    page_width?: number;
    page_height?: number;
  }>;
  extraction_method: string;
  confidence: string;
  approximate?: boolean;
};

export type KnowledgeConceptDetail = KnowledgeConcept & {
  mentions: KnowledgeMention[];
};

export type KnowledgeGraph = {
  id: string;
  status: "pending" | "running" | "completed" | "failed";
  source_ids: string[];
  counts: KnowledgeGraphCounts;
  metadata: Record<string, unknown>;
  nodes: KnowledgeConcept[];
  edges: KnowledgeRelation[];
  error?: string | null;
};

export type KnowledgeBuildJob = {
  id?: string;
  job_id?: string;
  graph_id: string;
  status: "pending" | "running" | "completed" | "failed";
  error?: string | null;
};

export type KnowledgeMergeCandidate = {
  id: string;
  graph_id: string;
  left_concept_id: string;
  right_concept_id: string;
  left_name: string;
  right_name: string;
  left_kind: string;
  right_kind: string;
  reason: string;
  similarity: number | null;
  status: "pending" | "accepted" | "rejected" | "superseded";
};
