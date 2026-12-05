import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { fleetFromSnapshot } from "@/modules/incidents/server";
import { DemoToolsDatabaseError, resetDemoData } from "@/lib/supabase/db";
import { policyFromRow, solutionRow, actionRows, deliveryRow } from "@/lib/supabase/mappers";
import { validateRules } from "@/modules/routing/engine/policy";
import { solve } from "@/modules/routing/engine/solver";
import { explain } from "@/modules/routing/engine/explain";
import { critique } from "@/modules/agents/criticAgent";
import { buildSolutionPayload } from "@/modules/routing/engine/solutionPayload";
import { effective } from "@/modules/routing/engine/model";
import type { PolicyRule, Weights } from "@/shared/types";
import { applyRecovery, planRecovery, projectFleet } from "./planning";
import { interpretRequest, localized, receipt, timeKey, validDate, validMinute } from "./interpreter";
import { approvalMessages, deliverOperation, message } from "./messaging";
import { commitRecovery, loadRecoveryContext, notificationStatus, priorOperation, readMessages, readRequests, recoveryRpc, RecoveryError, type RecoveryContext } from "./persistence";
import type { Language, Participant, RecoveryAction, RecoveryApproval, RecoveryMessage, RecoveryPage, RecoveryPlan, RecoveryPreview, RecoveryRequest, RecoverySnapshot, RecoveryState } from "./types";
import { informationQuestion, persistParticipantExchange, prepareParticipantDetails } from "./participantAssistant";

