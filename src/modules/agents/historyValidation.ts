import { isChatResult } from "./chatClient";
import type { ArchivedAction, ArchivedMessage, HistoryPage, HistoryRecovery, HistoryStreamValue, HistoryThread } from "./historyTypes";
import { isMessageParts } from "./mentions";

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, max = 24000): value is string => typeof value === "string" && value.length <= max;
const integer = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;
const privateKeys: Record<string, true> = { token: true, authorization: true, apiKey: true, api_key: true, secret: true, systemPrompt: true, system_prompt: true };
function displaySafe(value: unknown, depth = 0): boolean {
  if (depth > 40) return false;
  if (!value || typeof value !== "object") return true;
  return Object.entries(value).every(([key, item]) => !Object.hasOwn(privateKeys, key) && displaySafe(item, depth + 1));
}
export function isArchivedAction(value: unknown): value is ArchivedAction {
  if (!object(value) || !text(value.id, 200) || !text(value.label, 500) || !["activate_policy", "simulate_incident", "open_resolve"].includes(String(value.kind)) || !["pending", "done", "stale"].includes(String(value.status)) || !displaySafe(value)) return false;
  return value.outcome === undefined || (object(value.outcome) && typeof value.outcome.persisted === "boolean" && text(value.outcome.message, 4000) && [value.outcome.policyId, value.outcome.incidentId].every(v => v === undefined || text(v, 200)));
}
export function isArchivedMessage(value: unknown): value is ArchivedMessage {
  if (!object(value) || !text(value.id, 200) || !integer(value.seq) || !["user", "assistant"].includes(String(value.role)) || !text(value.content) || (value.runId !== undefined && !text(value.runId, 100)) || !displaySafe(value)) return false;
  if (value.parts !== undefined && (value.role !== "user" || !isMessageParts(value.parts, value.content))) return false;
  if (value.status !== undefined && !["running", "complete", "failed", "interrupted"].includes(String(value.status))) return false;
  if (value.progress !== undefined && (!Array.isArray(value.progress) || value.progress.length > 64 || !value.progress.every(v => text(v, 1000)))) return false;
  if (!Array.isArray(value.actions) || value.actions.length > 8 || !value.actions.every(isArchivedAction)) return false;
  return value.result === undefined || (object(value.result) && !("actions" in value.result) && isChatResult({ ...value.result, actions: [] }));
}
export function isHistoryThread(value: unknown): value is HistoryThread {
  if (!object(value)) return false;
  return text(value.id, 100) && (value.heading === null || text(value.heading, 200)) && text(value.preview, 500) && integer(value.revision) && integer(value.completedReplies)
    && text(value.createdAt, 64) && Number.isFinite(Date.parse(value.createdAt)) && text(value.lastMessageAt, 64) && Number.isFinite(Date.parse(value.lastMessageAt))
    && (value.parentId === null || text(value.parentId, 100)) && (value.activeRunId === null || text(value.activeRunId, 100))
    && (value.headingStatus === null || ["queued", "running", "complete", "failed"].includes(String(value.headingStatus)));
}
export function isHistoryPage(value: unknown): value is HistoryPage {
  return object(value) && value.version === 1 && isHistoryThread(value.thread) && Array.isArray(value.messages) && value.messages.length <= 100 && value.messages.every(isArchivedMessage) && (value.olderCursor === null || integer(value.olderCursor));
}
export function isHistoryStreamValue(value: unknown): value is HistoryStreamValue {
  return object(value) && isHistoryThread(value.thread) && text(value.assistantId, 200) && typeof value.forked === "boolean" && typeof value.duplicate === "boolean"
    && (value.messages === undefined || (Array.isArray(value.messages) && value.messages.length <= 100 && value.messages.every(isArchivedMessage)))
    && (value.olderCursor === undefined || value.olderCursor === null || integer(value.olderCursor));
}
export function isHistoryRecovery(value: unknown): value is HistoryRecovery {
  return object(value) && text(value.threadId, 100) && text(value.runId, 100) && text(value.participantId, 100) && text(value.token, 2000) && isArchivedMessage(value.message);
}
