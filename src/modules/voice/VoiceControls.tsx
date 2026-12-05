"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LiveVoice, claimMicrophone, retainVoiceText, stopPlayback, takeVoiceText, voiceError, voiceJSON, type LiveView, type VoiceRecovery } from "./client";
import type { VoiceContext, VoiceLanguage, VoiceLimits, VoiceTurnResult } from "./types";
import "./voice.css";

interface VoiceControlsProps {
  context: VoiceContext;
  disabled?: boolean;
  onDictation: (text: string, language: VoiceLanguage) => void;
  onResult: (result: VoiceTurnResult) => void;
  onBusyChange?: (busy: boolean) => void;
  onLiveChange?: (active: boolean) => void;
}
interface VoiceConfiguration { available: boolean; limits: VoiceLimits; error?: string }
interface Recording { recorder?: MediaRecorder; stream?: MediaStream; canceled: boolean; upload?: AbortController; timer?: number; tick?: number; release?: () => void }
const stateLabels = { connecting: "Connecting…", listening: "Listening", thinking: "Thinking…", speaking: "Speaking", muted: "Microphone muted", ended: "Voice ended", error: "Voice disconnected" };

function VoiceIcon({ kind }: { kind: "wave" | "mic" | "muted" | "cancel" | "end" | "options" }) {
  let shape;
  switch (kind) {
    case "wave": shape = <path d="M4 10v4m4-7v10m4-13v16m4-13v10m4-7v4" />; break;
    case "mic": shape = <><rect x="9" y="3" width="6" height="12" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8" /></>; break;
    case "muted": shape = <><path d="m3 3 18 18M9 9v3a3 3 0 0 0 5 2M9 5a3 3 0 0 1 6 0v4M5 10v2a7 7 0 0 0 12 5M19 10v2M12 19v3m-4 0h8" /></>; break;
    case "cancel": shape = <path d="m6 6 12 12M6 18 18 6" />; break;
    case "end": shape = <rect x="6" y="6" width="12" height="12" rx="2" />; break;
    case "options": shape = <><path d="M4 7h16M4 17h16" /><circle cx="9" cy="7" r="2" /><circle cx="15" cy="17" r="2" /></>; break;
  }
  return <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">{shape}</svg>;
}

