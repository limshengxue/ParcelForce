import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createServer, type Server } from "node:http";
import { VoiceError } from "../src/modules/voice/config";
import { transcribeVoice } from "../src/modules/voice/transcription";
import type { VoiceLanguage } from "../src/modules/voice/types";

const key = "isolated-transcription-fixture-key";
const transcripts = {
  auto: "V1 lewat 20 minit，包裹 MY-204 on 2026-12-05 at 14:30.",
  en: "Parcel MY-204 is on V1, due 2026-12-05 at 14:30.",
  ms: "Bungkusan MY-204 di V1, tiba pada 2026-12-05 jam 14:30.",
  zh: "包裹 MY-204 在 V1，预计 2026-12-05 14:30 到达。",
};
const environment = {
  OPENAI_VOICE_API_KEY: key,
  OPENAI_VOICE_BASE_URL: "",
  OPENAI_VOICE_TRANSCRIPTION_MODEL: "gpt-transcribe",
  OPENAI_VOICE_REALTIME_MODEL: "gpt-realtime-2.1",
  OPENAI_VOICE_SPEECH_MODEL: "gpt-realtime-2.1",
  OPENAI_VOICE_VOICE: "marin",
  OPENAI_VOICE_SESSION_MS: "900000",
  OPENAI_VOICE_IDLE_MS: "120000",
  OPENAI_VOICE_RECORDING_MS: "120000",
  OPENAI_VOICE_MAX_BYTES: "8388608",
  OPENAI_VOICE_PER_BROWSER_LIMIT: "10",
  OPENAI_VOICE_GLOBAL_LIMIT: "60",
  OPENAI_VOICE_MAX_CONCURRENT: "3",
};
const savedEnvironment = new Map<string, string | undefined>();
let provider: Server;
let reply: unknown, rawReply: string | undefined, status = 200;
let uploaded: File | undefined;
let fixtureError: unknown;
function valid(text: unknown = transcripts.auto, seconds: unknown = 2, languages: unknown = [{ code: "en" }, { code: "ms" }, { code: "zh" }]) {
  return { text, languages, usage: { type: "duration", seconds } };
}
function recording(type = "audio/webm;codecs=opus"): File {
  // Opaque bounded fixture bytes exercise transport/validation, not ASR accuracy.
  return new File([new Uint8Array([1, 2, 3, 4])], "untrusted-upload-name", { type });
}
async function rejected(expectedStatus: number): Promise<void> {
  await assert.rejects(transcribeVoice(recording(), "auto"), error => {
    assert.ok(error instanceof VoiceError);
    assert.equal(error.status, expectedStatus);
    assert.ok(!error.message.includes(key));
    return true;
  });
  assert.equal(fixtureError, undefined);
}

before(async () => {
  for (const name of Object.keys(environment)) savedEnvironment.set(name, process.env[name]);
  provider = createServer(async (request, response) => {
    try {
      assert.equal(request.method, "POST");
      assert.equal(request.url, "/v1/audio/transcriptions");
      assert.equal(request.headers.authorization, `Bearer ${key}`);
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const form = await new Response(Buffer.concat(chunks), { headers: { "content-type": request.headers["content-type"]! } }).formData();
      assert.equal(form.get("model"), "gpt-transcribe");
      assert.equal(form.get("response_format"), "json");
      assert.equal(typeof form.get("prompt"), "string");
      for (const field of ["language", "timestamp_granularities[]", "include[]", "temperature"]) assert.equal(form.has(field), false);
      const codes = form.getAll("languages[]");
      let language: VoiceLanguage;
      if (codes.length === 3) { assert.deepEqual(codes, ["en", "ms", "zh"]); language = "auto"; }
      else {
        assert.equal(codes.length, 1);
        assert.ok(codes[0] === "en" || codes[0] === "ms" || codes[0] === "zh");
        language = codes[0];
      }
      const file = form.get("file");
      assert.ok(file instanceof File);
      assert.equal(file.size, 4);
      uploaded = file;
      response.writeHead(status, { "content-type": "application/json" });
      response.end(rawReply ?? JSON.stringify(reply === undefined ? valid(`  ${transcripts[language]}\n`, 2, codes.map(code => ({ code }))) : reply));
    } catch (error) {
      fixtureError = error;
      response.writeHead(500).end("Controlled transcription fixture failure");
    }
  });
  const ready = Promise.withResolvers<void>();
  provider.once("error", ready.reject);
  provider.listen(0, "127.0.0.1", ready.resolve);
  await ready.promise;
  const address = provider.address();
  if (!address || typeof address === "string") throw new Error("Transcription fixture has no listening port.");
  Object.assign(process.env, environment, { OPENAI_VOICE_BASE_URL: `http://127.0.0.1:${address.port}/v1` });
});
beforeEach(() => { reply = undefined; rawReply = undefined; status = 200; uploaded = undefined; fixtureError = undefined; });
after(async () => {
  try {
    if (provider) {
      const closed = Promise.withResolvers<void>();
      provider.close(error => error ? closed.reject(error) : closed.resolve());
      provider.closeAllConnections();
      await closed.promise;
    }
  } finally {
    for (const [name, value] of savedEnvironment) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  }
});

