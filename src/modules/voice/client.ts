import type { VoiceContext, VoiceLimits, VoicePending, VoiceTurnResult } from "./types";
import { verbatimSpeechInstructions } from "./rendering";
import { MicrophoneGate } from "./microphone";
import { getLiveVoiceThreshold, subscribeLiveVoiceThreshold } from "./preferences";

export async function voiceJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const body = await response.json().catch(() => { throw new Error("Voice returned no confirmed response. Check saved history before sending again."); });
  if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : `Voice request failed (${response.status}).`);
  return body as T;
}
export const jsonBody = (value: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(value) });
export const voiceError = (error: unknown): string => error instanceof DOMException && error.name === "NotAllowedError"
  ? "Microphone permission is blocked. Allow microphone access in your browser's site settings, then start again. Text remains available."
  : error instanceof DOMException && error.name === "NotFoundError" ? "No microphone was found. Connect a microphone and start again."
  : error instanceof Error ? error.message : "Voice is unavailable. You can still type your message.";
/** Keep the entire reply playable while honoring each speech request's text bound. */
export function* speechChunks(text: string): Generator<string> {
  let offset = 0;
  while (text.length - offset > 4000) {
    let end = offset + 4000;
    const boundary = Math.max(text.lastIndexOf("\n", end - 1), text.lastIndexOf(" ", end - 1), text.lastIndexOf("。", end - 1));
    if (boundary > offset + 2000) end = boundary + 1;
    else if (text.charCodeAt(end - 1) >= 0xd800 && text.charCodeAt(end - 1) <= 0xdbff) end--;
    yield text.slice(offset, end);
    offset = end;
  }
  if (offset < text.length) yield offset === 0 ? text : text.slice(offset);
}

let playback: { owner: object; stop: () => void } | undefined;
/** Includes pending speech fetches, so a late response can never restart old audio. */
export function claimPlayback(owner: object, stop: () => void): () => void {
  const previous = playback;
  playback = { owner, stop };
  if (previous?.owner !== owner) previous?.stop();
  return () => { if (playback?.owner === owner) playback = undefined; };
}
export function stopPlayback(): void {
  const previous = playback;
  playback = undefined;
  previous?.stop();
}
let microphone: { owner: object; stop: () => void } | undefined;
export function claimMicrophone(owner: object, stop: () => void): () => void {
  const previous = microphone;
  microphone = { owner, stop };
  if (previous?.owner !== owner) previous?.stop();
  return () => { if (microphone?.owner === owner) microphone = undefined; };
}
export interface VoiceRecovery { text: string; uncertain: boolean; sessionId?: string; itemId?: string; unsubmittedText?: string }
// Ephemeral unsent text, scoped to the original conversation. Never audio or saved history.
const retained = new Map<string, VoiceRecovery>();
const recoveryKey = (context: VoiceContext) => context.screen === "tower" ? `tower:${context.threadId}` : `${context.screen}:${context.participant.id}:${context.requestId ?? ""}`;
export function retainVoiceText(context: VoiceContext, value: VoiceRecovery): void {
  if (!value.text) return;
  const key = recoveryKey(context), previous = retained.get(key);
  if (!previous) retained.set(key, value);
  else if (previous.uncertain && !value.uncertain) retained.set(key, { ...previous, unsubmittedText: [previous.unsubmittedText, value.text].filter(Boolean).join("\n") });
  else if (!previous.uncertain && value.uncertain) retained.set(key, { ...value, unsubmittedText: [previous.text, value.unsubmittedText].filter(Boolean).join("\n") });
  else retained.set(key, { ...value, text: `${previous.text}\n${value.text}` });
}
export function takeVoiceText(context: VoiceContext): VoiceRecovery | undefined {
  const key = recoveryKey(context), value = retained.get(key);
  retained.delete(key);
  return value;
}
const normalizedSpeech = (text: string) => text.normalize("NFC").replace(/[。！？、，；“”「」]/gu, " ").replace(/[.,!?;](?=\s|$)/gu, " ").replace(/\s+/gu, " ").trim();

