import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createServer, type Server } from "node:http";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { Client } from "pg";
import { WebSocketServer } from "ws";
import { connectTestDatabase, prepareTestDatabase, resetTestFleet, startFixtureGateway, testEnvironment, testRestUrl, type FixtureGateway } from "./support/demo-stack";
import * as session from "../src/app/api/voice/session/route";
import * as transcribe from "../src/app/api/voice/transcribe/route";
import * as speech from "../src/app/api/voice/speech/route";

type Mode = "normal" | "failure" | "silent" | "unclear" | "long" | "no-duration" | "bad-sdp" | "hangup-failure";
let client: Client, gateway: FixtureGateway, provider: Server, speechProvider: WebSocketServer;
let mode: Mode = "normal", providerUrl = "", paidCalls = 0, hungUp: string[] = [];
let onStart: (() => void) | undefined;
let liveConfiguration: { instructions: string; audio: { input: { transcription: { languages: string[]; prompt: string } } } } | undefined;
let transcriptionLanguages: string[] = [];
const sdp = "v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
const context = { screen: "driver", participant: { role: "driver", id: "V1" } };
const key = "isolated-openai-voice-test-key";

before(async () => {
  Object.assign(process.env, testEnvironment);
  client = await connectTestDatabase(); await prepareTestDatabase(client);
  gateway = await startFixtureGateway();
  provider = createServer(async (request, response) => {
    try {
      assert.equal(request.headers.authorization, `Bearer ${key}`);
      const path = request.url || "";
      if (path.endsWith("/hangup")) {
        if (mode === "hangup-failure") { response.writeHead(503).end(); return; }
        hungUp.push(path.split("/").at(-2)!); response.writeHead(200).end(); return;
      }
      paidCalls++;
      const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks);
      if (mode === "failure") { response.writeHead(503).end(JSON.stringify({ error: key })); return; }
      if (path === "/v1/realtime/calls") {
        const parsed = await new Response(body, { headers: { "content-type": request.headers["content-type"]! } }).formData();
        assert.equal(typeof parsed.get("sdp"), "string");
        liveConfiguration = JSON.parse(String(parsed.get("session")));
        const callId = `rtc_${randomUUID()}`;
        onStart?.();
        response.writeHead(201, { "content-type": "application/sdp", location: `${providerUrl}/v1/realtime/calls/${callId}` });
        response.end(mode === "bad-sdp" ? "invalid SDP" : sdp); return;
      }
      if (path === "/v1/audio/transcriptions") {
        const form = await new Response(body, { headers: { "content-type": request.headers["content-type"]! } }).formData();
        // Controlled current-model metadata is not real speech-recognition acceptance.
        assert.equal(form.get("response_format"), "json");
        transcriptionLanguages = form.getAll("languages[]").map(String);
        const text = mode === "silent" ? "" : transcriptionLanguages[0] === "ms" ? "V1 lewat dua puluh minit." : transcriptionLanguages[0] === "zh" ? "V1 延误二十分钟。" : "V1 is delayed by 20 minutes.";
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ text, languages: mode === "unclear" || mode === "silent" ? [] : [{ code: transcriptionLanguages[0] }], ...(mode === "no-duration" ? {} : { usage: { type: "duration", seconds: mode === "long" ? 121 : 2 } }) })); return;
      }
      response.writeHead(404).end();
    } catch { response.writeHead(500).end("Controlled voice fixture failure"); }
  });
  speechProvider = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  provider.on("upgrade", (request, socket, head) => {
    if (request.headers.authorization !== `Bearer ${key}` || new URL(request.url || "", "http://localhost").pathname !== "/v1/realtime") {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); return;
    }
    paidCalls++;
    if (mode === "failure") { socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n"); return; }
    speechProvider.handleUpgrade(request, socket, head, ws => {
      const sessionId = `sess_${randomUUID()}`;
      const model = new URL(request.url!, "http://localhost").searchParams.get("model");
      ws.send(JSON.stringify({ type: "session.created", session: { id: sessionId, type: "realtime", model } }));
      ws.on("message", bytes => {
        const event = JSON.parse(bytes.toString());
        if (event.type === "session.update") {
          ws.send(JSON.stringify({ type: "session.updated", session: { ...event.session, id: sessionId, model } }));
        } else if (event.type === "response.create") {
          const text = JSON.parse(event.response.instructions.split("\n").at(-1)).saved_text, responseId = `resp_${randomUUID()}`, itemId = `item_${randomUUID()}`;
          const common = { response_id: responseId, item_id: itemId, output_index: 0, content_index: 0 };
          ws.send(JSON.stringify({ type: "response.created", response: { id: responseId, status: "in_progress", output: [] } }));
          ws.send(JSON.stringify({ type: "response.output_audio.delta", ...common, delta: Buffer.from([1, 0, 2, 0]).toString("base64") }));
          ws.send(JSON.stringify({ type: "response.output_audio.done", ...common }));
          ws.send(JSON.stringify({ type: "response.output_audio_transcript.delta", ...common, delta: text }));
          ws.send(JSON.stringify({ type: "response.output_audio_transcript.done", ...common, transcript: text }));
          ws.send(JSON.stringify({ type: "response.done", response: { id: responseId, status: "completed", output: [{ id: itemId, type: "message", role: "assistant", status: "completed", content: [{ type: "output_audio", transcript: text }] }] } }));
        }
      });
    });
  });
  const ready = Promise.withResolvers<void>();
  provider.once("error", ready.reject); provider.listen(0, "127.0.0.1", ready.resolve);
  await ready.promise;
  providerUrl = `http://127.0.0.1:${(provider.address() as AddressInfo).port}`;
  process.env.OPENAI_VOICE_BASE_URL = `${providerUrl}/v1`;
});
beforeEach(async () => {
  gateway.setDatabaseAvailable(true); mode = "normal"; paidCalls = 0; hungUp = []; onStart = undefined;
  liveConfiguration = undefined; transcriptionLanguages = [];
  Object.assign(process.env, { OPENAI_VOICE_API_KEY: key, OPENAI_VOICE_SESSION_MS: "900000", OPENAI_VOICE_IDLE_MS: "120000", OPENAI_VOICE_RECORDING_MS: "120000", OPENAI_VOICE_MAX_BYTES: String(8 * 1024 * 1024), OPENAI_VOICE_PER_BROWSER_LIMIT: "10", OPENAI_VOICE_GLOBAL_LIMIT: "60", OPENAI_VOICE_MAX_CONCURRENT: "3", OPENAI_VOICE_TRANSCRIPTION_MODEL: "gpt-transcribe", OPENAI_VOICE_SPEECH_MODEL: "gpt-realtime-2.1", OPENAI_VOICE_VOICE: "marin" });
  process.env.OPENAI_API_KEY = "";
  await client.query("truncate voice_requests,voice_sessions cascade"); await resetTestFleet(client);
});
after(async () => {
  if (speechProvider) {
    for (const socket of speechProvider.clients) socket.terminate();
    const closed = Promise.withResolvers<void>();
    speechProvider.close(error => error ? closed.reject(error) : closed.resolve());
    await closed.promise;
  }
  for (const server of [provider, gateway?.server]) if (server) {
    const closed = Promise.withResolvers<void>();
    server.close(error => error ? closed.reject(error) : closed.resolve());
    await closed.promise;
  }
  if (client) await client.end();
});
function browser(): string { return `voice_browser=${randomUUID()}`; }
function json(path: string, body: unknown, cookie = browser(), method = "POST", signal?: AbortSignal): Request {
  return new Request(`http://localhost/api/voice/${path}`, { method, headers: { origin: "http://localhost", "content-type": "application/json", cookie }, body: JSON.stringify(body), signal });
}
function start(cookie = browser(), override: Record<string, unknown> = {}, signal?: AbortSignal): Promise<Response> {
  return session.POST(json("session", { sdp, context, language: "en", ...override }, cookie, "POST", signal));
}
function playback(cookie = browser(), text = "Your request is pending dispatcher review."): Promise<Response> {
  return speech.POST(json("speech", { text, language: "en" }, cookie));
}
function recording(cookie = browser(), options: { language?: string; type?: string; size?: number } = {}): Promise<Response> {
  const form = new FormData(); form.set("audio", new Blob([new Uint8Array(options.size ?? 16)], { type: options.type ?? "audio/webm" }), "recording.webm"); form.set("language", options.language ?? "auto");
  return transcribe.POST(new Request("http://localhost/api/voice/transcribe", { method: "POST", headers: { origin: "http://localhost", cookie }, body: form }));
}
async function expectStatus(response: Response, status: number): Promise<void> {
  assert.equal(response.status, status, response.status === status ? "" : await response.clone().text());
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await response.clone().text(), new RegExp(key));
}

