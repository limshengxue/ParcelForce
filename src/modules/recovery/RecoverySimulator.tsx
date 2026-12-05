"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useRecovery } from "./client";
import { formatAudit, formatDate, formatSimulation } from "./format";
import { fmtTime } from "@/shared/geo";
import type { DriverStop, Participant, RecoveryAction, RecoveryMessage, RecoveryPage, RecoverySnapshot, RecoveryTask } from "./types";
import "./simulator.css";

type Mutate = (action: RecoveryAction) => Promise<RecoveryPage>;
interface Draft { text: string; requestId: string; operationId: string }
const languageNames = { en: "English", ms: "Bahasa Malaysia", zh: "简体中文" };
const requestLabels = { interpreting: "Interpreting · not approved", clarification: "Needs clarification", manual_review: "Manual review needed", ready: "Awaiting dispatcher review", approved: "Approved and saved", rejected: "Rejected", superseded: "Superseded" };

function RouteStops({ stops, removed }: { stops: DriverStop[]; removed?: string[] }) {
  return <>
    {stops.length === 0 ? <p className="recovery-empty">No remaining stops. This instruction replaces the previous route.</p> : <ol className="recovery-stops">{stops.map((stop, index) => <li key={`${stop.kind}:${stop.taskId || stop.deliveryIds.join(",")}:${index}`}>
      <div className="recovery-line"><strong>{stop.kind === "delivery" ? "Delivery" : stop.kind === "collection" ? "Collection / handover" : "Return to hub"}: {stop.label}</strong><span className={`recovery-tag recovery-change-${stop.change}`}>{stop.change}</span></div>
      <p>Parcels: {stop.deliveryIds.join(", ")}</p>
      <p>{stop.eta === null ? "Arrival time not confirmed" : `Expected arrival ${fmtTime(stop.eta)} MYT`} · {stop.lat.toFixed(5)}, {stop.lng.toFixed(5)}</p>
      {stop.taskId && <p className="recovery-meta">Task {stop.taskId}</p>}
      {stop.kind !== "delivery" && <p className="recovery-muted">Planned task only — acknowledgement does not confirm custody.</p>}
    </li>)}</ol>}
    {!!removed?.length && <div className="recovery-removed"><strong>Removed from this instruction</strong><p>{removed.join(", ")}</p><p>Do not attempt these deliveries under this version.</p></div>}
  </>;
}

