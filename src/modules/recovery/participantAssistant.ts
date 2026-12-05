import { createHash, randomUUID } from "node:crypto";
import { activeIncidentFromRow, deliveryFromRow, vehicleFromRow } from "@/lib/supabase/mappers";
import { fmtTime } from "@/shared/geo";
import { interpretParticipantInput, localized, type ParticipantFact } from "./interpreter";
import { message } from "./messaging";
import { loadRecoveryContext, priorOperation, readRequests, recoveryRpc, RecoveryError, type RecoveryContext } from "./persistence";
import { getRecoveryPage, postRecoveryAction } from "./server";
import type { Language, Participant, ParticipantConversation, PreparedParticipantMessage, RecoveryMessage, RecoveryPage, RecoveryRequest, SimulationTime } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const stamp = (time: SimulationTime) => `${time.date} ${fmtTime(time.minute)} Asia/Kuala_Lumpur (UTC+08:00)`;
export function validateParticipant(participant: Participant, ctx: RecoveryContext) {
  if (!participant || !["customer", "driver"].includes(participant.role) || typeof participant.id !== "string") throw new RecoveryError("Select a valid simulator participant.");
  if (!(participant.role === "customer" ? ctx.fleet.deliveries : ctx.fleet.vehicles).some(row => row.id === participant.id)) throw new RecoveryError("The selected participant no longer exists.", 404);
}
function validateText(text: string) {
  if (typeof text !== "string" || !text.trim() || text.length > 4000) throw new RecoveryError("Enter a message of 1–4000 characters.");
}
interface SelectedHistory { messages: RecoveryMessage[]; requests: RecoveryRequest[] }
async function participantFacts(participant: Participant, ctx: RecoveryContext): Promise<ParticipantFact[]> {
  validateParticipant(participant, ctx);
  const history = await recoveryRpc<SelectedHistory>("recovery_participant_facts", { p_role: participant.role, p_participant: participant.id });
  const facts: ParticipantFact[] = [{ id: "clock", text: `Simulation: ${stamp(ctx.state.clock)}.`, data: ctx.state.clock }];
  if (participant.role === "customer") {
    const parcel = deliveryFromRow(ctx.fleet.deliveries.find(d => d.id === participant.id)!);
    const schedule = ctx.state.schedules.find(s => s.deliveryId === participant.id);
    const date = schedule?.date ?? ctx.state.initialDate ?? ctx.state.clock.date;
    const start = schedule ? schedule.windowStart : parcel.windowStart, end = schedule ? schedule.windowEnd : parcel.promiseEnd;
    const window = start === undefined ? "No receiving window is confirmed." : `Receiving window ${fmtTime(start)}–${fmtTime(end!)} Asia/Kuala_Lumpur.`;
    facts.push({ id: "parcel", text: `Parcel ${parcel.id}: ${parcel.label}. Saved delivery date ${date}. ${window} No confirmed arrival time is available unless the latest saved notice below explicitly provides an estimate.`, data: { ...parcel, date, windowStart: start, windowEnd: end } });
    const custody = ctx.state.custody.find(c => c.deliveryId === participant.id);
    if (custody) facts.push({ id: "custody", text: `Recorded parcel custody: ${custody.holderType} ${custody.holderId}. Assignment is not proof of physical handover.`, data: custody });
  } else {
    const vehicle = vehicleFromRow(ctx.fleet.vehicles.find(v => v.id === participant.id)!);
    const availability = ctx.state.availability.find(a => a.vehicleId === participant.id);
    facts.push({ id: "vehicle", text: `Vehicle ${vehicle.id}, plate ${vehicle.plate}, driver ${vehicle.driver}.${availability ? ` Approved ${availability.kind} report until ${stamp(availability.until)}.` : " No approved recovery unavailability is recorded."}`, data: { ...vehicle, availability: availability ?? null } });
    for (const row of ctx.fleet.incidents) {
      const params = row.params as Record<string, unknown> | undefined;
      if (params?.vehicleId !== participant.id) continue;
      const incident = activeIncidentFromRow(row);
      facts.push({ id: `incident:${incident.logId}`, text: `Active incident for ${participant.id}: ${incident.type}, ${incident.label}.`, data: incident });
    }
    const current = history.messages.find(m => m.kind === "instruction" && m.active);
    if (!current) {
      const plan = (ctx.fleet.route?.plan ?? {}) as Record<string, string[]>;
      const stops = (plan[participant.id] ?? []).map((id, index) => { const d = deliveryFromRow(ctx.fleet.deliveries.find(row => row.id === id)!); return { stopNumber: index + 1, id, label: d.label }; });
      facts.push({ id: "route", text: `Saved remaining route for ${participant.id} (${stops.length} stops): ${stops.map(s => `${s.stopNumber}. ${s.id} ${s.label}`).join(" → ") || "no remaining delivery stops"}. No confirmed ETA is available. No recovery instruction has been issued.`, data: stops });
    }
    const tasks = ctx.state.tasks.filter(t => t.vehicleId === participant.id);
    for (const task of tasks.slice(0, 12)) facts.push({ id: `task:${task.id}`, text: `Recovery ${task.kind} task ${task.id}: ${task.deliveryIds.join(", ")}; ${task.fromId} → ${task.toId}; ${task.status}. Physical custody confirmation requires the existing on-screen control.`, data: task });
    if (tasks.length > 12) facts.push({ id: "taskLimit", text: "Only the first twelve relevant recovery tasks are included; further task details are unavailable in this response." });
  }
  let latestUpdate = true;
  for (const item of history.messages) {
    const historical = item.kind === "instruction" && !item.active;
    const heading = item.kind === "instruction" ? historical ? "HISTORICAL, DO NOT EXECUTE" : "CURRENT SAVED INSTRUCTION" : latestUpdate ? "LATEST SAVED UPDATE" : "HISTORICAL SAVED UPDATE, NOT A CURRENT COMMITMENT";
    if (item.kind !== "instruction") latestUpdate = false;
    facts.push({ id: `message:${item.id}`, text: `${heading}: ${item.text}${item.kind === "instruction" ? `\nAcknowledgement: ${item.acknowledgedAt ?? "not acknowledged"}.` : ""}`, data: { kind: item.kind, active: item.active, planRevision: item.planRevision, stops: item.stops, acknowledgedAt: item.acknowledgedAt } });
  }
  for (const request of history.requests) facts.push({ id: `request:${request.id}`, text: `Request ${request.id}: ${request.status}. ${request.english}${request.question ? ` ${request.question}` : ""}${request.outcome ? ` ${request.outcome}` : ""} A request is not an approved change.`, data: { id: request.id, version: request.version, status: request.status, intent: request.intent } });
  if (JSON.stringify(facts).length > 48000) throw new RecoveryError("Selected participant context is too large. Ask the dispatcher to review the saved records.", 413);
  return facts;
}
function unavailable(language: Language) {
  return localized(language, "The information assistant is unavailable or could not verify an answer. Nothing was submitted. Please try again or use the saved records.", "Pembantu maklumat tidak tersedia atau jawapan tidak dapat disahkan. Tiada permintaan dihantar. Cuba lagi atau rujuk rekod tersimpan.", "信息助手暂时不可用，或无法核实答案。未提交任何请求。请重试或查看已保存的记录。");
}
// Conservative failure routing and explicit clarification-question detection; the model still classifies the meaning.
export function informationQuestion(text: string) {
  return /(?:[?？]|\b(?:what|when|where|which|how|show|tell|explain|status|schedule|next stop|remaining route|apa|bila|mana|jadual|hentian|bagaimana|kenapa|terangkan)\b|哪里|在哪|几点|什么时候|何时|路线|进度|状态|查询|查看|解释|预计|剩余|安排)/iu.test(text)
    && !/(?:\b(?:reschedule|change|move|deliver|breakdown|broken|delay|recover|hantar|tukar|rosak|lewat)\b|改期|更改|取消|故障|坏了|延误|恢复|明天送)/iu.test(text);
}
function fallbackLanguage(text: string): Language { return /[\u3400-\u9fff]/u.test(text) ? "zh" : /\b(?:saya|bila|apa|mana|jadual|boleh)\b/iu.test(text) ? "ms" : "en"; }
function readback(request: RecoveryRequest, text: string, responseLanguage?: "en"): string {
  const language = responseLanguage ?? request.language, identity = `${request.participant.role} ${request.participant.id}`;
  let details: string;
  const intent = request.intent;
  if (intent?.type === "reschedule") details = localized(language, `Request delivery date ${intent.date}${intent.windowStart === undefined ? "; no receiving window specified" : `, receiving window ${fmtTime(intent.windowStart)}–${fmtTime(intent.windowEnd!)}`}.`, `Mohon tarikh penghantaran ${intent.date}${intent.windowStart === undefined ? "; waktu penerimaan tidak dinyatakan" : `, waktu penerimaan ${fmtTime(intent.windowStart)}–${fmtTime(intent.windowEnd!)}`}.`, `申请配送日期 ${intent.date}${intent.windowStart === undefined ? "；未指定收货时段" : `，收货时段 ${fmtTime(intent.windowStart)}–${fmtTime(intent.windowEnd!)}`}。`);
  else if (intent?.type === "breakdown" || intent?.type === "delay") details = localized(language, `Report ${intent.type}; expected vehicle availability ${stamp(intent.until)}.`, `Laporan ${intent.type === "breakdown" ? "kerosakan" : "kelewatan"}; kenderaan dijangka tersedia ${stamp(intent.until)}.`, `报告${intent.type === "breakdown" ? "车辆故障" : "延误"}；预计车辆恢复可用时间 ${stamp(intent.until)}。`);
  else if (intent?.type === "recovery") details = localized(language, "Report vehicle recovered and available.", "Laporan kenderaan pulih dan tersedia.", "报告车辆已恢复并可用。");
  else {
    const original = responseLanguage ? request.english : request.originalText === text ? text : `${request.originalText} / ${text}`;
    details = responseLanguage
      ? `Submit the incomplete report for review. English interpretation: “${original}”. The original captured wording will be saved unchanged. Missing information: ${request.question ?? "dispatcher review is required"}`
      : localized(language, `Submit the incomplete report exactly as: “${original}”. Missing information: ${request.question ?? "dispatcher review is required"}`, `Hantar laporan belum lengkap tepat seperti: “${original}”. Maklumat diperlukan: ${request.question ?? "semakan penghantar diperlukan"}`, `按原文提交尚不完整的报告：“${original}”。缺少的信息：${request.question ?? "需要调度员审核"}`);
  }
  return localized(language, `${identity}. ${details} Report anchored at ${stamp(request.simulationAt)}. All times Asia/Kuala_Lumpur (UTC+08:00). Confirm submission for dispatcher review only? No delivery, route, acknowledgement or custody change will be approved.`, `${identity}. ${details} Masa asal laporan ${stamp(request.simulationAt)}. Semua waktu Asia/Kuala_Lumpur (UTC+08:00). Sahkan penghantaran untuk semakan penghantar sahaja? Tiada perubahan penghantaran, laluan, pengakuan atau jagaan akan diluluskan.`, `${identity}。${details} 报告基准时间 ${stamp(request.simulationAt)}。所有时间均为 Asia/Kuala_Lumpur (UTC+08:00)。是否确认仅提交供调度员审核？不会批准任何配送、路线、确认或保管权变更。`);
}
export interface ParticipantPreparation { result: PreparedParticipantMessage; interpreted: RecoveryRequest | ParticipantConversation; request: RecoveryRequest; context: RecoveryContext; continuationId?: string }
export async function prepareParticipantDetails(participant: Participant, text: string, requestId?: string, context?: RecoveryContext, responseLanguage?: "en"): Promise<ParticipantPreparation> {
  validateText(text);
  if (requestId !== undefined && !UUID.test(requestId)) throw new RecoveryError("Invalid clarification request identity.");
  const ctx = context ?? await loadRecoveryContext(); validateParticipant(participant, ctx);
  const continuationId = requestId ?? await recoveryRpc<string | null>("recovery_open_clarification", { p_role: participant.role, p_participant: participant.id }) ?? undefined;
  let request: RecoveryRequest, continuation: string[] = [];
  if (continuationId) {
    const old = (await readRequests([continuationId])).requests[0];
    if (!old) throw new RecoveryError("The request was not found.", 404);
    if (old.participant.role !== participant.role || old.participant.id !== participant.id) throw new RecoveryError("The clarification belongs to another participant.", 409);
    if (old.status !== "clarification") throw new RecoveryError("This request is not awaiting clarification. Send a new report.", 409);
    request = { ...old, version: old.version + 1, status: "interpreting", intent: undefined, question: undefined, error: undefined };
    continuation = [...await recoveryRpc<string[]>("recovery_clarification_context", { p_request_id: old.id }), text.trim()];
  } else request = { id: randomUUID(), version: 1, participant, originalText: text.trim(), english: "Awaiting model interpretation", language: "en", status: "interpreting", simulationAt: { date: ctx.state.clock.date, minute: ctx.state.clock.minute }, createdAt: new Date().toISOString() };
  const facts = await participantFacts(participant, ctx);
  let interpreted = await interpretParticipantInput(request, continuation, facts, responseLanguage);
  if (!("kind" in interpreted) && interpreted.error?.startsWith("Interpretation unavailable or invalid:") && informationQuestion(text)) interpreted = { kind: "blocked", language: responseLanguage ?? fallbackLanguage(text), answer: unavailable(responseLanguage ?? fallbackLanguage(text)) };
  const language = responseLanguage ?? interpreted.language;
  let kind: PreparedParticipantMessage["kind"] = "kind" in interpreted ? interpreted.kind : interpreted.status === "manual_review" ? "blocked" : "request";
  let answer = "kind" in interpreted ? interpreted.answer : kind === "blocked" ? localized(language, "This report could not be validated for live submission. No request was submitted. You can send the original text for dispatcher manual review.", "Laporan ini tidak dapat disahkan untuk penghantaran langsung. Tiada permintaan dihantar. Anda boleh menghantar teks asal untuk semakan manual penghantar.", "此报告无法验证为可实时提交的请求。尚未提交。您可以发送原文供调度员人工审核。") : undefined;
  let normalizedReadback = kind === "request" ? readback(interpreted as RecoveryRequest, text.trim(), responseLanguage) : answer!;
  if (normalizedReadback.length > 4000) {
    kind = "blocked";
    answer = localized(language, "This report is too long for an exact spoken read-back. Nothing was submitted. Review and send the original text using the text composer.", "Laporan ini terlalu panjang untuk bacaan semula suara yang tepat. Tiada permintaan dihantar. Semak dan hantar teks asal melalui ruangan mesej.", "此报告过长，无法完整准确地语音复述。尚未提交。请在文字输入框中审核并发送原文。");
    normalizedReadback = answer;
  }
  const normalized = "kind" in interpreted ? { kind } : { status: interpreted.status, intent: interpreted.intent ?? null, question: interpreted.question ?? null };
  const fingerprint = createHash("sha256").update(JSON.stringify({ participant, text: text.trim(), continuationId: continuationId ?? null, version: request.version, simulationAt: request.simulationAt, resetRevision: ctx.state.resetRevision ?? 0, facts, normalized, ...(responseLanguage ? { responseLanguage } : {}) })).digest("hex");
  return { result: { kind, answer, readback: normalizedReadback, language, fingerprint }, interpreted, request, context: ctx, continuationId };
}
export async function prepareParticipantMessage(participant: Participant, text: string, requestId?: string, responseLanguage?: "en"): Promise<PreparedParticipantMessage> {
  return (await prepareParticipantDetails(participant, text, requestId, undefined, responseLanguage)).result;
}
export async function persistParticipantExchange(participant: Participant, text: string, answer: string, operationId: string, language: Language, fingerprint: unknown, ctx: RecoveryContext): Promise<void> {
  validateText(text); validateParticipant(participant, ctx);
  if (!UUID.test(operationId) || !["en", "ms", "zh"].includes(language) || typeof answer !== "string" || !answer.trim() || answer.length > 48000) throw new RecoveryError("Invalid participant exchange.");
  await recoveryRpc("recovery_save_exchange", { p_operation_id: operationId, p_fingerprint: fingerprint, p_messages: [message(participant, ctx.state, "question", text.trim(), language, { direction: "inbound" }), message(participant, ctx.state, "answer", answer.trim(), language)] });
}
export async function saveParticipantExchange(participant: Participant, text: string, answer: string, operationId: string, language: Language): Promise<RecoveryPage> {
  const fingerprint = { action: "participant_exchange", participant, text, answer, language };
  if (!UUID.test(operationId)) throw new RecoveryError("Invalid operation identity.");
  if (!await priorOperation(operationId, fingerprint)) await persistParticipantExchange(participant, text, answer, operationId, language, fingerprint, await loadRecoveryContext());
  return getRecoveryPage(participant);
}
export async function submitPreparedParticipantMessage(participant: Participant, text: string, operationId: string, fingerprint: string, normalizedReadback: string, requestId?: string, responseLanguage?: "en"): Promise<RecoveryPage> {
  return postRecoveryAction({ action: "message", participant, text, operationId, ...(requestId ? { requestId } : {}) }, { fingerprint, readback: normalizedReadback, ...(responseLanguage ? { responseLanguage } : {}) });
}
