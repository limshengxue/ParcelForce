"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import BotIcon from "@/shared/components/BotIcon";
import { useRecovery } from "./client";
import DriverPicker from "./components/DriverPicker";
import { botReplyText } from "./botReply";
import { formatAudit, formatDate, formatSimulation } from "./format";
import { fmtTime } from "@/shared/geo";
import type { Delivery, FleetState } from "@/shared/types";
import { deliveryWindow, taskNeedsRoute } from "./routeDisplay";
import type { DriverStop, Participant, RecoveryAction, RecoveryPage, RecoverySnapshot, RecoveryTask, SavedRecoveryMessage } from "./types";
import "./simulator.css";
import VoiceControls from "@/modules/voice/VoiceControls";
import VoicePlayback from "@/modules/voice/VoicePlayback";

type Mutate = (action: RecoveryAction) => Promise<RecoveryPage>;
interface Draft { text: string; requestId: string; operationId: string }
const requestLabels = { interpreting: "Reading request · not approved", clarification: "More information needed", manual_review: "Manual review needed", ready: "Waiting for dispatcher review", approved: "Approved and saved", rejected: "Rejected", superseded: "Replaced" };
const taskAnchor = (id: string) => `parcel-task-${id}`;

function RouteStops({ stops, removed, deliveries, routedTaskIds }: { stops: DriverStop[]; removed?: string[]; deliveries?: Delivery[]; routedTaskIds?: ReadonlySet<string> }) {
  const unknownEta = stops.filter(stop => stop.eta === null).length;
  return <>
    {unknownEta > 0 && <p className="recovery-warning">{unknownEta === stops.length ? "ETA is unavailable for all stops." : `ETA is unavailable for ${unknownEta} of ${stops.length} stops.`}</p>}
    {stops.length === 0 ? <p className="recovery-empty">No remaining stops. This instruction replaces the previous route.</p> : <ol className="recovery-stops">{stops.map((stop, index) => <li key={`${stop.kind}:${stop.taskId || stop.deliveryIds.join(",")}:${index}`}>
      <div className="recovery-line">
        <strong>{stop.kind === "delivery" ? stop.deliveryIds.join(", ") : stop.kind === "collection" ? "Collect parcels" : "Return to hub"}</strong>
        {stop.change !== "unchanged" && <span className={`recovery-tag recovery-change-${stop.change}`}>{stop.change === "added" ? "Added stop" : "Order changed"}</span>}
        {stop.taskId && routedTaskIds?.has(stop.taskId) && <a className="recovery-task-link" href={`#${taskAnchor(stop.taskId)}`}>{stop.kind === "return" ? "View return task" : "View handover task"}</a>}
      </div>
      <p className="recovery-meta">{stop.label}</p>
      {stop.kind !== "delivery" && <p>Parcels: {stop.deliveryIds.join(", ")}</p>}
      {stop.eta !== null ? <p><strong>ETA {fmtTime(stop.eta)} MYT</strong></p> : unknownEta < stops.length && <p className="recovery-attention-text">ETA unavailable</p>}
      {stop.kind === "delivery" && stop.deliveryIds.map(id => {
        const delivery = deliveries?.find(entry => entry.id === id);
        return delivery && <p key={id} className="recovery-stop-meta">
          <span>{stop.deliveryIds.length > 1 ? `${id} · ` : ""}{deliveryWindow(delivery)}</span>
          <span className="recovery-muted">Tracking {delivery.label}</span>
          {delivery.priority === 3 && <span className="recovery-tag recovery-priority">Priority 3</span>}
        </p>;
      })}
    </li>)}</ol>}
    {!!removed?.length && <div className="recovery-removed"><strong>Removed from this instruction</strong><p>{removed.join(", ")}</p><p>Do not deliver these parcels under this route version.</p></div>}
    {!!stops.length && <details className="recovery-route-details"><summary>Stop locations and task IDs</summary><ol>{stops.map((stop, index) => <li key={index}>{stop.deliveryIds.join(", ")} · {stop.lat.toFixed(5)}, {stop.lng.toFixed(5)}{stop.taskId ? ` · Task ${stop.taskId}` : ""}</li>)}</ol></details>}
  </>;
}