function TaskConfirmation({ task, participant, mutate, disabled }: { task: RecoveryTask; participant: Participant; mutate: Mutate; disabled: boolean }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operation = useRef<string | null>(null);
  const confirm = async () => {
    if (!confirmed || busy) return;
    operation.current ||= crypto.randomUUID();
    setBusy(true); setError(null);
    try { await mutate({ action: "confirm_task", operationId: operation.current, participant, taskId: task.id }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Task confirmation was not saved. Retry this same task."); }
    finally { setBusy(false); }
  };
  return <li className="recovery-task">
    <strong>{task.kind === "return" ? "Return to hub" : "Collection / handover"}</strong>
    <p>{task.fromId} → {task.toId} · Parcels {task.deliveryIds.join(", ")}</p>
    <p className="recovery-meta">Task {task.id} · Plan revision {task.planRevision} · {task.status}</p>
    {task.status === "pending" && <>
      <label className="recovery-check"><input type="checkbox" checked={confirmed} disabled={busy || disabled} onChange={(event) => setConfirmed(event.target.checked)} />{task.kind === "return" ? "These parcels have physically arrived at the destination hub." : "The listed parcels have physically been handed over to this vehicle."}</label>
      <button type="button" disabled={!confirmed || busy || disabled} onClick={() => void confirm()}>{busy ? "Saving confirmation…" : task.kind === "return" ? "Confirm physical return" : "Confirm physical handover"}</button>
    </>}
    {error && <p className="recovery-error" role="alert">{error}</p>}
  </li>;
}

function DriverRoute({ snapshot, participant, mutate, loading }: { snapshot: RecoverySnapshot; participant: Participant; mutate: Mutate; loading: boolean }) {
  const instruction = snapshot.currentInstruction;
  const vehicle = snapshot.fleet.vehicles.find((entry) => entry.id === participant.id);
  const availability = snapshot.state.availability.find((entry) => entry.vehicleId === participant.id);
  const tasks = snapshot.state.tasks.filter((task) => task.vehicleId === participant.id);
  const pending = tasks.filter((task) => task.status === "pending");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operations = useRef(new Map<string, string>());
  const acknowledge = async () => {
    if (!instruction || busy || instruction.acknowledgedAt) return;
    let operationId = operations.current.get(instruction.id);
    if (!operationId) { operationId = crypto.randomUUID(); operations.current.set(instruction.id, operationId); }
    setBusy(true); setError(null);
    try { await mutate({ action: "acknowledge", operationId, participant, messageId: instruction.id }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Acknowledgement was not saved. Retry this version."); }
    finally { setBusy(false); }
  };
  return <div className="recovery-context">
    <section className="recovery-panel" aria-labelledby="driver-route-heading">
      <div className="recovery-line"><h3 id="driver-route-heading">Current route instruction</h3><span className="recovery-tag">{vehicle?.plate || participant.id}</span></div>
      {availability && <p className="recovery-warning">Approved {availability.kind}: unavailable until {formatSimulation(availability.until)}. Estimate-based availability is separate from route approval.</p>}
      {instruction ? <>
        <p className="recovery-meta">Instruction date {formatDate(instruction.simulationAt.date)} · Plan revision {instruction.planRevision} · Delivered to inbox {formatAudit(instruction.createdAt)}</p>
        <p className="recovery-original" lang={instruction.language}>{instruction.text}</p>
        {instruction.stops ? <RouteStops stops={instruction.stops} removed={instruction.removedDeliveryIds} /> : <p className="recovery-warning">Structured route details were not delivered. Refresh or contact the dispatcher before following this instruction.</p>}
        <div className="recovery-ack">
          <p>{instruction.acknowledgedAt ? `Acknowledged ${formatAudit(instruction.acknowledgedAt)}` : "Delivered to inbox · Not yet acknowledged"}</p>
          <button type="button" disabled={busy || loading || !!instruction.acknowledgedAt} onClick={() => void acknowledge()}>{busy ? "Saving acknowledgement…" : instruction.acknowledgedAt ? "Current version acknowledged" : "Acknowledge this current version"}</button>
          <small>Acknowledgement is not a handover or return confirmation. Report any inability to follow this route in the conversation.</small>
        </div>
      </> : <>
        <p className="recovery-muted">No saved versioned instruction has been delivered. Current saved delivery order is shown below; no arrival times are implied.</p>
        {(snapshot.fleet.plan[participant.id] || []).length ? <ol className="recovery-stops">{snapshot.fleet.plan[participant.id].map((deliveryId) => {
          const delivery = snapshot.fleet.deliveries.find((entry) => entry.id === deliveryId);
          return <li key={deliveryId}><strong>{deliveryId}</strong><p>{delivery?.label || "Destination unavailable"}</p>{delivery && <p>{delivery.lat.toFixed(5)}, {delivery.lng.toFixed(5)} · Arrival time not confirmed</p>}</li>;
        })}</ol> : <p className="recovery-empty">No delivery stops in the saved plan.</p>}
      </>}
      {error && <p className="recovery-error" role="alert">{error}</p>}
    </section>
    <section className="recovery-panel" aria-labelledby="driver-tasks-heading">
      <h3 id="driver-tasks-heading">Return/ handover tasks</h3>
      <p className="recovery-muted">Confirm only after the physical action. Planned assignment never means a parcel has moved.</p>
      {pending.length ? <ul className="recovery-task-list">{pending.map((task) => <TaskConfirmation key={task.id} task={task} participant={participant} mutate={mutate} disabled={loading} />)}</ul> : <p className="recovery-empty">No pending return or handover tasks for this vehicle.</p>}
      {tasks.some((task) => task.status !== "pending") && <details><summary>Previous custody tasks</summary><ul className="recovery-task-list">{tasks.filter((task) => task.status !== "pending").map((task) => <TaskConfirmation key={task.id} task={task} participant={participant} mutate={mutate} disabled />)}</ul></details>}
    </section>
  </div>;
}

function CustomerSchedule({ snapshot, participant }: { snapshot: RecoverySnapshot; participant: Participant }) {
  const delivery = snapshot.fleet.deliveries.find((entry) => entry.id === participant.id);
  const schedule = snapshot.state.schedules.find((entry) => entry.deliveryId === participant.id);
  const custody = snapshot.state.custody.find((entry) => entry.deliveryId === participant.id);
  const pendingTasks = snapshot.state.tasks.filter((task) => task.status === "pending" && task.deliveryIds.includes(participant.id));
  const future = !!schedule && schedule.date > snapshot.state.clock.date;
  const atHub = custody?.holderType === "hub";
  const holder = custody?.holderType === "vehicle" ? snapshot.fleet.vehicles.find((vehicle) => vehicle.id === custody.holderId)?.plate : snapshot.fleet.hubs.find((hub) => hub.id === custody?.holderId)?.name;
  return <div className="recovery-context">
    <section className="recovery-panel" aria-labelledby="customer-schedule-heading">
      <div className="recovery-line"><h3 id="customer-schedule-heading">Delivery schedule</h3><span className="recovery-tag">{participant.id}</span></div>
      <p><strong>{delivery?.label || participant.id}</strong></p>
      {schedule ? <>
        <p className="recovery-schedule-date">{formatDate(schedule.date)}</p>
        <p>{future ? "In dated dispatch queue — not on today's route." : schedule.date === snapshot.state.clock.date ? "Scheduled for the current simulation date." : "Scheduled date has passed; dispatcher review is needed if still outstanding."}</p>
        <p>{schedule.windowStart !== undefined && schedule.windowEnd !== undefined ? `Approved receiving window ${fmtTime(schedule.windowStart)}–${fmtTime(schedule.windowEnd)} MYT` : "Date-only booking. No receiving window has been agreed."}</p>
        <p className="recovery-muted">A delivery time is confirmed only after routing. This booking is not an ETA.</p>
        <details><summary>Original delivery promise</summary><p>{formatDate(schedule.originalDate)} · {fmtTime(schedule.originalWindowStart)}–{fmtTime(schedule.originalPromiseEnd)} MYT</p><p className="recovery-muted">The agreed change does not erase earlier delay history.</p></details>
      </> : <>
        <p>No approved date change is recorded.</p>
        {delivery && <p>Original receiving window: {fmtTime(delivery.windowStart)}–{fmtTime(delivery.promiseEnd)} MYT (time of day, not an arrival estimate).</p>}
        <p className="recovery-muted">See saved notices below for any dispatcher-confirmed update.</p>
      </>}
      <p className="recovery-meta">Requests remain proposals until the dispatcher approves and saves a plan.</p>
    </section>
    <section className="recovery-panel" aria-labelledby="customer-custody-heading">
      <h3 id="customer-custody-heading">Parcel custody & dispatch eligibility</h3>
      <p>{custody ? `Recorded with ${atHub ? "hub" : "vehicle"}: ${holder || custody.holderId}` : "Physical custody has not been recorded. No parcel movement is implied."}</p>
      {delivery && <p className="recovery-muted">Planned assignment: {snapshot.fleet.vehicles.find((vehicle) => vehicle.id === delivery.vehicleId)?.plate || delivery.vehicleId || "Not currently assigned"}. Planned assignment is separate from physical custody.</p>}
      {future && !atHub && <p className="recovery-warning">Future hub dispatch is blocked until the parcel's physical return to a hub is confirmed.</p>}
      {future && atHub && <p>At hub awaiting its scheduled date. The dispatcher must plan that date before dispatch.</p>}
      {pendingTasks.map((task) => <p key={task.id} className="recovery-warning">{task.kind === "return" ? "Return to hub pending" : "Collection / handover pending"} · {task.fromId} → {task.toId}. Custody changes only after driver confirmation.</p>)}
      {!future && atHub && <p className="recovery-muted">Hub custody is not proof of dispatch or delivery.</p>}
    </section>
  </div>;
}

function Conversation({ participant, snapshot, messages, nextCursor, loading, mutate, loadMore }: { participant: Participant; snapshot: RecoverySnapshot; messages: RecoveryMessage[]; nextCursor: string | null; loading: boolean; mutate: Mutate; loadMore: () => Promise<void> }) {
  const storageKey = `recovery-draft:${participant.role}:${participant.id}`;
  const [draft, setDraft] = useState<Draft>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const value: unknown = JSON.parse(saved);
        if (value && typeof value === "object" && "text" in value && typeof value.text === "string" && "requestId" in value && typeof value.requestId === "string" && "operationId" in value && typeof value.operationId === "string") return value as Draft;
      }
    } catch { /* A memory-only draft still supports retries when browser storage is unavailable. */ }
    return { text: "", requestId: "", operationId: "" };
  });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const submitting = useRef(false);
  const messageList = useRef<HTMLOListElement>(null);
  const atLatest = useRef(true);
  const latestMessageId = messages[messages.length - 1]?.id;
  const [newMessages, setNewMessages] = useState(false);
  useEffect(() => {
    const list = messageList.current;
    if (!list) return;
    if (atLatest.current) list.scrollTop = list.scrollHeight;
    else setNewMessages(true);
  }, [latestMessageId]);
  const requests = snapshot.requests.filter((request) => request.participant.role === participant.role && request.participant.id === participant.id);
  const replyRequest = requests.find((request) => request.id === draft.requestId);
  useEffect(() => {
    try { sessionStorage.setItem(storageKey, JSON.stringify(draft)); }
    catch { /* Keep the in-memory draft; never treat storage failure as a send receipt. */ }
  }, [storageKey, draft]);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft.text.trim() || submitting.current) return;
    const operationId = draft.operationId || crypto.randomUUID();
    const pending = { ...draft, operationId };
    setDraft(pending);
    // Persist the retry identity before starting a request whose outcome may be uncertain.
    try { sessionStorage.setItem(storageKey, JSON.stringify(pending)); } catch { /* In-memory identity remains available. */ }
    submitting.current = true; setSending(true); setError(null); setReceipt(null);
    try {
      const page = await mutate({ action: "message", operationId, participant, text: pending.text, ...(pending.requestId ? { requestId: pending.requestId } : {}) });
      const saved = [...page.messages].reverse().find((message) => message.direction === "inbound" && message.participant.id === participant.id && message.participant.role === participant.role && message.text === pending.text && (!pending.requestId || message.requestId === pending.requestId));
      if (!saved) throw new Error("The server did not return your saved message receipt. Your draft is retained; retry the same operation.");
      setReceipt(`Saved to shared conversation at ${formatAudit(saved.createdAt)} · Message ${saved.id}. Received for review, not an approved plan change.`);
      setDraft({ text: "", requestId: "", operationId: "" });
      try { sessionStorage.removeItem(storageKey); } catch { /* The visible saved receipt is authoritative. */ }
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Message was not confirmed. Your draft is retained for retry."); }
    finally { submitting.current = false; setSending(false); }
  };
  const reply = (requestId: string) => {
    setDraft((current) => current.requestId === requestId ? current : { ...current, requestId, operationId: "" });
    textArea.current?.focus();
  };
  const activeInstructionId = snapshot.currentInstruction?.id;
  return <section className="recovery-panel recovery-conversation" aria-labelledby="conversation-heading">
    <div className="recovery-line"><h3 id="conversation-heading">Shared conversation</h3><span className="recovery-tag">{participant.role === "driver" ? "Driver" : "Parcel"} {participant.id}</span></div>
    <p className="recovery-muted">English, Bahasa Malaysia, 简体中文 or mixed language. Original text is retained. Messages do not approve operational changes.</p>
    {nextCursor && <button className="recovery-load" type="button" onClick={() => void loadMore()} disabled={loading}>{loading ? "Loading history…" : "Load older messages"}</button>}
    <p className="recovery-meta" role="status" aria-live="polite">{messages.length} saved messages loaded{latestMessageId ? ` · Latest saved message ${latestMessageId}` : ""}</p>
    {newMessages && <button type="button" onClick={() => { if (messageList.current) messageList.current.scrollTop = messageList.current.scrollHeight; atLatest.current = true; setNewMessages(false); }}>New saved messages — show latest</button>}
    <ol ref={messageList} tabIndex={0} className="recovery-messages" aria-label="Saved message history" onScroll={() => { const list = messageList.current; if (list) { atLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48; if (atLatest.current) setNewMessages(false); } }}>{messages.length ? messages.map((message) => {
      const request = requests.find((entry) => entry.id === message.requestId);
      const historical = message.kind === "instruction" && message.id !== activeInstructionId;
      return <li key={message.id} className={`recovery-message recovery-message-${message.direction}${historical ? " recovery-historical" : ""}`}>
        <div className="recovery-line"><strong>{message.direction === "inbound" ? "You · Saved message" : message.kind === "instruction" ? historical ? "Previous instruction · History only" : "Current driver instruction" : message.kind === "clarification" ? "Dispatcher · Clarification" : message.kind === "receipt" ? "Received for review" : "Dispatcher · Saved update"}</strong><span className="recovery-meta">{languageNames[message.language]}</span></div>
        <p className="recovery-original" lang={message.language}>{message.text}</p>
        <p className="recovery-meta">Simulation {formatSimulation(message.simulationAt)}<br />Saved {formatAudit(message.createdAt)} · {message.id}</p>
        {message.planRevision && <p className="recovery-meta">Plan revision {message.planRevision}{message.kind === "instruction" ? message.acknowledgedAt ? ` · Acknowledged ${formatAudit(message.acknowledgedAt)}` : " · Inbox delivery, not acknowledged" : ""}</p>}
        {message.kind === "instruction" && <details><summary>{historical ? "Inspect historical route (not executable)" : "Inspect saved route"}</summary>{message.stops ? <RouteStops stops={message.stops} removed={message.removedDeliveryIds} /> : <p>Structured route details are unavailable for this message.</p>}</details>}
        {request && <p className="recovery-meta">Request {request.id} · {requestLabels[request.status]}</p>}
        {message.requestId && <button type="button" disabled={sending} onClick={() => reply(message.requestId!)}>Reply in this request</button>}
      </li>;
    }) : <li className="recovery-empty">No saved messages yet. Start a conversation below.</li>}</ol>
    {requests.length > 0 && <details className="recovery-request-history"><summary>Request status & clarification context</summary><ul>{requests.map((request) => <li key={request.id}>
      <strong>{requestLabels[request.status]}</strong><p className="recovery-meta">{request.id} · Version {request.version}</p>
      <p className="recovery-original" lang={request.language}>{request.originalText}</p>
      {request.question && <p lang={request.language}>{request.question}</p>}
      {request.error && <p className="recovery-error">Interpretation error: {request.error}. Message remains saved for review.</p>}
      {request.outcome && <p>{request.outcome}</p>}
      {request.status === "clarification" && <button type="button" disabled={sending} onClick={() => reply(request.id)}>Answer this clarification</button>}
    </li>)}</ul></details>}
    <form onSubmit={(event) => void send(event)} className="recovery-composer" aria-label="Send a participant message">
      <label htmlFor="recovery-reply">Conversation context</label>
      <select id="recovery-reply" value={draft.requestId} disabled={sending} onChange={(event) => { const requestId = event.target.value; setDraft((current) => current.requestId === requestId ? current : { ...current, requestId, operationId: "" }); }}>
        <option value="">Start a new report / request</option>
        {draft.requestId && !replyRequest && <option value={draft.requestId}>Reply to request {draft.requestId}</option>}
        {requests.map((request) => <option key={request.id} value={request.id}>{request.id} · {requestLabels[request.status]}</option>)}
      </select>
      {replyRequest?.question && <p className="recovery-warning" lang={replyRequest.language}>{replyRequest.question}</p>}
      <label htmlFor="recovery-message">{draft.requestId ? "Reply to this request" : participant.role === "driver" ? "Report a breakdown, delay or recovery" : "Request a delivery date or receiving window"}</label>
      <textarea ref={textArea} id="recovery-message" value={draft.text} disabled={sending} rows={4} required maxLength={8000} aria-describedby="recovery-composer-hint recovery-send-status" onChange={(event) => { setDraft((current) => ({ ...current, text: event.target.value, operationId: "" })); setReceipt(null); }} />
      <small id="recovery-composer-hint">Use concrete dates and times when possible. If details are missing, answer the focused clarification in the same request.</small>
      <div id="recovery-send-status" aria-live="polite" role="status">{sending && <p>Saving message… no delivery receipt yet.</p>}{receipt && <p className="recovery-success">{receipt}</p>}</div>
      {error && <p className="recovery-error" role="alert">{error} Your draft and retry identity have been kept. Retrying unchanged text does not create a second submission.</p>}
      <button className="btn" type="submit" disabled={sending || !draft.text.trim()}>{sending ? "Saving…" : error && draft.operationId ? "Retry saving this message" : "Send message for review"}</button>
    </form>
  </section>;
}

