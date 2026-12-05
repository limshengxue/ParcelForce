import type { ChatActionResponse, ChatEvent, ChatMessage, ChatResult, ChatRunInput, ChatToolResult } from "./chatTypes";
import { isHistoryRecovery, isHistoryStreamValue } from "./historyValidation";
import { isEntityReference, isMessageParts, MENTION_KINDS, parseMessageParts } from "./mentions";
import type { MentionIssue } from "./mentions";

export class ChatRequestError extends Error {
  constructor(message: string, public readonly status: number, public readonly mentionIssues?: MentionIssue[]) { super(message); }
}

const MAX_EVENT = 512 * 1024;
const MAX_STREAM = 4 * 1024 * 1024;
export const MAX_MESSAGE = 4000;
const text = (value: unknown, max = MAX_MESSAGE): value is string => typeof value === "string" && value.length <= max;
const strings = (value: unknown, count = 64): value is string[] => Array.isArray(value) && value.length <= count && value.every((v) => text(v));

export function isClarification(value: unknown): value is NonNullable<ChatResult["clarification"]> {
  if (!value || typeof value !== "object") return false;
  const candidate = value as NonNullable<ChatResult["clarification"]>;
  return Object.keys(candidate).every(key => ["request", "question", "answers", "requestParts", "answerParts"].includes(key))
    && text(candidate.request) && text(candidate.question) && strings(candidate.answers, 8)
    && (candidate.requestParts === undefined || isMessageParts(candidate.requestParts, candidate.request))
    && (candidate.answerParts === undefined || Array.isArray(candidate.answerParts) && candidate.answerParts.length === candidate.answers.length
      && candidate.answerParts.every((parts, i) => isMessageParts(parts, candidate.answers[i])));
}

/** Keep the newest request and references whole; older plain assistant text may be shortened. */
export function chatRequestMessages(history: readonly ChatMessage[], request: ChatMessage): ChatRunInput["messages"] {
  if (request.role !== "user" || request.content.length > MAX_MESSAGE) throw new Error(`Your message must be at most ${MAX_MESSAGE} characters. Your draft has been kept.`);
  if (request.parts !== undefined) parseMessageParts(request.parts, request.content);
  const messages: ChatRunInput["messages"] = [];
  for (const message of history.slice(-11)) {
    if (!message.content.trim() || (message.role === "user" && message.content.length > MAX_MESSAGE) || (message.parts !== undefined && !isMessageParts(message.parts, message.content))) continue;
    messages.push({ id: message.id, role: message.role, content: message.role === "assistant" && message.parts === undefined ? message.content.slice(0, MAX_MESSAGE) : message.content, ...(message.parts === undefined ? {} : { parts: message.parts }) });
  }
  messages.push({ id: request.id, role: "user", content: request.content, ...(request.parts === undefined ? {} : { parts: request.parts }) });
  let size = messages.reduce((total, message) => total + message.content.length, 0), first = 0;
  while (size > 24000) size -= messages[first++].content.length;
  return first ? messages.slice(first) : messages;
}

