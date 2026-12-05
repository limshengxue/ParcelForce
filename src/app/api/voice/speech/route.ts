import { requireVoice, VoiceError } from "@/modules/voice/config";
import { voiceBrowser, voiceFailure, voiceHeaders, voiceJson, voiceLanguage, voiceText } from "@/modules/voice/http";
import { synthesizeVoice } from "@/modules/voice/realtimeSpeech";
import { admitVoice } from "@/modules/voice/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request): Promise<Response> {
  const { browserId, cookie } = voiceBrowser(request);
  try {
    const body = await voiceJson(request, 24 * 1024);
    if (Object.keys(body).some(key => !["text", "language"].includes(key))) throw new VoiceError("Only playback text and language are accepted.");
    const text = voiceText(body.text, "Playback text", 4000), language = voiceLanguage(body.language);
    requireVoice();
    if (request.signal.aborted) throw new VoiceError("Playback was canceled.", 409);
    await admitVoice(browserId);
    const audio = await synthesizeVoice(text, language);
    return new Response(audio as BodyInit, { headers: { ...voiceHeaders(cookie), "Content-Type": "audio/wav", "Content-Length": String(audio.byteLength) } });
  } catch (error) { return voiceFailure(error, cookie); }
}
