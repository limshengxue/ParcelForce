import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { LiveVoice, ReadbackGate, claimPlayback, retainVoiceText, speechChunks, stopPlayback, takeVoiceText, type LiveView } from "../src/modules/voice/client";
import type { VoiceLimits, VoiceTurnResult } from "../src/modules/voice/types";
import { MicrophoneGateDSP } from "../src/modules/voice/microphone-processor.js";
import { setLiveVoiceThreshold } from "../src/modules/voice/preferences";

const limits = { sessionMs: 900000, idleMs: 120000, recordingMs: 120000 };
const pending: VoiceTurnResult = { reply: "Not submitted. Please confirm the report.", spoken: "Driver V-1 breakdown for 30 minutes. Submit this report?", pending: { id: "pending-1", text: "breakdown for 30 minutes", readback: "Driver V-1 breakdown for 30 minutes. Submit this report?", operationId: "operation-1", kind: "request" } };
const answered: VoiceTurnResult = { reply: "Saved for review, not approved.", spoken: "Saved for review, not approved.", pending: null };
const settle = async () => { for (let index = 0; index < 24; index++) await Promise.resolve(); };

class Channel {
  readyState = "open";
  onmessage?: (event: { data: string }) => void;
  onopen?: () => void;
  onclose?: () => void;
  onerror?: () => void;
  sent: Record<string, unknown>[] = [];
  send(text: string) { this.sent.push(JSON.parse(text)); }
  close() { this.readyState = "closed"; this.onclose?.(); }
  emit(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
}
class Peer {
  static latest: Peer;
  channel = new Channel();
  connectionState = "connected";
  onconnectionstatechange?: () => void;
  ontrack?: (event: { streams: object[]; track: object }) => void;
  constructor() { Peer.latest = this; }
  tracks: { track: unknown; stream: unknown }[] = [];
  addTrack(track: unknown, stream: unknown) { this.tracks.push({ track, stream }); }
  createDataChannel() { return this.channel; }
  async createOffer() { return { sdp: "offer", type: "offer" }; }
  async setLocalDescription() {}
  async setRemoteDescription() { this.ontrack?.({ streams: [{}], track: {} }); this.channel.onopen?.(); }
  async getStats() { return new Map(); }
  close() { this.connectionState = "closed"; this.onconnectionstatechange?.(); }
}
class AudioOutput {
  static latest: AudioOutput;
  autoplay = false;
  paused = true;
  muted = false;
  srcObject: unknown;
  onplaying?: () => void;
  onerror?: () => void;
  constructor() { AudioOutput.latest = this; }
  async play() { this.paused = false; this.onplaying?.(); }
  pause() { this.paused = true; }
}
interface TurnBody { sessionId: string; itemId: string; text: string; readbackId?: string; interrupted?: boolean }
function harness(t: TestContext, options: { permission?: Promise<unknown>; resume?: Promise<void>; module?: Promise<void>; noWorklet?: boolean; session?: Promise<Response>; turn?: (body: TurnBody) => Promise<Response>; receipt?: () => Promise<Response>; limits?: VoiceLimits } = {}) {
  const old = new Map<string, PropertyDescriptor | undefined>();
  const replace = (key: string, value: unknown) => { old.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { configurable: true, writable: true, value }); };
  const configured = options.limits ?? limits;
  const timers = new Map<number, { callback: () => void; ms: number; interval: boolean }>();
  let timerId = 0;
  const track = { enabled: true, stopped: false, stops: 0, stop() { this.stopped = true; this.stops++; } };
  const processedTrack = { enabled: true, stopped: false, stops: 0, stop() { this.stopped = true; this.stops++; } };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const processed = { getTracks: () => [processedTrack], getAudioTracks: () => [processedTrack] };
  const graph = { sourceDisconnects: 0, nodeDisconnects: 0, destinationDisconnects: 0, portCloses: 0, contextCloses: 0, preferenceListeners: 0, nodes: 0, modules: [] as URL[], constraints: undefined as MediaStreamConstraints | undefined };
  let worklet: Worklet | undefined;
  let context: Context | undefined;
  class Worklet {
    dsp: MicrophoneGateDSP;
    onprocessorerror?: () => void;
    port = {
      onmessage: null as ((event: { data: { revision: number } }) => void) | null,
      postMessage: (config: { threshold: number; muted: boolean; revision: number }) => {
        this.dsp.configure(config.threshold, config.muted);
        void Promise.resolve().then(() => this.port.onmessage?.({ data: { revision: config.revision } }));
      },
      close: () => { graph.portCloses++; },
    };
    constructor(_context: unknown, _name: string, config: AudioWorkletNodeOptions) {
      graph.nodes++;
      worklet = this;
      this.dsp = new MicrophoneGateDSP(1000, config.processorOptions.threshold);
      this.dsp.configure(config.processorOptions.threshold, config.processorOptions.muted);
    }
    connect() {}
    disconnect() { graph.nodeDisconnects++; }
  }
  class Context {
    state = "running";
    onstatechange: (() => void) | null = null;
    audioWorklet = { addModule: (url: URL) => { graph.modules.push(url); return options.module ?? Promise.resolve(); } };
    constructor() { context = this; }
    createMediaStreamDestination() { return { stream: processed, disconnect: () => { graph.destinationDisconnects++; } }; }
    createMediaStreamSource() { return { connect() {}, disconnect: () => { graph.sourceDisconnects++; } }; }
    resume() { return options.resume ?? Promise.resolve(); }
    async close() { graph.contextCloses++; this.state = "closed"; this.onstatechange?.(); }
  }
  const requests: { url: string; method: string; body?: unknown }[] = [], turns: TurnBody[] = [], results: VoiceTurnResult[] = [], views: LiveView[] = [];
  const storage = new Map<string, string>();
  const windowTarget = Object.assign(new EventTarget(), {
    localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
    setTimeout: (callback: () => void, ms: number) => { const id = ++timerId; timers.set(id, { callback, ms, interval: false }); return id; },
    clearTimeout: (id: number) => timers.delete(id),
    setInterval: (callback: () => void, ms: number) => { const id = ++timerId; timers.set(id, { callback, ms, interval: true }); return id; },
    clearInterval: (id: number) => timers.delete(id),
  });
  const addListener = windowTarget.addEventListener.bind(windowTarget);
  const removeListener = windowTarget.removeEventListener.bind(windowTarget);
  windowTarget.addEventListener = (type, listener, options) => { graph.preferenceListeners++; addListener(type, listener, options); };
  windowTarget.removeEventListener = (type, listener, options) => { graph.preferenceListeners--; removeListener(type, listener, options); };
  replace("window", windowTarget);
  replace("navigator", { mediaDevices: { getUserMedia: (constraints: MediaStreamConstraints) => { graph.constraints = constraints; return options.permission ?? Promise.resolve(stream); } } });
  replace("RTCPeerConnection", Peer);
  replace("Audio", AudioOutput);
  replace("AudioContext", Context);
  replace("AudioWorkletNode", options.noWorklet ? undefined : Worklet);
  replace("fetch", async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    requests.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (url === "/api/voice/session" && method === "POST") return options.session ?? Response.json({ id: "session-1", sdp: "answer", expiresAt: new Date(Date.now() + configured.sessionMs).toISOString(), limits: configured });
    if (url === "/api/voice/session" && method === "DELETE") return Response.json({ ended: true });
    if (url === "/api/voice/turn" && method === "POST") {
      const body = JSON.parse(String(init?.body)) as TurnBody;
      turns.push(body);
      return options.turn ? options.turn(body) : Response.json(turns.length === 1 ? pending : answered);
    }
    if (url.startsWith("/api/voice/turn?") && method === "GET") return options.receipt ? options.receipt() : Response.json(answered);
    throw new Error(`Unexpected voice request ${method} ${url}`);
  });
  const voice = new LiveVoice({ screen: "driver", participant: { role: "driver", id: "V-1" } }, configured, { view: value => views.push(value), result: value => results.push(value) });
  t.after(() => { voice.dispose(); stopPlayback(); takeVoiceText({ screen: "driver", participant: { role: "driver", id: "V-1" } }); for (const [key, descriptor] of old) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key); } });
  const speech = async (id: string, text: string) => {
    const channel = Peer.latest.channel;
    channel.emit({ type: "input_audio_buffer.speech_started", item_id: id });
    channel.emit({ type: "input_audio_buffer.speech_stopped", item_id: id });
    channel.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: id, transcript: text });
    await settle();
  };
  // Recording transport seam: fake provider only hears the actual sender track.
  // Only non-silent processed PCM can cause a speech event/application turn.
  const record = async (samples: number[], id: string, text: string) => {
    let audible = false;
    for (let offset = 0; offset < samples.length; offset += 10) {
      const input = Float32Array.from(samples.slice(offset, offset + 10));
      const output = new Float32Array(input.length);
      worklet!.dsp.process(track.enabled ? input : undefined, output);
      const sender = Peer.latest.tracks[0]?.track;
      if (sender === track) audible ||= track.enabled && input.some(value => value !== 0);
      else if (sender === processedTrack) audible ||= processedTrack.enabled && output.some(value => value !== 0);
    }
    if (audible) await speech(id, text);
    return audible;
  };
  const output = (id: string, transcript: string | null = pending.spoken) => {
    const channel = Peer.latest.channel;
    const event = channel.sent.filter(event => event.type === "response.create").at(-1) as { response: { metadata: { voice_token: string } } };
    channel.emit({ type: "response.created", response: { id, metadata: event.response.metadata } });
    channel.emit({ type: "output_audio_buffer.started", response_id: id });
    if (transcript !== null) channel.emit({ type: "response.output_audio_transcript.done", response_id: id, transcript });
    channel.emit({ type: "response.done", response: { id, status: "completed" } });
  };
  const drain = async (id: string) => {
    Peer.latest.channel.emit({ type: "output_audio_buffer.stopped", response_id: id });
    await settle();
    for (const [key, timer] of timers) if (!timer.interval && timer.ms < 1000) { timers.delete(key); timer.callback(); }
    await settle();
  };
  return { voice, track, stream, processedTrack, processed, graph, requests, turns, results, views, speech, record, output, drain,
    get worklet() { return worklet; }, get context() { return context; },
    tick: () => { for (const timer of [...timers.values()]) if (timer.interval) timer.callback(); } };
}

