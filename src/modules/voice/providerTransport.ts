import { requireVoice, VoiceError } from "./config";

export async function providerRequest(path: string, init: RequestInit, timeoutMs = 45_000): Promise<Response> {
  const config = requireVoice();
  try {
    const response = await fetch(`${config.baseUrl}${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${config.apiKey}` }, signal: AbortSignal.timeout(timeoutMs), redirect: "error", cache: "no-store" });
    if (!response.ok) {
      await response.body?.cancel();
      throw new VoiceError(response.status === 429 ? "OpenAI voice is busy. Try again later or use text." : "OpenAI voice could not complete this request. You can still use text.", response.status === 429 ? 429 : 502);
    }
    return response;
  } catch (error) {
    if (error instanceof VoiceError) throw error;
    throw new VoiceError("OpenAI voice could not be reached. Reconnect explicitly or use text.", 502);
  }
}

export async function boundedResponse(response: Response, maximum: number): Promise<Uint8Array> {
  if (!response.body) throw new VoiceError("OpenAI voice returned an empty response.", 502);
  if (Number(response.headers.get("content-length")) > maximum) { await response.body.cancel(); throw new VoiceError("OpenAI voice returned an oversized response.", 502); }
  const reader = response.body.getReader(), chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > maximum) { await reader.cancel(); throw new VoiceError("OpenAI voice returned an oversized response.", 502); }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof VoiceError) throw error;
    throw new VoiceError("OpenAI voice stopped before its response completed. You can still use text.", 502);
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks, size);
}