function TaskConfirmation({ task, participant, mutate, disabled, fleet }: { task: RecoveryTask; participant: Participant; mutate: Mutate; disabled: boolean; fleet: FleetState }) {
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operation = useRef<string | null>(null);
  const needsRoute = taskNeedsRoute(task, fleet);
  const place = (id: string) => {
    const vehicle = fleet.vehicles.find(entry => entry.id === id);
    return fleet.hubs.find(entry => entry.id === id)?.name ?? (vehicle ? `${vehicle.driver} · ${vehicle.plate}` : id);
  };
  const confirm = async () => {
    if (!confirmed || busy || disabled || needsRoute) return;
    operation.current ||= crypto.randomUUID();
    setBusy(true); setError(null);
    try { await mutate({ action: "confirm_task", operationId: operation.current, participant, taskId: task.id }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Task confirmation was not saved. Retry this same task."); }
    finally { setBusy(false); }
  };
  return <li className="recovery-task" id={taskAnchor(task.id)} tabIndex={-1}>
    <div className="recovery-line"><strong>{task.kind === "return" ? "Return to hub" : "Collect parcels"}</strong><span className={`recovery-tag${task.status === "pending" ? " recovery-priority" : ""}`}>{needsRoute ? "Needs route" : task.status === "pending" ? task.kind === "return" ? "Confirm after return" : "Confirm after handover" : task.status === "confirmed" ? "Confirmed" : "Replaced"}</span></div>
    <p><span className="recovery-muted">From</span> {place(task.fromId)}</p>
    <p><span className="recovery-muted">To</span> {place(task.toId)}</p>
    <p><strong>{task.deliveryIds.length} parcel{task.deliveryIds.length === 1 ? "" : "s"}</strong> · {task.deliveryIds.join(", ")}</p>
    {needsRoute && <p className="recovery-warning">The dispatcher must plan and approve this task before you can confirm it.</p>}
    {task.status === "pending" && <>
      <label className="recovery-check"><input type="checkbox" checked={confirmed} disabled={busy || disabled || needsRoute} onChange={(event) => setConfirmed(event.target.checked)} />{task.kind === "return" ? "These parcels have arrived at the destination hub." : "This vehicle has received the listed parcels."}</label>
      <button type="button" disabled={!confirmed || busy || disabled || needsRoute} onClick={() => void confirm()}>{busy ? "Saving confirmation…" : task.kind === "return" ? "Confirm physical return" : "Confirm physical handover"}</button>
    </>}
    <details className="recovery-route-details"><summary>Task details</summary><p className="recovery-meta">Task {task.id} · Plan revision {task.planRevision} · {task.status}</p></details>
    {error && <p className="recovery-error" role="alert">{error}</p>}
  </li>;
}

function DriverRoute({ snapshot, participant, mutate, loading }: { snapshot: RecoverySnapshot; participant: Participant; mutate: Mutate; loading: boolean }) {
  const instruction = snapshot.currentInstruction;
  const vehicle = snapshot.fleet.vehicles.find((entry) => entry.id === participant.id);
  const availability = snapshot.state.availability.find((entry) => entry.vehicleId === participant.id);
  const tasks = snapshot.state.tasks.filter((task) => task.vehicleId === participant.id);
  const pending = tasks.filter((task) => task.status === "pending");
  const previous = tasks.filter((task) => task.status !== "pending");
  const routedTaskIds = new Set(pending.filter((task) => !taskNeedsRoute(task, snapshot.fleet)).map((task) => task.id));
  const savedStops = snapshot.fleet.plan[participant.id] || [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operations = useRef(new Map<string, string>());
  const acknowledge = async () => {
    if (!instruction || busy || loading || instruction.acknowledgedAt) return;
    let operationId = operations.current.get(instruction.id);
    if (!operationId) { operationId = crypto.randomUUID(); operations.current.set(instruction.id, operationId); }
    setBusy(true); setError(null);
    try { await mutate({ action: "acknowledge", operationId, participant, messageId: instruction.id }); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "The system did not save your confirmation. Retry this route version."); }
    finally { setBusy(false); }
  };
  return <div className="recovery-driver-route">
    <div className="recovery-driver-overview">
    <section className="recovery-panel" aria-labelledby="driver-route-heading">
      <div className="recovery-line"><h3 id="driver-route-heading">Current route</h3><span className={`recovery-tag${!instruction || !instruction.acknowledgedAt ? " recovery-priority" : ""}`}>{!instruction ? "Awaiting instruction" : instruction.acknowledgedAt ? "Read confirmed" : "Review required"}</span></div>
      <p className="recovery-meta">{vehicle?.plate || participant.id} · {instruction?.stops ? `${instruction.stops.length} stops` : !instruction ? `${savedStops.length} stops` : "Stop details unavailable"} · {formatDate(instruction?.simulationAt.date ?? snapshot.state.clock.date)} · MYT</p>
      {availability && <p className="recovery-warning"><strong>Vehicle unavailable.</strong> {availability.kind === "breakdown" ? "Breakdown" : "Delay"} reported until {formatSimulation(availability.until)}.</p>}
    </section>
    <section className={pending.length ? "recovery-panel" : "recovery-task-summary"} aria-labelledby={pending.length ? "driver-tasks-heading" : undefined} aria-label={pending.length ? undefined : "Return and handover status"}>
      {pending.length ? <>
        <div className="recovery-line"><h3 id="driver-tasks-heading">Return and handover tasks</h3><span className="recovery-tag recovery-priority">{pending.length} pending</span></div>
        <p className="recovery-muted">Confirm only after the parcels physically arrive. Route approval does not confirm handover.</p>
        <ul className="recovery-task-list">{pending.map((task) => <TaskConfirmation key={task.id} task={task} participant={participant} mutate={mutate} disabled={loading} fleet={snapshot.fleet} />)}</ul>
      </> : <p>No returns or handovers to confirm.</p>}
      {previous.length > 0 && <details><summary>Previous parcel tasks</summary><ul className="recovery-task-list">{previous.map((task) => <TaskConfirmation key={task.id} task={task} participant={participant} mutate={mutate} disabled fleet={snapshot.fleet} />)}</ul></details>}
    </section>
    </div>
    <section className="recovery-panel" aria-labelledby="driver-stops-heading">
      <h3 id="driver-stops-heading">Stops in order</h3>
      {instruction ? <>
        {instruction.stops ? <RouteStops stops={instruction.stops} removed={instruction.removedDeliveryIds} routedTaskIds={routedTaskIds} deliveries={instruction.simulationAt.date === snapshot.state.clock.date ? snapshot.fleet.deliveries : undefined} /> : <p className="recovery-warning">Route details are missing. Refresh the page. Contact the dispatcher if the details remain missing. Do not start this route.</p>}
        <details className="recovery-route-details"><summary>Full instruction and task changes</summary><p className="recovery-original" lang={instruction.language}>{instruction.text}</p><p className="recovery-meta">Plan revision {instruction.planRevision} · Received {formatAudit(instruction.createdAt)}</p></details>
        <div className="recovery-ack">
          <p>{instruction.acknowledgedAt ? `Read confirmed ${formatAudit(instruction.acknowledgedAt)}` : "Review the stops and full instruction. Then confirm that you read this route."}</p>
          <button type="button" disabled={busy || loading || !!instruction.acknowledgedAt} onClick={() => void acknowledge()}>{busy ? "Saving confirmation…" : instruction.acknowledgedAt ? "Route read confirmed" : "Confirm that I read this route"}</button>
          <small>Read confirmation does not confirm parcel handover. Report any problem in the conversation below.</small>
        </div>
      </> : <>
        <p className="recovery-route-notice">Ask the dispatcher for route instructions. These stops show the saved order only.</p>
        {savedStops.length ? <ol className="recovery-stops">{savedStops.map((deliveryId) => {
          const delivery = snapshot.fleet.deliveries.find((entry) => entry.id === deliveryId);
          return <li key={deliveryId}>
            <div className="recovery-line"><strong>{deliveryId}</strong>{delivery?.priority === 3 && <span className="recovery-tag recovery-priority">Priority 3</span>}</div>
            {delivery ? <p className="recovery-stop-meta"><span>{deliveryWindow(delivery)}</span><span className="recovery-muted">Tracking {delivery.label}</span></p>
              : <p className="recovery-attention-text">Parcel details unavailable. Ask the dispatcher.</p>}
          </li>;
        })}</ol> : <p className="recovery-empty">No delivery stops in the saved plan.</p>}
        {!!savedStops.length && <details className="recovery-route-details"><summary>Stop coordinates</summary><ol>{savedStops.map(id => {
          const delivery = snapshot.fleet.deliveries.find(entry => entry.id === id);
          return <li key={id}>{id} · {delivery ? `${delivery.lat.toFixed(5)}, ${delivery.lng.toFixed(5)}` : "Location unavailable"}</li>;
        })}</ol></details>}
      </>}
      {error && <p className="recovery-error" role="alert">{error}</p>}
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
        <p>{future ? "Scheduled for a later date. This parcel is not on today's route." : schedule.date === snapshot.state.clock.date ? "Scheduled for the current simulation date." : "The scheduled date has passed. Contact the dispatcher if the parcel has not arrived."}</p>
        <p>{schedule.windowStart !== undefined && schedule.windowEnd !== undefined ? `Approved receiving window ${fmtTime(schedule.windowStart)}–${fmtTime(schedule.windowEnd)} MYT` : "Only the date is booked. The receiving time is not agreed."}</p>
        <p className="recovery-muted">The dispatcher must plan the route before confirming an arrival time. The booking only confirms the date.</p>
        <details><summary>Original delivery promise</summary><p>{formatDate(schedule.originalDate)} · {fmtTime(schedule.originalWindowStart)}–{fmtTime(schedule.originalPromiseEnd)} MYT</p><p className="recovery-muted">Earlier delays remain in the records.</p></details>
      </> : <>
        <p>No approved date change is recorded.</p>
        {delivery && <p>Original receiving window: {fmtTime(delivery.windowStart)}–{fmtTime(delivery.promiseEnd)} MYT (time of day, not an arrival estimate).</p>}
        <p className="recovery-muted">Read the saved messages below for approved updates.</p>
      </>}
      <p className="recovery-meta">A request changes the plan only after the dispatcher approves and saves it.</p>
    </section>
    <section className="recovery-panel" aria-labelledby="customer-custody-heading">
      <h3 id="customer-custody-heading">Parcel location and dispatch status</h3>
      <p>{custody ? `Recorded with ${atHub ? "hub" : "vehicle"}: ${holder || custody.holderId}` : "The parcel holder is not recorded. Parcel movement is not confirmed."}</p>
      {delivery && <p className="recovery-muted">Planned assignment: {snapshot.fleet.vehicles.find((vehicle) => vehicle.id === delivery.vehicleId)?.plate || delivery.vehicleId || "Not currently assigned"}. The assigned vehicle might not hold the parcel yet.</p>}
      {future && !atHub && <p className="recovery-warning">Dispatch from the hub is blocked. The driver must first confirm that the parcel returned to the hub.</p>}
      {future && atHub && <p>The parcel is at the hub until the scheduled date. The dispatcher must plan that date before dispatch.</p>}
      {pendingTasks.map((task) => <p key={task.id} className="recovery-warning">{task.kind === "return" ? "Return to hub pending" : "Collection / handover pending"} · {task.fromId} → {task.toId}. The parcel holder changes only after driver confirmation.</p>)}
      {!future && atHub && <p className="recovery-muted">A parcel at the hub has not yet left for delivery.</p>}
    </section>
  </div>;
}

function Conversation({ participant, snapshot, messages, nextCursor, loading, mutate, loadMore, voiceBusy, voiceLive, voiceGeneration, onVoiceBusyChange, onVoiceLiveChange, interruptVoice }: { participant: Participant; snapshot: RecoverySnapshot; messages: SavedRecoveryMessage[]; nextCursor: string | null; loading: boolean; mutate: Mutate; loadMore: () => Promise<void>; voiceBusy: boolean; voiceLive: boolean; voiceGeneration: number; onVoiceBusyChange: (busy: boolean) => void; onVoiceLiveChange: (live: boolean) => void; interruptVoice: () => void }) {
  const customer = participant.role === "customer";
  const storageKey = `recovery-draft:${participant.role}:${participant.id}`;
  const [draft, setDraftState] = useState<Draft>(() => {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const value: unknown = JSON.parse(saved);
        if (value && typeof value === "object" && "text" in value && typeof value.text === "string" && "requestId" in value && typeof value.requestId === "string" && "operationId" in value && typeof value.operationId === "string") return value as Draft;
      }
    } catch { /* A memory-only draft still supports retries when browser storage is unavailable. */ }
    return { text: "", requestId: "", operationId: "" };
  });
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  const dictatedDraft = useRef(false);
  const mounted = useRef(true);
  const resetRevision = snapshot.state.resetRevision ?? 0;
  const latestResetRevision = useRef(resetRevision);
  latestResetRevision.current = resetRevision;
  const [autoReply, setAutoReply] = useState<{ messageId: string; key: string; resetRevision: number; voiceGeneration: number } | null>(null);
  const setDraft = (change: Draft | ((current: Draft) => Draft)) => {
    const next = typeof change === "function" ? change(latestDraft.current) : change;
    latestDraft.current = next;
    setDraftState(next);
  };
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => { dictatedDraft.current = false; }, [resetRevision]);
  useEffect(() => { setAutoReply(null); }, [resetRevision, voiceGeneration]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
  const clarifications = requests.filter((request) => request.status === "clarification");
  const defaultClarification = clarifications[0];
  const currentRequest = draft.requestId ? replyRequest : defaultClarification ?? requests[0];
  const composerQuestion = draft.requestId ? replyRequest : defaultClarification;
  useEffect(() => {
    try { sessionStorage.setItem(storageKey, JSON.stringify(draft)); }
    catch { /* Keep the in-memory draft; never treat storage failure as a send receipt. */ }
  }, [storageKey, draft]);
  const acceptDictation = (text: string) => {
    const current = latestDraft.current;
    const nextText = `${current.text}${current.text && !/\s$/.test(current.text) ? " " : ""}${text}`;
    if (nextText.length > 4000) throw new Error("Dictation would exceed the 4000-character message limit. Shorten your draft, then retry inserting the transcript. Nothing has been truncated.");
    setDraft({ ...current, text: nextText, operationId: "" });
    dictatedDraft.current = true;
    textArea.current?.focus();
  };
  const send = async (event: FormEvent) => {
    event.preventDefault();
    const current = latestDraft.current;
    if (!current.text.trim() || submitting.current || voiceBusy) return;
    const operationId = current.operationId || crypto.randomUUID();
    const pending = { ...current, operationId };
    const speakReply = dictatedDraft.current;
    const submittedResetRevision = latestResetRevision.current;
    const knownMessages = speakReply ? new Set(messages.map(message => message.id)) : null;
    setAutoReply(null);
    setDraft(pending);
    // Persist the retry identity before starting a request whose outcome may be uncertain.
    try { sessionStorage.setItem(storageKey, JSON.stringify(pending)); } catch { /* In-memory identity remains available. */ }
    submitting.current = true; setSending(true); setError(null);
    try {
      const page = await mutate({ action: "message", operationId, participant, text: pending.text, ...(pending.requestId ? { requestId: pending.requestId } : {}) });
      if (!mounted.current) return;
      const saved = [...page.messages].reverse().find((message) => message.direction === "inbound" && message.participant.id === participant.id && message.participant.role === participant.role && message.text === pending.text && (!pending.requestId || message.requestId === pending.requestId));
      if (!saved) throw new Error("The server did not confirm your message. Your draft is still available. Retry the same message.");
      if (speakReply && knownMessages && !knownMessages.has(saved.id) && submittedResetRevision === latestResetRevision.current) {
        let nextInbound = Infinity;
        for (const message of page.messages) {
          if (message.participant.id === participant.id && message.participant.role === participant.role && message.direction === "inbound" && message.sequence > saved.sequence) nextInbound = Math.min(nextInbound, message.sequence);
        }
        let response: SavedRecoveryMessage | undefined;
        for (const message of page.messages) {
          if (message.participant.id !== participant.id || message.participant.role !== participant.role || message.direction !== "outbound" || message.requestId !== saved.requestId || message.sequence <= saved.sequence || message.sequence >= nextInbound || knownMessages.has(message.id) || !["answer", "clarification", "receipt"].includes(message.kind)) continue;
          if (!response || (response.kind === "receipt" && message.kind !== "receipt") || (response.kind === message.kind && message.sequence < response.sequence)) response = message;
        }
        if (response) setAutoReply({ messageId: response.id, key: `recovery:${participant.role}:${participant.id}:${saved.id}:${response.id}:${operationId}`, resetRevision: submittedResetRevision, voiceGeneration });
      }
      dictatedDraft.current = false;
      setDraft({ text: "", requestId: "", operationId: "" });
      try { sessionStorage.removeItem(storageKey); } catch { /* The server has already confirmed the message. */ }
    } catch (failure) { setError(failure instanceof Error ? failure.message : "The server did not confirm the message. Your draft is still available. Try again."); }
    finally { submitting.current = false; setSending(false); }
  };
  const changeContext = (requestId: string) => {
    interruptVoice();
    if (requestId !== latestDraft.current.requestId) {
      setAutoReply(null);
      dictatedDraft.current = false;
    }
    setDraft((current) => current.requestId === requestId ? current : { ...current, requestId, operationId: "" });
  };
  const reply = (requestId: string) => {
    changeContext(requestId);
    textArea.current?.focus();
  };
  const activeInstructionId = snapshot.currentInstruction?.id;
  return <section className={`recovery-panel recovery-conversation${voiceLive ? " voice-mode-active" : ""}`} aria-labelledby="conversation-heading">
    <div className="recovery-line"><h3 id="conversation-heading">Shared conversation</h3><span className="recovery-tag">{participant.role === "driver" ? "Driver" : "Parcel"} {participant.id}</span></div>
    {nextCursor && <button data-voice-text hidden={voiceLive} className="recovery-load" type="button" onClick={() => { interruptVoice(); setAutoReply(null); void loadMore(); }} disabled={loading}>{loading ? "Loading history…" : "Load older messages"}</button>}
    {newMessages && <button data-voice-text hidden={voiceLive} type="button" onClick={() => { if (messageList.current) messageList.current.scrollTop = messageList.current.scrollHeight; atLatest.current = true; setNewMessages(false); }}>New saved messages — show latest</button>}
    <ol data-voice-text hidden={voiceLive} ref={messageList} tabIndex={0} className="recovery-messages" aria-label="Saved message history" onScroll={() => { const list = messageList.current; if (list) { atLatest.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48; if (atLatest.current) setNewMessages(false); } }}>{messages.length ? messages.map((message, index) => {
      if (message.kind !== "instruction") {
        if (message.kind === "receipt" && message.requestId && [messages[index - 1], messages[index + 1]].some((neighbor) =>
          neighbor?.kind === "clarification" && neighbor.requestId === message.requestId)) return null;
        const inbound = message.direction === "inbound";
        const answer = message.kind === "answer";
        const content = answer ? botReplyText(message.text) : message.text;
        const clarification = message.kind === "clarification";
        const systemReply = !inbound && (answer || message.kind === "receipt" || clarification);
        return <li key={message.id} className={`recovery-message recovery-message-${message.direction}`}>
          {systemReply ? clarification ? <BotIcon label="Clarification" /> : <BotIcon /> : <strong>{inbound ? "You" : "Dispatcher"}</strong>}
          <p className="recovery-original" lang={message.language}>{content}</p>
          {!voiceLive && !inbound && <VoicePlayback text={message.text} contextKey={`${participant.role}:${participant.id}`} language={message.language} label={systemReply ? "Play Flow Bot reply" : "Play saved dispatcher message"} autoPlayKey={!loading && autoReply?.messageId === message.id && autoReply.resetRevision === resetRevision && autoReply.voiceGeneration === voiceGeneration ? autoReply.key : undefined} />}
          {message.requestId && <button type="button" disabled={sending} onClick={() => reply(message.requestId!)}>Reply in this request</button>}
        </li>;
      }
      const request = requests.find((entry) => entry.id === message.requestId);
      const historical = message.id !== activeInstructionId;
      return <li key={message.id} className={`recovery-message recovery-message-${message.direction}${historical ? " recovery-historical" : ""}`}>
        <strong>{historical ? "Previous instruction · History only" : "Current driver instruction"}</strong>
        <p className="recovery-original" lang={message.language}>{message.text}</p>
        {!voiceLive && message.direction === "outbound" && <VoicePlayback text={message.text} contextKey={`${participant.role}:${participant.id}`} language={message.language} label={historical ? "Play historical instruction, not executable" : "Play current driver instruction"} />}
        <p className="recovery-meta">Simulation {formatSimulation(message.simulationAt)}<br />Saved {formatAudit(message.createdAt)} · {message.id}</p>
        {message.planRevision && <p className="recovery-meta">Plan revision {message.planRevision}{message.acknowledgedAt ? ` · Acknowledged ${formatAudit(message.acknowledgedAt)}` : " · Inbox delivery, not acknowledged"}</p>}
        <details><summary>{historical ? "Inspect historical route (not executable)" : "Inspect saved route"}</summary>{message.stops ? <RouteStops stops={message.stops} removed={message.removedDeliveryIds} /> : <p>This message has no route details.</p>}</details>
        {request && <p className="recovery-meta">Request {request.id} · {requestLabels[request.status]}</p>}
        {message.requestId && <button type="button" disabled={sending} onClick={() => reply(message.requestId!)}>Reply in this request</button>}
      </li>;
    }) : <li className="recovery-empty">No saved messages yet. Start a conversation below.</li>}</ol>
    <form onSubmit={(event) => void send(event)} className="recovery-composer" aria-label="Send a participant message">
      {!sending && currentRequest && <small data-voice-text hidden={voiceLive} className="recovery-meta" role="status">{requestLabels[currentRequest.status]}</small>}
      {clarifications.length > 1 ? <>
        <label data-voice-text hidden={voiceLive} htmlFor="recovery-reply">Which request are you replying to?</label>
        <select data-voice-text hidden={voiceLive} id="recovery-reply" value={draft.requestId} disabled={sending} onChange={(event) => changeContext(event.target.value)}>
          <option value="">Latest clarification</option>
          {draft.requestId && !clarifications.some((request) => request.id === draft.requestId) && <option value={draft.requestId}>Selected request</option>}
          {clarifications.map((request) => <option key={request.id} value={request.id}>{request.originalText.slice(0, 80)}</option>)}
        </select>
      </> : draft.requestId && <div data-voice-text hidden={voiceLive} className="recovery-line"><span>Replying to a selected request</span><button type="button" disabled={sending} onClick={() => changeContext("")}>{defaultClarification ? "Use latest clarification" : "Clear selection"}</button></div>}
      {composerQuestion?.question && <p data-voice-text hidden={voiceLive} className="recovery-warning" lang={composerQuestion.language}>{composerQuestion.question}</p>}
      <label data-voice-text hidden={voiceLive} htmlFor="recovery-message">{draft.requestId || defaultClarification ? "Your reply" : "Message"}</label>
      <textarea data-voice-text hidden={voiceLive} ref={textArea} id="recovery-message" value={draft.text} disabled={sending} rows={3} required maxLength={4000} placeholder={draft.requestId || defaultClarification ? undefined : customer ? "Ask about delivery or request a new date or time" : "Report a breakdown, delay, or recovery"} aria-describedby="recovery-send-status" onChange={(event) => { if (voiceLive) interruptVoice(); const text = event.target.value; if (!text.trim()) dictatedDraft.current = false; setDraft((current) => ({ ...current, text, operationId: "" })); }} />
      <div data-voice-text hidden={voiceLive} id="recovery-send-status" role="status">{sending && <p className="recovery-bot-status"><BotIcon /> Working…</p>}</div>
      {error && <p data-voice-text hidden={voiceLive} className="recovery-error" role="alert">{error} Your draft is still available. Retry the same text to prevent a duplicate request.</p>}
      <div className="voice-composer-actions">
        <VoiceControls key={voiceGeneration} context={{ screen: participant.role, participant, ...(draft.requestId ? { requestId: draft.requestId } : {}) }} disabled={sending} onDictation={acceptDictation} onBusyChange={onVoiceBusyChange} onLiveChange={(live) => { if (live) setAutoReply(null); onVoiceLiveChange(live); }} onResult={result => {
          if (result.page) window.dispatchEvent(new CustomEvent("recovery-updated"));
        }} />
        <button data-voice-text hidden={voiceLive} className="btn" type="submit" disabled={sending || voiceBusy || !draft.text.trim()}>{error && draft.operationId ? "Retry sending" : "Send"}</button>
      </div>
    </form>
  </section>;
}