test("ending during a pending microphone grant stops late tracks without creating a session", async t => {
  const permission = Promise.withResolvers<unknown>();
  const h = harness(t, { permission: permission.promise });
  const starting = h.voice.start();
  h.voice.end();
  permission.resolve(h.stream);
  await starting;
  assert.equal(h.track.stopped, true);
  assert.deepEqual(h.requests, []);
});

test("late session creation after End is hung up instead of reopening capture", async t => {
  const session = Promise.withResolvers<Response>();
  const h = harness(t, { session: session.promise });
  const starting = h.voice.start();
  await settle();
  h.voice.end();
  session.resolve(Response.json({ id: "late-session", sdp: "answer", expiresAt: new Date(Date.now() + limits.sessionMs).toISOString(), limits }));
  await starting;
  assert.equal(h.track.stopped, true);
  assert.equal(h.requests.filter(request => request.method === "DELETE").length, 1);
  assert.equal(h.views.at(-1)?.state, "ended");
});

test("live speech sends directly and starts the spoken reply without a Play action", async t => {
  const h = harness(t, { turn: async () => Response.json(answered) });
  await h.voice.start();
  await h.speech("question", "What is my next delivery stop?");
  assert.deepEqual(h.turns.map(turn => turn.text), ["What is my next delivery stop?"]);
  assert.equal(h.results[0].reply, answered.reply);
  assert.equal(h.views.at(-1)?.state, "speaking");
  assert.equal(Peer.latest.channel.sent.filter(event => event.type === "response.create").length, 1);
});

