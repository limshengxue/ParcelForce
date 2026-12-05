import { NextResponse } from "next/server";
import { voiceBrowser, voiceHeaders, voiceJson } from "@/modules/voice/http";
import { VoiceError, readVoiceTurn } from "@/modules/voice/store";
import { parseVoiceTurn, runVoiceTurn } from "@/modules/voice/turnServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function POST(request: Request) {
  const browser = voiceBrowser(request);
  const headers = voiceHeaders(browser.cookie);
  try {
    const value = await voiceJson(request, 24000);
    const result = await runVoiceTurn(browser.browserId, parseVoiceTurn(value));
    return NextResponse.json(result, { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof VoiceError ? error.message : "The voice turn could not be completed. Check saved history before retrying." }, { status: error instanceof VoiceError ? error.status : 503, headers });
  }
}

/** Receipt-only recovery never admits, repeats, or confirms a request. */
export async function GET(request: Request) {
  const browser = voiceBrowser(request);
  const headers = voiceHeaders(browser.cookie);
  try {
    const query = new URL(request.url).searchParams;
    const input = parseVoiceTurn({ sessionId: query.get("sessionId"), itemId: query.get("itemId"), text: "receipt" });
    const result = await readVoiceTurn(input.sessionId, browser.browserId, input.itemId);
    return result ? NextResponse.json({ ...result, replay: true }, { headers })
      : NextResponse.json({ error: "No completed voice receipt is available yet. Check again or inspect saved history; do not submit a second request." }, { status: 202, headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof VoiceError ? error.message : "The saved voice outcome could not be checked." }, { status: error instanceof VoiceError ? error.status : 503, headers });
  }
}
