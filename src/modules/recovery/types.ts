import type { FleetState, Option, PolicyRule, Vehicle, Weights } from "@/shared/types";
import type { Problem, SolverOut } from "@/modules/routing/engine/solver";

export type Language = "en" | "ms" | "zh";
export interface Participant { role: "customer" | "driver"; id: string }
export interface SimulationTime { date: string; minute: number }
export interface SimulationClock extends SimulationTime { timeZone: "Asia/Kuala_Lumpur" }
export type RequestIntent =
  | { type: "reschedule"; date: string; windowStart?: number; windowEnd?: number }
  | { type: "breakdown" | "delay"; until: SimulationTime }
  | { type: "recovery" };
export interface RecoveryRequest {
  id: string;
  version: number;
  participant: Participant;
  originalText: string;
  english: string;
  language: Language;
  status: "interpreting" | "clarification" | "manual_review" | "ready" | "approved" | "rejected" | "superseded";
  intent?: RequestIntent;
  question?: string;
  error?: string;
  outcome?: string;
  createdAt: string;
  simulationAt: SimulationTime;
}
export interface DeliverySchedule {
  deliveryId: string;
  date: string;
  windowStart?: number;
  windowEnd?: number;
  originalDate: string;
  originalWindowStart: number;
  originalPromiseEnd: number;
  requestId: string;
}
export interface VehicleAvailability {
  vehicleId: string;
  kind: "breakdown" | "delay";
  until: SimulationTime;
  requestId: string;
}
export interface ParcelCustody { deliveryId: string; holderType: "hub" | "vehicle"; holderId: string }
export interface RecoveryTask {
  id: string;
  kind: "return" | "collection";
  deliveryIds: string[];
  vehicleId: string;
  fromId: string;
  toId: string;
  lat: number;
  lng: number;
  status: "pending" | "confirmed" | "superseded";
  planRevision: string;
}
export interface RecoveryState {
  revision: number;
  resetRevision?: number;
  clock: SimulationClock;
  initialDate?: string;
  schedules: DeliverySchedule[];
  availability: VehicleAvailability[];
  availabilityReports?: Record<string, { requestId: string; createdAt: string }>;
  readyAt?: Record<string, SimulationTime>;
  custody: ParcelCustody[];
  tasks: RecoveryTask[];
}
export interface RecoverySnapshot {
  state: RecoveryState;
  fleet: FleetState;
  requests: RecoveryRequest[];
  requestCursor?: string | null;
  currentInstruction?: RecoveryMessage | null;
  notificationStatus?: { pending: number; failed: number };
}
export interface DriverStop {
  kind: "delivery" | "collection" | "return";
  deliveryIds: string[];
  label: string;
  lat: number;
  lng: number;
  eta: number | null;
  change: "added" | "reordered" | "unchanged";
  taskId?: string;
}
export interface RecoveryMessage {
  id: string;
  participant: Participant;
  direction: "inbound" | "outbound";
  kind: "message" | "receipt" | "clarification" | "outcome" | "notice" | "instruction" | "question" | "answer";
  text: string;
  language: Language;
  createdAt: string;
  simulationAt: SimulationTime;
  requestId?: string;
  planRevision?: string;
  acknowledgedAt?: string | null;
  active?: boolean;
  stops?: DriverStop[];
  removedDeliveryIds?: string[];
}
/** Database insertion order is the authority; timestamps can be identical across an exchange. */
export interface SavedRecoveryMessage extends RecoveryMessage { sequence: number }
export interface RecoveryPage {
  snapshot: RecoverySnapshot;
  messages: SavedRecoveryMessage[];
  nextCursor: string | null;
}
export interface ParticipantConversation {
  kind: "question" | "blocked";
  language: Language;
  answer: string;
}
export interface PreparedParticipantMessage {
  kind: "question" | "request" | "blocked";
  answer?: string;
  readback: string;
  language: Language;
  fingerprint: string;
}
export type RecoveryAction =
  | { action: "message"; operationId: string; participant: Participant; text: string; requestId?: string }
  | { action: "reject" | "clarify"; operationId: string; requestId: string; version: number; text: string }
  | { action: "clock"; operationId: string; date: string; minute: number; revision: number }
  | { action: "reset"; operationId: string; revision: number }
  | { action: "acknowledge"; operationId: string; participant: Participant; messageId: string }
  | { action: "confirm_task"; operationId: string; participant: Participant; taskId: string }
  | { action: "retry_delivery"; operationId: string };
export interface RecoveryPreview {
  options: Option[];
  recommendedId: string;
  ids: string[];
  scope: {
    targets: string[];
    requests: (Pick<RecoveryRequest, "id" | "participant" | "intent"> & { summary: string })[];
  };
  approvalToken: string;
  /** Read-only simulation inputs, including unapproved driver availability reports. */
  playback: { before: FleetState; proposedVehicles: Vehicle[] };
  explanation: string;
  explanationMeta?: { source: "llm" | "template"; model?: string; error?: string; grounded?: boolean };
  critic?: { flags: { severity: "info" | "warn" | "block"; message: string }[]; review: string; source: "llm" | "rules"; model?: string; error?: string };
}
export interface RecoveryApproval {
  persisted: true;
  solutionId: string;
  fleet: FleetState;
  snapshot: RecoverySnapshot;
  alreadyCompleted?: boolean;
}
export type RecoverySolve = (problem: Problem) => Promise<SolverOut & { solver: string; error?: string }>;
export interface RecoveryPlanInput {
  fleet: FleetState;
  state: RecoveryState;
  requests: RecoveryRequest[];
  targets: string[];
  weights: Weights;
  rules: PolicyRule[];
  solve: RecoverySolve;
}
export interface RecoveryPlan {
  options: Option[];
  recommendedId: string;
  ids: string[];
  state: RecoveryState;
}