export { RecoveryError } from "./persistence";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
function check(ok: unknown, text: string, status = 400): asserts ok { if (!ok) throw new RecoveryError(text, status); }
function participantValid(participant: Participant, ctx: RecoveryContext) {
  check(object(participant) && ["customer", "driver"].includes(participant.role) && typeof participant.id === "string", "Select a valid simulator participant.");
  check((participant.role === "customer" ? ctx.fleet.deliveries : ctx.fleet.vehicles).some(row => row.id === participant.id), "The selected participant no longer exists.", 404);
}
const fleetOf = (ctx: RecoveryContext) => projectFleet(fleetFromSnapshot(ctx.fleet), ctx.state);
async function snapshotOf(ctx: RecoveryContext, requestBefore?: string | null): Promise<RecoverySnapshot> {
  const [queue, status] = await Promise.all([readRequests(undefined, requestBefore), notificationStatus()]);
  return { state: ctx.state, fleet: fleetOf(ctx), requests: queue.requests, requestCursor: queue.nextCursor, notificationStatus: status };
}
export async function loadRecoverySnapshot(requestBefore?: string | null): Promise<RecoverySnapshot> { return snapshotOf(await loadRecoveryContext(), requestBefore); }
export async function getRecoveryPage(participant?: Participant, before?: string | null, requestBefore?: string | null): Promise<RecoveryPage> {
  const ctx = await loadRecoveryContext();
  if (participant) participantValid(participant, ctx);
  if (before) check(/^\d{1,20}$/.test(before), "Invalid message cursor.");
  if (requestBefore) check(/^(active|history):\d{1,20}$/.test(requestBefore), "Invalid request cursor.");
  const [snapshot, history] = await Promise.all([snapshotOf(ctx, requestBefore), participant ? readMessages(participant, before) : Promise.resolve({ messages: [], nextCursor: null, currentInstruction: null })]);
  return { snapshot: { ...snapshot, currentInstruction: history.currentInstruction }, messages: history.messages, nextCursor: history.nextCursor };
}
function nextState(ctx: RecoveryContext): RecoveryState { return { ...ctx.state, revision: ctx.state.revision + 1 }; }
async function requestById(id: string) { check(UUID.test(id), "Invalid request identity."); const request = (await readRequests([id])).requests[0]; check(request, "The request was not found.", 404); return request; }
export function parseRecoveryAction(value: unknown): RecoveryAction {
  check(object(value) && typeof value.action === "string" && typeof value.operationId === "string" && UUID.test(value.operationId), "Send a recovery action with a valid operation identity.");
  const a = value;
  check(["message", "reject", "clarify", "clock", "reset", "acknowledge", "confirm_task", "retry_delivery"].includes(String(a.action)), "Unsupported recovery action.");
  if (["message", "acknowledge", "confirm_task"].includes(String(a.action))) check(object(a.participant) && ["customer", "driver"].includes(String(a.participant.role)) && typeof a.participant.id === "string", "Select a simulator participant.");
  if (["message", "reject", "clarify"].includes(String(a.action))) check(typeof a.text === "string" && !!a.text.trim() && a.text.length <= 4000, "Enter a message of 1–4000 characters.");
  if (["reject", "clarify"].includes(String(a.action))) check(typeof a.requestId === "string" && UUID.test(a.requestId) && Number.isInteger(a.version), "Send the request's current version.");
  if (a.action === "message" && a.requestId !== undefined) check(typeof a.requestId === "string" && UUID.test(a.requestId), "Invalid clarification request identity.");
  if (a.action === "clock") check(validDate(a.date) && validMinute(a.minute) && Number.isInteger(a.revision), "Send a valid date, minute and current clock revision.");
  if (a.action === "reset") check(Number.isInteger(a.revision) && Number(a.revision) >= 0, "Send the current demo revision.");
  if (a.action === "acknowledge") check(typeof a.messageId === "string" && UUID.test(a.messageId), "Invalid instruction identity.");
  if (a.action === "confirm_task") check(typeof a.taskId === "string" && a.taskId.length <= 200, "Invalid task identity.");
  return a as unknown as RecoveryAction;
}
async function finishInterpretation(request: RecoveryRequest, prepared?: RecoveryRequest) {
  if (request.status !== "interpreting") return;
  const interpreted = prepared ? { ...prepared, id: request.id, version: request.version + 1 } : await interpretRequest(request, await recoveryRpc<string[]>("recovery_clarification_context", { p_request_id: request.id }));
  const replies = [message(request.participant, { clock: request.simulationAt } as RecoveryState, "receipt", receipt(interpreted.language), interpreted.language, { requestId: request.id })];
  if (interpreted.question) replies.push(message(request.participant, { clock: request.simulationAt } as RecoveryState, "clarification", interpreted.question, interpreted.language, { requestId: request.id }));
  await recoveryRpc("recovery_interpret", { p_request: interpreted, p_version: request.version, p_messages: replies });
}
export async function postRecoveryAction(input: RecoveryAction, confirmation?: { fingerprint: string; readback: string; responseLanguage?: "en" }): Promise<RecoveryPage> {
  const action = parseRecoveryAction(input);
  if (action.action === "reset") {
    try { await resetDemoData(action.operationId, action.revision); }
    catch (error) {
      if (error instanceof DemoToolsDatabaseError) throw new RecoveryError(error.message, error.status);
      throw error;
    }
    return getRecoveryPage();
  }
  if (action.action === "retry_delivery") {
    await recoveryRpc("recovery_retry_authorized", { p_operation_id: action.operationId });
    await deliverOperation(action.operationId);
    return getRecoveryPage();
  }
  const operationFingerprint = confirmation ? { ...action, confirmation } : action;
  const prior = await priorOperation(action.operationId, operationFingerprint);
  const participant = "participant" in action ? action.participant : undefined;
  if (prior) {
    if (action.action === "message" && prior.requestId) await finishInterpretation(await requestById(prior.requestId));
    return getRecoveryPage(participant);
  }
  const ctx = await loadRecoveryContext();
  if (participant) participantValid(participant, ctx);
  if (action.action === "message") {
    const continuationId = action.requestId ?? await recoveryRpc<string | null>("recovery_open_clarification", { p_role: action.participant.role, p_participant: action.participant.id });
    let request: RecoveryRequest, prepared: RecoveryRequest | undefined;
    if (!action.requestId || confirmation || informationQuestion(action.text)) {
      const preparation = await prepareParticipantDetails(action.participant, action.text, continuationId ?? undefined, ctx, confirmation?.responseLanguage);
      if (confirmation) check(preparation.result.kind === "request" && preparation.result.fingerprint === confirmation.fingerprint && preparation.result.readback === confirmation.readback, "The report or selected participant context changed. Listen to a fresh read-back before confirming.", 409);
      if ("kind" in preparation.interpreted) {
        await persistParticipantExchange(action.participant, action.text, preparation.interpreted.answer, action.operationId, preparation.interpreted.language, operationFingerprint, ctx);
        return getRecoveryPage(action.participant);
      }
      prepared = preparation.interpreted;
      request = preparation.request;
    } else {
      const old = await requestById(action.requestId);
      check(old.participant.role === action.participant.role && old.participant.id === action.participant.id, "The clarification belongs to another participant.", 409);
      check(old.status === "clarification", "This request is not awaiting clarification. Send a new report.", 409);
      request = { ...old, version: old.version + 1, status: "interpreting", intent: undefined, question: undefined, error: undefined };
    }
    const inbound = message(action.participant, ctx.state, "message", action.text.trim(), request.language, { direction: "inbound", requestId: request.id });
    // Classification must not lose a new report because unrelated work completed while the model ran.
    // Keep the original simulation anchor, but compare the write against the latest shared snapshot.
    const expected = !confirmation && prepared && !continuationId ? await loadRecoveryContext() : ctx;
    participantValid(action.participant, expected);
    if (confirmation && prepared) {
      const replies = [message(action.participant, ctx.state, "receipt", receipt(prepared.language), prepared.language, { requestId: request.id })];
      if (prepared.question) replies.push(message(action.participant, ctx.state, "clarification", prepared.question, prepared.language, { requestId: request.id }));
      await commitRecovery(action.operationId, operationFingerprint, ctx, { requests: [request, prepared], messages: [inbound, ...replies], receipt: { requestId: request.id } });
    } else {
      const saved = await commitRecovery(action.operationId, operationFingerprint, expected, { requests: [request], messages: [inbound], receipt: { requestId: request.id } });
      await finishInterpretation(saved.requestId === request.id ? request : await requestById(saved.requestId!), prepared);
    }
  } else if (action.action === "reject" || action.action === "clarify") {
    const request = await requestById(action.requestId);
    check(request.version === action.version && ["interpreting", "ready", "manual_review", "clarification"].includes(request.status), "The request changed or was already decided. Refresh before reviewing.", 409);
    const rejecting = action.action === "reject";
    const changed: RecoveryRequest = { ...request, version: request.version + 1, status: rejecting ? "rejected" : "clarification", intent: undefined, question: rejecting ? undefined : action.text.trim(), outcome: rejecting ? action.text.trim() : undefined };
    const text = localized(request.language, `${rejecting ? "Your request was rejected. Reason" : "Dispatcher clarification"}: ${action.text.trim()}\nNo plan change was approved.`, `${rejecting ? "Permintaan anda ditolak. Sebab" : "Penjelasan daripada penghantar"}: ${action.text.trim()}\nTiada perubahan pelan diluluskan.`, `${rejecting ? "您的请求已被拒绝。原因" : "调度员需要澄清"}：${action.text.trim()}\n尚未批准任何方案变更。`);
    await commitRecovery(action.operationId, action, ctx, { requests: [changed], messages: [message(request.participant, ctx.state, rejecting ? "outcome" : "clarification", text, request.language, { requestId: request.id })] });
  } else if (action.action === "clock") {
    check(action.revision === ctx.state.revision && timeKey(action) > timeKey(ctx.state.clock), "The clock changed or the requested time is not later. Refresh before advancing.", 409);
    const state = nextState(ctx); state.clock = { date: action.date, minute: action.minute, timeZone: "Asia/Kuala_Lumpur" };
    state.availability = state.availability.filter(a => timeKey(a.until) > timeKey(state.clock));
    await commitRecovery(action.operationId, action, ctx, { state });
  } else if (action.action === "acknowledge") {
    check(action.participant.role === "driver", "Only a driver can acknowledge route instructions.", 403);
    const history = await readMessages(action.participant);
    check(history.currentInstruction?.id === action.messageId && history.currentInstruction.active, "Only the current instruction may be acknowledged.", 409);
    check(!history.currentInstruction.acknowledgedAt, "The current instruction was already acknowledged.", 409);
    await commitRecovery(action.operationId, action, ctx, { ack: action.messageId });
  } else if (action.action === "confirm_task") {
    check(action.participant.role === "driver", "Only the task's driver can confirm custody.", 403);
    const task = ctx.state.tasks.find(t => t.id === action.taskId);
    check(task && task.status === "pending" && task.vehicleId === action.participant.id, "This task is stale, completed, or belongs to another driver.", 409);
    const currentFleet = fleetOf(ctx), stop = currentFleet.routeTasks?.[task.vehicleId]?.find(s => s.taskId === task.id);
    check(stop && stop.eta !== null, "This task has not been routed for the current planning day. Dispatcher planning and approval are required before confirming physical travel.", 409);
    const vehicle = effective(currentFleet).vehicles.find(v => v.id === task.vehicleId);
    check(vehicle && !vehicle.broken && (vehicle.availableMin ?? ctx.state.clock.minute) <= ctx.state.clock.minute, "The confirming vehicle is not currently available. Advance the simulation clock or approve its recovery before confirming physical travel.", 409);
    const source = task.kind === "return" ? task.vehicleId : task.fromId;
    check(task.deliveryIds.length > 0 && task.deliveryIds.every(id => ctx.state.custody.some(c => c.deliveryId === id && c.holderType === "vehicle" && c.holderId === source)), "The intended parcels are no longer in the task's source custody.", 409);
    if (task.kind === "return") check(ctx.fleet.hubs.some(h => h.id === task.toId), "The return hub no longer exists.", 409);
    const state = nextState(ctx);
    state.tasks = state.tasks.map(t => t.id === task.id ? { ...t, status: "confirmed" } : t);
    state.custody = state.custody.map(c => task.deliveryIds.includes(c.deliveryId) ? { ...c, holderType: task.kind === "return" ? "hub" : "vehicle", holderId: task.kind === "return" ? task.toId : task.vehicleId } : c);
    await commitRecovery(action.operationId, action, ctx, { state, tasks: state.tasks, custodyDeliveries: task.deliveryIds.map(id => ({ id, at_hub: task.kind === "return" })), vehiclePosition: { id: task.vehicleId, lat: task.lat, lng: task.lng } });
  }
  return getRecoveryPage(participant);
}

