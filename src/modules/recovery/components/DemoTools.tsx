"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { INCIDENT_CATEGORIES } from "@/config/simulation";
import { useCT } from "@/shared/store/ControlTower";
import { useRecovery } from "../client";
import type { RecoveryAction } from "../types";
import { getLiveVoiceThreshold, LIVE_VOICE_THRESHOLD_DEFAULT, setLiveVoiceThreshold, subscribeLiveVoiceThreshold } from "../../voice/preferences";
import "./review.css";

function DemoToolsDialog({ onClose }: { onClose: () => void }) {
  const { snapshot, error, loading, mutate, refresh } = useRecovery();
  const { base, inject, injectRandom, clear, operationError } = useCT();
  const [actionError, setActionError] = useState<string | null>(null);
  const threshold = useSyncExternalStore(subscribeLiveVoiceThreshold, getLiveVoiceThreshold, () => LIVE_VOICE_THRESHOLD_DEFAULT);
  const [preferenceError, setPreferenceError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [clockDirty, setClockDirty] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const cancelReset = useRef<HTMLButtonElement>(null);
  const operation = useRef<{ key: string; id: string } | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!snapshot || clockDirty) return;
    setDate(snapshot.state.clock.date);
    const minute = snapshot.state.clock.minute;
    setTime(`${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`);
  }, [snapshot?.state.clock.date, snapshot?.state.clock.minute, clockDirty]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (confirmReset) cancelReset.current?.focus(); }, [confirmReset]);

  const run = async (action: Omit<Extract<RecoveryAction, { action: "clock" }>, "operationId"> | Omit<Extract<RecoveryAction, { action: "reset" }>, "operationId">) => {
    if (busy) return;
    const key = JSON.stringify(action);
    if (operation.current?.key !== key) operation.current = { key, id: crypto.randomUUID() };
    setBusy(true); setActionError(null); setOutcome(null);
    try {
      await mutate({ ...action, operationId: operation.current.id });
      operation.current = null;
      setClockDirty(false);
      if (action.action === "reset") setConfirmReset(false);
      setOutcome(action.action === "reset" ? "Demo data reset. Incidents, customer and driver conversations, requests, and rerouting history cleared. Starting fleet, routes and clock restored." : "Simulation clock saved. New routes still require approval.");
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : "The action could not be saved. Refresh before retrying."); }
    finally { setBusy(false); }
  };

  const simulate = async (action: () => Promise<void>) => {
    if (busy || loading || !base) return;
    setBusy(true); setActionError(null); setOutcome(null); setConfirmReset(false);
    try {
      await action();
      // Incident writes also advance the shared revision used by clock/reset actions.
      await refresh();
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "The incident action could not be saved.");
    } finally { setBusy(false); }
  };

  return <dialog id="recovery-demo-tools" ref={dialog} className="demo-tools-dialog recovery-demo-tools" aria-labelledby="recovery-clock-heading" aria-describedby="recovery-demo-description" onCancel={(event) => { if (busy) event.preventDefault(); }} onClose={onClose} onClick={(event) => {
    if (busy || event.target !== event.currentTarget) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) event.currentTarget.close();
  }} onKeyDown={(event) => {
    if (event.key !== "Tab") return;
    const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), summary, [tabindex='0']")).filter((control) => control.getClientRects().length > 0);
    const first = controls[0], last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  }}>
    <header className="demo-dialog-header"><h3 id="recovery-clock-heading">Demo Tools</h3><button type="button" className="demo-close" aria-label="Close demo tools" autoFocus disabled={busy} onClick={() => dialog.current?.close()}>Close</button></header>
    <div className="demo-dialog-body">
      <p id="recovery-demo-description" className="recovery-muted">Voice preferences are local to this browser. Clock and reset affect the shared demo.</p>
      <section className="recovery-live-voice" aria-labelledby="recovery-live-voice-heading">
        <h4 id="recovery-live-voice-heading">Live voice</h4>
        <label htmlFor="recovery-live-voice-threshold">Microphone threshold <output htmlFor="recovery-live-voice-threshold">{threshold}%</output></label>
        <input id="recovery-live-voice-threshold" type="range" min="0" max="100" step="1" value={threshold} aria-valuetext={`${threshold}% microphone level`} aria-describedby={`recovery-live-voice-help recovery-live-voice-scale${preferenceError ? " recovery-live-voice-error" : ""}`} onChange={(event) => {
          try {
            setLiveVoiceThreshold(event.currentTarget.valueAsNumber);
            setPreferenceError(null);
          } catch {
            setPreferenceError("Microphone threshold was not saved or applied. Allow browser storage and try again.");
          }
        }} />
        <p id="recovery-live-voice-help" className="recovery-muted">Ignore microphone audio below this level. Microphone level, not speaker volume; this browser only. Dictation unchanged.</p>
        <p id="recovery-live-voice-scale" className="recovery-muted">Logarithmic level: −60 to 0 dBFS. Default 70% = −18 dBFS.</p>
        {preferenceError && <p id="recovery-live-voice-error" role="alert" className="recovery-error">{preferenceError}</p>}
      </section>
      <p id="recovery-clock-description" className="recovery-muted">Asia/Kuala_Lumpur · advancing time does not approve a route</p>
      <h4>Simulation clock</h4>
      {!snapshot && <p role="status">{loading ? "Loading saved simulation clock…" : "Simulation clock is unavailable. Close and reopen Demo Tools to retry."}</p>}
      {snapshot && <form className="recovery-clock" onSubmit={(event) => {
        event.preventDefault();
        const match = /^(\d{2}):(\d{2})$/.exec(time);
        if (!match || !date) { setActionError("Enter a simulation date and time."); return; }
        void run({ action: "clock", date, minute: Number(match[1]) * 60 + Number(match[2]), revision: snapshot.state.revision });
      }}>
        <label>Date<input type="date" required value={date} onChange={(event) => { setDate(event.target.value); setClockDirty(true); }} /></label>
        <label>Time<input type="time" required value={time} onChange={(event) => { setTime(event.target.value); setClockDirty(true); }} /></label>
        <button className="chip" disabled={busy || loading}>Advance simulation clock</button>
      </form>}
      <section className="recovery-incident-simulation" aria-labelledby="recovery-incident-heading">
        <h4 id="recovery-incident-heading">Simulate incident</h4>
        <p className="recovery-muted">Choose a scenario to apply it to the shared fleet. Select the same category again to roll a different incident.</p>
        <div className="chips" role="group" aria-label="Incident simulation scenarios">
          {INCIDENT_CATEGORIES.map((category) => {
            const active = !!base?.incidents.some((incident) => incident.source !== "tomtom" && incident.id === category.id);
            return <button type="button" key={category.id} className={`chip${active ? " on" : ""}`} aria-pressed={active} disabled={busy || loading || !base} onClick={() => void simulate(() => inject(category.id))}>{category.label}</button>;
          })}
          <button type="button" className="chip" disabled={busy || loading || !base} onClick={() => void simulate(injectRandom)}>Random incident</button>
          <button type="button" className="chip" disabled={busy || loading || !base?.incidents.length} onClick={() => void simulate(clear)}>Clear all incidents</button>
        </div>
        <p className="recovery-muted" role="status">{busy ? "Saving demo changes…" : base ? `${base.incidents.length} active incident${base.incidents.length === 1 ? "" : "s"}` : "Loading saved fleet…"}</p>
        {operationError && <p className="recovery-error" role="alert">{operationError}</p>}
      </section>
      <section className="recovery-reset" aria-labelledby="recovery-reset-heading">
        <h4 id="recovery-reset-heading">Reset demo data</h4>
        <p>Clear all incidents, customer and driver conversations and requests, delivery notices, and previous rerouting activities. Restore the starting fleet, routes, parcel custody and clock (10:00 AM today, Malaysia time). Saved policies and Flow Bot chats stay unchanged.</p>
        {confirmReset ? <div role="group" aria-labelledby="recovery-reset-confirmation">
          <p id="recovery-reset-confirmation"><strong>Reset shared demo data for everyone? This cannot be undone.</strong></p>
          <div className="recovery-decisions">
            <button type="button" ref={cancelReset} className="chip" disabled={busy} onClick={() => setConfirmReset(false)}>Cancel reset</button>
            <button type="button" className="chip recovery-reset-button" disabled={busy || loading || !snapshot} onClick={() => { if (snapshot) void run({ action: "reset", revision: snapshot.state.revision }); }}>{busy ? "Resetting demo data…" : "Confirm reset demo data"}</button>
          </div>
        </div> : <button type="button" className="chip recovery-reset-button" disabled={busy || loading || !snapshot} onClick={() => { setOutcome(null); setActionError(null); setConfirmReset(true); }}>Reset demo data</button>}
      </section>
      {(error || actionError) && <p role="alert" className="recovery-error">{actionError ?? error}</p>}
      {outcome && <p role="status">{outcome}</p>}
    </div>
  </dialog>;
}

export default function DemoTools() {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className="nav-icon-button" aria-label="Demo Tools" title="Demo Tools" aria-haspopup="dialog" aria-controls={open ? "recovery-demo-tools" : undefined} onClick={() => setOpen(true)}>
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M9 7V4h6v3 M3 7h18v13H3z M3 12h18 M9 11v3h6v-3" /></svg>
    </button>
    {open && createPortal(<DemoToolsDialog onClose={() => setOpen(false)} />, document.body)}
  </>;
}
