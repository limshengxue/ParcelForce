"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRecovery } from "../client";
import type { RecoveryAction, RecoveryRequest } from "../types";
import { describeRequestIntent } from "../format";
import { groupRecoveryQueue } from "../reviewQueue";
import { fmtTime } from "@/shared/geo";
import { useDismissDetails } from "@/shared/components/useDismissDetails";
import "./review.css";

const requestStatus: Record<RecoveryRequest["status"], { label: string; next: string }> = {
  interpreting: { label: "Reading request", next: "Wait for the request check before selecting it." },
  clarification: { label: "Needs clarification", next: "Wait for a clear reply. This request cannot enter a plan yet." },
  manual_review: { label: "Needs review", next: "Review the message. Ask a question or reject the request." },
  ready: { label: "Ready for review", next: "Select this request to compare plans. Approval is a separate step." },
  approved: { label: "Approved", next: "The request was approved. Check the saved outcome below." },
  rejected: { label: "Rejected", next: "This request cannot enter a plan." },
  superseded: { label: "Replaced", next: "Use the latest request from this customer or driver." },
};

export default function RequestReview({ selected, onSelect, onVersion, onRevision, openForReview }: {
  selected: string[];
  onSelect: (ids: string[]) => void;
  onVersion: (version: string) => void;
  onRevision: (revision: number) => void;
  openForReview: boolean;
}) {
  const { snapshot, error, loading, refresh, loadMore, mutate } = useRecovery();
  const groups = groupRecoveryQueue(snapshot?.requests ?? []);
  const clarificationCount = groups.waiting.length;
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const panel = useDismissDetails();
  const operation = useRef<{ key: string; id: string } | null>(null);
  const selectedKey = selected.join(",");
  const version = snapshot ? selected.map((id) => { const request = snapshot.requests.find((r) => r.id === id); return `${id}:${request?.version ?? "missing"}:${request?.status ?? "missing"}`; }).join(",") : "unavailable";

  useEffect(() => { onVersion(version); }, [version, onVersion]);
  useEffect(() => { if (snapshot) onRevision(snapshot.state.revision); }, [snapshot?.state.revision, onRevision]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const details = panel.current;
    if (!openForReview || !details) return;
    details.open = true;
    const review = details.querySelector<HTMLElement>(".recovery-review");
    if (review) {
      review.scrollTop = 0;
      review.focus({ preventScroll: true });
    }
    const url = new URL(window.location.href);
    url.searchParams.delete("requests");
    window.history.replaceState(null, "", url);
  }, [openForReview, panel]);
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
      setOutcome(action.action === "retry_delivery" ? "The system processed the messages. It did not apply the approved plan again." : action.action === "clarify" ? "Question sent. The active plan has not changed." : "Request rejected. The active plan has not changed.");
    } catch (cause) { setActionError(cause instanceof Error ? cause.message : "The action could not be saved. Refresh before retrying."); }
    finally { setBusy(false); }
  };
  const decide = (request: RecoveryRequest, action: "reject" | "clarify") => {
    const text = notes[request.id]?.trim();
    if (!text) { setActionError(action === "reject" ? "Enter a rejection reason." : "Enter one question about the missing information."); return; }
    void run({ action, requestId: request.id, version: request.version, text });
  };

  const feedback = <>
    {(error || actionError) && <p role="alert" className={"recovery-error"}>{actionError ?? error}</p>}
    {outcome && <p role="status">{outcome}</p>}
  </>;

  return <details ref={panel} className="panel resolve-context">
    <summary>Customer &amp; driver requests ({snapshot?.requests.length ?? 0}{snapshot?.requestCursor ? "+" : ""})
      {clarificationCount > 0 && <span className="recovery-attention" role="status">{snapshot?.requestCursor ? "At least " : ""}{clarificationCount} {clarificationCount === 1 ? "needs" : "need"} clarification</span>}
    </summary>
    <div className="recovery-review" role="region" aria-label="Request review" tabIndex={0}>
    <section className="panel recovery-incidents" aria-labelledby="recovery-context-heading" data-active={!!snapshot?.fleet.incidents.length}>
      <div className={"recovery-heading"}><h3 id="recovery-context-heading">Active incidents</h3><Link href="/fleet" className="chip">Open Live fleet</Link></div>
      {!snapshot ? <p>{loading ? "Loading saved recovery context…" : "Recovery context is unavailable."}</p> : snapshot.fleet.incidents.length ? <ul>{snapshot.fleet.incidents.map((incident) => <li key={incident.id}>{incident.label}</li>)}</ul> : <p className={"recovery-muted"}>No active incidents. Select a customer or driver request to calculate plans.</p>}
    </section>
    <section className="panel" aria-labelledby="recovery-requests-heading">
      <div className={"recovery-heading"}><h3 id="recovery-requests-heading">Customer &amp; driver requests</h3><button className="chip" disabled={loading || busy} onClick={() => { void refresh().catch((cause: unknown) => setActionError(cause instanceof Error ? cause.message : "Refresh failed.")); }}>Refresh requests</button></div>
      <p className={"recovery-muted"}>Select ready requests with compatible rules. Selection does not change the active plan.</p>
      {feedback}
      {loading && !snapshot && <p role="status">Loading shared requests…</p>}
      {snapshot && !snapshot.requests.length && <p>No requests yet. Start a conversation in <Link href="/customer">Customer simulator</Link> or <Link href="/driver">Driver simulator</Link>.</p>}
      <div className="recovery-requests">{snapshot && [
        { title: "Needs operator review", requests: groups.review },
        { title: "Waiting for a reply", requests: groups.waiting },
        { title: "Other requests", requests: groups.other },
      ].filter(group => group.requests.length).map(group => <section className="recovery-request-group" key={group.title} aria-label={group.title}>
        <h4>{group.title}</h4>
        {group.requests.map((request) => {
        const terminal = ["approved", "rejected", "superseded"].includes(request.status);
        const participant = request.participant.role === "customer" ? snapshot.fleet.deliveries.find((d) => d.id === request.participant.id)?.label : snapshot.fleet.vehicles.find((v) => v.id === request.participant.id)?.driver;
        const status = requestStatus[request.status];
        return <article key={request.id} className={"recovery-request"}>
          <div className={"recovery-heading"}><label className={"recovery-selection"}><input type="checkbox" disabled={request.status !== "ready" || busy} checked={selected.includes(request.id)} onChange={(event) => onSelect(event.target.checked ? [...selected, request.id] : selected.filter((id) => id !== request.id))} /><strong>{request.participant.role === "customer" ? "Customer" : "Driver"} · {participant ?? request.participant.id}</strong></label><span className={request.status === "clarification" ? "recovery-attention" : "recovery-request-status"}>{status.label}{request.intent?.type === "breakdown" && !terminal ? " · urgent" : ""}</span></div>
          <small className={"recovery-muted"}>{request.participant.role === "customer" ? "Parcel" : "Vehicle"}: {request.participant.id}</small>
          <dl className="recovery-request-facts">
            <div><dt>Request</dt><dd>{request.intent ? describeRequestIntent(request.intent) : request.english || "The request has not been interpreted yet. Read the original message below."}</dd></div>
            <div><dt>Next step</dt><dd>{status.next}</dd></div>
            {request.question && <div className="recovery-question"><dt>Information needed</dt><dd>{request.question}</dd></div>}
          </dl>
          {request.error && <p className={"recovery-error"}>{request.error}</p>}
          {request.outcome && <p><strong>Outcome:</strong> {request.outcome}</p>}
          <details className="recovery-message-details"><summary>Message details</summary>
            <small className="recovery-muted">{request.simulationAt.date} {fmtTime(request.simulationAt.minute)} Malaysia time · {request.language.toUpperCase()} · revision {request.version}</small>
            <p><strong>Original message</strong></p><blockquote>{request.originalText}</blockquote>
            {request.intent && request.english && <p><strong>English interpretation:</strong> {request.english}</p>}
          </details>
          {!terminal && <div className={"recovery-decisions"}>
            <label>Follow-up question or rejection reason<input value={notes[request.id] ?? ""} maxLength={2000} onChange={(event) => setNotes((current) => ({ ...current, [request.id]: event.target.value }))} /></label>
            <button className="chip" disabled={busy} onClick={() => decide(request, "clarify")}>Send question</button>
            <button className="chip" disabled={busy} onClick={() => decide(request, "reject")}>Reject request</button>
          </div>}
        </article>;
        })}
      </section>)}</div>
      {snapshot?.requestCursor && <button className="chip" disabled={loading || busy} onClick={() => { void loadMore().catch((cause: unknown) => setActionError(cause instanceof Error ? cause.message : "More requests could not be loaded.")); }}>Load more requests</button>}
      <p role="status">{selected.length} request{selected.length === 1 ? "" : "s"} selected for this plan.</p>
      {snapshot?.notificationStatus && <div className={"recovery-delivery-status"}><span>Messages: {snapshot.notificationStatus.pending} pending · {snapshot.notificationStatus.failed} failed</span>{(snapshot.notificationStatus.pending > 0 || snapshot.notificationStatus.failed > 0) && <button className="chip" disabled={busy} onClick={() => { void run({ action: "retry_delivery" }); }}>Retry pending messages</button>}</div>}
      {!!snapshot?.state.schedules.length && <details><summary>Scheduled deliveries ({snapshot.state.schedules.length})</summary><ul>{snapshot.state.schedules.map((schedule) => {
        const returned = snapshot.state.tasks.some((task) => task.kind === "return" && task.status === "pending" && task.deliveryIds.includes(schedule.deliveryId));
        return <li key={schedule.deliveryId}>{schedule.deliveryId} · {schedule.date}{schedule.windowStart != null && schedule.windowEnd != null ? ` · ${fmtTime(schedule.windowStart)}–${fmtTime(schedule.windowEnd)}` : " · delivery time not yet confirmed"}{returned ? " · blocked: return to hub not confirmed" : ""}</li>;
      })}</ul></details>}
    </section>
    </div>
  </details>;
}
