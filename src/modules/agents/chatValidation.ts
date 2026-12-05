import { createHash } from "node:crypto";
import { validateRules } from "@/modules/routing/engine/policy";
import type { FleetState, Policy, PolicyRule } from "@/shared/types";
import type { ChatRunInput, PolicyEntities } from "./chatTypes";
import { parseMessageParts } from "./mentions";

export class ChatError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ChatError("Send a valid chat request.");
  return value as Record<string, unknown>;
}
export function text(value: unknown, label: string, max = 4000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new ChatError(`${label} is missing or too long.`);
  return value;
}
function rows(value: unknown, name: string, max = 5000): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > max) throw new ChatError(`The ${name} context is invalid or too large.`);
  return value.map(record);
}
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);
export function parseChatState(value: unknown): ChatRunInput["state"] {
  const state = record(value), f = record(state.fleet);
  if (!finite(f.nowMin)) throw new ChatError("The fleet clock is invalid. Reload the fleet.");
  const hubs = rows(f.hubs, "hub"), lanes = rows(f.lanes, "lane"), vehicles = rows(f.vehicles, "vehicle"), deliveries = rows(f.deliveries, "delivery"), incidents = rows(f.incidents, "incident", 100);
  for (const list of [hubs, lanes, vehicles, deliveries, incidents]) {
    const ids = new Set<string>();
    for (const row of list) { const id = text(row.id, "Entity ID", 150); if (ids.has(id)) throw new ChatError("The fleet contains duplicate identifiers."); ids.add(id); }
  }
  for (const row of [...hubs, ...vehicles, ...deliveries]) {
    if (!finite(row.lat) || !finite(row.lng) || Math.abs(row.lat as number) > 90 || Math.abs(row.lng as number) > 180) throw new ChatError("The fleet contains an invalid location.");
  }
  for (const row of hubs) if (!finite(row.capacity) || (row.capacity as number) <= 0 || !finite(row.load) || typeof row.name !== "string") throw new ChatError("The hub context is invalid.");
  for (const row of vehicles) if (!finite(row.capacity) || (row.capacity as number) <= 0 || !finite(row.speedFactor) || (row.speedFactor as number) <= 0 || typeof row.driver !== "string" || typeof row.hubId !== "string") throw new ChatError("The vehicle context is invalid.");
  for (const row of deliveries) {
    if (![1, 2, 3].includes(row.priority as number) || ![row.windowStart, row.promiseEnd, row.serviceMin, row.units].every(finite) || (row.units as number) <= 0 || ![row.vehicleId, row.origVehicleId, row.hubId, row.origHubId].every(v => typeof v === "string")) throw new ChatError("The delivery context is invalid.");
  }
  const plan = record(f.plan), deliveryIds = new Set(deliveries.map(d => d.id)), vehicleIds = new Set(vehicles.map(v => v.id));
  const stops = new Set<string>();
  for (const [id, list] of Object.entries(plan)) {
    if (!vehicleIds.has(id) || !Array.isArray(list) || list.length > deliveries.length || list.some(d => typeof d !== "string" || !deliveryIds.has(d) || stops.has(d))) throw new ChatError("The route context is invalid.");
    for (const id of list) stops.add(id);
  }
  const policies = rows(state.policies, "policy", 200).map(p => {
    text(p.id, "Policy ID", 150); text(p.text, "Policy text", 4000);
    if (typeof p.active !== "boolean" || typeof p.compiledBy !== "string") throw new ChatError("The policy context is invalid.");
    const checked = validateRules(p.rules);
    if (checked.errors.length || !Array.isArray(p.rules) || checked.rules.length !== p.rules.length) throw new ChatError("A policy contains invalid rules.");
    return { id: p.id, text: p.text, active: p.active, compiledBy: p.compiledBy, rules: checked.rules } as Policy;
  });
  if (!Array.isArray(state.oneOff) || state.oneOff.length > 50) throw new ChatError("The one-off policy context is invalid.");
  const oneOff = validateRules(state.oneOff);
  if (oneOff.errors.length || oneOff.rules.length !== state.oneOff.length) throw new ChatError("The one-off policy context contains an invalid rule.");
  const output: ChatRunInput["state"] = { fleet: f as unknown as FleetState, policies, oneOff: oneOff.rules };
  if (state.clarification !== undefined && state.clarification !== null) {
    const c = record(state.clarification);
    if (!Array.isArray(c.answers) || c.answers.length > 8) throw new ChatError("Too many clarification replies. Start a new request.");
    output.clarification = { request: text(c.request, "Original request"), question: text(c.question, "Clarification question", 1000), answers: c.answers.map(a => text(a, "Clarification reply", 2000)) };
  }
  return output;
}
export function parseChatInput(value: unknown): ChatRunInput {
  const input = record(value);
  if (record(input.forwardedProps).version !== 1) throw new ChatError("The chat version is incompatible. Reload the application.");
  const idPattern = /^[A-Za-z0-9_-]{8,100}$/;
  if (![input.threadId, input.runId].every(v => typeof v === "string" && idPattern.test(v))) throw new ChatError("The conversation identifiers are invalid.");
  if (typeof input.participantId !== "string" || !idPattern.test(input.participantId)) throw new ChatError("The tab participant identifier is invalid.");
  if (!Number.isSafeInteger(input.expectedRevision) || (input.expectedRevision as number) < 0) throw new ChatError("The conversation revision is invalid. Reload the conversation.");
  const messages = rows(input.messages, "message", 12).map(m => {
    if (m.role !== "user" && m.role !== "assistant") throw new ChatError("Only user and assistant conversation messages are accepted.");
    const content = text(m.content, "Message");
    let parts;
    if (m.parts !== undefined) {
      if (m.role !== "user") throw new ChatError("Only user messages can contain entity tags.");
      try { parts = parseMessageParts(m.parts, content); }
      catch (error) { throw new ChatError(error instanceof Error ? error.message : "The message tags are invalid."); }
    }
    return { id: text(m.id, "Message ID", 150), role: m.role, content, ...(parts ? { parts } : {}) } as ChatRunInput["messages"][number];
  });
  if (!messages.length || messages[messages.length - 1].role !== "user" || messages.reduce((sum, m) => sum + m.content.length, 0) > 24000) throw new ChatError("End the conversation with your request and keep the recent context under 24,000 characters.");
  if ((Array.isArray(input.tools) && input.tools.length) || (Array.isArray(input.context) && input.context.length)) throw new ChatError("Browser-supplied tools and instructions are not accepted.");
  return { threadId: input.threadId as string, runId: input.runId as string, participantId: input.participantId, expectedRevision: input.expectedRevision as number, messages, state: parseChatState(input.state), tools: [], context: [], forwardedProps: { version: 1 } };
}
export function entitiesOf(fleet: FleetState): PolicyEntities {
  return { vehicles: fleet.vehicles.map(({ id, driver, speedFactor }) => ({ id, driver, speedFactor })), hubs: fleet.hubs.map(({ id, name }) => ({ id, name })), deliveries: fleet.deliveries.map(({ id, priority, vehicleId, origVehicleId }) => ({ id, priority, vehicleId, origVehicleId })) };
}
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  return JSON.stringify(value) ?? "null";
}
export function chatFingerprint(state: { fleet: FleetState; policies: Policy[]; oneOff: PolicyRule[] }): string {
  const order = <T extends { id: string }>(list: T[]) => [...list].sort((a, b) => a.id.localeCompare(b.id));
  return createHash("sha256").update(canonical({ fleet: { ...state.fleet, hubs: order(state.fleet.hubs), vehicles: order(state.fleet.vehicles), deliveries: order(state.fleet.deliveries), lanes: order(state.fleet.lanes), incidents: order(state.fleet.incidents) }, policies: order(state.policies), oneOff: state.oneOff })).digest("hex");
}
export async function readChatRequest(request: Request): Promise<unknown> {
  const target = new URL(request.url), host = request.headers.get("host"); if (host) target.host = host;
  const origin = request.headers.get("origin");
  if (origin && origin !== target.origin) throw new ChatError("Submit chat actions from this application only.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new ChatError("Send the request as JSON.", 415);
  const max = 2 * 1024 * 1024;
  if (Number(request.headers.get("content-length")) > max) throw new ChatError("The conversation context is too large.", 413);
  const body = await request.text();
  if (Buffer.byteLength(body) > max) throw new ChatError("The conversation context is too large.", 413);
  try { return JSON.parse(body); } catch { throw new ChatError("The request is not valid JSON."); }
}