test("generated readback is not authorization before audible playback drains", async t => {
  const h = harness(t);
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  h.output("readback");
  await h.speech("early-yes", "yes");
  assert.equal(h.turns[1].readbackId, undefined);
  assert.equal(h.turns[1].interrupted, true);
  assert.equal(Peer.latest.channel.sent.some(event => event.type === "output_audio_buffer.clear"), true);
});

test("a fresh yes after complete readback carries exact pending identity only once", async t => {
  const h = harness(t);
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  h.output("readback");
  await h.drain("readback");
  await h.speech("yes", "yes");
  Peer.latest.channel.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "yes", transcript: "yes" });
  await settle();
  assert.equal(h.turns[1].readbackId, "pending-1");
  assert.equal(h.turns[1].interrupted, false);
  assert.equal(h.turns.filter(turn => turn.itemId === "yes").length, 1);
});

test("late audio completion after interruption cannot authorize an early yes", async t => {
  const h = harness(t);
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  h.output("readback");
  Peer.latest.channel.emit({ type: "input_audio_buffer.speech_started", item_id: "interruption" });
  await h.drain("readback");
  Peer.latest.channel.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "interruption", transcript: "yes" });
  await settle();
  assert.equal(h.turns[1].readbackId, undefined);
});

test("out-of-order transcription does not reorder spoken requests", async t => {
  const h = harness(t);
  await h.voice.start();
  const channel = Peer.latest.channel;
  channel.emit({ type: "input_audio_buffer.speech_started", item_id: "first" });
  channel.emit({ type: "input_audio_buffer.speech_stopped", item_id: "first" });
  channel.emit({ type: "input_audio_buffer.speech_started", item_id: "second" });
  channel.emit({ type: "input_audio_buffer.speech_stopped", item_id: "second" });
  channel.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "second", transcript: "second question" });
  await settle();
  assert.equal(h.turns.length, 0);
  channel.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "first", transcript: "first question" });
  await settle();
  assert.deepEqual(h.turns.map(turn => turn.text), ["first question", "second question"]);
});

