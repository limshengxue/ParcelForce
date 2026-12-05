import type { PolicyRule } from "@/shared/types";
import type { Participant, RecoveryPage } from "@/modules/recovery/types";
import type { AgentPlanResponse, ChatMessage } from "@/modules/agents/chatTypes";
import type { MessagePart } from "@/modules/agents/mentions";

export type VoiceLanguage = "auto" | "en" | "ms" | "zh";
export type VoiceContext =
  | { screen: "tower"; threadId: string; oneOff?: PolicyRule[] }
  | { screen: "driver" | "customer"; participant: Participant; requestId?: string };
export interface VoicePending {
  id: string;
  text: string;
  readback: string;
  operationId: string;
  kind: "request" | "selection";
  parts?: MessagePart[];
  choices?: { label: string; parts: MessagePart[] }[];
  fingerprint?: string;
  towerPlan?: AgentPlanResponse;
  language?: "en" | "ms" | "zh";
  participantReadback?: string;
}
export interface VoiceSession {
  id: string;
  context: VoiceContext;
  language: VoiceLanguage;
  expiresAt: string;
  providerCallId?: string;
  pending?: VoicePending | null;
}
export interface VoiceLimits { sessionMs: number; idleMs: number; recordingMs: number }
export interface VoiceTurnResult {
  reply: string;
  spoken: string;
  pending?: VoicePending | null;
  replay?: boolean;
  page?: RecoveryPage;
  tower?: { threadId: string; revision: number; messages: ChatMessage[] };
}