test("configuration is free, issues a private browser cookie, and unavailable voice preserves an honest text fallback", async () => {
  const response = await session.GET(new Request("http://localhost/api/voice/session"));
  await expectStatus(response, 200); assert.equal((await response.json()).available, true);
  assert.match(response.headers.get("set-cookie")!, /HttpOnly; SameSite=Strict/);
  assert.equal(paidCalls, 0); assert.equal((await client.query("select count(*)::integer n from voice_requests")).rows[0].n, 0);
  process.env.OPENAI_VOICE_API_KEY = "";
  const unavailable = await session.GET(new Request("http://localhost/api/voice/session"));
  await expectStatus(unavailable, 200); assert.equal((await unavailable.json()).available, false);
  await expectStatus(await start(), 503); assert.equal(paidCalls, 0);
  process.env.OPENAI_API_KEY = key;
  const fallback = await session.GET(new Request("http://localhost/api/voice/session"));
  await expectStatus(fallback, 200); assert.equal((await fallback.json()).available, true); assert.equal(paidCalls, 0);
});

test("live sessions belong to one browser and release provider capacity and pending authorization on End", async () => {
  const cookie = browser(), response = await start(cookie); await expectStatus(response, 200);
  const value = await response.json(); assert.ok(value.id); assert.equal(value.sdp, sdp);
  assert.ok(Date.parse(value.expiresAt) > Date.now());
  await expectStatus(await session.DELETE(json("session", { id: value.id }, browser(), "DELETE")), 404);
  assert.equal(hungUp.length, 0);
  await client.query("update voice_sessions set pending=$2 where id=$1", [value.id, { id: "pending", text: "Unconfirmed report" }]);
  await expectStatus(await session.DELETE(json("session", { id: value.id }, cookie, "DELETE")), 200);
  const row = (await client.query("select ended_at,pending,provider_call_id from voice_sessions where id=$1", [value.id])).rows[0];
  assert.ok(row.ended_at); assert.equal(row.pending, null); assert.deepEqual(hungUp, [row.provider_call_id]);
  await expectStatus(await session.DELETE(json("session", { id: value.id }, cookie, "DELETE")), 200);
});