test("uncertain turn failure stops microphone and uses receipt-only GET without replay or duplicate draft", async t => {
  const h = harness(t, { turn: async () => { throw new Error("connection lost after submit"); } });
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  assert.equal(h.track.stopped, true);
  assert.equal(h.views.at(-1)?.canCheck, true);
  assert.equal(h.requests.some(request => request.method === "DELETE"), false);
  await h.voice.checkOutcome();
  assert.equal(h.turns.length, 1);
  assert.equal(h.results.at(-1)?.reply, answered.reply);
  assert.equal(h.requests.some(request => request.method === "GET"), true);
  assert.equal(h.requests.some(request => request.method === "DELETE"), true);
});

test("receipt lookup still processing keeps uncertain text out of the sendable draft", async t => {
  const h = harness(t, { turn: async () => { throw new Error("offline"); }, receipt: async () => new Response(null, { status: 202 }) });
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  await h.voice.checkOutcome();
  assert.equal(h.views.at(-1)?.canCheck, true);
  assert.equal(h.turns.length, 1);
});

test("missing live receipts release the session without resending or opening a draft", async t => {
  const h = harness(t, { turn: async () => { throw new Error("offline"); }, receipt: async () => new Response(null, { status: 404 }) });
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  await h.voice.checkOutcome();
  assert.equal(h.views.at(-1)?.canCheck, false);
  assert.equal(h.results.length, 0);
  assert.equal(h.requests.some(request => request.method === "DELETE"), true);
  assert.equal(h.turns.length, 1);
});

