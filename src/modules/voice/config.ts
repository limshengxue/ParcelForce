import type { VoiceLimits } from "./types";
import { llmConfig } from "@/modules/routing/engine/explain";

/** Server-only configuration. Never import this module from a client component. */
export class VoiceError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}
function limit(name: string, fallback: number, maximum: number): number {
  const raw = process.env[`OPENAI_VOICE_${name}`];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new VoiceError(`Voice configuration ${name} is invalid.`, 503);
  return value;
}
export function voiceConfig() {
  const baseUrl = (process.env.OPENAI_VOICE_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  let url: URL;
  try { url = new URL(baseUrl); } catch { throw new VoiceError("Voice provider URL is invalid.", 503); }
  const official = url.origin === "https://api.openai.com" && url.pathname === "/v1";
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) && ["http:", "https:"].includes(url.protocol);
  if ((!official && !loopback) || url.username || url.password || url.search || url.hash) throw new VoiceError("Voice must use OpenAI, or a loopback test provider.", 503);
  // Recorded and committed live turns use the current high-accuracy recognizer.
  // Its duration usage and detected languages keep dictation validation server-owned.
  const transcriptionModel = process.env.OPENAI_VOICE_TRANSCRIPTION_MODEL || "gpt-transcribe";
  if (transcriptionModel !== "gpt-transcribe") throw new VoiceError("Recorded dictation requires gpt-transcribe for duration and speech validation.", 503);
  const voice = process.env.OPENAI_VOICE_VOICE || "marin";
  if (!["alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse", "marin", "cedar"].includes(voice)) throw new VoiceError("The configured voice must support both realtime and speech playback.", 503);
  const text = llmConfig();
  const sharedOpenAIKey = text.baseUrl === "https://api.openai.com/v1" ? process.env.LLM_API_KEY?.trim() : "";
  return {
    apiKey: process.env.OPENAI_VOICE_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim() || sharedOpenAIKey || "", baseUrl,
    realtimeModel: process.env.OPENAI_VOICE_REALTIME_MODEL || "gpt-realtime-2.1",
    transcriptionModel,
    speechModel: process.env.OPENAI_VOICE_SPEECH_MODEL || "gpt-realtime-2.1", voice,
    ...voiceLimits(),
    maxBytes: limit("MAX_BYTES", 8 * 1024 * 1024, 24 * 1024 * 1024),
    perBrowserLimit: limit("PER_BROWSER_LIMIT", 10, 600),
    globalLimit: limit("GLOBAL_LIMIT", 60, 3600),
    maxConcurrent: limit("MAX_CONCURRENT", 3, 100),
  };
}
export function voiceLimits(): VoiceLimits {
  return {
    sessionMs: limit("SESSION_MS", 15 * 60_000, 15 * 60_000),
    idleMs: limit("IDLE_MS", 2 * 60_000, 15 * 60_000),
    recordingMs: limit("RECORDING_MS", 2 * 60_000, 2 * 60_000),
  };
}
export function requireVoice() {
  const config = voiceConfig();
  if (!config.apiKey) throw new VoiceError("OpenAI voice is not configured. You can still type messages.", 503);
  return config;
}
