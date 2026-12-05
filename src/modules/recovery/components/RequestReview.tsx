"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRecovery } from "../client";
import type { RecoveryAction, RecoveryRequest, RequestIntent } from "../types";
import { fmtTime } from "@/shared/geo";
import "./review.css";

function describe(intent?: RequestIntent): string {
  if (!intent) return "No validated planning constraint yet.";
  if (intent.type === "reschedule") return `Receiving date ${intent.date}${intent.windowStart != null && intent.windowEnd != null ? `, ${fmtTime(intent.windowStart)}–${fmtTime(intent.windowEnd)} (hard window)` : "; delivery time not yet confirmed"}.`;
  if (intent.type === "recovery") return "Vehicle reported recovered; dispatcher approval is required.";
  return `${intent.type === "breakdown" ? "Vehicle unavailable" : "Driver delayed"} until ${intent.until.date} ${fmtTime(intent.until.minute)} Malaysia time.`;
}

export default function RequestReview({ selected, onSelect, onVersion, onRevision }: {
  selected: string[];
  onSelect: (ids: string[]) => void;
  onVersion: (version: string) => void;
  onRevision: (revision: number) => void;
}) {
  const { snapshot, error, loading, refresh, loadMore, mutate } = useRecovery();
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const operation = useRef<{ key: string; id: string } | null>(null);
  const selectedKey = selected.join(",");
  const version = snapshot ? selected.map((id) => { const request = snapshot.requests.find((r) => r.id === id); return `${id}:${request?.version ?? "missing"}:${request?.status ?? "missing"}`; }).join(",") : "unavailable";

  useEffect(() => { onVersion(version); }, [version, onVersion]);
  useEffect(() => { if (snapshot) onRevision(snapshot.state.revision); }, [snapshot?.state.revision, onRevision]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!snapshot) return;
    const eligible = selected.filter((id) => snapshot.requests.some((r) => r.id === id && r.status === "ready"));
    if (eligible.length !== selected.length) onSelect(eligible);
  }, [snapshot, selectedKey, onSelect]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (action: Omit<Extract<RecoveryAction, { action: "reject" | "clarify" }>, "operationId"> | { action: "retry_delivery" }) => {
    if (busy) return;
    const key = JSON.stringify(action);
    if (operation.current?.key !== key) operation.current = { key, id: crypto.randomUUID() };
    setBusy(true); setActionError(null); setOutcome(null);
    try {
      await mutate({ ...action, operationId: operation.current.id } as RecoveryAction);
      operation.current = null;
      if (action.action === "reject" || action.action === "clarify") {
        onSelect(selected.filter((id) => id !== action.requestId));
        setNotes((current) => ({ ...current, [action.requestId]: "" }));
      }
      setOutcome(action.action === "retry_delivery" ? "Communication delivery processed. The approved plan was not reapplied." : action.action === "clarify" ? "Clarification sent; the active plan is unchanged." : "Request rejected; the active plan is unchanged.");
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : "The action could not be saved. Refresh before retrying."); }
    finally { setBusy(false); }
  };
  const decide = (request: RecoveryRequest, action: "reject" | "clarify") => {
    const text = notes[request.id]?.trim();
    if (!text) { setActionError(action === "reject" ? "Enter a rejection reason." : "Enter one focused clarification question."); return; }
    void run({ action, requestId: request.id, version: request.version, text });
  };

  const feedback = <>
    {(error || actionError) && <p role="alert" className={"recovery-error"}>{actionError ?? error}</p>}
    {outcome && <p role="status">{outcome}</p>}
  </>;

  return <div className={"recovery-review"}>
    <section className="panel" aria-labelledby="recovery-context-heading">
      <div className={"recovery-heading"}><h3 id="recovery-context-heading">Active incidents</h3><Link href="/fleet" className="chip">Incident tools on Live fleet</Link></div>
      {!snapshot ? <p>{loading ? "Loading saved recovery context…" : "Recovery context is unavailable."}</p> : snapshot.fleet.incidents.length ? <ul>{snapshot.fleet.incidents.map((incident) => <li key={incident.id}>{incident.label}</li>)}</ul> : <p className={"recovery-muted"}>No active incidents. Customer requests and driver reports can still generate recovery options.</p>}
    </section>
    <section className="panel" aria-labelledby="recovery-requests-heading">
      <div className={"recovery-heading"}><h3 id="recovery-requests-heading">Customer &amp; driver requests</h3><button className="chip" disabled={loading || busy} onClick={() => { void refresh().catch((cause: unknown) => setActionError(cause instanceof Error ? cause.message : "Refresh failed.")); }}>Refresh requests</button></div>
      <p className={"recovery-muted"}>Select compatible ready requests to calculate one combined recovery below. Selection and interpretation do not change the active plan.</p>
      {feedback}
      {loading && !snapshot && <p role="status">Loading shared requests…</p>}
      {snapshot && !snapshot.requests.length && <p>No requests yet. Start a conversation in <Link href="/customer">Customer simulator</Link> or <Link href="/driver">Driver simulator</Link>.</p>}
      <div className={"recovery-requests"}>{snapshot?.requests.map((request) => {
        const terminal = ["approved", "rejected", "superseded"].includes(request.status);
        const participant = request.participant.role === "customer" ? snapshot.fleet.deliveries.find((d) => d.id === request.participant.id)?.label : snapshot.fleet.vehicles.find((v) => v.id === request.participant.id)?.driver;
        return <article key={request.id} className={"recovery-request"}>
          <div className={"recovery-heading"}><label className={"recovery-selection"}><input type="checkbox" disabled={request.status !== "ready" || busy} checked={selected.includes(request.id)} onChange={(event) => onSelect(event.target.checked ? [...selected, request.id] : selected.filter((id) => id !== request.id))} /><strong>{request.participant.role === "customer" ? "Customer" : "Driver"} · {participant ?? request.participant.id}</strong></label><span>{request.status.replaceAll("_", " ")}{request.intent?.type === "breakdown" && !terminal ? " · urgent" : ""}</span></div>
          <small className={"recovery-muted"}>{request.participant.id} · {request.simulationAt.date} {fmtTime(request.simulationAt.minute)} Malaysia time · {request.language.toUpperCase()} · revision {request.version}</small>
          <blockquote>{request.originalText}</blockquote>
          {request.english && <p><strong>English interpretation:</strong> {request.english}</p>}
          <p>{describe(request.intent)}</p>
          {request.question && <p><strong>Clarification:</strong> {request.question}</p>}
          {request.error && <p className={"recovery-error"}>{request.error}</p>}
          {request.outcome && <p><strong>Outcome:</strong> {request.outcome}</p>}
          {!terminal && <div className={"recovery-decisions"}>
            <label>Reason or clarification question<input value={notes[request.id] ?? ""} maxLength={2000} onChange={(event) => setNotes((current) => ({ ...current, [request.id]: event.target.value }))} /></label>
            <button className="chip" disabled={busy} onClick={() => decide(request, "clarify")}>Ask clarification</button>
            <button className="chip" disabled={busy} onClick={() => decide(request, "reject")}>Reject request</button>
          </div>}
        </article>;
      })}</div>
      {snapshot?.requestCursor && <button className="chip" disabled={loading || busy} onClick={() => { void loadMore().catch((cause: unknown) => setActionError(cause instanceof Error ? cause.message : "More requests could not be loaded.")); }}>Load more requests</button>}
      <p role="status">{selected.length} request{selected.length === 1 ? "" : "s"} selected for the recovery below.</p>
      {snapshot?.notificationStatus && <div className={"recovery-delivery-status"}><span>Communication: {snapshot.notificationStatus.pending} pending · {snapshot.notificationStatus.failed} failed</span>{(snapshot.notificationStatus.pending > 0 || snapshot.notificationStatus.failed > 0) && <button className="chip" disabled={busy} onClick={() => { void run({ action: "retry_delivery" }); }}>Retry pending notices</button>}</div>}
      {!!snapshot?.state.schedules.length && <details><summary>Dated dispatch queue ({snapshot.state.schedules.length})</summary><ul>{snapshot.state.schedules.map((schedule) => {
        const returned = snapshot.state.tasks.some((task) => task.kind === "return" && task.status === "pending" && task.deliveryIds.includes(schedule.deliveryId));
        return <li key={schedule.deliveryId}>{schedule.deliveryId} · {schedule.date}{schedule.windowStart != null && schedule.windowEnd != null ? ` · ${fmtTime(schedule.windowStart)}–${fmtTime(schedule.windowEnd)}` : " · delivery time not yet confirmed"}{returned ? " · blocked: return to hub not confirmed" : ""}</li>;
      })}</ul></details>}
    </section>
  </div>;
}
