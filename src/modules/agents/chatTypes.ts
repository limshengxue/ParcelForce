import type { FleetState, Policy, PolicyRule } from "@/shared/types";
import type { ArchivedAction, HistoryRecovery, HistoryStreamValue } from "./historyTypes";
import type { MessagePart, ResolvedMention } from "./mentions";

export const AGENT_CONTRACT_VERSION = 1 as const;
export type PolicyIntentKind = "weight" | "priority_boost" | "preserve_assignment" | "exclude_vehicles" | "minimum_speed" | "maximum_load" | "no_hub_redirect" | "maximum_changes" | "unresolved";
export interface PolicyClause {
  kind: PolicyIntentKind;
  source: string;
  priority: 1 | 2 | 3 | null;
  deliveryIds: string[];
  vehicleIds: string[];
  term: "D" | "C" | "G" | "R" | null;
  value: number | null;
  unit: "multiplier" | "fraction" | "speed_factor" | "parcels" | null;
  driverReference: "original" | "current" | "unspecified" | null;
  releaseCondition: "original_vehicle_down" | "none" | "unspecified" | null;
  changeScope: "driver_or_hub" | "driver_only" | "hub_only" | null;
  conditions: string[];
}
export interface PolicyInterpretation {
  clauses: PolicyClause[];
  clarifications: string[];
  unresolved: string[];
}
export interface PolicyEntities {
  vehicles: { id: string; driver: string; speedFactor: number }[];
  hubs: { id: string; name: string }[];
  deliveries: { id: string; priority: 1 | 2 | 3; vehicleId: string; origVehicleId: string }[];
}
export interface PolicyCompilation {
  status: "ready" | "needs_clarification" | "unsupported" | "failed";
  summary: string;
  rules: PolicyRule[];
  descriptions: string[];
  details: string[];
  question?: string;
  intent?: PolicyInterpretation;
}
export type ChatToolName = "state_summary" | "list_deliveries" | "explain_delivery" | "what_if" | "resolve" | "entity_summary";
export interface AgentToolArgs {
  deliveryId: string | null;
  targets: "all_affected" | string[] | null;
  status: "affected" | "ok" | "delayed" | "critical" | null;
  priority: 1 | 2 | 3 | null;
  vehicleId: string | null;
  hubId: string | null;
  limit: number | null;
  preset: "balanced" | "speed" | "cost" | null;
  category: "breakdown" | "traffic" | "flood" | "hub_down" | null;
  templateId: string | null;
  extraPolicy: PolicyInterpretation | null;
}
export interface AgentPlan {
  version: 1;
  route: "policy" | "fleet" | "clarify" | "unsupported";
  policy: PolicyInterpretation | null;
  tools: { name: ChatToolName; args: AgentToolArgs }[];
  question: string | null;
  message: string | null;
}
export interface AgentPlanResponse { version: 1; model: string; plan: AgentPlan }
export interface AgentNarrationResponse { version: 1; model: string; answer: string }
export interface Clarification {
  request: string;
  answers: string[];
  question: string;
  requestParts?: MessagePart[];
  answerParts?: MessagePart[][];
}
export interface ChatToolResult {
  id: string;
  tool: ChatToolName;
  result: unknown;
  error?: string;
}
export interface ChatAction {
  id: string;
  kind: "activate_policy" | "simulate_incident" | "open_resolve";
  label: string;
  token: string;
  status?: "pending" | "done" | "stale";
}
export interface ChatResult {
  status: "ready" | "needs_clarification" | "unsupported" | "complete" | "failed";
  answer: string;
  model?: string;
  policy?: PolicyCompilation;
  clarification?: Clarification;
  results: ChatToolResult[];
  actions: ChatAction[];
  details: string[];
}
export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  parts?: MessagePart[];
  result?: ChatResult;
  progress?: string[];
  status?: "running" | "complete" | "failed" | "interrupted";
  historical?: boolean;
  historicalActions?: ArchivedAction[];
  historySeq?: number;
}
export interface ChatRunInput {
  threadId: string;
  runId: string;
  participantId: string;
  expectedRevision: number;
  /** Assigned by durable admission, never trusted from browser input. */
  assistantId?: string;
  messages: { id: string; role: "user" | "assistant"; content: string; parts?: MessagePart[] }[];
  state: { fleet: FleetState; policies: Policy[]; oneOff: PolicyRule[]; clarification?: Clarification };
  /** Server-resolved reference context; never accepted from browser input. */
  resolvedMentions?: ResolvedMention[];
  mentionOverview?: boolean;
  tools: [];
  context: [];
  forwardedProps: { version: 1 };
}
export type ChatEvent =
  | { type: "RUN_STARTED"; threadId: string; runId: string }
  | { type: "STEP_STARTED" | "STEP_FINISHED"; stepName: string }
  | { type: "TEXT_MESSAGE_START"; messageId: string; role: "assistant" }
  | { type: "TEXT_MESSAGE_CONTENT"; messageId: string; delta: string }
  | { type: "TEXT_MESSAGE_END"; messageId: string }
  | { type: "TOOL_CALL_START"; toolCallId: string; toolCallName: string; parentMessageId: string }
  | { type: "TOOL_CALL_ARGS"; toolCallId: string; delta: string }
  | { type: "TOOL_CALL_END"; toolCallId: string }
  | { type: "TOOL_CALL_RESULT"; messageId: string; toolCallId: string; content: string; role: "tool" }
  | { type: "CUSTOM"; name: "tower.result"; value: ChatResult }
  | { type: "CUSTOM"; name: "history.admitted" | "history.saved"; value: HistoryStreamValue }
  | { type: "CUSTOM"; name: "history.unsaved"; value: HistoryRecovery }
  | { type: "RUN_FINISHED"; threadId: string; runId: string }
  | { type: "RUN_ERROR"; message: string; code?: string };
export interface ChatActionResponse {
  persisted: boolean;
  message: string;
  fleet?: FleetState;
  policy?: Policy;
  targets?: string[];
  rules?: PolicyRule[];
  error?: string;
}