test("muting cancels unfinished speech instead of submitting a partial request", async t => {
  const h = harness(t);
  await h.voice.start();
  Peer.latest.channel.emit({ type: "input_audio_buffer.speech_started", item_id: "partial" });
  h.voice.mute();
  Peer.latest.channel.emit({ type: "conversation.item.input_audio_transcription.completed", item_id: "partial", transcript: "change the delivery" });
  await settle();
  assert.equal(h.track.enabled, false);
  assert.deepEqual(h.turns, []);
});

test("quiet microphone PCM never reaches the provider or interrupts a live readback", async t => {
  const h = harness(t);
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  h.output("readback");
  const before = Peer.latest.channel.sent.length;
  assert.equal(await h.record(Array(1000).fill(0.1), "quiet", "cancel that report"), false);
  assert.equal(h.turns.length, 1);
  assert.equal(h.views.at(-1)?.state, "speaking");
  assert.equal(Peer.latest.channel.sent.length, before);
  await h.drain("readback");
  await h.speech("yes", "yes");
  assert.equal(h.turns[1].readbackId, "pending-1");
});

test("live preference changes gate current PCM and flush a previously qualified prefix", async t => {
  const h = harness(t);
  await h.voice.start();
  assert.equal(await h.record(Array(1000).fill(0.1), "quiet", "too quiet"), false);
  setLiveVoiceThreshold(50);
  await settle();
  assert.equal(await h.record(Array(1000).fill(0.1), "louder", "Where is my stop?"), true);
  assert.equal(h.turns[0].text, "Where is my stop?");
  setLiveVoiceThreshold(70);
  await settle();
  await h.record(Array(10).fill(0.8), "buffered", "buffered");
  setLiveVoiceThreshold(100);
  await settle();
  assert.equal(await h.record(Array(1000).fill(0.1), "stale", "stale"), false);
  assert.equal(h.turns.length, 1);
});

test("processed track, disabled AGC and English session are used without a raw fallback", async t => {
  const h = harness(t);
  await h.voice.start();
  assert.deepEqual(Peer.latest.tracks, [{ track: h.processedTrack, stream: h.processed }]);
  assert.deepEqual(h.graph.constraints?.audio, { echoCancellation: true, noiseSuppression: true, autoGainControl: false });
  const body = h.requests.find(request => request.method === "POST" && request.url === "/api/voice/session")?.body as { language: string };
  assert.equal(body.language, "en");
  assert.match(h.graph.modules[0].pathname, /microphone-processor\.js$/);
  assert.equal(h.graph.preferenceListeners, 2);
  h.voice.end();
  h.voice.dispose();
  assert.equal(h.track.stops, 1);
  assert.equal(h.processedTrack.stops, 1);
  assert.equal(h.graph.sourceDisconnects, 1);
  assert.equal(h.graph.nodeDisconnects, 1);
  assert.equal(h.graph.destinationDisconnects, 1);
  assert.equal(h.graph.contextCloses, 1);
  assert.equal(h.graph.portCloses, 1);
  assert.equal(h.graph.preferenceListeners, 0);
  setLiveVoiceThreshold(30);
  assert.equal(h.processedTrack.enabled, false);
});

test("muting disables processed transport and discards its buffered prefix on unmute", async t => {
  const h = harness(t);
  await h.voice.start();
  await h.record(Array(10).fill(0.8), "prefix", "prefix");
  h.voice.mute();
  assert.equal(h.processedTrack.enabled, false);
  await h.record(Array(1000).fill(0.8), "muted", "muted");
  h.voice.mute();
  assert.equal(h.processedTrack.enabled, false);
  await settle();
  assert.equal(h.processedTrack.enabled, true);
  assert.equal(await h.record(Array(1000).fill(0), "stale", "stale"), false);
  assert.deepEqual(h.turns, []);
});