/** Validate the deterministic fields displayed by result cards at the external boundary. */
export function isChatToolResult(value: unknown): value is ChatToolResult {
  if (!value || typeof value !== "object") return false;
  const candidate = value as ChatToolResult;
  if (!text(candidate.id, 200) || !["state_summary", "list_deliveries", "explain_delivery", "what_if", "resolve", "entity_summary"].includes(candidate.tool) || (candidate.error !== undefined && !text(candidate.error))) return false;
  if (candidate.error) return true;
  if (!candidate.result || typeof candidate.result !== "object" || Array.isArray(candidate.result)) return false;
  const output = candidate.result as Record<string, unknown>;
  if (candidate.tool === "entity_summary") {
    if (Object.keys(output).some(key => !["scope", "entities"].includes(key)) || output.scope !== "selected"
      || !Array.isArray(output.entities) || output.entities.length < 1 || output.entities.length > 90) return false;
    const keys = new Set<string>();
    return output.entities.every((row: unknown) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) return false;
      const entity = row as Record<string, unknown>;
      if (Object.keys(entity).some(key => !["ref", "record", "relatedDeliveryIds", "relatedDeliveryCount"].includes(key))
        || !isEntityReference(entity.ref) || !entity.record || typeof entity.record !== "object" || Array.isArray(entity.record)
        || Object.keys(entity.record).length > 40
        || (entity.record as Record<string, unknown>).id !== entity.ref.id
        || !Object.entries(entity.record).every(([key, value]) => text(key, 80) && (value === null || typeof value === "boolean" || typeof value === "number" && Number.isFinite(value) || text(value, 2000)))
        || !strings(entity.relatedDeliveryIds, 200) || entity.relatedDeliveryIds.some(id => !id || id.length > 200)
        || new Set(entity.relatedDeliveryIds).size !== entity.relatedDeliveryIds.length
        || !Number.isSafeInteger(entity.relatedDeliveryCount) || (entity.relatedDeliveryCount as number) < entity.relatedDeliveryIds.length) return false;
      const key = `${entity.ref.kind}:${entity.ref.id}`;
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    });
  }
  for (const key of ["error", "note", "why", "incident", "preset"]) if (output[key] !== undefined && !text(output[key])) return false;
  if (output.feasible !== undefined && typeof output.feasible !== "boolean") return false;
  if (output.recommendedId !== undefined && !(text(output.recommendedId) || candidate.tool === "resolve" && output.feasible === false && output.recommendedId === null)) return false;
  for (const key of ["ok", "delayed", "critical", "systemJ", "matching", "shown", "affected", "baselineJ", "targets", "units"]) if (output[key] !== undefined && (typeof output[key] !== "number" || !Number.isFinite(output[key]))) return false;
  for (const key of ["vehiclesDown", "rulesApplied", "oneOffConstraints", "activeConstraints"]) if (output[key] !== undefined && !strings(output[key])) return false;
  const incident = (row: unknown) => {
    if (!row || typeof row !== "object") return false;
    const item = row as Record<string, unknown>;
    return text(item.id, 200) && text(item.label) && ["breakdown", "traffic", "flood", "hub_down"].includes(String(item.type)) && ["tomtom", "simulation"].includes(String(item.source)) && item.lifecycle === "active";
  };
  if (candidate.tool === "state_summary") {
    for (const key of ["totalHubs", "totalVehicles", "scheduledDeliveries"]) if (output[key] !== undefined && (!Number.isSafeInteger(output[key]) || (output[key] as number) < 0)) return false;
    if (output.scope !== "shared" || !Array.isArray(output.incidents) || output.incidents.length > 64 || !output.incidents.every(incident)) return false;
    if (!Array.isArray(output.activePolicies) || output.activePolicies.length > 64 || !output.activePolicies.every((row: unknown) => {
      if (!row || typeof row !== "object") return false;
      const policy = row as Record<string, unknown>;
      return text(policy.id, 200) && text(policy.text) && strings(policy.rules);
    }) || !strings(output.oneOffConstraints) || !strings(output.activeConstraints)) return false;
  }
  if (candidate.tool === "what_if" && (output.scope !== "preview" || output.lifecycle !== "preview")) return false;
  if (output.attribution !== undefined) {
    if (!output.attribution || typeof output.attribution !== "object") return false;
    const attribution = output.attribution as Record<string, unknown>;
    if (!["incident_delay", "vehicle_down", "hub_down", "planned_route", "on_schedule", "unassigned"].includes(String(attribution.kind))
      || !(attribution.incidentDelayMin === null || typeof attribution.incidentDelayMin === "number" && Number.isFinite(attribution.incidentDelayMin))
      || !Array.isArray(attribution.incidents) || attribution.incidents.length > 64 || !attribution.incidents.every(incident)) return false;
  }
  if (output.atHub !== undefined && typeof output.atHub !== "boolean") return false;
  const delivery = (row: unknown) => {
    if (!row || typeof row !== "object") return false;
    const item = row as Record<string, unknown>;
    return text(item.id, 200) && ["status", "vehicle", "hub", "promise", "eta"].every((key) => item[key] === undefined || text(item[key], 500)) && ["priority", "lateMin"].every((key) => item[key] === undefined || (typeof item[key] === "number" && Number.isFinite(item[key])));
  };
  if (candidate.tool === "explain_delivery" && !output.error && !delivery(output)) return false;
  if (output.deliveries !== undefined && !(typeof output.deliveries === "number" && Number.isFinite(output.deliveries)) && !(Array.isArray(output.deliveries) && output.deliveries.length <= 30 && output.deliveries.every(delivery))) return false;
  if (output.busiestHubs !== undefined && (!Array.isArray(output.busiestHubs) || output.busiestHubs.length > 4 || !output.busiestHubs.every((hub: unknown) => {
    if (!hub || typeof hub !== "object") return false;
    const item = hub as { id: unknown; name: unknown; loadPct: unknown; down: unknown };
    return text(item.id, 200) && text(item.name, 500) && typeof item.loadPct === "number" && Number.isFinite(item.loadPct) && typeof item.down === "boolean";
  }))) return false;
  if (output.sample !== undefined && (!Array.isArray(output.sample) || output.sample.length > 6 || !output.sample.every(delivery))) return false;
  if (output.affectedByPriority !== undefined) {
    if (!output.affectedByPriority || typeof output.affectedByPriority !== "object") return false;
    const counts = output.affectedByPriority as Record<string, unknown>;
    if (!["p1", "p2", "p3"].every((key) => typeof counts[key] === "number" && Number.isFinite(counts[key]))) return false;
  }
  if (output.options !== undefined) {
    if (!Array.isArray(output.options) || output.options.length > 8 || !output.options.every((option: unknown) => {
      if (!option || typeof option !== "object") return false;
      const item = option as Record<string, unknown>;
      return text(item.id, 200) && text(item.title, 500) && text(item.onTime, 200) && ["J", "realCostRM", "failed", "moves", "peakDriverPct", "peakHubPct"].every((key) => typeof item[key] === "number" && Number.isFinite(item[key])) && (item.violations === undefined || strings(item.violations));
    })) return false;
  }
  if (output.topChanges !== undefined && (!Array.isArray(output.topChanges) || output.topChanges.length > 6 || !output.topChanges.every((change: unknown) => change && typeof change === "object" && "id" in change && "text" in change && text(change.id, 200) && text(change.text)))) return false;
  if (output.recommended !== undefined && (!output.recommended || typeof output.recommended !== "object" || !("id" in output.recommended) || !text(output.recommended.id, 200))) return false;
  return true;
}