export default function RecoverySimulator({ role }: { role: Participant["role"] }) {
  const [selected, setSelected] = useState("");
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [voiceLive, setVoiceLive] = useState(false);
  const [voiceGeneration, setVoiceGeneration] = useState(0);
  const interruptVoice = () => {
    if (voiceBusy) setVoiceGeneration((value) => value + 1);
  };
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
    <header className="recovery-page-header"><div><p className="recovery-eyebrow">Shared recovery demonstration</p><h2>{role === "driver" ? "Driver simulator" : "Customer simulator"}</h2><p className="page-description">{role === "driver" ? "Read your route. Report a change. Confirm parcel returns and handovers after you complete them." : "Check your delivery date. Read updates or request a change."}</p></div><button type="button" disabled={loading} onClick={() => { interruptVoice(); void refresh(); }}>{loading ? "Loading…" : "Refresh saved state"}</button></header>
    <div className="recovery-selector-bar">{role === "driver" ? <DriverPicker hubs={snapshot?.fleet.hubs ?? []} vehicles={vehicles} selected={selected} onSelect={setSelected} disabled={!snapshot} /> : <div><label htmlFor="recovery-participant">Customer parcel identity</label><select id="recovery-participant" value={selected} onChange={(event) => setSelected(event.target.value)} disabled={!snapshot}>
      {!selected && <option value="">{loading ? "Loading saved identities…" : "Select a demo identity"}</option>}
      {selected && !identities.some((identity) => identity.id === selected) && <option value={selected}>{selected} · Loading saved participant…</option>}
      {identities.map((identity) => <option key={identity.id} value={identity.id}>{identity.label}</option>)}
    </select></div>}<p className="recovery-clock">Shared simulation clock<br /><strong>{snapshot ? formatSimulation(snapshot.state.clock) : "Not loaded"}</strong></p></div>
    {error && <div className="recovery-error" role="alert">{error} <button type="button" onClick={() => { interruptVoice(); void refresh(); }} disabled={loading}>Retry / refresh</button></div>}
    {!snapshot ? <section className="recovery-panel" aria-busy={loading}><p role="status">{loading ? "Loading saved simulator state…" : "Saved data is unavailable. Try to connect again. The system will not replace it with sample data."}</p></section> : !participant ? <p className="recovery-empty">{identities.length ? "Select a participant to open their conversation." : "No saved participant identities are available."}</p> : <div className={`recovery-layout${role === "driver" ? " recovery-layout-driver" : ""}`}>
      {role === "driver" ? <DriverRoute key={selected} snapshot={snapshot} participant={participant} mutate={mutate} loading={loading || voiceBusy} /> : <CustomerSchedule snapshot={snapshot} participant={participant} />}
      <Conversation key={`${role}:${selected}`} participant={participant} snapshot={snapshot} messages={messages} nextCursor={nextCursor} loading={loading} mutate={mutate} loadMore={loadMore} voiceBusy={voiceBusy} voiceLive={voiceLive} voiceGeneration={voiceGeneration} onVoiceBusyChange={setVoiceBusy} onVoiceLiveChange={setVoiceLive} interruptVoice={interruptVoice} />
    </div>}
  </div>;
}
