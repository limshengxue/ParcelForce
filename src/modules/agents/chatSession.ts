import type { ChatMessage, Clarification } from "./chatTypes";
import { isChatResult, isClarification, MAX_MESSAGE } from "./chatClient";
import type { HistoryRecovery } from "./historyTypes";
import { isArchivedAction, isHistoryRecovery } from "./historyValidation";
import { isMessageParts, parseMessageParts, type MessagePart } from "./mentions";

export const CHAT_STORAGE_KEY = "tower.chat.v2";
const LEGACY_STORAGE_KEY = "tower.chat.v1";
const MAX_HISTORY = 24;
const MAX_STORAGE = 384 * 1024;
export interface ChatSession {
  version: 2;
  threadId: string;
  messages: ChatMessage[];
  draft: string;
  draftParts?: MessagePart[];
  clarification?: Clarification;
  invalidatedActions: string[];
  revision: number;
  persisted: boolean;
  unsaved?: boolean;
  recovery?: HistoryRecovery;
}
type SessionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function newChatSession(): ChatSession {
  return { version: 2, threadId: crypto.randomUUID(), messages: [], draft: "", invalidatedActions: [], revision: 0, persisted: false };
}

/** Editing/superseding an instruction permanently retires its old approvals. */
export function invalidateChatActions(session: ChatSession): ChatSession {
  const invalidated = new Set(session.invalidatedActions);
  const messages = session.messages.map((message) => {
    if (!message.result || !message.result.actions.some((action) => action.status !== "done" && !invalidated.has(action.id))) return message;
    return { ...message, result: { ...message.result, actions: message.result.actions.map((action) => {
      if (action.status === "done") return action;
      invalidated.add(action.id);
      return { ...action, status: "stale" as const };
    }) } };
  });
  if (invalidated.size === session.invalidatedActions.length) return session;
  return { ...session, messages, invalidatedActions: [...invalidated].slice(-192) };
}

export function boundChatSession(session: ChatSession): ChatSession {
  if (session.draft.length > MAX_MESSAGE) throw new Error(`Your draft exceeds ${MAX_MESSAGE} characters. Shorten it before saving; it has not been truncated.`);
  if (session.draftParts !== undefined) parseMessageParts(session.draftParts, session.draft);
  const messages = session.messages.slice(-MAX_HISTORY);
  const actionIds = new Set(messages.flatMap((m) => m.result?.actions.map((a) => a.id) ?? []));
  const bounded = { ...session, messages, invalidatedActions: session.invalidatedActions.filter((id) => actionIds.has(id)) };
  // Preserve the newest exchange and clarification; discard oldest exchanges before exceeding storage.
  while (bounded.messages.length > 2 && JSON.stringify(bounded).length > MAX_STORAGE) bounded.messages = bounded.messages.slice(2);
  if (JSON.stringify(bounded).length > MAX_STORAGE) throw new Error("This chat is too large to retain locally. Save it before starting a new chat.");
  return bounded;
}

export function saveChatSession(storage: SessionStorage, session: ChatSession): void {
  storage.setItem(CHAT_STORAGE_KEY, JSON.stringify(boundChatSession(session)));
}

export function loadChatSession(storage: SessionStorage): ChatSession {
  const raw = storage.getItem(CHAT_STORAGE_KEY) ?? storage.getItem(LEGACY_STORAGE_KEY);
  if (!raw) return newChatSession();
  if (raw.length > MAX_STORAGE) throw new Error("Saved chat exceeds the safe local size limit. Start a new chat to recover.");
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("Saved chat could not be read. Start a new chat to recover."); }
  if (!value || typeof value !== "object") throw new Error("Saved chat is invalid. Start a new chat to recover.");
  const session = value as ChatSession;
  const legacy = "version" in value && value.version === 1;
  if ((!legacy && session.version !== 2) || typeof session.threadId !== "string" || session.threadId.length > 200 || typeof session.draft !== "string" || session.draft.length > MAX_MESSAGE || !Array.isArray(session.messages) || session.messages.length > MAX_HISTORY || !Array.isArray(session.invalidatedActions) || session.invalidatedActions.length > 192 || !session.invalidatedActions.every((id) => typeof id === "string" && id.length <= 200) || (session.clarification !== undefined && !isClarification(session.clarification))) throw new Error("Saved chat is incompatible. Start a new chat to recover.");
  if ((session.revision !== undefined && (!Number.isSafeInteger(session.revision) || session.revision < 0)) || (session.persisted !== undefined && typeof session.persisted !== "boolean") || (session.unsaved !== undefined && typeof session.unsaved !== "boolean") || (session.recovery !== undefined && !isHistoryRecovery(session.recovery))) throw new Error("Saved chat recovery metadata is invalid.");
  if (session.draftParts !== undefined && !isMessageParts(session.draftParts, session.draft)) throw new Error("Saved draft tags are invalid. Keep this tab open to recover the draft.");
  const messages = session.messages.map((message) => {
    if (!message || typeof message !== "object" || typeof message.id !== "string" || message.id.length > 200 || !["user", "assistant"].includes(message.role) || typeof message.content !== "string" || message.content.length > 24000 || (message.status !== undefined && !["running", "complete", "failed", "interrupted"].includes(message.status)) || (message.progress !== undefined && (!Array.isArray(message.progress) || message.progress.length > 64 || !message.progress.every((p) => typeof p === "string" && p.length <= 1000))) || (!legacy && message.result !== undefined && !isChatResult(message.result)) || (message.historicalActions !== undefined && (!Array.isArray(message.historicalActions) || !message.historicalActions.every(isArchivedAction)))) throw new Error("Saved chat contains an invalid message. Start a new chat to recover.");
    if (message.parts !== undefined && (message.role !== "user" || !isMessageParts(message.parts, message.content))) throw new Error("Saved message tags are invalid. Keep this tab open to recover the conversation.");
    if (legacy) return { ...message, result: undefined, status: message.status === "running" ? "interrupted" as const : message.status, progress: message.role === "assistant" ? [...(message.progress ?? []).slice(-63), "Conversation retained after the result format changed. Request fresh verified results before approving an action."] : message.progress };
    return {
      ...message,
      status: message.status === "running" ? "interrupted" as const : message.status,
      result: message.result ? { ...message.result, actions: message.result.actions.map((action) => ({ ...action, status: action.status === "done" ? "done" as const : "stale" as const })) } : undefined,
    };
  });
  const restored: ChatSession = { ...session, version: 2, revision: session.revision ?? 0, persisted: session.persisted ?? false, messages, invalidatedActions: legacy ? [] : session.invalidatedActions };
  if (legacy) {
    // Migrate conversation text, draft and clarification; old result cards and approvals are obsolete.
    saveChatSession(storage, restored);
    storage.removeItem(LEGACY_STORAGE_KEY);
  }
  return restored;
}
