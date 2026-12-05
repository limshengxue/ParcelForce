import { serverDb } from "@/lib/supabase/server";
import { archiveMessage } from "./historyArchive";
import { isArchivedMessage } from "./historyValidation";
import { isChatResult } from "./chatClient";
import { ChatError, record, text } from "./chatValidation";
import type { ChatMessage, ChatResult } from "./chatTypes";
import type { ArchivedAction, ArchivedMessage, HistoryActionOutcome, HistoryAdmission, HistoryList, HistoryPage, HistoryThread } from "./historyTypes";
import { parseMessageParts, type MessagePart } from "./mentions";

const idPattern = /^[A-Za-z0-9_-]{8,100}$/;
export function historyId(value: unknown, label = "Conversation ID"): string {
  if (typeof value !== "string" || !idPattern.test(value)) throw new ChatError(`${label} is invalid.`);
  return value;
}
export function historyPageSize(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > 100) throw new ChatError("Page size must be between 1 and 100.");
  return n;
}
function integer(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw new ChatError(`${label} is invalid.`);
  return value as number;
}
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const db = serverDb();
  if (!db) throw new ChatError("Shared history is unavailable. Your message has not been saved.", 503);
  let response;
  try { response = await db.rpc(name, args); }
  catch { throw new ChatError("Shared history could not be saved or loaded. Keep your local conversation and try again.", 503); }
  const { data, error } = response;
  if (error) {
    const status = error.code === "PT404" ? 404 : ["PT409", "40001", "23505"].includes(error.code) ? 409 : error.code === "22023" ? 400 : 503;
    throw new ChatError(status === 503 ? "Shared history could not be saved or loaded. Keep your local conversation and try again." : error.message, status);
  }
  if (data && typeof data === "object" && "error" in data) throw new ChatError(String(data.error), Number(data.status) || 409);
  return data as T;
}
function safePayload(message: ArchivedMessage): ArchivedMessage {
  // JSON object keys in nested evidence must never carry credentials or executable approvals.
  return JSON.parse(JSON.stringify(message, (key, value) => {
    const normalized = key.replace(/[^a-z]/gi, "").toLowerCase();
    return /(token|secret|password|credential|apikey)s?$/.test(normalized) || ["authorization", "prompt", "systemprompt", "context", "hiddencontext", "executioncontext", "forwardedprops"].includes(normalized) ? undefined : value;
  })) as ArchivedMessage;
}
function validAction(value: unknown): value is ArchivedAction {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === "string" && typeof row.label === "string" && ["activate_policy", "simulate_incident", "open_resolve"].includes(String(row.kind));
}
/** Accept retained legacy display messages, not drafts or hidden runtime state. */
export function parseHistoryImport(value: unknown): ArchivedMessage[] {
  if (!Array.isArray(value) || !value.length || value.length > 500) throw new ChatError("Import a retained conversation with 1–500 messages.");
  const ids = new Set<string>();
  return value.map((value, index) => {
    const m = record(value), id = text(m.id, "Message ID", 150);
    if (ids.has(id)) throw new ChatError("Imported message IDs must be unique.");
    ids.add(id);
    if (m.role !== "user" && m.role !== "assistant") throw new ChatError("Only visible user and assistant messages can be imported.");
    if (typeof m.content !== "string" || m.content.length > 24000) throw new ChatError("Imported message text is invalid or too long.");
    let parts: MessagePart[] | undefined;
    if (m.parts !== undefined) {
      if (m.role !== "user") throw new ChatError("Only user messages can contain entity tags.");
      try { parts = parseMessageParts(m.parts, m.content); }
      catch { throw new ChatError("The imported entity tags are invalid."); }
    }
    if (m.progress !== undefined && (!Array.isArray(m.progress) || m.progress.length > 64 || m.progress.some(p => typeof p !== "string" || p.length > 1000))) throw new ChatError("Imported progress is invalid.");
    const rawResult = m.result && typeof m.result === "object" && !Array.isArray(m.result) ? m.result as Record<string, unknown> : undefined;
    // Obsolete result formats retain their text but are not promoted into current cards.
    const result = rawResult && ["ready", "needs_clarification", "unsupported", "complete", "failed"].includes(String(rawResult.status)) && typeof rawResult.answer === "string" && Array.isArray(rawResult.results) && Array.isArray(rawResult.details)
      ? { ...rawResult, actions: Array.isArray(rawResult.actions) ? rawResult.actions.filter(validAction) : [] } as unknown as ChatResult : undefined;
    const rawActions = Array.isArray(m.actions) ? m.actions : Array.isArray(m.historicalActions) ? m.historicalActions : [];
    const actions = rawActions.filter(validAction).map(a => ({ ...a, status: a.status === "done" ? "done" as const : "stale" as const }));
    const status = m.role === "assistant" ? ["complete", "failed", "interrupted"].includes(String(m.status)) ? m.status as ChatMessage["status"] : "interrupted" : undefined;
    const archived = safePayload(archiveMessage({ id, role: m.role, content: m.content, parts, status, progress: m.progress as string[] | undefined, result, historicalActions: actions }, index + 1));
    if (archived.result && !isChatResult({ ...archived.result, actions: [] })) delete archived.result;
    if (!isArchivedMessage(archived)) throw new ChatError("The retained conversation contains an invalid display message.");
    return archived;
  });
}
export function admitHistory(input: { threadId: string; runId: string; participantId: string; expectedRevision: number; user: { id: string; content: string; parts?: MessagePart[] }; requestHash?: string }): Promise<HistoryAdmission> {
  return rpc("chat_history_admit", { p_thread_id: historyId(input.threadId), p_run_id: historyId(input.runId, "Run ID"), p_participant_id: historyId(input.participantId, "Participant ID"), p_expected_revision: integer(input.expectedRevision, "Conversation revision"), p_user: { id: text(input.user.id, "Message ID", 150), content: text(input.user.content, "Message", 4000), ...(input.user.parts ? { parts: parseMessageParts(input.user.parts, input.user.content) } : {}), ...(input.requestHash ? { requestHash: input.requestHash } : {}) } });
}
export function replayHistory(input: { threadId: string; runId: string; participantId: string; user: { id: string; content: string }; requestHash: string }): Promise<HistoryAdmission | null> {
  return rpc("chat_history_replay", { p_thread_id: historyId(input.threadId), p_run_id: historyId(input.runId, "Run ID"), p_participant_id: historyId(input.participantId, "Participant ID"), p_user_id: text(input.user.id, "Message ID", 150), p_request_hash: input.requestHash, p_content: input.user.content });
}
export function checkpointHistory(input: { threadId: string; runId: string; assistant: ArchivedMessage }): Promise<void> {
  return rpc("chat_history_checkpoint", { p_thread_id: historyId(input.threadId), p_run_id: historyId(input.runId, "Run ID"), p_assistant: safePayload(input.assistant) });
}
export function completeHistory(input: { threadId: string; runId: string; assistant: ArchivedMessage }): Promise<HistoryThread> {
  return rpc("chat_history_complete", { p_thread_id: historyId(input.threadId), p_run_id: historyId(input.runId, "Run ID"), p_assistant: safePayload(input.assistant) });
}
export function recoverHistory(input: { threadId: string; runId: string; participantId: string; assistant: ArchivedMessage }): Promise<HistoryThread> {
  return rpc("chat_history_recover", { p_thread_id: historyId(input.threadId), p_run_id: historyId(input.runId, "Run ID"), p_participant_id: historyId(input.participantId, "Participant ID"), p_assistant: safePayload(input.assistant) });
}
export function interruptHistory(input: { threadId: string; runId: string; participantId: string }): Promise<HistoryThread> {
  return rpc("chat_history_interrupt", { p_thread_id: historyId(input.threadId), p_run_id: historyId(input.runId, "Run ID"), p_participant_id: historyId(input.participantId, "Participant ID") });
}
export function listConversations(search = "", cursor?: string, limit = 30): Promise<HistoryList> {
  if (search.length > 200) throw new ChatError("Heading search is too long.");
  let parsed: Record<string, unknown> | null = null;
  if (cursor !== undefined) {
    try { parsed = record(JSON.parse(cursor)); }
    catch { throw new ChatError("History cursor is invalid."); }
    if (typeof parsed.at !== "string" || !Number.isFinite(Date.parse(parsed.at)) || typeof parsed.id !== "string" || !idPattern.test(parsed.id)) throw new ChatError("History cursor is invalid.");
  }
  return rpc("chat_history_list", { p_search: search, p_cursor: parsed, p_limit: historyPageSize(limit, 30) });
}
export function loadConversation(threadId: string, beforeSeq?: number, limit = 40): Promise<HistoryPage> {
  return rpc("chat_history_load", { p_thread_id: historyId(threadId), p_before_seq: beforeSeq === undefined ? null : integer(beforeSeq, "Message cursor"), p_limit: historyPageSize(limit, 40) });
}
export function importConversation(input: { threadId: string; messages: unknown }): Promise<HistoryPage> {
  return rpc("chat_history_import", { p_thread_id: historyId(input.threadId), p_messages: parseHistoryImport(input.messages) });
}
export function deleteConversation(threadId: string): Promise<void> { return rpc("chat_history_delete", { p_thread_id: historyId(threadId) }); }
export function ensureHistoryAction(threadId: string, runId: string): Promise<void> { return rpc("chat_history_ensure_action", { p_thread_id: historyId(threadId), p_run_id: historyId(runId, "Run ID") }); }
export function recordHistoryAction(input: { threadId: string; runId: string; actionId: string; outcome: HistoryActionOutcome }): Promise<void> {
  return rpc("chat_history_record_action", { p_thread_id: historyId(input.threadId), p_run_id: historyId(input.runId, "Run ID"), p_action_id: text(input.actionId, "Action ID", 150), p_outcome: input.outcome });
}
export function refreshConversationHeads(ids: string[]): Promise<HistoryThread[]> {
  if (ids.length > 100) throw new ChatError("Request at most 100 conversation headings.");
  return rpc("chat_history_refresh_heads", { p_thread_ids: ids.map(id => historyId(id)) });
}
