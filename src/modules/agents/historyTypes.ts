import type { ChatAction, ChatMessage, ChatResult } from "./chatTypes";
import type { MessagePart } from "./mentions";

export interface HistoryActionOutcome {
  persisted: boolean;
  message: string;
  policyId?: string;
  incidentId?: string;
}
export interface ArchivedAction {
  id: string;
  kind: ChatAction["kind"];
  label: string;
  status: "pending" | "done" | "stale";
  outcome?: HistoryActionOutcome;
}
/** Durable display evidence. Approval tokens never belong to this contract. */
export interface ArchivedMessage {
  id: string;
  seq: number;
  runId?: string;
  role: ChatMessage["role"];
  content: string;
  parts?: MessagePart[];
  status?: ChatMessage["status"];
  progress?: string[];
  result?: Omit<ChatResult, "actions">;
  actions: ArchivedAction[];
}
export interface HistoryThread {
  id: string;
  heading: string | null;
  preview: string;
  revision: number;
  createdAt: string;
  lastMessageAt: string;
  completedReplies: number;
  parentId: string | null;
  headingStatus: "queued" | "running" | "complete" | "failed" | null;
  activeRunId: string | null;
}
export interface HistoryPage {
  version: 1;
  thread: HistoryThread;
  messages: ArchivedMessage[];
  olderCursor: number | null;
}
export interface HistoryList {
  version: 1;
  threads: HistoryThread[];
  nextCursor: string | null;
}
export interface HistoryAdmission {
  thread: HistoryThread;
  runId: string;
  assistantId: string;
  duplicate: boolean;
  forked: boolean;
  messages: ArchivedMessage[];
  olderCursor: number | null;
}
export interface HistoryStreamValue {
  thread: HistoryThread;
  assistantId: string;
  forked: boolean;
  duplicate: boolean;
  messages?: ArchivedMessage[];
  olderCursor?: number | null;
}

export interface HistoryRecovery {
  threadId: string;
  runId: string;
  participantId: string;
  message: ArchivedMessage;
  token: string;
}
