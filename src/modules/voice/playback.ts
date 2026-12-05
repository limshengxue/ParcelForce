import { claimPlayback, jsonBody, speechChunks } from "./client";
import type { VoiceLanguage } from "./types";

type PlaybackState = "idle" | "loading" | "playing";
interface Playback {
  controller: AbortController;
  reject: (error: unknown) => void;
  audio?: HTMLAudioElement;
  url?: string;
  timeout?: number;
  release?: () => void;
}
const stopped = () => new DOMException("Speech playback stopped.", "AbortError");

/** One cancellable lease covers fetching and playing every verified speech chunk. */
export class SpeechPlayback {
  private current?: Playback;
  constructor(private onState?: (state: PlaybackState) => void) {}

  play(text: string, language: VoiceLanguage = "auto"): Promise<void> {
    this.stop();
    const cancellation = Promise.withResolvers<never>();
    const active: Playback = { controller: new AbortController(), reject: cancellation.reject };
    this.current = active;
    active.release = claimPlayback(active, () => this.stop());
    const run = this.run(active, text, language);
    return Promise.race([run, cancellation.promise]).finally(() => {
      if (this.current === active) {
        this.current = undefined;
        this.clean(active);
        this.onState?.("idle");
      }
    });
  }

  stop(): void {
    const active = this.current;
    if (!active) return;
    this.current = undefined;
    active.reject(stopped());
    this.clean(active);
    this.onState?.("idle");
  }

  private cleanAudio(active: Playback): void {
    if (active.audio) {
      active.audio.onended = null;
      active.audio.onerror = null;
      active.audio.pause();
      active.audio.removeAttribute("src");
      active.audio.load();
      active.audio = undefined;
    }
    if (active.url) { URL.revokeObjectURL(active.url); active.url = undefined; }
  }

  private clean(active: Playback): void {
    active.controller.abort();
    window.clearTimeout(active.timeout);
    this.cleanAudio(active);
    active.release?.();
    active.release = undefined;
  }

  private assertCurrent(active: Playback): void {
    if (this.current !== active) throw stopped();
  }

  private async run(active: Playback, text: string, language: VoiceLanguage): Promise<void> {
    for (const chunk of speechChunks(text)) {
      this.assertCurrent(active);
      this.onState?.("loading");
      this.assertCurrent(active);
      const timeout = active.timeout = window.setTimeout(() => {
        if (this.current !== active) return;
        active.reject(new Error("AI speech timed out. No spoken confirmation is ready."));
        this.stop();
      }, 120000);
      try {
        const response = await fetch("/api/voice/speech", { ...jsonBody({ text: chunk, language }), signal: active.controller.signal, cache: "no-store" });
        this.assertCurrent(active);
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(body?.error || `Speech playback failed (${response.status}).`);
        }
        if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "audio/wav") {
          throw new Error("AI speech returned no verified WAV audio. No spoken confirmation is ready.");
        }
        const blob = await response.blob();
        this.assertCurrent(active);
        active.url = URL.createObjectURL(blob);
        const audio = active.audio = new Audio(active.url);
        const ended = Promise.withResolvers<void>();
        const abort = () => ended.reject(stopped());
        active.controller.signal.addEventListener("abort", abort, { once: true });
        audio.onended = () => {
          if (audio.muted || audio.volume === 0) ended.reject(new Error("AI speech was inaudible. No spoken confirmation is ready."));
          else ended.resolve();
        };
        audio.onerror = () => ended.reject(new Error("AI speech could not be played. No spoken confirmation is ready."));
        try {
          await Promise.all([audio.play().then(
            () => { this.assertCurrent(active); this.onState?.("playing"); },
            error => {
              if (error instanceof DOMException && error.name === "NotAllowedError") throw new Error("Browser speech playback was blocked. Allow sound, then record again; no spoken confirmation is ready.");
              throw error;
            },
          ), ended.promise]);
          this.assertCurrent(active);
        } finally {
          active.controller.signal.removeEventListener("abort", abort);
          this.cleanAudio(active);
        }
      } finally { window.clearTimeout(timeout); }
    }
  }
}
