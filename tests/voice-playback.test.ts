import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { SpeechPlayback } from "../src/modules/voice/playback";
import { stopPlayback } from "../src/modules/voice/client";

const settle = async () => { for (let index = 0; index < 50; index++) await Promise.resolve(); };
const wav = () => new Response(new Uint8Array([82, 73, 70, 70]), { headers: { "content-type": "audio/wav" } });

class AudioOutput {
  static instances: AudioOutput[] = [];
  static blocked = false;
  paused = true;
  muted = false;
  volume = 1;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  sourceRemoved = false;
  loaded = false;
  constructor(readonly src: string) { AudioOutput.instances.push(this); }
  async play() {
    if (AudioOutput.blocked) throw new DOMException("Browser audio playback was blocked.", "NotAllowedError");
    this.paused = false;
  }
  pause() { this.paused = true; }
  removeAttribute(name: string) { if (name === "src") this.sourceRemoved = true; }
  load() { this.loaded = true; }
  finish() { this.paused = true; this.onended?.(); }
}

function harness(t: TestContext, speech: (text: string) => Promise<Response> = async () => wav()) {
  const descriptors = new Map<string, PropertyDescriptor | undefined>();
  const replace = (key: string, value: unknown) => {
    descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  };
  const timers = new Map<number, { callback: () => void; ms: number }>();
  let timerId = 0;
  replace("window", {
    setTimeout: (callback: () => void, ms: number) => { const id = ++timerId; timers.set(id, { callback, ms }); return id; },
    clearTimeout: (id: number) => timers.delete(id),
  });
  AudioOutput.instances = []; AudioOutput.blocked = false;
  replace("Audio", AudioOutput);
  const urls: string[] = [], revoked: string[] = [];
  t.mock.method(URL, "createObjectURL", () => { const url = `blob:speech-${urls.length}`; urls.push(url); return url; });
  t.mock.method(URL, "revokeObjectURL", (url: string) => { revoked.push(url); });
  const requests: { text: string; language: string; signal?: AbortSignal | null }[] = [];
  replace("fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/voice/speech");
    const body = JSON.parse(String(init.body)) as { text: string; language: string };
    requests.push({ ...body, signal: init.signal });
    return speech(body.text);
  });
  const states: string[] = [];
  const playback = new SpeechPlayback(state => states.push(state));
  t.after(async () => {
    playback.stop(); stopPlayback(); await settle();
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else Reflect.deleteProperty(globalThis, key);
    }
  });
  return {
    playback, requests, states, urls, revoked, timers,
    timeout: () => { for (const [id, timer] of [...timers]) { assert.equal(timer.ms, 120000); timers.delete(id); timer.callback(); } },
  };
}

test("every verified chunk must finish before playback resolves, preserving all reply text", async t => {
  const h = harness(t), text = "Read this complete request. ".repeat(340) + "确认？";
  let completed = false;
  const playing = h.playback.play(text, "zh").then(() => { completed = true; });
  await settle();
  let index = 0;
  while (!completed) {
    assert.ok(index < 5, "bounded reply must finish");
    assert.equal(h.requests.length, index + 1);
    assert.equal(h.states.at(-1), "playing");
    assert.equal(completed, false);
    AudioOutput.instances[index++].finish(); await settle();
  }
  await playing;
  assert.equal(h.requests.map(request => request.text).join(""), text);
  assert.ok(h.requests.every(request => request.text.length <= 4000 && request.language === "zh"));
  assert.ok(index > 1);
  assert.equal(h.states.at(-1), "idle");
  assert.deepEqual(h.revoked, h.urls);
  assert.equal(h.timers.size, 0);
});

test("stopping a pending fetch rejects immediately and cannot construct late audio", async t => {
  const speech = Promise.withResolvers<Response>(), h = harness(t, () => speech.promise);
  const playing = h.playback.play("Original reply"), rejected = assert.rejects(playing, { name: "AbortError" });
  h.playback.stop(); await rejected;
  assert.equal(h.requests[0].signal?.aborted, true);
  assert.equal(h.states.at(-1), "idle");
  speech.resolve(wav()); await settle();
  assert.deepEqual(AudioOutput.instances, []);
  assert.deepEqual(h.urls, []);
  assert.equal(h.timers.size, 0);
});

test("stopping while decoding a response prevents a late blob from becoming audio", async t => {
  const blob = Promise.withResolvers<Blob>(), response = wav();
  t.mock.method(response, "blob", () => blob.promise);
  const h = harness(t, async () => response);
  const playing = h.playback.play("Reply"), rejected = assert.rejects(playing, { name: "AbortError" });
  await settle(); h.playback.stop(); await rejected;
  blob.resolve(new Blob(["audio"])); await settle();
  assert.deepEqual(AudioOutput.instances, []);
  assert.deepEqual(h.urls, []);
});