export function isChatResult(value: unknown): value is ChatResult {
  if (!value || typeof value !== "object") return false;
  const candidate = value as ChatResult;
  if (!["ready", "needs_clarification", "unsupported", "complete", "failed"].includes(candidate.status) || !text(candidate.answer, 24000) || !strings(candidate.details) || !Array.isArray(candidate.results) || candidate.results.length > 8 || !Array.isArray(candidate.actions) || candidate.actions.length > 8) return false;
  if (!candidate.results.every(isChatToolResult)) return false;
  if (!candidate.actions.every((action) => action && typeof action === "object" && text(action.id, 200) && text(action.label, 500) && text(action.token, 16000) && ["activate_policy", "simulate_incident", "open_resolve"].includes(action.kind) && (action.status === undefined || ["pending", "done", "stale"].includes(action.status)))) return false;
  if (candidate.clarification !== undefined && !isClarification(candidate.clarification)) return false;
  if (candidate.policy !== undefined && (!candidate.policy || typeof candidate.policy !== "object" || !["ready", "needs_clarification", "unsupported", "failed"].includes(candidate.policy.status) || !text(candidate.policy.summary) || !strings(candidate.policy.descriptions) || !strings(candidate.policy.details) || !Array.isArray(candidate.policy.rules))) return false;
  return true;
}

function parseEvent(data: string): ChatEvent {
  let parsed: unknown;
  try { parsed = JSON.parse(data); } catch { throw new Error("The tower sent a malformed event. Please retry your request."); }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("The tower sent an invalid event.");
  const value = parsed as Record<string, unknown>;
  const fields: Record<string, string[]> = {
    RUN_STARTED: ["threadId", "runId"], RUN_FINISHED: ["threadId", "runId"], RUN_ERROR: ["message"],
    STEP_STARTED: ["stepName"], STEP_FINISHED: ["stepName"], TEXT_MESSAGE_START: ["messageId"],
    TEXT_MESSAGE_CONTENT: ["messageId", "delta"], TEXT_MESSAGE_END: ["messageId"],
    TOOL_CALL_START: ["toolCallId", "toolCallName", "parentMessageId"], TOOL_CALL_ARGS: ["toolCallId", "delta"],
    TOOL_CALL_END: ["toolCallId"], TOOL_CALL_RESULT: ["messageId", "toolCallId", "content"],
  };
  if (value.type === "CUSTOM" && value.name === "tower.result" && isChatResult(value.value)) return value as unknown as ChatEvent;
  if (value.type === "CUSTOM" && (value.name === "history.admitted" || value.name === "history.saved") && isHistoryStreamValue(value.value)) return value as unknown as ChatEvent;
  if (value.type === "CUSTOM" && value.name === "history.unsaved" && isHistoryRecovery(value.value)) return value as unknown as ChatEvent;
  const required = fields[String(value.type)];
  if (!required || !required.every((key) => text(value[key], MAX_EVENT))) throw new Error("The tower sent an incompatible event.");
  return value as unknown as ChatEvent;
}

