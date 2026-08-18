export type FieldStatus = "confirmed" | "inferred" | "missing";

export type RequirementField = {
  value: string;
  status: FieldStatus;
};

export type RequirementsProfile = {
  useCases: RequirementField;
  targets: RequirementField;
  budget: RequirementField;
  purchaseDeadline: RequirementField;
  experience: RequirementField;
  portability: RequirementField;
  channels: RequirementField;
  promotions: RequirementField;
  missingFields: string[];
  readyToConfirm: boolean;
};

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};

export type ChatResult = {
  message: string;
  profile: RequirementsProfile;
  suggestedReplies: string[];
};

export type CandidateClue = {
  brand: string;
  model: string;
  configurationClue: string;
  expectedFit: string;
  priceClue: string;
  overkillRisk: "low" | "medium" | "high";
  discoveryNote: string;
};

export type RecommendationDiscovery = {
  summary: string;
  performanceThreshold: {
    gpu: string;
    cpu: string;
    memory: string;
    storage: string;
  };
  candidates: CandidateClue[];
  searchedAt: string;
  evidenceStatus: "discovery_only";
};

export type VerifiedOffer = {
  publicPriceCny: number | null;
  conditionalPriceCny: number | null;
  merchant: string;
  sellerType: string;
  sourceTitle: string;
  sourceUrl: string;
  platform: "jd" | "other";
  skuId: string | null;
  purchaseUrl: string;
  mobileUrl: string | null;
  linkStatus: "verified_product" | "unverified";
  retrievedAt: string;
  priceStatus: "confirmed" | "conditional" | "unverified";
  skuStatus: "confirmed" | "unverified" | "conflicting";
};

export type VerifiedRecommendation = {
  tier: "minimum" | "best_value" | "headroom";
  productName: string;
  configuration: string;
  expectedExperience: string;
  fitReason: string;
  headroomNote: string;
  action: "buy_now" | "target_price" | "verify_first" | "observe";
  actionReason: string;
  uncertainties: string[];
  offer: VerifiedOffer;
};

export type VerificationResult = {
  summary: string;
  recommendations: VerifiedRecommendation[];
  rejectedCount: number;
  rejectedReasons: string[];
  verifiedAt: string;
};

export const emptyProfile: RequirementsProfile = {
  useCases: { value: "尚未提供", status: "missing" },
  targets: { value: "尚未提供", status: "missing" },
  budget: { value: "尚未提供", status: "missing" },
  purchaseDeadline: { value: "尚未提供", status: "missing" },
  experience: { value: "尚未提供", status: "missing" },
  portability: { value: "尚未提供", status: "missing" },
  channels: { value: "尚未提供", status: "missing" },
  promotions: { value: "尚未提供", status: "missing" },
  missingFields: [],
  readyToConfirm: false,
};
