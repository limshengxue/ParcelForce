import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { serverDb } from "@/lib/supabase/server";
import { requireVoice, VoiceError, voiceLimits } from "@/modules/voice/config";
import { voiceBrowser, voiceContext, voiceFailure, voiceHeaders, voiceJson, voiceOrigin, voiceText } from "@/modules/voice/http";
import { createVoiceCall, hangupVoiceCall } from "@/modules/voice/provider";
import { admitVoice, closeVoiceSession, endVoiceSession, getVoiceSession, updateVoiceSession } from "@/modules/voice/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request): Promise<Response> {
  const { cookie } = voiceBrowser(request);
  try {
    voiceOrigin(request);
    const limits = voiceLimits();
    try {
      requireVoice();
      if (!serverDb()) throw new VoiceError("Shared voice persistence is not configured. You can still type messages.", 503);
      return NextResponse.json({ available: true, limits }, { headers: voiceHeaders(cookie) });
    } catch (error) {
      return NextResponse.json({ available: false, limits, error: error instanceof VoiceError ? error.message : "Voice is not configured. You can still type messages." }, { headers: voiceHeaders(cookie) });
    }
  } catch (error) { return voiceFailure(error, cookie); }
}
export async function POST(request: Request): Promise<Response> {
  const { browserId, cookie } = voiceBrowser(request);
  let id: string | undefined, callId: string | undefined;
  try {
    const body = await voiceJson(request, 128 * 1024);
    if (Object.keys(body).some(key => !["sdp", "context", "language"].includes(key))) throw new VoiceError("Only a voice connection offer, conversation context, and language are accepted.");
    if (body.language !== undefined && body.language !== "en") throw new VoiceError("Live voice supports English only. Use dictation for multilingual input.");
    const context = voiceContext(body.context), language = "en" as const;
    const sdp = voiceText(body.sdp, "Voice connection offer", 64 * 1024);
    if (!sdp.startsWith("v=0") || !sdp.includes("m=audio")) throw new VoiceError("Send a valid WebRTC audio offer.");
    requireVoice();
    if (request.signal.aborted) throw new VoiceError("Voice start was canceled. Start again explicitly.", 409);
    const candidate = randomUUID();
    await admitVoice(browserId, { id: candidate, context, language }); id = candidate;
    if (request.signal.aborted) throw new VoiceError("Voice start was canceled. Start again explicitly.", 409);
    const call = await createVoiceCall(sdp); callId = call.callId;
    if (request.signal.aborted) throw new VoiceError("Voice start was canceled. Start again explicitly.", 409);
    await updateVoiceSession(id, browserId, { providerCallId: callId });
    const session = await getVoiceSession(id, browserId);
    if (request.signal.aborted) throw new VoiceError("Voice start was canceled. Start again explicitly.", 409);
    return NextResponse.json({ id, sdp: call.sdp, expiresAt: session.expiresAt, limits: voiceLimits() }, { headers: voiceHeaders(cookie) });
  } catch (error) {
    let failure = error;
    try { if (callId) await hangupVoiceCall(callId); } catch (cleanupError) { failure = cleanupError; }
    try { if (id) await endVoiceSession(id, browserId); } catch (cleanupError) { failure = cleanupError; }
    return voiceFailure(failure, cookie);
  }
}
export async function DELETE(request: Request): Promise<Response> {
  const { browserId, cookie } = voiceBrowser(request);
  try {
    const body = await voiceJson(request, 2048), id = voiceText(body.id, "Voice session", 100);
    const session = await closeVoiceSession(id, browserId);
    if (session.providerCallId) await hangupVoiceCall(session.providerCallId);
    return NextResponse.json({ ended: true }, { headers: voiceHeaders(cookie) });
  } catch (error) { return voiceFailure(error, cookie); }
}
