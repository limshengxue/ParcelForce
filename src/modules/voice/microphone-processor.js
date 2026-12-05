/** Map microphone RMS from -60 dBFS..0 dBFS to 0..100; digital silence is 0. */
export function microphoneLevel(rms) {
  return rms > 0 ? Math.max(0, Math.min(100, (20 * Math.log10(rms) + 60) / 0.6)) : 0;
}

/**
 * Mono, fixed-delay gate shared by the worklet and deterministic audio tests.
 * A qualifying block releases its 100 ms prefix and 450 ms of softer trailing
 * audio. An utterance that never qualifies emits only digital silence.
 */
export class MicrophoneGateDSP {
  /** @param {number} sampleRate @param {number} threshold */
  constructor(sampleRate, threshold) {
    this.delay = Math.max(1, Math.round(sampleRate * 0.1));
    this.hold = Math.round(sampleRate * 0.45);
    this.buffer = new Float32Array(this.delay);
    this.threshold = threshold;
    this.muted = false;
    this.position = 0;
    this.openFrom = Infinity;
    this.openUntil = -1;
  }

  /** @param {number} threshold @param {boolean} muted */
  configure(threshold, muted) {
    this.threshold = threshold;
    this.muted = muted;
    this.buffer.fill(0);
    this.position = 0;
    this.openFrom = Infinity;
    this.openUntil = -1;
  }

  /**
   * No allocation on the audio rendering thread, including silent input blocks.
   * @param {Float32Array | Float64Array | undefined} input
   * @param {Float32Array | Float64Array} output
   */
  process(input, output) {
    if (this.muted) { output.fill(0); return; }
    let power = 0;
    if (input) for (let i = 0; i < input.length; i++) power += input[i] * input[i];
    const rms = input?.length ? Math.sqrt(power / input.length) : 0;
    // Even at threshold 0, real silence must never qualify or extend a hold.
    if (rms > 0 && microphoneLevel(rms) >= this.threshold) {
      if (this.openFrom === Infinity || this.position - this.delay > this.openUntil) this.openFrom = this.position - this.delay;
      this.openUntil = this.position + output.length - 1 + this.hold;
    }
    for (let i = 0; i < output.length; i++) {
      const slot = this.position % this.delay;
      const delayed = this.buffer[slot];
      this.buffer[slot] = input?.[i] ?? 0;
      const sourcePosition = this.position - this.delay;
      output[i] = sourcePosition >= this.openFrom && sourcePosition <= this.openUntil ? delayed : 0;
      this.position++;
    }
  }
}

// Importing this same asset in Node tests must not require worklet globals.
if (typeof globalThis.AudioWorkletProcessor === "function" && typeof globalThis.registerProcessor === "function") {
  class MicrophoneGateProcessor extends globalThis.AudioWorkletProcessor {
    constructor(options) {
      super();
      this.gate = new MicrophoneGateDSP(globalThis.sampleRate, options.processorOptions.threshold);
      this.gate.configure(options.processorOptions.threshold, options.processorOptions.muted);
      this.port.onmessage = event => {
        const { threshold, muted, revision } = event.data;
        this.gate.configure(threshold, muted);
        this.port.postMessage({ revision });
      };
    }
    process(inputs, outputs) {
      const output = outputs[0]?.[0];
      if (output) this.gate.process(inputs[0]?.[0], output);
      return true;
    }
  }
  globalThis.registerProcessor("live-microphone-gate", MicrophoneGateProcessor);
}
