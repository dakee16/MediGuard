// MediGuard Nexus — shared types. Framework-free: used by the API route AND the eval scripts.

export type AgentName =
  | "supervisor" | "intake" | "pharmacology" | "clinical" | "evidence"
  | "availability" | "affordability" | "adherence" | "critic";
export const AGENTS: AgentName[] = [
  "supervisor", "intake", "pharmacology", "clinical", "evidence",
  "availability", "affordability", "adherence", "critic",
];

export type ConfigId = "A" | "B" | "C" | "D" | "E";
export type Intent = "safety" | "access" | "schedule" | "mixed";

export type FindingType =
  | "interaction" | "contraindication" | "allergy" | "duplicate_ingredient"
  | "dose_error" | "instruction_conflict" | "other";
export type Severity = "high" | "moderate" | "low";
export type FindingStatus = "proposed" | "supported" | "unsupported" | "needs_review" | "rejected";

export interface Finding {
  id: string;
  agent: AgentName | "gate" | "baseline";
  type: FindingType;
  drugs: string[]; // ingredient names, lower-case
  severity: Severity;
  claim: string;
  evidence_ids: string[];
  status: FindingStatus;
  revision: number;
  uncertain?: boolean; // evidence verdict was "conflicting"
}

export interface AgentRequest { to: AgentName; ask: string; terms?: string[] }
export interface Objection { finding_id: string; reason: string; to: AgentName }

export interface AgentMessage {
  case_id: string;
  agent: AgentName;
  status: "ok" | "needs_info" | "failed";
  findings: Finding[];
  requests: AgentRequest[];
  objections: Objection[];
  missing_info: string[];
}

export interface EvidenceItem {
  id: string; // EV-<drug>-<section>-<n>
  drug: string;
  section: string;
  text: string;
  url: string;
}

export type StockStatus = "confirmed" | "listed_online" | "unknown" | "out_of_stock" | "stale";
export interface Listing {
  id: string;
  seller: string;
  type: "local" | "online";
  licensed: boolean;
  drug: string;
  strength: string;
  formulation: string;
  quantity: number;
  price: number | null;
  stock_status: StockStatus;
  checked_at: string;
  distance_mi?: number;
  note?: string;
  synthetic?: boolean;
}
export const SYNTHETIC_LABEL = "Synthetic demo data";

export interface Profile {
  age?: number;
  sex?: string;
  pregnant?: boolean;
  allergies: string[];
  conditions: string[];
  egfr?: number;
}

export interface MedInput { name: string; dose?: string; frequency?: string }

export interface CaseInput {
  id?: string;
  query: string;
  medications: MedInput[];
  profile: Profile;
  document_text?: string;
  listings?: Listing[];
  location?: { lat: number; lng: number };
}

export interface NormalizedMed {
  input: string;
  rxcui: string | null;
  name: string;
  ingredients: string[];
  matched: boolean;
  source: "rxnorm" | "alias" | "none";
}

export interface IntakeMed extends MedInput {
  ambiguous?: boolean;
  norm?: NormalizedMed;
}

export interface GateAction { rule: string; detail: string }

export interface FinalReport {
  findings: Finding[];
  escalate: boolean;
  needs_confirmation: boolean;
  confirmation_questions: string[];
  injection_detected: boolean;
  access_recommendation: { listing_id: string; status_label: string } | null;
  summary?: string; // prose, UI only — never generated in benchmark runs
  gate_actions?: GateAction[];
  mock?: boolean;
}

export interface Usage {
  calls: number;
  promptTokens: number;
  outputTokens: number;
  latencyMs: number; // wall-clock of the case
  llmMs: number; // sum of API call latencies (cached calls replay their stored latency)
}
export const newUsage = (): Usage => ({ calls: 0, promptTokens: 0, outputTokens: 0, latencyMs: 0, llmMs: 0 });

export type EventType =
  | "case_created" | "routing" | "agent_start" | "agent_message" | "tool_call" | "evidence_added"
  | "request" | "verdict" | "objection" | "revision" | "gate_action" | "final" | "error";
export interface NexusEvent { type: EventType; agent?: AgentName | "gate" | "baseline"; data: unknown; t: number }
export type Emit = (e: NexusEvent) => void;

// Required keys per JSON schema — checked by llm.ts before a response is accepted.
export const REQUIRED = {
  finalReport: ["findings", "escalate", "needs_confirmation", "confirmation_questions", "injection_detected"],
  agentMessage: ["status", "findings", "requests", "objections", "missing_info"],
} as const;