for (const stage of ["resume", "module"] as const) test(`End during pending audio ${stage} closes late pipeline exactly once`, async t => {
  const pending = Promise.withResolvers<void>();
  const h = harness(t, { [stage]: pending.promise });
  const starting = h.voice.start();
  await settle();
  h.voice.end();
  pending.resolve();
  await starting;
  h.voice.dispose();
  assert.equal(h.graph.nodes, 0);
  assert.equal(h.track.stops, 1);
  assert.equal(h.processedTrack.stops, 1);
  assert.equal(h.graph.contextCloses, 1);
  assert.deepEqual(h.requests, []);
  assert.equal(h.views.at(-1)?.state, "ended");
});

test("unavailable audio filtering fails closed without creating a provider session", async t => {
  const h = harness(t, { noWorklet: true });
  await h.voice.start();
  assert.equal(h.track.stopped, true);
  assert.deepEqual(h.requests, []);
  assert.equal(h.views.at(-1)?.state, "error");
  assert.match(h.views.at(-1)?.error ?? "", /microphone filtering is unavailable/i);
});

test("worklet loading failure stops raw and processed capture without a session", async t => {
  const h = harness(t, { module: Promise.reject(new Error("Worklet asset failed to load")) });
  await h.voice.start();
  assert.equal(h.track.stops, 1);
  assert.equal(h.processedTrack.stops, 1);
  assert.equal(h.graph.contextCloses, 1);
  assert.deepEqual(h.requests, []);
  assert.match(h.views.at(-1)?.error ?? "", /Worklet asset failed/);
});

for (const failure of ["worklet", "context"] as const) test(`${failure} failure closes capture instead of bypassing the gate`, async t => {
  const h = harness(t);
  await h.voice.start();
  if (failure === "worklet") h.worklet!.onprocessorerror?.();
  else {
    h.context!.state = "suspended";
    h.context!.onstatechange?.();
  }
  assert.equal(h.track.stops, 1);
  assert.equal(h.processedTrack.stops, 1);
  assert.equal(h.graph.contextCloses, 1);
  assert.equal(h.views.at(-1)?.state, "error");
});

test("muting and changing threshold during worklet loading cannot leak late raw or buffered audio", async t => {
  const module = Promise.withResolvers<void>();
  const h = harness(t, { module: module.promise });
  const starting = h.voice.start();
  await settle();
  h.voice.mute();
  setLiveVoiceThreshold(0);
  module.resolve();
  await starting;
  assert.equal(h.track.enabled, false);
  assert.equal(h.processedTrack.enabled, false);
  assert.equal(await h.record(Array(1000).fill(1), "muted", "do not submit"), false);
  h.voice.mute();
  await settle();
  assert.equal(await h.record(Array(1000).fill(0), "old", "old"), false);
  assert.equal(await h.record(Array(1000).fill(0.01), "fresh", "What is my next stop?"), true);
  assert.deepEqual(h.turns.map(turn => turn.text), ["What is my next stop?"]);
});

test("replacement playback stops the previous owner and stale cleanup cannot stop its replacement", () => {
  const stopped: string[] = [];
  const releaseFirst = claimPlayback({}, () => stopped.push("first"));
  claimPlayback({}, () => stopped.push("second"));
  releaseFirst();
  stopPlayback();
  assert.deepEqual(stopped, ["first", "second"]);
});

test("inaudible or failed generated speech never unlocks confirmation", () => {
  const gate = new ReadbackGate();
  gate.begin("speech", "pending-1"); gate.created("speech", "response");
  gate.verified("response", true);
  gate.generated("response", true); gate.drained("response");
  assert.equal(gate.speech(), undefined);
  gate.begin("retry", "pending-1"); gate.created("retry", "response-2");
  gate.verified("response-2", true);
  gate.audible("response-2"); gate.generated("response-2", false); gate.drained("response-2");
  assert.equal(gate.speech(), undefined);
});