test("auto dictation returns editable multilingual text without translating identifiers, dates, or code-switching", async () => {
  assert.equal(await transcribeVoice(recording(), "auto"), transcripts.auto);
  assert.equal(fixtureError, undefined);
});
for (const language of ["en", "ms", "zh"] as const) {
  test(`manual ${language} dictation returns original-language text with one language hint`, async () => {
    assert.equal(await transcribeVoice(recording(), language), transcripts[language]);
    assert.equal(fixtureError, undefined);
  });
}
test("supported recording formats retain their extension-bearing upload metadata", async () => {
  for (const [type, extension] of [
    ["audio/webm;codecs=opus", "webm"], ["video/webm", "webm"], ["audio/ogg", "ogg"],
    ["audio/wav", "wav"], ["audio/x-wav", "wav"], ["audio/mpeg", "mp3"], ["audio/mp3", "mp3"],
    ["audio/mp4", "m4a"], ["video/mp4", "mp4"], ["audio/flac", "flac"], ["audio/x-flac", "flac"],
  ]) {
    assert.equal(await transcribeVoice(recording(type), "auto"), transcripts.auto);
    assert.equal(uploaded?.name, `recording.${extension}`);
    assert.equal(fixtureError, undefined);
  }
});
test("unsupported recording formats are rejected without uploading audio", async () => {
  await assert.rejects(transcribeVoice(recording("audio/aac"), "auto"), error => error instanceof VoiceError && error.status === 415);
  assert.equal(uploaded, undefined);
});
test("empty speech is rejected even with a detected language", async () => {
  reply = valid(" \n\t "); await rejected(422);
});
test("zero-duration speech is rejected even with a plausible transcript", async () => {
  reply = valid(transcripts.auto, 0); await rejected(422);
});
test("uncertain language detection rejects hallucinated text", async () => {
  reply = valid("Thank you for watching.", 2, []); await rejected(422);
});
test("provider duration beyond the configured recording limit rejects the transcript", async () => {
  reply = valid(transcripts.auto, 120.001); await rejected(413);
});
test("the recording duration boundary remains usable", async () => {
  reply = valid(transcripts.auto, 120);
  assert.equal(await transcribeVoice(recording(), "auto"), transcripts.auto);
});
for (const [name, usage] of [
  ["missing", undefined], ["null", null], ["token-based", { type: "tokens", seconds: 2 }],
  ["missing seconds", { type: "duration" }], ["negative", { type: "duration", seconds: -1 }],
  ["string-valued", { type: "duration", seconds: "2" }], ["null seconds", { type: "duration", seconds: null }],
] as const) {
  test(`${name} duration metadata fails closed`, async () => {
    reply = { ...valid(), usage }; await rejected(502);
  });
}
test("nonfinite provider duration fails closed", async () => {
  rawReply = '{"text":"Hello","languages":[{"code":"en"}],"usage":{"type":"duration","seconds":1e309}}';
  await rejected(502);
});
for (const [name, languages] of [
  ["missing", undefined], ["null", null], ["non-array", { code: "en" }],
  ["missing code", [{}]], ["malformed code", [{ code: "English" }]], ["null entry", [null]],
] as const) {
  test(`${name} detected-language metadata fails closed`, async () => {
    reply = { ...valid(), languages };
    await rejected(502);
  });
}
test("oversized transcripts are not returned as editable text", async () => {
  reply = valid("x".repeat(4001)); await rejected(413);
});
test("the transcript length boundary remains usable", async () => {
  const text = "x".repeat(4000); reply = valid(text);
  assert.equal(await transcribeVoice(recording(), "auto"), text);
});
test("malformed provider JSON fails closed", async () => {
  rawReply = "{not-json"; await rejected(502);
});
test("oversized provider responses fail closed before returning a transcript", async () => {
  rawReply = JSON.stringify({ ...valid(), padding: "x".repeat(256 * 1024) });
  await rejected(502);
});
test("provider HTTP failures do not expose provider response secrets", async () => {
  status = 503; reply = { error: { message: key } }; await rejected(502);
});
test("provider rate limits remain a retryable consumer error without leaking response details", async () => {
  status = 429; reply = { error: { message: key } }; await rejected(429);
});
