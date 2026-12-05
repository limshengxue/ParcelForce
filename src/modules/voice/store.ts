import { createHash } from "node:crypto";
import { serverDb } from "@/lib/supabase/server";
import { VoiceError, voiceConfig } from "./config";
import type { VoiceContext, VoiceLanguage, VoicePending, VoiceSession, VoiceTurnResult } from "./types";
export { VoiceError } from "./config";

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const db = serverDb();
  if (!db) throw new VoiceError("Shared voice persistence is unavailable. You can still type messages.", 503);
  const { data, error } = await db.rpc(name, args);
  if (error) {
    const statuses: Record<string, number> = { PT400: 400, PT403: 403, PT404: 404, PT409: 409, PT410: 410, PT413: 413, PT429: 429, "22023": 400, "22P02": 400, "23505": 409 };
    const status = statuses[error.code];
    if (status) throw new VoiceError(error.message, status);
    throw new VoiceError("Shared voice persistence could not be confirmed. Check the saved outcome before retrying.", 503);
  }
  return data as T;
}
export async function admitVoice(browserId: string, live?: { id: string; context: VoiceContext; language: VoiceLanguage }): Promise<void> {
  const config = voiceConfig();
  await rpc("voice_admit", { p_browser: browserId, p_live: live ?? null, p_session_ms: config.sessionMs, p_browser_limit: config.perBrowserLimit, p_global_limit: config.globalLimit, p_concurrent: config.maxConcurrent });
}
export function getVoiceSession(id: string, browserId: string): Promise<VoiceSession> {
  return rpc("voice_session", { p_action: "get", p_id: id, p_browser: browserId });
}
export async function updateVoiceSession(id: string, browserId: string, patch: { providerCallId?: string; pending?: VoicePending | null }): Promise<void> {
  await rpc("voice_session", { p_action: "update", p_id: id, p_browser: browserId, p_patch: patch });
}
/** Idempotent release also permits cleanup of an expired provider call. */
export function closeVoiceSession(id: string, browserId: string): Promise<VoiceSession> {
  return rpc("voice_session", { p_action: "end", p_id: id, p_browser: browserId });
}
export async function endVoiceSession(id: string, browserId: string): Promise<void> { await closeVoiceSession(id, browserId); }
export function beginVoiceTurn(sessionId: string, browserId: string, itemId: string, text: string): Promise<{ replay?: VoiceTurnResult }> {
  return rpc("voice_turn", { p_action: "begin", p_session: sessionId, p_browser: browserId, p_item: itemId, p_hash: createHash("sha256").update(text).digest("hex") });
}
export async function finishVoiceTurn(sessionId: string, browserId: string, itemId: string, result: VoiceTurnResult): Promise<void> {
  await rpc("voice_turn", { p_action: "finish", p_session: sessionId, p_browser: browserId, p_item: itemId, p_result: result });
}
/** Use only before an operation could have committed; uncertain outcomes need a receipt. */
export async function abortVoiceTurn(sessionId: string, browserId: string, itemId: string): Promise<void> {
  await rpc("voice_turn", { p_action: "abort", p_session: sessionId, p_browser: browserId, p_item: itemId });
}
export function readVoiceTurn(sessionId: string, browserId: string, itemId: string): Promise<VoiceTurnResult | null> {
  return rpc("voice_turn", { p_action: "read", p_session: sessionId, p_browser: browserId, p_item: itemId });
}