export default function RecoverySimulator({ role }: { role: Participant["role"] }) {
  const [selected, setSelected] = useState("");
  const participant: Participant | undefined = selected ? { role, id: selected } : undefined;
  const { snapshot, messages, nextCursor, error, loading, refresh, loadMore, mutate } = useRecovery(participant);
  const vehicles = snapshot?.fleet.vehicles || [];
  const deliveries = snapshot?.fleet.deliveries || [];
  // All simulator identities remain selectable, including future-dated / custody-blocked parcels.
  const identities = role === "driver" ? vehicles.map((vehicle) => ({ id: vehicle.id, label: `${vehicle.driver} · ${vehicle.plate} · ${vehicle.id}` })) : deliveries.map((delivery) => {
    const schedule = snapshot?.state.schedules.find((entry) => entry.deliveryId === delivery.id);
    return { id: delivery.id, label: `${delivery.id} · ${delivery.label}${schedule ? ` · Scheduled ${schedule.date}` : ""}` };
  });
  useEffect(() => { if (!selected && identities.length) setSelected(identities[0].id); }, [selected, identities]);
  return <div className="recovery-simulator">
    <header className="recovery-page-header"><div><p className="recovery-eyebrow">Shared recovery demonstration</p><h2>{role === "driver" ? "Driver simulator" : "Customer simulator"}</h2><p className="page-description">{role === "driver" ? "Receive saved route instructions, report changes and confirm physical custody tasks." : "Follow your parcel's schedule, receive saved updates and request a change."}</p></div><button type="button" disabled={loading} onClick={() => void refresh()}>{loading ? "Loading…" : "Refresh saved state"}</button></header>
    <div className="recovery-selector-bar"><div><label htmlFor="recovery-participant">{role === "driver" ? "Driver / vehicle identity" : "Customer parcel identity"}</label><select id="recovery-participant" value={selected} onChange={(event) => setSelected(event.target.value)} disabled={!snapshot}>
      {!selected && <option value="">{loading ? "Loading saved identities…" : "Select a demo identity"}</option>}
      {selected && !identities.some((identity) => identity.id === selected) && <option value={selected}>{selected} · Loading saved participant…</option>}
      {identities.map((identity) => <option key={identity.id} value={identity.id}>{identity.label}</option>)}
    </select></div><p className="recovery-clock">Shared simulation clock<br /><strong>{snapshot ? formatSimulation(snapshot.state.clock) : "Not loaded"}</strong></p></div>
    {error && <div className="recovery-error" role="alert">{error} <button type="button" onClick={() => void refresh()} disabled={loading}>Retry / refresh</button></div>}
    {!snapshot ? <section className="recovery-panel" aria-busy={loading}><p role="status">{loading ? "Loading saved simulator state…" : "Saved simulator state is unavailable. Retry to reconnect; no demo data is substituted."}</p></section> : !participant ? <p className="recovery-empty">{identities.length ? "Select a participant to open their conversation." : "No saved participant identities are available."}</p> : <div className="recovery-layout">
      {role === "driver" ? <DriverRoute key={selected} snapshot={snapshot} participant={participant} mutate={mutate} loading={loading} /> : <CustomerSchedule snapshot={snapshot} participant={participant} />}
      <Conversation key={`${role}:${selected}`} participant={participant} snapshot={snapshot} messages={messages} nextCursor={nextCursor} loading={loading} mutate={mutate} loadMore={loadMore} />
    </div>}
  </div>;
}