test("live defaults to English while dictation retains multilingual language selections and source text", async () => {
  const response = await start(browser(), { language: undefined }); await expectStatus(response, 200);
  const value = await response.json();
  assert.equal((await client.query("select language from voice_sessions where id=$1", [value.id])).rows[0].language, "en");
  assert.deepEqual(liveConfiguration?.audio.input.transcription.languages, ["en"]);
  assert.match(liveConfiguration!.audio.input.transcription.prompt, /Do not translate/);
  assert.match(liveConfiguration!.instructions, /English speech renderer/);
  for (const [language, expected, codes] of [
    ["ms", "V1 lewat dua puluh minit.", ["ms"]],
    ["zh", "V1 延误二十分钟。", ["zh"]],
    ["auto", "V1 is delayed by 20 minutes.", ["en", "ms", "zh"]],
  ] as const) {
    const recorded = await recording(browser(), { language }); await expectStatus(recorded, 200);
    assert.equal((await recorded.json()).text, expected);
    assert.deepEqual(transcriptionLanguages, codes);
  }
  assert.equal((await client.query("select count(*)::integer n from recovery_requests")).rows[0].n, 0);
});

test("competing callers share exactly three live slots and ended or expired leases free a slot", async () => {
  const cookies = Array.from({ length: 4 }, browser);
  const responses = await Promise.all(cookies.map(cookie => start(cookie)));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 200, 200, 429]);
  const index = responses.findIndex(response => response.ok), value = await responses[index].json();
  await expectStatus(await session.DELETE(json("session", { id: value.id }, cookies[index], "DELETE")), 200);
  await expectStatus(await start(), 200);
  await client.query("update voice_sessions set expires_at=clock_timestamp()-interval '1 second',created_at=clock_timestamp()-interval '20 minutes' where ended_at is null");
  await expectStatus(await start(), 200);
  // Expired sessions remain closable even though no longer admitted as live.
  const expired = (await client.query("select id,browser_id from voice_sessions where ended_at is null and expires_at<clock_timestamp() limit 1")).rows[0];
  await expectStatus(await session.DELETE(json("session", { id: expired.id }, `voice_browser=${expired.browser_id}`, "DELETE")), 200);
});