interface PreviewAuthority { version: 1; expires: number; context: RecoveryContext; plan: RecoveryPlan; requests: RecoveryRequest[]; targets: string[]; weights: Weights; rules: PolicyRule[]; preset: string; explanation: string }
function signingKey() { const key = process.env.RECOVERY_SIGNING_SECRET || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY; check(key, "Recovery approval signing is not configured.", 503); return key; }
function pack(authority: PreviewAuthority) {
  const json = JSON.stringify(authority); check(Buffer.byteLength(json) <= 8 * 1024 * 1024, "The proposal is too large; reduce the selected batch.", 413);
  const data = gzipSync(json).toString("base64url"); return `${data}.${createHmac("sha256", signingKey()).update(data).digest("base64url")}`;
}
function unpack(token: string): PreviewAuthority {
  check(token.length <= 12 * 1024 * 1024, "The approval token is too large.", 413);
  const [data, sig, extra] = token.split("."); check(data && sig && !extra && /^[A-Za-z0-9_-]+$/.test(data) && /^[A-Za-z0-9_-]+$/.test(sig), "Invalid approval authority.");
  const expected = createHmac("sha256", signingKey()).update(data).digest(), actual = Buffer.from(sig, "base64url");
  check(expected.length === actual.length && timingSafeEqual(expected, actual), "The proposal was altered. Calculate a new preview.", 409);
  try { const a = JSON.parse(gunzipSync(Buffer.from(data, "base64url"), { maxOutputLength: 8 * 1024 * 1024 }).toString()) as PreviewAuthority; check(a.version === 1, "Unsupported authority."); return a; }
  catch { throw new RecoveryError("The proposal cannot be read. Calculate a new preview.", 409); }
}
export async function previewRecovery(value: unknown): Promise<RecoveryPreview> {
  check(object(value), "Send recovery planning inputs.");
  check(Object.keys(value).every(k => ["targets", "weights", "rules", "requestIds", "preset"].includes(k)), "Preview accepts selected IDs and policies, not browser fleet state.");
  const { targets = [], requestIds = [], weights, rules = [], preset = "balanced" } = value;
  check(Array.isArray(targets) && targets.length <= 500 && targets.every(x => typeof x === "string"), "Invalid recovery targets.");
  check(Array.isArray(requestIds) && requestIds.length <= 50 && requestIds.every(x => typeof x === "string" && UUID.test(x)), "Select at most 50 valid requests.");
  check(new Set(requestIds).size === requestIds.length, "A request may only be selected once.");
  check(object(weights) && ["w1", "w2", "w3", "w4"].every(k => typeof weights[k] === "number" && Number.isFinite(weights[k]) && Number(weights[k]) >= 0 && Number(weights[k]) <= 100), "Invalid objective weights.");
  check(typeof preset === "string" && preset.length <= 80 && Array.isArray(rules), "Invalid planning preset or rules.");
  const checked = validateRules(rules); check(!checked.errors.length, checked.errors.join("; "));
  const ctx = await loadRecoveryContext(), fleet = fleetOf(ctx);
  check(targets.every(id => fleet.deliveries.some(d => d.id === id)), "A selected parcel no longer exists.", 409);
  const requests = requestIds.length ? (await readRequests(requestIds)).requests : [];
  check(requests.length === requestIds.length && requests.every(r => r.status === "ready" && r.intent), "Selected requests changed or require clarification. Refresh the queue.", 409);
  for (const request of requests) participantValid(request.participant, ctx);
  const active = ctx.policies.map(policyFromRow).filter(p => p.active).flatMap(p => p.rules);
  const allRules = [...active, ...checked.rules.filter(r => !active.some(a => JSON.stringify(a) === JSON.stringify(r)))];
  let plan: RecoveryPlan;
  try { plan = await planRecovery({ fleet, state: ctx.state, requests, targets, weights: weights as unknown as Weights, rules: allRules, solve }); }
  catch (error) { throw new RecoveryError(error instanceof Error ? error.message : "The selected constraints cannot be planned.", 422); }
  const [explanation, critic] = await Promise.all([explain(plan.options, plan.recommendedId, fleet.incidents, allRules), critique(plan.options, plan.recommendedId, allRules, fleet.incidents)]);
  const approvalToken = pack({ version: 1, expires: Date.now() + 15 * 60 * 1000, context: ctx, plan, requests, targets, weights: weights as unknown as Weights, rules: allRules, preset, explanation: explanation.text });
  const scope = { targets, requests: requests.map(({ id, participant, intent, english }) => {
    const text = english?.trim().replace(/\s+/g, " ") ?? "";
    const summary = text.length > 220 ? `${text.slice(0, 219).trimEnd()}…` : text;
    return { id, participant, intent, summary };
  }) };
  return { options: plan.options, recommendedId: plan.recommendedId, ids: plan.ids, scope, approvalToken,
    playback: { before: fleet, proposedVehicles: projectFleet(fleet, plan.state).vehicles },
    explanation: explanation.text, explanationMeta: { source: explanation.source, model: explanation.model, error: explanation.error, grounded: explanation.grounded }, critic };
}
export async function approveRecovery(value: unknown): Promise<RecoveryApproval> {
  check(object(value) && Object.keys(value).every(k => ["approvalToken", "optionId", "operationId"].includes(k)) && typeof value.approvalToken === "string" && typeof value.optionId === "string" && typeof value.operationId === "string" && UUID.test(value.operationId), "Approve a server-issued proposal, selected option and operation identity.");
  const { approvalToken, optionId, operationId } = value as { approvalToken: string; optionId: string; operationId: string };
  const authority = unpack(approvalToken), fingerprint = { previewHash: createHash("sha256").update(approvalToken).digest("hex"), optionId };
  const prior = await priorOperation(operationId, fingerprint);
  if (prior?.solutionId) { const snapshot = await loadRecoverySnapshot(); return { persisted: true, solutionId: prior.solutionId, fleet: snapshot.fleet, snapshot, alreadyCompleted: true }; }
  check(authority.expires > Date.now(), "This proposal expired. Calculate a new preview.", 409);
  const option = authority.plan.options.find(o => o.id === optionId);
  check(option && !option.violations?.length, "Select a feasible option from the reviewed proposal.", 409);
  const before = fleetOf(authority.context), applied = applyRecovery(before, authority.plan.state, option, operationId);
  applied.state.revision = authority.context.state.revision + 1;
  const tasks = applied.state.tasks;
  applied.state.tasks = tasks.filter(t => t.status !== "superseded");
  const requests = authority.requests.map(r => ({ ...r, version: r.version + 1, status: "approved" as const, outcome: operationId }));
  const languages = new Map<string, Language>(Object.entries(await recoveryRpc<Record<string, Language>>("recovery_languages", { p_participants: [...applied.fleet.vehicles.map(v => ({ role: "driver", id: v.id })), ...applied.fleet.deliveries.map(d => ({ role: "customer", id: d.id }))] })));
  const instructions = await recoveryRpc<RecoveryMessage[]>("recovery_active_instructions", { p_vehicle_ids: applied.fleet.vehicles.map(v => v.id) });
  const outbox = approvalMessages(before, applied.fleet, applied.state, requests, operationId, languages, new Map(instructions.map(m => [m.participant.id, m])));
  const audit = buildSolutionPayload(before, applied.fleet, option, { targets: authority.plan.ids, preset: authority.preset, weights: authority.weights, recommendedId: authority.plan.recommendedId, explanation: authority.explanation, options: authority.plan.options, rules: authority.rules }, before.incidents.flatMap(i => i.logId ? [i.logId] : []));
  const saved = await commitRecovery(operationId, fingerprint, authority.context, { state: applied.state, tasks, requests, outbox,
    solution: solutionRow(audit), actions: actionRows(operationId, audit.actions), incidentIds: audit.incidentLogIds,
    deliveries: applied.fleet.deliveries.map((d) => deliveryRow({ ...d,
      windowStart: d.recovery?.originalWindowStart ?? d.windowStart,
      promiseEnd: d.recovery?.originalPromiseEnd ?? d.promiseEnd,
      readyMin: applied.state.readyAt?.[d.id]?.minute ?? d.recovery?.originalReadyMin ?? d.readyMin })),
    hubs: audit.changedHubs, plan: applied.fleet.plan, routeTasks: applied.fleet.routeTasks ?? {} });
  // Communication failure does not reinterpret a successfully committed plan as a failed approval.
  try { await deliverOperation(operationId); } catch { /* Durable pending work remains visible and retryable. */ }
  const snapshot = await loadRecoverySnapshot();
  return { persisted: true, solutionId: operationId, fleet: snapshot.fleet, snapshot, ...(saved.alreadyCompleted ? { alreadyCompleted: true } : {}) };
}
