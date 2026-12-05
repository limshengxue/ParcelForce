import assert from "node:assert/strict";
import { test } from "node:test";
import { MicrophoneGateDSP, microphoneLevel } from "../src/modules/voice/microphone-processor.js";

const amplitude = (level: number) => 10 ** ((level * 0.6 - 60) / 20);
function render(gate: MicrophoneGateDSP, samples: number[], block = 10): number[] {
  const recorded: number[] = [];
  for (let offset = 0; offset < samples.length; offset += block) {
    const input = Float64Array.from(samples.slice(offset, offset + block));
    const output = new Float64Array(input.length);
    gate.process(input, output);
    recorded.push(...output);
  }
  return recorded;
}
const signal = (level: number, length = 1000) => Array.from({ length }, (_, index) => amplitude(level) * (index % 2 ? -1 : 1));
const silent = (samples: number[]) => samples.every(sample => sample === 0);

test("microphone level is logarithmic RMS, not provider confidence or output volume", () => {
  assert.equal(microphoneLevel(0), 0);
  assert.equal(microphoneLevel(0.001), 0);
  assert.equal(microphoneLevel(1), 100);
  assert.equal(microphoneLevel(2), 100);
  assert.ok(Math.abs(microphoneLevel(amplitude(70)) - 70) < 1e-10);
});

for (const level of [69.999, 70, 70.001]) test(`actual DSP ${level < 70 ? "blocks" : "admits"} ${level}% at the inclusive 70% boundary`, () => {
  const gate = new MicrophoneGateDSP(1000, 70);
  // Single-sample analysis blocks make exact-boundary arithmetic independent of
  // floating-point summation order. The same process runs in the worklet.
  const recording = render(gate, [...signal(level), ...Array(700).fill(0)], 1);
  assert.equal(silent(recording), level < 70);
});

test("digital silence cannot qualify even at zero; zero admits nonzero quiet input", () => {
  const gate = new MicrophoneGateDSP(1000, 0);
  assert.equal(silent(render(gate, Array(1000).fill(0))), true);
  assert.equal(silent(render(gate, [...signal(5), ...Array(700).fill(0)])), false);
  assert.equal(silent(render(gate, Array(1000).fill(0))), true);
});

test("100 requires full-scale RMS, including the inclusive full-scale boundary", () => {
  const gate = new MicrophoneGateDSP(1000, 100);
  assert.equal(silent(render(gate, signal(99.99))), true);
  assert.equal(silent(render(gate, [...signal(100), ...Array(700).fill(0)])), false);
});

test("brief high peaks below the RMS threshold still produce only silence", () => {
  const gate = new MicrophoneGateDSP(48000, 70);
  const input = Array.from({ length: 128 * 100 }, (_, index) => index % 128 === 0 ? 1 : 0);
  assert.equal(silent(render(gate, [...input, ...Array(128 * 200).fill(0)], 128)), true);
});

test("a short qualifying vowel preserves a quiet initial consonant and trailing soft syllables", () => {
  const gate = new MicrophoneGateDSP(1000, 70);
  const prefix = Array(60).fill(0.03);
  const vowel = Array(20).fill(0.25);
  const trailing = Array(350).fill(0.02);
  const recording = render(gate, [...prefix, ...vowel, ...trailing, ...Array(700).fill(0)]);
  assert.equal(silent(recording.slice(0, 100)), true);
  for (let index = 0; index < prefix.length; index++) assert.ok(Math.abs(recording[100 + index] - prefix[index]) < 1e-7);
  assert.ok(Math.abs(recording[160] - 0.25) < 1e-7);
  assert.ok(Math.abs(recording[529] - 0.02) < 1e-7);
});

test("release hold preserves soft gaps but a subsequent quiet-only utterance stays silent", () => {
  const gate = new MicrophoneGateDSP(1000, 70);
  const recording = render(gate, [...Array(20).fill(0.25), ...Array(900).fill(0.03)]);
  assert.ok(Math.abs(recording[569] - 0.03) < 1e-7);
  assert.equal(silent(recording.slice(570)), true);
  assert.equal(silent(render(gate, signal(60))), true);
});

test("threshold changes flush qualification and pre-roll immediately, then admit only new audio", () => {
  const gate = new MicrophoneGateDSP(1000, 70);
  render(gate, Array(20).fill(0.25));
  gate.configure(100, false);
  assert.equal(silent(render(gate, [...signal(65), ...Array(700).fill(0)])), true);
  gate.configure(60, false);
  assert.equal(silent(render(gate, [...signal(65), ...Array(700).fill(0)])), false);
  gate.configure(70, false);
  assert.equal(silent(render(gate, [...signal(65), ...Array(700).fill(0)])), true);
});

test("mute and unmute reset all pending audio and never replay a qualified prefix", () => {
  const gate = new MicrophoneGateDSP(1000, 70);
  render(gate, Array(20).fill(0.25));
  gate.configure(70, true);
  assert.equal(silent(render(gate, signal(100))), true);
  gate.configure(70, false);
  assert.equal(silent(render(gate, [...signal(60), ...Array(700).fill(0)])), true);
  assert.equal(silent(render(gate, [...signal(80), ...Array(700).fill(0)])), false);
});

test("missing microphone blocks emit silence without keeping an old release open", () => {
  const gate = new MicrophoneGateDSP(1000, 70);
  render(gate, Array(20).fill(0.25));
  const output = new Float32Array(1000);
  gate.process(undefined, output);
  assert.equal(output.slice(120).every(sample => sample === 0), true);
  assert.equal(silent(render(gate, signal(60))), true);
});