test("server-configured idle timeout excludes application processing, but the session cap does not", async t => {
  let now = 100000;
  t.mock.method(Date, "now", () => now);
  const result = Promise.withResolvers<Response>();
  const h = harness(t, { limits: { sessionMs: 40, idleMs: 10, recordingMs: 20 }, turn: () => result.promise });
  await h.voice.start();
  await h.speech("slow-question", "What is my next stop?");
  now += 11; h.tick();
  assert.equal(h.track.stopped, false);
  assert.equal(h.views.at(-1)?.state, "thinking");
  now += 30; h.tick();
  assert.equal(h.track.stopped, true);
  assert.equal(h.views.at(-1)?.state, "ended");
  assert.equal(h.views.at(-1)?.canCheck, true);
  result.resolve(Response.json(answered));
  await settle();
  assert.deepEqual(h.results, []);
});

test("server-configured idle timeout stops a silent session without restarting it", async t => {
  let now = 100000;
  t.mock.method(Date, "now", () => now);
  const h = harness(t, { limits: { sessionMs: 100, idleMs: 10, recordingMs: 20 } });
  await h.voice.start();
  now += 11; h.tick();
  assert.equal(h.track.stopped, true);
  assert.equal(h.views.at(-1)?.state, "ended");
  assert.equal(h.requests.filter(request => request.method === "POST").length, 1);
});

test("long multilingual assistant replies remain complete across bounded speech requests", () => {
  const text = `${"请查看包裹 D-123 的保存状态。 ".repeat(300)}${"Confirmed vehicle V-KLG-3. ".repeat(100)}`;
  const chunks = [...speechChunks(text)];
  assert.equal(chunks.join(""), text);
  assert.equal(chunks.every(chunk => chunk.length <= 4000), true);
  const surrogateBoundary = `${"a".repeat(3999)}😀 end`;
  assert.equal([...speechChunks(surrogateBoundary)].join(""), surrogateBoundary);
  assert.equal([...speechChunks(surrogateBoundary)].some(chunk => /[\ud800-\udbff]$/.test(chunk)), false);
});

test("retained unsent and uncertain transcripts never cross participant identity", () => {
  const driver = { screen: "driver", participant: { role: "driver", id: "V-1" } } as const;
  const otherDriver = { screen: "driver", participant: { role: "driver", id: "V-2" } } as const;
  retainVoiceText(driver, { text: "another unsent question", uncertain: false });
  retainVoiceText(driver, { text: "yes", uncertain: true, sessionId: "old-session", itemId: "yes-item" });
  assert.equal(takeVoiceText(otherDriver), undefined);
  const recovered = takeVoiceText(driver);
  assert.equal(recovered?.text, "yes");
  assert.equal(recovered?.unsubmittedText, "another unsent question");
  assert.equal(recovered?.uncertain, true);
  assert.equal(takeVoiceText(driver), undefined);
});

test("a misread request cannot authorize a spoken yes even when its audio completes", async t => {
  const h = harness(t);
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  h.output("misread", pending.spoken.replace("30", "90"));
  await h.drain("misread");
  await h.speech("yes", "yes");
  assert.equal(h.turns[1].readbackId, undefined);
  assert.equal(h.views.some(view => view.warning?.includes("differed")), true);
});

test("sentence punctuation does not reject an otherwise verbatim readback", async t => {
  const h = harness(t);
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  h.output("readback", pending.spoken.replace("?", "."));
  await h.drain("readback");
  await h.speech("yes", "yes");
  assert.equal(h.turns[1].readbackId, "pending-1");
});

test("missing generated speech transcript never authorizes a pending request", async t => {
  const h = harness(t);
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  h.output("unverified-readback", null);
  await h.drain("unverified-readback");
  await h.speech("yes", "yes");
  assert.equal(h.turns[1].readbackId, undefined);
});

test("changing a spoken record identifier invalidates the readback despite complete audio", async t => {
  const h = harness(t);
  await h.voice.start();
  await h.speech("report", "breakdown for 30 minutes");
  h.output("wrong-driver", pending.spoken.replace("V-1", "V1"));
  await h.drain("wrong-driver");
  await h.speech("yes", "yes");
  assert.equal(h.turns[1].readbackId, undefined);
});