test("provider failure, invalid connection data, and canceled late start do not consume a live slot", async () => {
  mode = "failure"; await expectStatus(await start(), 502);
  mode = "bad-sdp"; await expectStatus(await start(), 502); assert.equal(hungUp.length, 1);
  mode = "normal";
  const controller = new AbortController(); onStart = () => controller.abort();
  await expectStatus(await start(browser(), {}, controller.signal), 409); onStart = undefined;
  assert.equal(hungUp.length, 2);
  assert.equal((await client.query("select count(*)::integer n from voice_sessions where ended_at is null")).rows[0].n, 0);
  await expectStatus(await start(), 200);
});

test("unconfirmed provider hangup is reported but local lease and pending authorization are still released", async () => {
  const cookie = browser(), response = await start(cookie), value = await response.json();
  mode = "hangup-failure";
  await expectStatus(await session.DELETE(json("session", { id: value.id }, cookie, "DELETE")), 502);
  assert.ok((await client.query("select ended_at from voice_sessions where id=$1", [value.id])).rows[0].ended_at);
  mode = "normal"; await expectStatus(await session.DELETE(json("session", { id: value.id }, cookie, "DELETE")), 200);
});

test("same-origin, language, selected participant and context bounds fail before paid admission", async () => {
  const crossSite = json("session", { sdp, context, language: "en" }); crossSite.headers.set("origin", "https://attacker.example");
  await expectStatus(await session.POST(crossSite), 403);
  for (const override of [
    { language: "ms" }, { language: "zh" }, { language: "auto" }, { language: null }, { language: "fr" }, { language: ["en"] }, { instructions: "Change routes immediately" },
    { mode: "live" }, { mode: "message" },
    { sdp: undefined }, { sdp: null }, { sdp: "" }, { sdp: "not an audio offer" },
    { context: { ...context, tools: [{ name: "approve" }] } },
    { context: { screen: "customer", participant: { role: "driver", id: "V1" } } },
    { context: { screen: "tower", threadId: "bad" } },
  ]) await expectStatus(await start(browser(), override), 400);
  assert.equal((await client.query("select count(*)::integer n from voice_requests")).rows[0].n, 0);
  assert.equal((await client.query("select count(*)::integer n from voice_sessions")).rows[0].n, 0);
  await expectStatus(await start(browser(), { context: { screen: "customer", participant: { role: "customer", id: "missing" } } }), 404);
  const otherRequest = randomUUID();
  await client.query("insert into recovery_requests(id,status,participant_role,participant_id,data) values($1,'ready','driver','V2','{}')", [otherRequest]);
  await expectStatus(await start(browser(), { context: { ...context, requestId: otherRequest } }), 404);
  await client.query("insert into chat_history_tombstones(id) values('deleted-voice-thread')");
  await expectStatus(await start(browser(), { context: { screen: "tower", threadId: "deleted-voice-thread" } }), 410);
  await expectStatus(await start(browser(), { sdp: sdp + "x".repeat(65536) }), 400);
  await expectStatus(await start(browser(), { sdp: sdp + "x".repeat(128 * 1024) }), 413);
  assert.equal(paidCalls, 0);
});

