import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { DemoToolsSnapshot } from "@/lib/supabase/db";
import { serverDb } from "@/lib/supabase/server";
import { policyFromRow } from "@/lib/supabase/mappers";
import { fleetFromSnapshot } from "@/modules/incidents/server";
import { effective } from "@/modules/routing/engine/model";
import { projectFleet } from "@/modules/recovery/planning";
import type { RecoveryState } from "@/modules/recovery/types";
import { ChatError } from "./chatValidation";
import { MENTION_KINDS, type EntityReference, type MentionIssue, type MentionKind, type MentionSearchPage, type MessagePart, type ResolvedMention } from "./mentions";
import type { ChatRunInput } from "./chatTypes";

export class MentionValidationError extends ChatError {
  constructor(public readonly issues: MentionIssue[]) {
    super("Some selected records changed. Replace the identified tags and send again. Your draft has been kept.", 422);
  }
}
function label(value: string): string {
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  const boundary = clean.charCodeAt(199);
  return clean.slice(0, clean.length > 200 && boundary >= 0xd800 && boundary <= 0xdbff ? 199 : 200);
}
const key = (ref: EntityReference): string => `${ref.kind}:${ref.id}`;
type SearchKey = { rank: number; ordinal: number; category: number; id: string };
type SearchRow = SearchKey & { ref: EntityReference; detail: string };
function cursorSecret(): string {
  const secret = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!secret) throw new ChatError("Live entity search is not configured.", 503);
  return secret;
}
function signature(value: string): Buffer { return createHmac("sha256", cursorSecret()).update(value).digest(); }
function binding(q: string, kind: string): string { return createHash("sha256").update(JSON.stringify([q, kind])).digest("hex"); }
function readCursor(cursor: string, query: string): SearchKey {
  const invalid = () => new ChatError("This search page is invalid or belongs to another query. Start the search again.");
  if (cursor.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(cursor)) throw invalid();
  const [packed, signed] = cursor.split("."), expected = signature(packed), actual = Buffer.from(signed, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw invalid();
  let value: { version: number; query: string; after: SearchKey };
  try { value = JSON.parse(Buffer.from(packed, "base64url").toString("utf8")); } catch { throw invalid(); }
  const after = value?.after;
  if (value.version !== 1 || value.query !== query || !after || !Number.isSafeInteger(after.rank) || after.rank < 0 || after.rank > 2
    || !Number.isSafeInteger(after.ordinal) || after.ordinal < 1 || !Number.isInteger(after.category) || after.category < 0 || after.category > 3
    || typeof after.id !== "string" || after.id.length > 200) throw invalid();
  return after;
}
export async function searchMentions(q: string, kind: string = "all", cursor?: string): Promise<MentionSearchPage> {
  q = q.trim();
  if (q.length > 200 || /[\u0000-\u001f\u007f]/.test(q)) throw new ChatError("Search with at most 200 characters.");
  if (kind !== "all" && !MENTION_KINDS.includes(kind as MentionKind)) throw new ChatError("Choose a supported entity category.");
  const query = binding(q.toLowerCase(), kind), after = cursor ? readCursor(cursor, query) : null;
  const db = serverDb();
  if (!db) throw new ChatError("Live entity search is not configured.", 503);
  const { data, error } = await db.rpc("mention_search", { p_query: q, p_kind: kind, p_after: after });
  if (error) throw new ChatError("Live entity search is unavailable. Keep your draft and retry the search.", 503);
  const rows = data as SearchRow[];
  if (!Array.isArray(rows) || rows.length > 21) throw new ChatError("Live entity search returned an invalid page. Retry the search.", 503);
  const visible = rows.slice(0, 20), last = visible.at(-1);
  let nextCursor: string | null = null;
  if (rows.length > 20 && last) {
    const packed = Buffer.from(JSON.stringify({ version: 1, query, after: { rank: last.rank, ordinal: last.ordinal, category: last.category, id: last.id } })).toString("base64url");
    nextCursor = `${packed}.${signature(packed).toString("base64url")}`;
  }
  return { items: visible.map(({ ref, detail }) => ({ ref: { ...ref, label: label(ref.label) || ref.id }, detail })), nextCursor };
}

/** Each source message is validated by the transport. Clarification can combine nine messages. */
export async function resolveMentions(parts: readonly MessagePart[], state: ChatRunInput["state"]): Promise<{ parts: MessagePart[]; resolved: ResolvedMention[]; state: ChatRunInput["state"] }> {
  if (!parts.some(part => part.type === "mention")) return { parts: parts.map(part => ({ ...part })), resolved: [], state };
  const db = serverDb();
  if (!db) throw new ChatError("Selected records could not be verified. Your draft has been kept.", 503);
  const { data, error } = await db.rpc("mention_context_snapshot");
  if (error) throw new ChatError("The shared fleet or policies could not be verified. Keep your draft and send again.", 503);
  const snapshot: DemoToolsSnapshot = data?.snapshot;
  const policies: unknown = data?.policies;
  const recovery: RecoveryState | null = data?.recovery;
  const isRow = (row: unknown): row is Record<string, unknown> => !!row && typeof row === "object" && !Array.isArray(row);
  if (!isRow(snapshot) || !["hubs", "lanes", "vehicles", "deliveries", "incidents", "issues"].every(field => Array.isArray(snapshot[field]) && snapshot[field].every(isRow))
    || (snapshot.route !== null && !isRow(snapshot.route)) || !Array.isArray(policies) || !policies.every(isRow)
    || !(recovery === null || isRow(recovery)))
    throw new ChatError("The shared reference snapshot is invalid. Your draft has been kept; retry after restoring database connectivity.", 503);
  const raw = { ...fleetFromSnapshot(snapshot), nowMin: state.fleet.nowMin };
  // No state row means recovery has never been initialized; reads must not create one.
  const fleet = recovery === null ? raw : projectFleet(raw, { ...recovery, clock: { ...recovery.clock, minute: state.fleet.nowMin } });
  const nextState: ChatRunInput["state"] = { ...state, fleet, policies: policies.map(policyFromRow) };
  const deliveries = new Map(fleet.deliveries.map(row => [row.id, row]));
  const vehicles = new Map(fleet.vehicles.map(row => [row.id, row]));
  const hubs = new Map(fleet.hubs.map(row => [row.id, row]));
  const incidents = new Map(fleet.incidents.map(row => [row.logId, row]));
  const live = effective(fleet), effectiveHubs = new Map(live.hubs.map(row => [row.id, row])), effectiveVehicles = new Map(live.vehicles.map(row => [row.id, row]));
  const related = new Map<string, Set<string>>();
  const add = (identity: string, id: string) => { const ids = related.get(identity) ?? new Set<string>(); ids.add(id); related.set(identity, ids); };
  for (const row of fleet.deliveries) {
    add(`delivery:${row.id}`, row.id);
    add(`driver:${row.vehicleId}`, row.id);
    add(`hub:${row.hubId}`, row.id);
  }
  for (const issue of snapshot.issues) if (typeof issue.incident_id === "string" && typeof issue.delivery_id === "string" && deliveries.has(issue.delivery_id)) add(`incident:${issue.incident_id}`, issue.delivery_id);
  const canonical = new Map<string, ResolvedMention>(), issues: MentionIssue[] = [];
  const resolve = (ref: EntityReference): ResolvedMention | undefined => {
    const existing = canonical.get(key(ref));
    if (existing) return existing;
    let record: Record<string, unknown>, canonicalRef: EntityReference;
    if (ref.kind === "delivery") {
      const row = deliveries.get(ref.id); if (!row) return;
      const { id, priority, units, vehicleId, origVehicleId, hubId, origHubId, atHub, windowStart, promiseEnd, serviceMin } = row;
      canonicalRef = { kind: ref.kind, id, label: label(row.label) || id };
      record = { id, label: canonicalRef.label, priority, units, vehicleId, origVehicleId, hubId, origHubId, atHub, windowStart, promiseEnd, serviceMin,
        ...(row.recovery ? { simulationDate: recovery!.clock.date, scheduledDate: row.recovery.date ?? null, excludedFromToday: row.recovery.excluded === true,
          custodyType: row.recovery.custody?.holderType ?? null, custodyId: row.recovery.custody?.holderId ?? null, returnToHubId: row.recovery.returnTo?.hubId ?? null } : {}) };
    } else if (ref.kind === "driver") {
      const row = vehicles.get(ref.id); if (!row || row.driver !== ref.assignment) return;
      const { id, plate, hubId, capacity, speedFactor } = row;
      if (row.driver.length > 200 || /[\u0000-\u001f\u007f]/.test(row.driver)) throw new ChatError("This driver assignment cannot be represented safely. Update its recorded name before tagging it.", 422);
      canonicalRef = { kind: ref.kind, id, label: label(row.driver) || id, assignment: row.driver };
      record = { id, driver: row.driver, plate: label(plate), hubId, capacity, speedFactor, broken: effectiveVehicles.get(id)?.broken === true,
        availableMin: row.availableMin ?? null, recoveryUnavailable: row.recoveryUnavailable === true };
    } else if (ref.kind === "hub") {
      const row = hubs.get(ref.id); if (!row) return;
      const { id, type, capacity, load } = row;
      canonicalRef = { kind: ref.kind, id, label: label(row.name) || id };
      record = { id, name: canonicalRef.label, type, capacity, load, down: effectiveHubs.get(id)?.down === true };
    } else {
      const row = incidents.get(ref.id); if (!row) return;
      canonicalRef = { kind: ref.kind, id: ref.id, label: label(row.label) || ref.id };
      record = { id: ref.id, fleetIncidentId: row.id, type: row.type, label: canonicalRef.label, source: row.source ?? "manual", lifecycle: "active",
        ...(row.vehicleId ? { vehicleId: row.vehicleId } : {}), ...(row.hubId ? { hubId: row.hubId } : {}) };
    }
    const allRelated = [...(related.get(key(ref)) ?? [])].sort();
    const result = { ref: canonicalRef, record, relatedDeliveryIds: allRelated.slice(0, 20), relatedDeliveryCount: allRelated.length };
    canonical.set(key(ref), result); return result;
  };
  let mentionIndex = 0;
  const resolvedParts = parts.map((part): MessagePart => {
    if (part.type === "text") return { ...part };
    const index = mentionIndex++;
    const ref = part.ref;
    // Every occurrence is checked, including two names attached to the same vehicle.
    const changedAssignment = ref.kind === "driver" && vehicles.has(ref.id) && vehicles.get(ref.id)!.driver !== ref.assignment;
    const result = changedAssignment ? undefined : resolve(ref);
    if (!result) {
      const reason = changedAssignment ? "The driver assigned to this vehicle changed. Remove this tag and select the current driver assignment."
        : ref.kind === "incident" ? "This recorded incident was resolved, cleared, or deleted. Remove it and select an active incident."
          : "This record was deleted or is no longer available. Remove this tag and select a current record.";
      issues.push({ index, kind: ref.kind, id: ref.id, reason }); return part;
    }
    return { type: "mention", ref: result.ref };
  });
  if (issues.length) throw new MentionValidationError(issues);
  return { parts: resolvedParts, resolved: [...canonical.values()], state: nextState };
}