test("stopping active playback clears handlers, source, timer and object URL", async t => {
  const h = harness(t), playing = h.playback.play("A ".repeat(3000));
  const rejected = assert.rejects(playing, { name: "AbortError" });
  await settle();
  const audio = AudioOutput.instances[0], lateEnded = audio.onended;
  stopPlayback(); await rejected;
  lateEnded?.(); await settle();
  assert.equal(audio.paused, true); assert.equal(audio.sourceRemoved, true); assert.equal(audio.loaded, true);
  assert.equal(audio.onended, null); assert.equal(audio.onerror, null);
  assert.equal(h.requests.length, 1);
  assert.equal(h.states.at(-1), "idle");
  assert.deepEqual(h.revoked, h.urls);
  assert.equal(h.timers.size, 0);
});

test("cancellation between chunks cannot play the late remaining chunk", async t => {
  const speech = Promise.withResolvers<Response>();
  let count = 0;
  const h = harness(t, async () => ++count === 2 ? speech.promise : wav());
  const playing = h.playback.play("A ".repeat(3000)), rejected = assert.rejects(playing, { name: "AbortError" });
  await settle(); AudioOutput.instances[0].finish(); await settle();
  assert.equal(h.requests.length, 2);
  h.playback.stop(); await rejected;
  speech.resolve(wav()); await settle();
  assert.equal(AudioOutput.instances.length, 1);
  assert.equal(h.requests[1].signal?.aborted, true);
  assert.deepEqual(h.revoked, h.urls);
});

test("replacement owns playback even after the stopped request resolves late", async t => {
  const speech = Promise.withResolvers<Response>(), h = harness(t, text => text === "Original reply" ? speech.promise : Promise.resolve(wav()));
  const playing = h.playback.play("Original reply"), rejected = assert.rejects(playing, { name: "AbortError" });
  const replacement = new SpeechPlayback(), replacing = replacement.play("Replacement reply");
  await rejected; await settle();
  speech.resolve(wav()); await settle();
  assert.equal(AudioOutput.instances.length, 1);
  assert.equal(AudioOutput.instances[0].paused, false);
  assert.equal(h.requests[0].signal?.aborted, true);
  assert.equal(h.requests[1].signal?.aborted, false);
  AudioOutput.instances[0].finish(); await replacing;
  assert.deepEqual(h.revoked, h.urls);
});

for (const phase of ["fetching", "playing"] as const) {
  test(`speech timeout cancels ${phase} without accepting late completion`, async t => {
    const speech = Promise.withResolvers<Response>(), h = harness(t, () => phase === "fetching" ? speech.promise : Promise.resolve(wav()));
    const playing = h.playback.play("Readback"), rejected = assert.rejects(playing, /timed out/);
    await settle(); h.timeout(); await rejected;
    speech.resolve(wav()); await settle();
    assert.equal(h.requests[0].signal?.aborted, true);
    assert.equal(h.states.at(-1), "idle");
    if (phase === "fetching") assert.deepEqual(AudioOutput.instances, []);
    else { assert.equal(AudioOutput.instances[0].paused, true); assert.equal(AudioOutput.instances[0].onended, null); }
    assert.deepEqual(h.revoked, h.urls);
    assert.equal(h.timers.size, 0);
  });
}

for (const failure of ["provider mismatch", "wrong content type", "network", "decoder", "muted", "zero volume", "autoplay blocked"] as const) {
  test(`${failure} rejects playback rather than completing or fetching another chunk`, async t => {
    const h = harness(t, async () => {
      if (failure === "network") throw new Error("Speech connection failed.");
      if (failure === "provider mismatch") return Response.json({ error: "AI speech differed from the verified application text." }, { status: 502 });
      if (failure === "wrong content type") return Response.json({ audio: "not WAV" });
      return wav();
    });
    AudioOutput.blocked = failure === "autoplay blocked";
    const playing = h.playback.play("A ".repeat(3000));
    const expected = failure === "provider mismatch" ? /differed/ : failure === "wrong content type" ? /verified WAV/ : failure === "network" ? /connection failed/ : failure === "decoder" ? /could not be played/ : failure === "autoplay blocked" ? /blocked/ : /inaudible/;
    const rejected = assert.rejects(playing, expected);
    await settle();
    if (failure === "decoder") AudioOutput.instances[0].onerror?.();
    if (failure === "muted" || failure === "zero volume") {
      AudioOutput.instances[0].muted = failure === "muted";
      AudioOutput.instances[0].volume = failure === "zero volume" ? 0 : 1;
      AudioOutput.instances[0].finish();
    }
    await rejected;
    assert.equal(h.requests.length, 1);
    assert.equal(h.states.at(-1), "idle");
    assert.equal(h.requests[0].signal?.aborted, true);
    assert.deepEqual(h.revoked, h.urls);
    assert.equal(h.timers.size, 0);
  });
}