/** Authorization is captured at speech START, never when delayed transcription arrives. */
export class ReadbackGate {
  private current?: { token: string; pendingId?: string; responseId?: string; generated: boolean; drained: boolean; audible: boolean; verified: boolean };
  private ready?: string;
  begin(token: string, pendingId?: string): void {
    this.ready = undefined;
    this.current = { token, pendingId, generated: false, drained: false, audible: false, verified: false };
  }
  created(token: string, responseId: string): boolean {
    if (this.current?.token !== token) return false;
    this.current.responseId = responseId;
    return true;
  }
  generated(responseId: string, completed: boolean): void {
    if (this.current?.responseId !== responseId) return;
    if (!completed) { this.interrupt(); return; }
    this.current.generated = true;
    this.complete();
  }
  audible(responseId: string): void {
    if (this.current?.responseId !== responseId) return;
    this.current.audible = true;
    this.complete();
  }
  drained(responseId: string): void {
    if (this.current?.responseId !== responseId) return;
    this.current.drained = true;
    this.complete();
  }
  verified(responseId: string, matches: boolean): void {
    if (this.current?.responseId !== responseId) return;
    if (!matches) { this.interrupt(); return; }
    this.current.verified = true;
    this.complete();
  }
  private complete(): void {
    const current = this.current;
    if (current?.generated && current.drained && current.audible && current.verified) this.ready = current.pendingId;
  }
  speech(): string | undefined {
    const ready = this.ready;
    this.interrupt();
    return ready;
  }
  interrupt(): void { this.current = undefined; this.ready = undefined; }
}

export type LiveState = "connecting" | "listening" | "thinking" | "speaking" | "muted" | "ended" | "error";
export interface LiveView { state: LiveState; transcript?: string; reply?: string; pending?: VoicePending | null; error?: string; warning?: string; remainingMs?: number; canCheck?: boolean; checking?: boolean; uncertainText?: string }
interface Turn { itemId: string; text?: string; readbackId?: string; interrupted: boolean }
interface ProviderEvent {
  type: string; item_id?: string; transcript?: string; response_id?: string;
  response?: { id?: string; status?: string; metadata?: { voice_token?: string } };
  error?: { message?: string; code?: string };
}

