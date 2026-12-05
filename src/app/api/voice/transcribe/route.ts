import { NextResponse } from "next/server";
import { requireVoice, VoiceError } from "@/modules/voice/config";
import { voiceBrowser, voiceBytes, voiceFailure, voiceHeaders, voiceLanguage, voiceOrigin } from "@/modules/voice/http";
import { audioFormats, transcribeVoice } from "@/modules/voice/transcription";
import { admitVoice } from "@/modules/voice/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request): Promise<Response> {
  const { browserId, cookie } = voiceBrowser(request);
  try {
    voiceOrigin(request);
    const config = requireVoice(), contentType = request.headers.get("content-type") || "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data;")) throw new VoiceError("Send an audio recording as multipart form data.", 415);
    const bytes = await voiceBytes(request, config.maxBytes + 64 * 1024);
    let form: FormData;
    try { form = await new Response(bytes as BodyInit, { headers: { "Content-Type": contentType } }).formData(); }
    catch { throw new VoiceError("The audio upload is invalid."); }
    let invalidField = false;
    form.forEach((_value, key) => { if (key !== "audio" && key !== "language") invalidField = true; });
    if (invalidField || form.getAll("audio").length !== 1 || form.getAll("language").length !== 1) throw new VoiceError("Send one recording and one language selection.");
    const audio = form.get("audio"), language = voiceLanguage(form.get("language"));
    if (!(audio instanceof File) || !audio.size) throw new VoiceError("The recording is empty. Nothing was submitted.", 422);
    if (audio.size > config.maxBytes) throw new VoiceError("The recording upload is too large. Record a shorter message.", 413);
    if (!audioFormats[audio.type.split(";")[0].toLowerCase()]) throw new VoiceError("This audio recording format is unsupported.", 415);
    if (request.signal.aborted) throw new VoiceError("The recording was canceled. Nothing was submitted.", 409);
    await admitVoice(browserId);
    const text = await transcribeVoice(audio, language);
    return NextResponse.json({ text }, { headers: voiceHeaders(cookie) });
  } catch (error) { return voiceFailure(error, cookie); }
}
