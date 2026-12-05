import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { validateRules } from "@/modules/routing/engine/policy";
import { VoiceError } from "./config";
import type { VoiceContext, VoiceLanguage } from "./types";

export function voiceHeaders(cookie?: string): Record<string, string> {
  return { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...(cookie ? { "Set-Cookie": cookie } : {}) };
}
export function voiceOrigin(request: Request): void {
  const target = new URL(request.url), origin = request.headers.get("origin");
  const host = request.headers.get("host"); if (host) target.host = host;
  if ((origin && origin !== target.origin) || request.headers.get("sec-fetch-site") === "cross-site") throw new VoiceError("Submit voice requests from this application only.", 403);
}
export function voiceBrowser(request: Request): { browserId: string; cookie?: string } {
  const value = request.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => part.startsWith("voice_browser="))?.slice("voice_browser=".length);
  if (value && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) return { browserId: value };
  const browserId = randomUUID();
  const secure = new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
  return { browserId, cookie: `voice_browser=${browserId}; HttpOnly; SameSite=Strict; Path=/${secure ? "; Secure" : ""}` };
}
export function voiceFailure(error: unknown, cookie?: string): Response {
  return NextResponse.json({ error: error instanceof VoiceError ? error.message : "Voice is unavailable. Your text messages are still available." }, { status: error instanceof VoiceError ? error.status : 503, headers: voiceHeaders(cookie) });
}
export async function voiceBytes(request: Request, maximum: number): Promise<Uint8Array> {
  voiceOrigin(request);
  if (Number(request.headers.get("content-length")) > maximum) throw new VoiceError("The voice request is too large.", 413);
  if (!request.body) throw new VoiceError("The voice request is empty.");
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > maximum) { await reader.cancel(); throw new VoiceError("The voice request is too large.", 413); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, size);
}
export async function voiceJson(request: Request, maximum = 64 * 1024): Promise<Record<string, unknown>> {
  voiceOrigin(request);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new VoiceError("Send the voice request as JSON.", 415);
  const bytes = await voiceBytes(request, maximum);
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); } catch { throw new VoiceError("Send valid voice JSON."); }
  return voiceObject(value);
}
export function voiceObject(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new VoiceError("Send a valid voice request.");
  return value as Record<string, unknown>;
}
export function voiceText(value: unknown, label: string, maximum = 4000): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum || value.includes("\0")) throw new VoiceError(`${label} is missing or too long.`);
  return value;
}
export function voiceLanguage(value: unknown): VoiceLanguage {
  if (typeof value !== "string" || !["auto", "en", "ms", "zh"].includes(value)) throw new VoiceError("Choose automatic, English, Bahasa Malaysia, or Mandarin voice input.");
  return value as VoiceLanguage;
}
function onlyKeys(value: Record<string, unknown>, keys: string[]): void {
  if (Object.keys(value).some(key => !keys.includes(key))) throw new VoiceError("Browser-supplied voice context, tools, and instructions are not accepted.");
}
export function voiceContext(value: unknown): VoiceContext {
  const context = voiceObject(value);
  if (context.screen === "tower") {
    onlyKeys(context, ["screen", "threadId", "oneOff"]);
    const threadId = voiceText(context.threadId, "Tower conversation", 100);
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(threadId)) throw new VoiceError("The Tower conversation identifier is invalid.");
    if (context.oneOff === undefined) return { screen: "tower", threadId };
    if (!Array.isArray(context.oneOff) || context.oneOff.length > 50 || JSON.stringify(context.oneOff).length > 16_000) throw new VoiceError("The one-off policy context is too large.");
    const checked = validateRules(context.oneOff);
    if (checked.errors.length || checked.rules.length !== context.oneOff.length) throw new VoiceError("The one-off policy context is invalid.");
    return { screen: "tower", threadId, oneOff: checked.rules };
  }
  if (context.screen !== "driver" && context.screen !== "customer") throw new VoiceError("Choose a supported voice conversation.");
  onlyKeys(context, ["screen", "participant", "requestId"]);
  const participant = voiceObject(context.participant); onlyKeys(participant, ["role", "id"]);
  if (participant.role !== context.screen) throw new VoiceError("Voice must stay with the selected participant.");
  const id = voiceText(participant.id, "Participant", 150);
  if (context.requestId !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(voiceText(context.requestId, "Request", 36))) throw new VoiceError("The recovery request identifier is invalid.");
  return { screen: context.screen, participant: { role: context.screen, id }, ...(context.requestId === undefined ? {} : { requestId: context.requestId as string }) };
}
