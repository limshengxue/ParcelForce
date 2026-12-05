import type { ChatMessage } from "./chatTypes";
import type { HistoryList, HistoryPage, HistoryRecovery, HistoryThread } from "./historyTypes";
import { archiveMessage, restoreMessages } from "./historyArchive";
import { isHistoryPage, isHistoryThread } from "./historyValidation";
export { restoreMessages };

export class HistoryClientError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}
async function request(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(path, { cache: "no-store", ...init });
  const reader = response.body?.getReader();
  if (!reader) throw new HistoryClientError("Chat history returned an empty response.", response.status);
  let body = "", bytes = 0;
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    for (;;) {
      const part = await reader.read(); if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > 4 * 1024 * 1024) throw new HistoryClientError("This history page is too large. Load a smaller page.", 413);
      body += decoder.decode(part.value, { stream: true });
    }
    body += decoder.decode();
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  let value: unknown;
  try { value = JSON.parse(body); } catch { throw new HistoryClientError("Chat history is unavailable. Your local draft has been kept.", response.status || 503); }
  if (!response.ok) throw new HistoryClientError(value && typeof value === "object" && "error" in value && typeof value.error === "string" ? value.error : "Chat history could not be saved or loaded.", response.status);
  return value;
}
function page(value: unknown): HistoryPage {
  if (!isHistoryPage(value)) throw new HistoryClientError("Saved chat has an incompatible format. It has not been replaced locally.", 502);
  return value;
}
export async function listConversations(search = "", cursor?: string, signal?: AbortSignal): Promise<HistoryList> {
  const query = new URLSearchParams({ q: search, limit: "20" }); if (cursor) query.set("cursor", cursor);
  const value = await request(`/api/agents/history?${query}`, { signal });
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1 || !("threads" in value) || !Array.isArray(value.threads) || value.threads.length > 100 || !value.threads.every(isHistoryThread) || !("nextCursor" in value) || !(value.nextCursor === null || typeof value.nextCursor === "string")) throw new HistoryClientError("Chat history returned an incompatible list.", 502);
  return value as HistoryList;
}
export async function loadConversation(threadId: string, beforeSeq?: number, signal?: AbortSignal): Promise<HistoryPage> {
  const query = new URLSearchParams({ limit: "24" }); if (beforeSeq !== undefined) query.set("before", String(beforeSeq));
  return page(await request(`/api/agents/history/${encodeURIComponent(threadId)}?${query}`, { signal }));
}
export async function removeConversation(threadId: string): Promise<void> {
  const value = await request("/api/agents/history", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ threadId }) });
  if (!value || typeof value !== "object" || !("persisted" in value) || value.persisted !== true) throw new HistoryClientError("Chat deletion was not confirmed.", 502);
}
export async function importConversation(threadId: string, messages: ChatMessage[]): Promise<HistoryPage> {
  return page(await request("/api/agents/history", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ threadId, messages: messages.map((message, i) => archiveMessage(message, i + 1)) }) }));
}
export async function interruptConversation(threadId: string, runId: string, participant: string): Promise<HistoryThread> {
  const value = await request(`/api/agents/history/${encodeURIComponent(threadId)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ runId, participantId: participant }) });
  if (!value || typeof value !== "object" || !("thread" in value) || !isHistoryThread(value.thread)) throw new HistoryClientError("The interrupted chat could not be confirmed.", 502);
  return value.thread;
}
export async function retryConversationSave(recovery: HistoryRecovery): Promise<HistoryPage> {
  return page(await request("/api/agents/history/recover", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(recovery) }));
}
export async function refreshConversationHeads(ids: string[], signal?: AbortSignal): Promise<HistoryThread[]> {
  if (!ids.length) return [];
  const value = await request(`/api/agents/history/updates?${new URLSearchParams({ ids: ids.join(",") })}`, { signal });
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1 || !("threads" in value) || !Array.isArray(value.threads) || value.threads.length > 100 || !value.threads.every(isHistoryThread)) throw new HistoryClientError("Chat heading updates were invalid.", 502);
  return value.threads;
}
let participantChannel: BroadcastChannel | undefined;
const tabNonce = typeof crypto !== "undefined" ? crypto.randomUUID() : "";
let tabParticipant: string | undefined;
export function participantId(): string {
  const key = "tower.participant";
  if (!tabParticipant) {
    try {
      const retained = sessionStorage.getItem(key);
      tabParticipant = retained && /^[A-Za-z0-9_-]{8,100}$/.test(retained) ? retained : crypto.randomUUID();
      sessionStorage.setItem(key, tabParticipant);
    } catch { tabParticipant = crypto.randomUUID(); }
  }
  if (!participantChannel && typeof window !== "undefined" && "BroadcastChannel" in window) {
    participantChannel = new BroadcastChannel("tower.participants");
    participantChannel.onmessage = ({ data }) => {
      if (!data || data.id !== tabParticipant || data.nonce === tabNonce) return;
      if (data.type === "hello") participantChannel?.postMessage({ type: "occupied", id: tabParticipant, nonce: tabNonce, target: data.nonce });
      else if (data.type === "occupied" && data.target === tabNonce) {
        tabParticipant = crypto.randomUUID();
        try { sessionStorage.setItem(key, tabParticipant); } catch { /* The in-memory tab identity remains distinct. */ }
      }
    };
    participantChannel.postMessage({ type: "hello", id: tabParticipant, nonce: tabNonce });
    window.addEventListener("pagehide", () => { participantChannel?.close(); participantChannel = undefined; }, { once: true });
  }
  return tabParticipant;
}