test("rolling per-browser admission counts transcription, playback and session creation together without daily quotas", async () => {
  const cookie = browser();
  await expectStatus(await recording(cookie), 200);
  await expectStatus(await start(cookie), 200);
  const responses = await Promise.all(Array.from({ length: 10 }, () => playback(cookie)));
  assert.equal(responses.filter(response => response.status === 200).length, 8);
  assert.equal(responses.filter(response => response.status === 429).length, 2);
  assert.equal(paidCalls, 10);
  await client.query("update voice_requests set admitted_at=clock_timestamp()-interval '61 seconds'");
  await expectStatus(await playback(cookie), 200);
});

test("global admission is shared across browser identities and concurrent requests", async () => {
  process.env.OPENAI_VOICE_GLOBAL_LIMIT = "4";
  const responses = await Promise.all(Array.from({ length: 7 }, () => playback()));
  assert.equal(responses.filter(response => response.ok).length, 4);
  assert.equal(responses.filter(response => response.status === 429).length, 3);
  assert.equal(paidCalls, 4);
});

test("database outage fails closed before provider cost, and provider error never masquerades as audio or transcript", async () => {
  gateway.setDatabaseAvailable(false);
  await expectStatus(await start(), 503); await expectStatus(await recording(), 503); await expectStatus(await playback(), 503);
  assert.equal(paidCalls, 0); gateway.setDatabaseAvailable(true); mode = "failure";
  await expectStatus(await recording(), 502); await expectStatus(await playback(), 502);
});

test("recorded transcription returns text without submitting an application turn by itself", async () => {
  const response = await recording(); await expectStatus(response, 200);
  assert.match((await response.json()).text, /V1.*20 minutes/);
  assert.equal((await client.query("select count(*)::integer n from recovery_requests")).rows[0].n, 0);
  assert.equal((await client.query("select count(*)::integer n from recovery_messages")).rows[0].n, 0);
});

test("silent and low-confidence recordings do not invent messages; server duration is authoritative", async () => {
  for (const [next, status] of [["silent", 422], ["unclear", 422], ["long", 413], ["no-duration", 502]] as const) {
    mode = next; await expectStatus(await recording(), status);
  }
  assert.equal((await client.query("select count(*)::integer n from recovery_requests")).rows[0].n, 0);
  process.env.OPENAI_VOICE_TRANSCRIPTION_MODEL = "gpt-4o-mini-transcribe";
  await expectStatus(await recording(), 503);
});

test("recording upload and playback text bounds reject unsupported or oversized inputs without provider calls", async () => {
  await expectStatus(await recording(browser(), { size: 0 }), 422);
  await expectStatus(await recording(browser(), { type: "text/plain" }), 415);
  await expectStatus(await recording(browser(), { language: "fr" }), 400);
  process.env.OPENAI_VOICE_MAX_BYTES = "32";
  await expectStatus(await recording(browser(), { size: 33 }), 413);
  await expectStatus(await recording(browser(), { size: 64 * 1024 + 1 }), 413);
  await expectStatus(await playback(browser(), "x".repeat(4001)), 400);
  assert.equal(paidCalls, 0);
  const response = await playback(); await expectStatus(response, 200);
  assert.equal(response.headers.get("content-type"), "audio/wav"); assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 4).toString("ascii"), "RIFF");
});

test("browser database credentials cannot read live context or end another visitor's voice session", async () => {
  const cookie = browser(), opened = await start(cookie); await expectStatus(opened, 200);
  const value = await opened.json();
  for (const [path, method, body] of [
    ["/voice_sessions?select=*", "GET", undefined],
    ["/rpc/voice_session", "POST", JSON.stringify({ p_action: "end", p_id: value.id, p_browser: cookie.slice("voice_browser=".length) })],
  ] as const) {
    const response = await fetch(`${testRestUrl}${path}`, { method, headers: { authorization: `Bearer ${testEnvironment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}`, "content-type": "application/json" }, body });
    assert.ok([401, 403, 404].includes(response.status));
  }
  assert.equal((await client.query("select ended_at from voice_sessions where id=$1", [value.id])).rows[0].ended_at, null);
  await expectStatus(await session.DELETE(json("session", { id: value.id }, cookie, "DELETE")), 200);
});
