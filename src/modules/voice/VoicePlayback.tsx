"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { voiceError } from "./client";
import { SpeechPlayback } from "./playback";
import type { VoiceLanguage } from "./types";
import "./voice.css";

export default function VoicePlayback({ text, contextKey, autoPlayKey, label = "Play assistant reply", language = "auto" }: { text: string; contextKey: string; autoPlayKey?: string; label?: string; language?: VoiceLanguage }) {
  const [state, setState] = useState<"idle" | "loading" | "playing">("idle");
  const [error, setError] = useState("");
  const current = useRef<SpeechPlayback>();
  const generation = useRef(0);
  const consumed = useRef(new Set<string>());
  const previousContext = useRef(contextKey);
  const stop = useCallback((consumeAuto = true) => {
    if (consumeAuto && autoPlayKey) consumed.current.add(autoPlayKey);
    generation.current++;
    current.current?.stop();
  }, [autoPlayKey]);
  useEffect(() => {
    const onHidden = () => { if (document.visibilityState === "hidden") stop(); };
    document.addEventListener("visibilitychange", onHidden);
    setError("");
    return () => { stop(false); document.removeEventListener("visibilitychange", onHidden); };
  }, [contextKey, text, language, stop]);
  const start = useCallback(async () => {
    if (document.visibilityState !== "visible" || !text.trim()) return;
    const playback = current.current ??= new SpeechPlayback(setState);
    const token = ++generation.current;
    setError("");
    try { await playback.play(text, language); }
    catch (failure) {
      if (generation.current === token && !(failure instanceof DOMException && failure.name === "AbortError")) setError(voiceError(failure));
    }
  }, [text, language]);
  useEffect(() => {
    const changedContext = previousContext.current !== contextKey;
    previousContext.current = contextKey;
    if (!autoPlayKey) return;
    if (changedContext || document.visibilityState !== "visible") consumed.current.add(autoPlayKey);
    if (!text.trim() || consumed.current.has(autoPlayKey)) return;
    // Defer the claim so React's setup/cleanup probe cannot consume a reply before it plays.
    const timer = window.setTimeout(() => {
      if (consumed.current.has(autoPlayKey)) return;
      consumed.current.add(autoPlayKey);
      void start();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [autoPlayKey, contextKey, text, start]);
  const play = () => {
    if (autoPlayKey) consumed.current.add(autoPlayKey);
    if (state !== "idle") stop();
    else void start();
  };
  if (!text.trim()) return null;
  const actionLabel = state === "loading" ? "Cancel loading speech" : state === "playing" ? "Stop assistant speech" : label;
  return <div className="voice-playback"><button className="voice-icon-button" type="button" aria-label={actionLabel} title={state === "idle" ? `${label} · AI voice` : actionLabel} aria-pressed={state !== "idle"} aria-busy={state === "loading"} data-state={state} onClick={play}><svg aria-hidden="true" focusable="false" viewBox="0 0 24 24">{state === "loading" ? <path d="m6 6 12 12M6 18 18 6" /> : state === "playing" ? <rect x="6" y="6" width="12" height="12" rx="2" /> : <path d="m9 5 10 7-10 7Z" />}</svg></button>{error && <span className="voice-error" role="alert">{error}</span>}</div>;
}
