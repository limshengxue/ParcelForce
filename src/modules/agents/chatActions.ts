import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { serverDb } from "@/lib/supabase/server";
import { policyFromRow } from "@/lib/supabase/mappers";
import { fleetFromSnapshot, getDemoTools } from "@/modules/incidents/server";
import { confirmChatMutation } from "@/lib/supabase/db";
import { loadRecoveryContext } from "@/modules/recovery/persistence";
import { projectFleet } from "@/modules/recovery/planning";
import { detectIssues } from "@/modules/routing/engine/issues";
import { compileIntent } from "./policyIntent";
import { chatFingerprint, ChatError, entitiesOf, parseChatState, record, text } from "./chatValidation";
import { llmConfig } from "@/modules/routing/engine/explain";
import type { ChatAction, ChatActionResponse, ChatRunInput, PolicyInterpretation } from "./chatTypes";
import { ensureHistoryAction, recordHistoryAction } from "./historyServer";
import type { Incident, PolicyRule } from "@/shared/types";

type Ticket = {
  version: 1; id: string; threadId: string; runId: string; kind: ChatAction["kind"]; expires: number;
  fingerprint: string; request: string; model: string;
  intent?: PolicyInterpretation; incident?: Incident; targets?: string[]; rules?: PolicyRule[];
};
const runs = new Map<string, { runId: string; expires: number }>();
const executing = new Map<string, Promise<ChatActionResponse>>();
function secret(): string {
  const value = process.env.AGENT_SERVICE_SECRET || llmConfig().key;
  if (!value) throw new ChatError("Agent action signing is not configured.", 503);
  return value;
}
export function registerChatRun(threadId: string, runId: string): void {
  const now = Date.now();
  for (const [key, run] of runs) if (run.expires < now) runs.delete(key);
  if (runs.size >= 1000 && !runs.has(threadId)) throw new ChatError("Too many active conversations. Retry later.", 429);
  runs.set(threadId, { runId, expires: now + 10 * 60 * 1000 });
}
export function makeChatAction(input: ChatRunInput, value: Pick<Ticket, "kind" | "request" | "model"> & Partial<Pick<Ticket, "intent" | "incident" | "targets" | "rules">>, label: string): ChatAction {
  const payload: Ticket = { version: 1, id: randomUUID(), threadId: input.threadId, runId: input.runId, expires: Date.now() + 10 * 60 * 1000, fingerprint: chatFingerprint(input.state), ...value };
  const packed = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = createHmac("sha256", secret()).update(packed).digest("base64url");
  if (packed.length + signature.length + 1 > 16000) throw new ChatError("The policy preview is too large. Split it into smaller complete requests.", 422);
  return { id: payload.id, kind: payload.kind, label, token: `${packed}.${signature}`, status: "pending" };
}
function verifyTicket(token: string, threadId: string): Ticket {
  if (token.length > 100000) throw new ChatError("The action is too large. Request a new preview.");
  const [packed, signature, extra] = token.split(".");
  if (!packed || !signature || extra) throw new ChatError("The action is invalid. Request a new preview.", 403);
  const expected = createHmac("sha256", secret()).update(packed).digest(), submitted = Buffer.from(signature, "base64url");
  if (submitted.length !== expected.length || !timingSafeEqual(expected, submitted)) throw new ChatError("The action was changed or cannot be verified. Request a new preview.", 403);
  let value: Ticket;
  try { value = JSON.parse(Buffer.from(packed, "base64url").toString()); } catch { throw new ChatError("The action could not be read.", 403); }
  if (value.version !== 1 || value.threadId !== threadId) throw new ChatError("This action belongs to another conversation.", 403);
  if (value.expires < Date.now()) throw new ChatError("This preview expired. Ask for a new preview before confirming.", 409);
  const latest = runs.get(threadId);
  if (latest && latest.runId !== value.runId) throw new ChatError("A newer request replaced this preview. Review the newest result.", 409);
  return value;
}
export async function currentChatState(oneOff: PolicyRule[]): Promise<ChatRunInput["state"]> {
  const context = await loadRecoveryContext();
  return { fleet: projectFleet(fleetFromSnapshot(context.fleet), context.state), policies: context.policies.map(policyFromRow), oneOff };
}
async function completedMutation(ticket: Ticket): Promise<ChatActionResponse | null> {
  if (ticket.kind === "open_resolve") return null;
  const db = serverDb();
  if (!db) throw new ChatError("Shared persistence is not configured. No change was confirmed.", 503);
  if (ticket.kind === "activate_policy") {
    const { data, error } = await db.from("policies").select("*").eq("id", ticket.id).maybeSingle();
    if (error) throw new ChatError("The previous activation could not be checked. Reload before retrying.", 503);
    if (data) return { persisted: true, message: "This policy was already activated. No duplicate was created.", policy: policyFromRow(data) };
  } else {
    const { data, error } = await db.from("incident_log").select("id").eq("id", ticket.id).maybeSingle();
    if (error) throw new ChatError("The previous simulation could not be checked. Reload before retrying.", 503);
    if (data) return { persisted: true, message: "This incident was already simulated. No duplicate was created.", fleet: (await getDemoTools()).fleet };
  }
  return null;
}
export async function executeChatAction(raw: unknown): Promise<ChatActionResponse & { valid?: boolean }> {
  const body = record(raw), ticket = verifyTicket(text(body.token, "Action token", 100000), text(body.threadId, "Conversation ID", 100));
  const supplied = parseChatState(body.state);
  if (body.checkOnly !== undefined && typeof body.checkOnly !== "boolean") throw new ChatError("The action check is invalid.");
  await ensureHistoryAction(ticket.threadId, ticket.runId);
  // A repeated confirmed click returns the durable receipt even though its own mutation changed the snapshot.
  const completed = await completedMutation(ticket);
  const pending = executing.get(ticket.id);
  if (pending && !body.checkOnly) return pending;
  if (completed) return body.checkOnly ? { ...completed, valid: false } : completed;
  const current = await currentChatState(supplied.oneOff);
  if (chatFingerprint(supplied) !== ticket.fingerprint || chatFingerprint(current) !== ticket.fingerprint)
    throw new ChatError("The fleet, policies, or request changed since this preview. Reload and ask for a new preview before confirming.", 409);
  if (ticket.kind === "activate_policy") {
    const compiled = compileIntent(ticket.intent, entitiesOf(current.fleet));
    if (compiled.status !== "ready") throw new ChatError("This policy is no longer ready. Ask for a new preview.", 409);
  }
  if (body.checkOnly) return { persisted: false, valid: true, message: "This preview is current. Review it and click its confirmation action to proceed." };
  if (ticket.kind === "open_resolve") {
    const message = "Preview checked. Review and approve the route plan in Resolve.";
    await recordHistoryAction({ threadId: ticket.threadId, runId: ticket.runId, actionId: ticket.id, outcome: { persisted: false, message } });
    return { persisted: false, message, targets: ticket.targets ?? [], rules: ticket.rules ?? [] };
  }
  const inFlight = executing.get(ticket.id);
  if (inFlight) return inFlight;
  const operation = performMutation(ticket, current);
  executing.set(ticket.id, operation);
  try { return await operation; } finally { executing.delete(ticket.id); }
}
async function performMutation(ticket: Ticket, current: ChatRunInput["state"]): Promise<ChatActionResponse> {
  const context = await loadRecoveryContext(), expected = context.fleet, expectedPolicies = context.policies;
  const checked = { fleet: projectFleet(fleetFromSnapshot(expected), context.state), policies: expectedPolicies.map(policyFromRow), oneOff: current.oneOff };
  if (chatFingerprint(checked) !== ticket.fingerprint) throw new ChatError("The fleet or policies changed during confirmation. Request a new preview.", 409);
  const compiled = ticket.kind === "activate_policy" ? compileIntent(ticket.intent, entitiesOf(checked.fleet)) : undefined;
  if (compiled && compiled.status !== "ready") throw new ChatError("This policy could not be revalidated.", 409);
  const incident = ticket.incident ? { ...ticket.incident, sourceId: ticket.id } : undefined;
  if (!compiled && !incident) throw new ChatError("The simulation preview has no incident.");
  const old = incident ? checked.fleet.incidents.filter(i => i.source !== "tomtom" && i.id === incident.id) : [];
  const next = incident ? { ...checked.fleet, incidents: [...checked.fleet.incidents.filter(i => !old.includes(i)), incident] } : checked.fleet;
  try {
    const receipt = await confirmChatMutation({
      id: ticket.id, threadId: ticket.threadId, runId: ticket.runId, expected, expectedPolicies,
      ...(compiled ? { policy: { text: ticket.request, rules: compiled.rules, compiledBy: ticket.model } } : {}),
      ...(incident ? { incident: { incident, triggeredBy: "api", sessionId: ticket.threadId, issues: detectIssues(checked.fleet, next, incident) } } : {}),
      clearIds: old.flatMap(i => i.logId ? [i.logId] : []),
    });
    if (receipt.policy) return { persisted: true, message: "Policy activated. It will apply to the next Resolve.", policy: policyFromRow(receipt.policy) };
    return { persisted: true, message: "Incident simulated. The shared fleet now includes this disruption.", fleet: (await getDemoTools()).fleet };
  } catch (error) {
    const completed = await completedMutation(ticket);
    if (completed) return completed;
    throw error;
  }
}