/** Incremental SSE decoding: a chunk is never assumed to end at a UTF-8 or event boundary. */
export async function readChatStream(response: Response, onEvent: (event: ChatEvent) => void, signal?: AbortSignal): Promise<void> {
  if (!response.ok) throw await responseError(response);
  if (!response.headers.get("content-type")?.includes("text/event-stream") || !response.body) throw new Error("The tower did not return an event stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "", data: string[] = [], eventSize = 0, total = 0, terminal = false;
  const interrupted = () => new Error("The request was interrupted. You can retry it; no action was automatically confirmed.");
  const abort = () => { void reader.cancel().catch(() => undefined); };
  signal?.addEventListener("abort", abort, { once: true });
  const line = (value: string) => {
    if (!value) {
      if (data.length) {
        if (terminal) throw new Error("The tower sent data after the run ended.");
        const event = parseEvent(data.join("\n"));
        terminal = event.type === "RUN_FINISHED" || event.type === "RUN_ERROR";
        onEvent(event);
      }
      data = []; eventSize = 0;
    } else if (value.startsWith("data:")) {
      const part = value.slice(5).replace(/^ /, "");
      eventSize += part.length;
      if (eventSize > MAX_EVENT) throw new Error("A tower event exceeded the safe size limit.");
      data.push(part);
    }
  };
  const drain = (eof = false) => {
    while (true) {
      const index = buffer.search(/[\r\n]/);
      if (index < 0 || (!eof && buffer[index] === "\r" && index === buffer.length - 1)) break;
      const value = buffer.slice(0, index);
      const width = buffer[index] === "\r" && buffer[index + 1] === "\n" ? 2 : 1;
      buffer = buffer.slice(index + width);
      line(value);
    }
    if (buffer.length + eventSize > MAX_EVENT) throw new Error("A tower event exceeded the safe size limit.");
  };
  try {
    if (signal?.aborted) throw interrupted();
    while (!terminal) {
      const chunk = await reader.read();
      if (signal?.aborted) throw interrupted();
      if (chunk.done) {
        buffer += decoder.decode(); drain(true);
        if (buffer || data.length || !terminal) throw interrupted();
        break;
      }
      total += chunk.value.byteLength;
      if (total > MAX_STREAM) throw new Error("The tower response exceeded the safe size limit.");
      buffer += decoder.decode(chunk.value, { stream: true }); drain();
    }
  } finally {
    signal?.removeEventListener("abort", abort);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function responseError(response: Response): Promise<ChatRequestError> {
  // Read at most one bounded error body, rather than retaining a proxy's arbitrary response.
  const reader = response.body?.getReader();
  if (!reader) return new ChatRequestError(`Tower request failed (${response.status}).`, response.status);
  let body = "", bytes = 0;
  try {
    const decoder = new TextDecoder();
    while (bytes < 128 * 1024) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes <= 128 * 1024) body += decoder.decode(chunk.value, { stream: true });
    }
    try {
      const value: unknown = JSON.parse(body);
      if (value && typeof value === "object" && "error" in value && text(value.error)) {
        const issues = "mentionIssues" in value ? value.mentionIssues : undefined;
        const validIssues = response.status === 422 && Array.isArray(issues) && issues.length <= 90 && issues.every(issue =>
          issue && typeof issue === "object" && !Array.isArray(issue)
          && Object.keys(issue).every(key => ["index", "kind", "id", "reason"].includes(key))
          && Number.isInteger(issue.index) && issue.index >= 0 && issue.index < 90
          && MENTION_KINDS.includes(issue.kind) && text(issue.id, 200) && text(issue.reason, 1000));
        return new ChatRequestError(value.error, response.status, validIssues ? issues : undefined);
      }
    } catch { /* HTML proxy errors are not rendered as chat content. */ }
    return new ChatRequestError(`Tower request failed (${response.status}). Please retry.`, response.status);
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

export async function runChat(input: ChatRunInput, onEvent: (event: ChatEvent) => void, signal: AbortSignal): Promise<void> {
  const response = await fetch("/api/agents/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input), signal });
  if (!response.ok) throw await responseError(response);
  await readChatStream(response, onEvent, signal);
}

export async function executeChatAction(input: { token: string; threadId: string; state: Omit<ChatRunInput["state"], "clarification">; checkOnly?: boolean }, signal: AbortSignal): Promise<ChatActionResponse & { valid?: boolean }> {
  const response = await fetch("/api/agents/actions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input), signal });
  if (!response.ok) throw await responseError(response);
  const reader = response.body?.getReader();
  if (!reader) throw new Error("The action returned an empty response.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "", size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_STREAM) throw new Error("The action response exceeded the safe size limit.");
      body += decoder.decode(chunk.value, { stream: true });
    }
    body += decoder.decode();
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  const parsed: unknown = JSON.parse(body);
  if (!parsed || typeof parsed !== "object") throw new Error("The action returned an invalid response. Request a new preview before trying again.");
  const result = parsed as ChatActionResponse & { valid?: boolean };
  if (typeof result.persisted !== "boolean" || !text(result.message) || (result.error !== undefined && !text(result.error)) || (result.valid !== undefined && typeof result.valid !== "boolean") || (result.targets !== undefined && !strings(result.targets, 1000)) || (result.rules !== undefined && !Array.isArray(result.rules))) throw new Error("The action returned an invalid response. Request a new preview before trying again.");
  if (result.error) throw new Error(result.error);
  return result;
}