/** Realtime is a transcription/speech transport only. All application decisions go to /turn. */
export class LiveVoice {
  private closed = false;
  private stream?: MediaStream;
  private microphoneGate?: MicrophoneGate;
  private unsubscribeThreshold?: () => void;
  private peer?: RTCPeerConnection;
  private channel?: RTCDataChannel;
  private audio?: HTMLAudioElement;
  private sessionId?: string;
  private releasedSessionId?: string;
  private timer?: number;
  private processingTimer?: number;
  private drainTimer?: number;
  private startTimer?: number;
  private request?: AbortController;
  private expires = 0;
  private lastActivity = Date.now();
  private working = false;
  private muted = false;
  private speaking = false;
  private userSpeaking = false;
  private epoch = 0;
  private response?: { token: string; id?: string; generated: boolean; audible: boolean; drained: boolean; expected: string; verified: boolean };
  private releasePlayback?: () => void;
  private releaseMicrophone?: () => void;
  private gate = new ReadbackGate();
  private turns = new Map<string, Turn>();
  private seen = new Set<string>();
  private activeTurn?: Turn;
  private uncertain?: Turn;
  private disposed = false;
  private view: LiveView = { state: "connecting" };
  constructor(private context: VoiceContext, private limits: VoiceLimits,
    private callbacks: { view: (view: LiveView) => void; result: (result: VoiceTurnResult) => void }) {}
  get active(): boolean { return !this.closed; }
  private publish(change: Partial<LiveView>): void {
    if (this.closed) return;
    this.view = { ...this.view, ...change };
    this.callbacks.view(this.view);
  }
  private idle(): void {
    this.lastActivity = Date.now();
    this.publish({ state: this.muted ? "muted" : "listening" });
  }
  private send(event: unknown): void {
    if (this.channel?.readyState === "open") this.channel.send(JSON.stringify(event));
  }
  async start(): Promise<void> {
    if (this.closed) return;
    try {
      stopPlayback();
      this.releaseMicrophone = claimMicrophone(this, () => this.end("Microphone moved to another voice panel. Start explicitly to resume here."));
      this.startTimer = window.setTimeout(() => this.fail("Voice connection timed out. Microphone stopped; reconnect explicitly to try again."), 30000);
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } });
      if (this.closed) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      stream.getAudioTracks().forEach(track => {
        track.enabled = !this.muted;
        track.onended = () => this.fail("Microphone disconnected. Reconnect explicitly or continue by text.");
      });
      const microphoneGate = this.microphoneGate = new MicrophoneGate(stream, getLiveVoiceThreshold(), this.muted, message => this.fail(message));
      this.unsubscribeThreshold = subscribeLiveVoiceThreshold(() => {
        if (this.closed) return;
        try {
          if (microphoneGate.setThreshold(getLiveVoiceThreshold())) this.clearUnfinishedInput();
        } catch (error) { this.fail(voiceError(error)); }
      });
      // Re-read after subscribing so a concurrent browser setting change cannot be missed.
      microphoneGate.setThreshold(getLiveVoiceThreshold());
      const processed = await microphoneGate.start();
      if (this.closed || !processed) return;
      const peer = this.peer = new RTCPeerConnection();
      const audio = this.audio = new Audio();
      audio.autoplay = true;
      audio.onplaying = () => {
        const response = this.response;
        if (response?.id && !audio.paused) { response.audible = true; this.gate.audible(response.id); }
      };
      audio.onerror = () => this.fail("AI speech could not be played. No spoken confirmation is ready; use text or reconnect.");
      peer.ontrack = event => {
        if (this.closed) return;
        audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        void audio.play().catch(() => { if (!this.closed) this.fail("Browser audio playback was blocked. Allow sound, then reconnect; no spoken confirmation was authorized."); });
      };
      processed.getTracks().forEach(track => peer.addTrack(track, processed));
      peer.onconnectionstatechange = () => {
        if (!this.closed && ["failed", "disconnected", "closed"].includes(peer.connectionState)) this.fail("Live voice disconnected. Reconnect to continue.");
      };
      const channel = this.channel = peer.createDataChannel("oai-events");
      channel.onmessage = event => {
        if (this.closed) return;
        try { this.event(JSON.parse(event.data) as ProviderEvent); }
        catch (error) { this.fail(voiceError(error)); }
      };
      channel.onerror = () => this.fail("Live voice data connection failed. Check saved history before sending again, then reconnect explicitly.");
      channel.onclose = () => { if (!this.closed) this.fail("Live voice ended unexpectedly. Reconnect explicitly to start a new session."); };
      channel.onopen = () => { if (!this.closed) { window.clearTimeout(this.startTimer); this.idle(); } };
      const offer = await peer.createOffer();
      if (this.closed) return;
      await peer.setLocalDescription(offer);
      if (this.closed) return;
      // Do not abort this fetch: a late session result must still be hung up by ID.
      const session = await voiceJSON<{ id: string; sdp: string; expiresAt: string; limits: VoiceLimits }>("/api/voice/session", jsonBody({ sdp: offer.sdp, context: this.context, language: "en" }));
      if (this.closed) { this.hangup(session.id); return; }
      this.sessionId = session.id;
      this.limits = session.limits;
      this.expires = Math.min(Date.parse(session.expiresAt), Date.now() + session.limits.sessionMs);
      await peer.setRemoteDescription({ type: "answer", sdp: session.sdp });
      if (this.closed) return;
      this.timer = window.setInterval(() => {
        const now = Date.now(), remaining = this.expires - now;
        if (remaining <= 0) { this.end("Session time limit reached. Start a new session to continue."); return; }
        if (!this.working && !this.speaking && !this.userSpeaking && !this.turns.size && now - this.lastActivity >= this.limits.idleMs) { this.end("Voice ended after inactivity. Start again when ready."); return; }
        this.publish({ remainingMs: remaining, warning: remaining <= Math.min(60000, this.limits.sessionMs / 5) ? "Live session ends soon. Finish this exchange or continue by text." : undefined });
      }, Math.min(1000, this.limits.idleMs, this.limits.sessionMs));
    } catch (error) { if (!this.closed) this.fail(voiceError(error)); }
  }
  private armProcessing(): void {
    window.clearTimeout(this.processingTimer);
    this.processingTimer = window.setTimeout(() => this.fail("Voice processing timed out. Reconnect to continue; check any pending saved outcome first."), 120000);
  }
  private event(event: ProviderEvent): void {
    if (this.muted && (event.type.startsWith("input_audio_buffer.speech_") || event.type.startsWith("conversation.item.input_audio_transcription."))) {
      if (event.item_id) this.seen.add(event.item_id);
      return;
    }
    if (event.type === "input_audio_buffer.speech_started" && event.item_id) {
      if (this.seen.has(event.item_id) || this.turns.has(event.item_id)) return;
      const interrupted = this.speaking || this.working || this.turns.size > 0;
      const readbackId = this.gate.speech();
      this.epoch++;
      this.interruptSpeech();
      this.userSpeaking = true;
      this.turns.set(event.item_id, { itemId: event.item_id, readbackId, interrupted });
      this.armProcessing();
      this.publish({ state: this.muted ? "muted" : "listening" });
    } else if (event.type === "input_audio_buffer.speech_stopped") {
      if (!this.userSpeaking) return;
      this.userSpeaking = false;
      this.publish({ state: "thinking" });
    } else if (event.type === "conversation.item.input_audio_transcription.completed" && event.item_id && typeof event.transcript === "string") {
      if (this.seen.has(event.item_id)) return;
      const turn = this.turns.get(event.item_id) ?? { itemId: event.item_id, interrupted: true };
      turn.text = event.transcript.trim();
      this.turns.set(event.item_id, turn);
      this.publish({ transcript: turn.text });
      void this.process();
    } else if (event.type === "conversation.item.input_audio_transcription.failed") {
      this.fail("Speech could not be transcribed. No new request was submitted for this audio; untranscribed audio cannot be recovered.");
    } else if (event.type === "response.created" && event.response?.id) {
      const token = event.response.metadata?.voice_token;
      if (!token || !this.response || !this.gate.created(token, event.response.id)) {
        this.send({ type: "response.cancel", response_id: event.response.id });
        this.interruptSpeech();
        this.send({ type: "output_audio_buffer.clear" });
        return;
      }
      this.response.id = event.response.id;
    } else if (event.type === "output_audio_buffer.started" && event.response_id === this.response?.id) {
      this.publish({ state: "speaking" });
      const audio = this.audio;
      if (audio && !audio.paused) {
        this.response!.audible = true;
        this.gate.audible(event.response_id!);
      }
    } else if (event.type === "response.output_audio_transcript.done" && event.response_id && this.response && event.response_id === this.response.id && typeof event.transcript === "string") {
      const matches = normalizedSpeech(event.transcript) === normalizedSpeech(this.response.expected);
      this.gate.verified(event.response_id, matches);
      if (!matches) {
        this.interruptSpeech(); this.idle();
        this.publish({ warning: "AI speech differed from the saved reply. Please repeat your request." });
        return;
      }
      this.response.verified = true;
    } else if (event.type === "response.done" && event.response?.id && event.response.id === this.response?.id) {
      const complete = event.response.status === "completed";
      this.gate.generated(event.response.id, complete);
      if (!complete) { this.fail("AI speech did not finish. No spoken confirmation is ready. The saved text is kept; reconnect explicitly."); return; }
      this.response!.generated = true;
      this.finishSpeech();
    } else if (event.type === "output_audio_buffer.stopped" && event.response_id === this.response?.id) {
      this.response!.drained = true;
      this.finishSpeech();
    } else if (event.type === "output_audio_buffer.cleared" && event.response_id === this.response?.id) {
      this.interruptSpeech();
      if (!this.working && !this.userSpeaking) this.idle();
    } else if (event.type === "error") {
      // A cancel may race an already completed response. It must not reconnect or replay.
      if (event.error?.code !== "response_cancel_not_active") this.fail(event.error?.message ?? "The voice provider reported an error. Reconnect explicitly.");
    }
  }
  private async process(): Promise<void> {
    if (this.closed || this.working) return;
    const turn = this.turns.values().next().value as Turn | undefined;
    if (!turn || turn.text === undefined) return;
    this.turns.delete(turn.itemId);
    this.seen.add(turn.itemId);
    if (!turn.text) {
      this.publish({ warning: "No intelligible speech was detected. Nothing was submitted." });
      if (this.turns.size) void this.process(); else { clearTimeout(this.processingTimer); this.idle(); }
      return;
    }
    if (turn.text.length > 4000) { this.activeTurn = turn; this.fail("That voice message is too long. Please use a shorter message."); return; }
    if (!this.sessionId) { this.activeTurn = turn; this.fail("Voice is not ready. Reconnect and repeat your message."); return; }
    this.activeTurn = turn;
    this.working = true;
    this.interruptSpeech();
    const epoch = this.epoch;
    this.armProcessing();
    this.publish({ state: "thinking" });
    const controller = this.request = new AbortController();
    try {
      const result = await voiceJSON<VoiceTurnResult>("/api/voice/turn", { ...jsonBody({ sessionId: this.sessionId, itemId: turn.itemId, text: turn.text, ...(turn.readbackId ? { readbackId: turn.readbackId } : {}), interrupted: turn.interrupted }), signal: controller.signal });
      if (this.closed) return;
      this.activeTurn = undefined;
      this.callbacks.result(result);
      if (this.context.screen === "tower" && result.tower && result.tower.threadId !== this.context.threadId) {
        this.end("This exchange continued in another saved conversation. Start voice again in that conversation.");
        return;
      }
      if (this.closed) return;
      this.publish({ reply: result.reply, pending: result.pending });
      if (epoch === this.epoch && !this.turns.size && !this.userSpeaking && result.spoken.trim()) this.speak(result);
      else this.idle();
    } catch (error) {
      if (!this.closed) this.fail(`${voiceError(error)} Check the saved outcome before trying again.`);
    } finally {
      this.working = false;
      if (!this.closed) {
        if (!this.speaking && !this.userSpeaking && !this.turns.size) clearTimeout(this.processingTimer);
        void this.process();
      }
    }
  }
  private speak(result: VoiceTurnResult): void {
    const token = crypto.randomUUID();
    this.response = { token, generated: false, audible: false, drained: false, expected: result.spoken, verified: false };
    this.gate.begin(token, result.pending?.id);
    this.speaking = true;
    this.releasePlayback = claimPlayback(this, () => { this.interruptSpeech(); if (!this.closed && !this.working) this.idle(); });
    this.audio!.muted = false;
    this.armProcessing();
    this.publish({ state: "speaking" });
    // GA response.create: isolated input, audio-only output, no tools, no default conversation.
    // https://developers.openai.com/api/reference/resources/realtime/client-events#response.create
    this.send({ type: "response.create", response: {
      conversation: "none", output_modalities: ["audio"], tools: [], tool_choice: "none",
      metadata: { voice_token: token },
      instructions: verbatimSpeechInstructions(result.spoken, "en"),
      input: [],
    } });
  }
  private finishSpeech(): void {
    const response = this.response;
    if (!response?.generated || !response.drained || !response.id || this.drainTimer) return;
    // WebRTC's stopped event is the audio-buffer drain, not response.done (generation).
    // Allow the browser receiver's measured jitter-buffer tail to finish before readiness.
    void this.peer?.getStats().then(stats => {
      if (this.closed || this.response !== response) return;
      let tailMs = 150;
      stats.forEach(report => {
        if (report.type === "inbound-rtp" && report.kind === "audio" && report.jitterBufferEmittedCount > 0) tailMs = Math.max(tailMs, 1000 * report.jitterBufferDelay / report.jitterBufferEmittedCount);
      });
      if (this.drainTimer) return;
      this.drainTimer = window.setTimeout(() => {
        this.drainTimer = undefined;
        if (this.closed || this.response !== response) return;
        if (response.audible && response.verified && this.audio && !this.audio.paused && !this.audio.muted) this.gate.drained(response.id!);
        else this.publish({ warning: "Audio finished without a verified verbatim read-back. No spoken confirmation is ready; repeat the request or use text." });
        this.response = undefined;
        this.speaking = false;
        this.releasePlayback?.(); this.releasePlayback = undefined;
        clearTimeout(this.processingTimer);
        this.idle();
      }, tailMs);
    }).catch(() => { if (!this.closed) this.fail("Audio completion could not be verified. Reconnect or continue by text; no spoken confirmation is ready."); });
  }
  private interruptSpeech(): void {
    clearTimeout(this.drainTimer); this.drainTimer = undefined;
    this.gate.interrupt();
    const response = this.response;
    if (response?.id && !response.generated) this.send({ type: "response.cancel", response_id: response.id });
    if (response) this.send({ type: "output_audio_buffer.clear" });
    this.response = undefined;
    this.speaking = false;
    if (this.audio) this.audio.muted = true;
    this.releasePlayback?.(); this.releasePlayback = undefined;
  }
  private clearUnfinishedInput(): void {
    this.userSpeaking = false;
    this.send({ type: "input_audio_buffer.clear" });
    for (const [id, turn] of this.turns) if (turn.text === undefined) { this.seen.add(id); this.turns.delete(id); }
    if (!this.working && !this.speaking) window.clearTimeout(this.processingTimer);
  }
  mute(): void {
    if (this.closed) return;
    this.muted = !this.muted;
    this.stream?.getAudioTracks().forEach(track => { track.enabled = !this.muted; });
    this.microphoneGate?.setMuted(this.muted);
    if (this.muted) this.clearUnfinishedInput();
    this.publish({ state: this.muted ? "muted" : this.speaking ? "speaking" : this.working ? "thinking" : "listening" });
    this.lastActivity = Date.now();
  }
  private hangup(id: string): void {
    if (this.releasedSessionId === id) return;
    this.releasedSessionId = id;
    void fetch("/api/voice/session", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }), keepalive: true, cache: "no-store" }).catch(() => { /* Server lease expiration is the fallback when offline. */ });
  }
  /** Explicit receipt lookup never repeats an application turn or confirmation. */
  async checkOutcome(): Promise<void> {
    if (!this.uncertain || !this.sessionId || this.view.checking || this.disposed) return;
    this.view = { ...this.view, checking: true };
    this.callbacks.view(this.view);
    try {
      const query = new URLSearchParams({ sessionId: this.sessionId, itemId: this.uncertain.itemId });
      const response = await fetch(`/api/voice/turn?${query}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (this.disposed) return;
      if (response.status === 202) {
        this.view = { ...this.view, warning: "The original turn is still processing. Check again; do not resubmit it.", checking: false };
      } else if (response.ok) {
        const result = await response.json() as VoiceTurnResult;
        if (this.disposed) return;
        this.uncertain = undefined;
        this.callbacks.result(result);
        this.view = { ...this.view, reply: result.reply, uncertainText: undefined, canCheck: false, checking: false, error: undefined, warning: "Saved outcome checked. Start voice again to continue." };
        this.hangup(this.sessionId); this.sessionId = undefined;
      } else if (response.status === 404) {
        const text = this.uncertain.text;
        this.uncertain = undefined;
        if (text) retainVoiceText(this.context, { text, uncertain: false });
        this.view = { ...this.view, uncertainText: undefined, canCheck: false, checking: false, error: undefined, warning: "That voice message was not sent. Start voice again and repeat it." };
        this.hangup(this.sessionId); this.sessionId = undefined;
      } else if (response.status === 410) {
        this.view = { ...this.view, canCheck: false, checking: false, warning: "Saved outcome expired. Check conversation history before repeating the message." };
        this.hangup(this.sessionId); this.sessionId = undefined;
      } else throw new Error("Could not check the saved outcome. Try checking again before repeating the message.");
    } catch (error) {
      if (this.disposed) return;
      this.view = { ...this.view, checking: false, error: voiceError(error) };
    }
    this.callbacks.view(this.view);
  }
  end(message = "Voice ended."): void {
    if (this.closed) {
      if (this.sessionId) this.hangup(this.sessionId);
      return;
    }
    this.close({ state: "ended", warning: message });
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (!this.closed) {
      const unsent = [...(this.activeTurn && !this.working ? [this.activeTurn] : []), ...this.turns.values()].flatMap(turn => turn.text ? [turn.text] : []);
      if (unsent.length) retainVoiceText(this.context, { text: unsent.join("\n"), uncertain: false });
    }
    const uncertain = this.uncertain ?? (this.working ? this.activeTurn : undefined);
    if (uncertain?.text) retainVoiceText(this.context, { text: uncertain.text, uncertain: true, sessionId: this.sessionId, itemId: uncertain.itemId });
    this.end();
    if (this.sessionId) { this.hangup(this.sessionId); this.sessionId = undefined; }
  }
  private fail(error: string): void { this.close({ state: "error", error }); }
  private close(change: Partial<LiveView>): void {
    if (this.closed) return;
    this.closed = true;
    this.interruptSpeech();
    window.clearInterval(this.timer); window.clearTimeout(this.processingTimer); window.clearTimeout(this.startTimer);
    this.request?.abort();
    this.unsubscribeThreshold?.(); this.unsubscribeThreshold = undefined;
    this.microphoneGate?.close(); this.microphoneGate = undefined;
    this.stream?.getTracks().forEach(track => track.stop());
    this.releaseMicrophone?.(); this.releaseMicrophone = undefined;
    this.channel?.close(); this.peer?.close();
    if (this.audio) { this.audio.pause(); this.audio.srcObject = null; }
    // Retain a lease ONLY for receipt reconciliation. All media is already stopped.
    if (this.activeTurn && this.working) this.uncertain = this.activeTurn;
    const unsent = [...(this.activeTurn && !this.working ? [this.activeTurn] : []), ...this.turns.values()].flatMap(turn => turn.text ? [turn.text] : []);
    if (unsent.length && !this.disposed) retainVoiceText(this.context, { text: unsent.join("\n"), uncertain: false });
    if (!this.uncertain && this.sessionId) { this.hangup(this.sessionId); this.sessionId = undefined; }
    this.turns.clear(); this.activeTurn = undefined;
    this.view = { ...this.view, ...change, pending: null, canCheck: !!this.uncertain, uncertainText: this.uncertain?.text };
    if (!this.disposed) this.callbacks.view(this.view);
  }
}