export default function VoiceControls(props: VoiceControlsProps) {
  const { context, disabled = false } = props;
  const contextKey = JSON.stringify(context);
  const callbacks = useRef(props);
  callbacks.current = props;
  const [configuration, setConfiguration] = useState<VoiceConfiguration | null>(null);
  const [language, setLanguage] = useState<VoiceLanguage>("auto");
  const [view, setView] = useState<LiveView | null>(null);
  const [recordingState, setRecordingState] = useState<"idle" | "starting" | "recording" | "transcribing">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [muted, setMuted] = useState(false);
  const [pendingDictation, setPendingDictation] = useState<{ text: string; language: VoiceLanguage } | null>(null);
  const [retainedOutcome, setRetainedOutcome] = useState<VoiceRecovery | null>(null);
  const [checkingRetained, setCheckingRetained] = useState(false);
  const retainedRef = useRef(retainedOutcome);
  retainedRef.current = retainedOutcome;
  const live = useRef<LiveVoice>();
  const recording = useRef<Recording>();
  const configurationRequest = useRef<AbortController>();
  const generation = useRef(0);
  const activeKey = useRef(contextKey);
  activeKey.current = contextKey;
  const languageId = useId();
  const options = useRef<HTMLDetailsElement>(null);
  const active = !!view && !["error", "ended"].includes(view.state);
  const busy = recordingState !== "idle" || active;
  const needsReceipt = !!view?.canCheck || !!retainedOutcome?.sessionId;

  const cancelRecording = () => {
    const capture = recording.current;
    recording.current = undefined;
    if (capture) {
      capture.canceled = true;
      capture.upload?.abort();
      window.clearTimeout(capture.timer); window.clearInterval(capture.tick);
      if (capture.recorder?.state === "recording") capture.recorder.stop();
      capture.release?.();
      capture.stream?.getTracks().forEach(track => track.stop());
    }
    setRecordingState("idle");
  };
  const endVoice = (reason = "Voice ended.") => {
    generation.current++;
    cancelRecording();
    live.current?.end(reason);
    stopPlayback();
  };
  const configure = async () => {
    configurationRequest.current?.abort();
    const controller = configurationRequest.current = new AbortController();
    if (!window.isSecureContext || typeof navigator.mediaDevices?.getUserMedia !== "function") {
      setError("Voice requires HTTPS or localhost, a microphone, and desktop Chrome or Edge.");
      return;
    }
    setError(""); setConfiguration(null);
    try {
      const result = await voiceJSON<VoiceConfiguration>("/api/voice/session", { signal: controller.signal });
      if (!controller.signal.aborted) setConfiguration(result);
    } catch (failure) { if (!controller.signal.aborted) setError(voiceError(failure)); }
  };
  useEffect(() => {
    void configure();
    return () => configurationRequest.current?.abort();
  }, []);
  useEffect(() => {
    const stop = () => {
      const wasActive = recording.current || live.current?.active;
      endVoice("Voice stopped while this tab was hidden.");
      if (wasActive) setNotice("Voice stopped. Start again to continue.");
    };
    const onVisibility = () => { if (document.visibilityState === "hidden") stop(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", stop);
    const saved = takeVoiceText(context);
    setView(null); setMuted(false); setNotice(""); setPendingDictation(null); setRetainedOutcome(null); setCheckingRetained(false);
    retainedRef.current = null;
    if (window.isSecureContext && typeof navigator.mediaDevices?.getUserMedia === "function") setError("");
    if (saved?.uncertain && saved.sessionId) { retainedRef.current = saved; setRetainedOutcome(saved); }
    else if (saved?.text) setNotice("An unfinished voice message was not sent. Please repeat it.");
    return () => {
      generation.current++;
      cancelRecording();
      if (retainedRef.current) retainVoiceText(context, retainedRef.current);
      live.current?.dispose(); live.current = undefined;
      stopPlayback();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", stop);
    };
  }, [contextKey]);
  useEffect(() => { if (disabled) endVoice("Voice stopped while another action is running."); }, [disabled]);
  useEffect(() => { props.onBusyChange?.(busy); }, [busy, props.onBusyChange]);
  useEffect(() => { props.onLiveChange?.(active); }, [active, props.onLiveChange]);
  useEffect(() => { if (busy && options.current) options.current.open = false; }, [busy]);
  useEffect(() => () => { callbacks.current.onBusyChange?.(false); callbacks.current.onLiveChange?.(false); }, []);

  const insertDictation = (text: string, selectedLanguage: VoiceLanguage) => {
    try {
      callbacks.current.onDictation(text, selectedLanguage);
      setPendingDictation(null); setError("");
    } catch (failure) {
      setPendingDictation({ text, language: selectedLanguage });
      setError(voiceError(failure));
    }
  };

  const startRecording = async () => {
    if (disabled || recording.current || live.current?.active || needsReceipt || pendingDictation || !configuration?.available || document.visibilityState === "hidden") return;
    if (typeof MediaRecorder === "undefined") { setError("Dictation requires desktop Chrome or Edge. You can still type."); return; }
    const mimeType = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find(type => MediaRecorder.isTypeSupported(type));
    if (!mimeType) { setError("This browser cannot record a supported audio format."); return; }
    const key = contextKey;
    stopPlayback();
    setView(null);
    const currentGeneration = ++generation.current;
    const capture: Recording = { canceled: false };
    recording.current = capture;
    capture.release = claimMicrophone(capture, () => { generation.current++; cancelRecording(); setNotice("Microphone moved to another voice panel."); });
    const valid = () => !capture.canceled && generation.current === currentGeneration && activeKey.current === key && document.visibilityState !== "hidden";
    setError(""); setNotice(""); setRecordingState("starting"); setElapsed(0);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (!valid()) { stream.getTracks().forEach(track => track.stop()); return; }
      capture.stream = stream;
      const recorder = capture.recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 64000 });
      const chunks: Blob[] = [];
      let bytes = 0;
      recorder.ondataavailable = event => {
        if (!valid() || !event.data.size) return;
        bytes += event.data.size;
        if (bytes > 8 * 1024 * 1024) { cancelRecording(); setError("Voice message is too large. Please record a shorter message."); return; }
        chunks.push(event.data);
      };
      recorder.onerror = () => { if (valid()) { cancelRecording(); setError("Microphone recording failed. Please try again."); } };
      recorder.onstop = () => {
        window.clearTimeout(capture.timer); window.clearInterval(capture.tick);
        capture.release?.(); capture.release = undefined;
        stream.getTracks().forEach(track => track.stop());
        if (!valid()) return;
        if (!bytes) { cancelRecording(); setError("No audio was recorded. Please try again."); return; }
        setRecordingState("transcribing");
        const data = new FormData();
        data.append("audio", new Blob(chunks, { type: mimeType }), mimeType.includes("mp4") ? "message.mp4" : "message.webm");
        chunks.length = 0;
        data.append("language", language);
        const controller = capture.upload = new AbortController();
        capture.timer = window.setTimeout(() => controller.abort(), 120000);
        void voiceJSON<{ text: string }>("/api/voice/transcribe", { method: "POST", body: data, signal: controller.signal }).then(result => {
          if (!valid()) return;
          window.clearTimeout(capture.timer);
          recording.current = undefined; setRecordingState("idle");
          if (result.text.trim()) insertDictation(result.text.trim(), language);
          else setError("No clear speech was detected. Please try again.");
        }).catch(failure => { if (valid()) setError(voiceError(failure)); }).finally(() => {
          window.clearTimeout(capture.timer);
          if (valid()) { recording.current = undefined; setRecordingState("idle"); }
        });
      };
      const started = Date.now();
      recorder.start(1000); setRecordingState("recording");
      capture.tick = window.setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
      capture.timer = window.setTimeout(() => { if (valid() && recorder.state === "recording") recorder.stop(); }, Math.min(configuration.limits.recordingMs, 120000));
    } catch (failure) { if (valid()) { cancelRecording(); setError(voiceError(failure)); } }
  };
  const startLive = () => {
    if (busy || disabled || recording.current || needsReceipt || pendingDictation || !configuration?.available || document.visibilityState === "hidden") return;
    if (typeof RTCPeerConnection === "undefined") { setError("Live voice requires WebRTC in desktop Chrome or Edge."); return; }
    const key = contextKey;
    generation.current++;
    setError(""); setNotice(""); setMuted(false);
    live.current?.dispose();
    const current = new LiveVoice(context, configuration.limits, {
      view: next => { if (activeKey.current === key && live.current === current) setView(next); },
      result: result => { if (activeKey.current === key && live.current === current) callbacks.current.onResult(result); },
    });
    live.current = current; setView({ state: "connecting" });
    void current.start();
  };
  const checkRetained = async () => {
    if (!retainedOutcome?.sessionId || !retainedOutcome.itemId || checkingRetained) return;
    const key = contextKey;
    setCheckingRetained(true);
    try {
      const query = new URLSearchParams({ sessionId: retainedOutcome.sessionId, itemId: retainedOutcome.itemId });
      const response = await fetch(`/api/voice/turn?${query}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      if (activeKey.current !== key) return;
      if (response.status === 202) { setNotice("Your message is still processing. Check again shortly."); return; }
      if (response.ok) {
        const result = await response.json() as VoiceTurnResult;
        if (activeKey.current !== key) return;
        callbacks.current.onResult(result);
        setNotice("Saved outcome checked.");
      } else if (response.status === 404) setNotice("That voice message was not sent. Please repeat it.");
      else if (response.status === 410) setNotice("Check conversation history before repeating that message.");
      else throw new Error("Could not check the saved outcome. Please try again.");
      retainedRef.current = null; setRetainedOutcome(null);
    } catch (failure) { if (activeKey.current === key) setError(voiceError(failure)); }
    finally { if (activeKey.current === key) setCheckingRetained(false); }
  };
  const status = recordingState === "starting" ? "Waiting for microphone permission…" : recordingState === "recording" ? `Dictating · ${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}` : recordingState === "transcribing" ? "Transcribing…" : view ? stateLabels[view.state] : "";
  const detail = needsReceipt ? "Check the saved outcome before reconnecting." : busy ? notice || view?.warning : undefined;
  const failure = error || view?.error || configuration?.error;
  const recordDisabled = disabled || !configuration?.available || needsReceipt || active || !!pendingDictation;
  const launchLabel = view?.state === "error" ? "Reconnect voice mode" : "Start voice mode";
  return <section className="voice-panel" aria-label="Voice messaging">
    {busy && <span className="voice-status" role="status" aria-atomic="true">{status}</span>}
    <details ref={options} className="voice-options">
      <summary className="voice-icon-button" aria-label="Voice options" title="Voice options"><VoiceIcon kind="options" /></summary>
      <div className="voice-options-panel">
        <label className="voice-language" htmlFor={languageId}>Dictation language<select id={languageId} value={language} disabled={busy} onChange={event => setLanguage(event.target.value as VoiceLanguage)}><option value="auto">Automatic · EN / MS / 中文</option><option value="en">English</option><option value="ms">Bahasa Malaysia</option><option value="zh">简体中文 (Mandarin)</option></select></label>
        <button type="button" disabled={recordingState !== "idle" || recordDisabled} onClick={() => void startRecording()}>Dictate message</button>
        {!configuration?.available && !busy && <button type="button" onClick={() => void configure()}>Retry voice availability</button>}
        <small className="voice-disclosure">AI-generated voice. OpenAI processes audio; recordings are not stored. Sent messages remain in shared demo history.</small>
      </div>
    </details>
    {!busy && <button className="voice-icon-button voice-launch" type="button" aria-label={launchLabel} title={`${launchLabel} · English AI voice`} disabled={disabled || needsReceipt || !!pendingDictation || !configuration?.available} onClick={startLive}><VoiceIcon kind="wave" /></button>}
    {active && <button className="voice-icon-button" type="button" disabled={view?.state === "connecting"} aria-label={muted ? "Unmute microphone" : "Mute microphone"} title={muted ? "Unmute microphone" : "Mute microphone"} aria-pressed={muted} onClick={() => { live.current?.mute(); setMuted(value => !value); }}><VoiceIcon kind={muted ? "muted" : "mic"} /></button>}
    {recordingState === "recording" && <button className="voice-icon-button voice-launch" type="button" aria-label="Finish dictation" title="Finish dictation" onClick={() => { const recorder = recording.current?.recorder; if (recorder?.state === "recording") recorder.stop(); }}><VoiceIcon kind="end" /></button>}
    {recordingState !== "idle" && <button className="voice-icon-button" type="button" aria-label="Cancel dictation" title="Cancel dictation" onClick={() => { generation.current++; cancelRecording(); setNotice(""); }}><VoiceIcon kind="cancel" /></button>}
    {active && <button className="voice-icon-button voice-end" type="button" aria-label="End voice" title="End voice" onClick={() => endVoice()}><VoiceIcon kind="end" /></button>}
    {(failure || needsReceipt || detail || pendingDictation) && <div className="voice-feedback">
      {failure && <p className="voice-error" role="alert">{failure}</p>}
      {detail && <p className="voice-detail" role="status">{detail}</p>}
      {pendingDictation && <><button type="button" disabled={disabled || busy} onClick={() => insertDictation(pendingDictation.text, pendingDictation.language)}>Add dictation to input</button><button type="button" disabled={busy} onClick={() => { setPendingDictation(null); setError(""); }}>Discard dictation</button></>}
      {view?.canCheck && <button type="button" disabled={view.checking} onClick={() => void live.current?.checkOutcome()}>{view.checking ? "Checking…" : "Check saved outcome"}</button>}
      {retainedOutcome?.sessionId && <button type="button" disabled={checkingRetained} onClick={() => void checkRetained()}>{checkingRetained ? "Checking…" : "Check saved outcome"}</button>}
    </div>}
  </section>;
}
