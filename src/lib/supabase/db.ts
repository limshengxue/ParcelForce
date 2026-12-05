/**
 * Legacy fleet DML (server only). Recovery transactions use modules/recovery/persistence.ts.
 * Optional legacy demo writes return { persisted: false } when persistence is not configured.
 *
 *   logIncident     -> INSERT incident_log (+ delivery_issues)
 *   clearIncidents  -> UPDATE incident_log, delivery_issues
 *   seedReferenceData -> UPSERT reference data, or atomically restore the demo
 *   listHistory     -> SELECT audit trail
 */
import { randomUUID } from "node:crypto";
import { INCIDENT_CATALOG } from "@/config/simulation";
import { mockDeliveries, mockHubs, mockLanes, mockPlan, mockVehicles } from "@/lib/mock/seed";
import type { IncidentLogInput } from "@/shared/db-types";
import type { AgentStep, PolicyRule } from "@/shared/types";
import { deliveryRow, hubRow, incidentLogRow, issueRows, laneRow, templateRow, vehicleRow } from "./mappers";
import { serverDb } from "./server";

function must<T>(r: { data: T; error: { message: string } | null }): T { if (r.error) throw new Error(r.error.message); return r.data; }
export const isDbConfigured = () => serverDb() !== null;

/** 1) Incident log: one row each time an incident is simulated, plus the deliveries it broke. */
export async function logIncident(input: IncidentLogInput) {
  const sb = serverDb(); if (!sb) return { persisted: false as const };
  if (input.replacesLogId) await clearIncidents([input.replacesLogId]);         // re-roll replaces the previous one
  const row = must(await sb.from("incident_log").insert(incidentLogRow(input)).select("id").single()) as { id: string };
  if (input.issues.length) must(await sb.from("delivery_issues").insert(issueRows(row.id, input.issues)));
  return { persisted: true as const, logId: row.id, issues: input.issues.length };
}

/** "Clear all" / re-roll: close the incident and its still-open issues. */
export async function clearIncidents(ids: string[]) {
  const sb = serverDb(); if (!sb) return { persisted: false as const };
  if (!ids.length) return { persisted: true as const };
  const now = new Date().toISOString();
  must(await sb.from("delivery_issues").update({ status: "resolved", resolution: "incident_cleared", resolved_at: now }).in("incident_id", ids).eq("status", "open"));
  must(await sb.from("incident_log").update({ status: "cleared", cleared_at: now }).in("id", ids).eq("status", "active"));
  return { persisted: true as const };
}


/** Audit trail for demos / a future history page. */
export async function listHistory(limit = 20) {
  const sb = serverDb(); if (!sb) return { persisted: false as const, incidents: [], solutions: [] };
  const incidents = must(await sb.from("v_incident_summary").select("*").order("triggered_at", { ascending: false }).limit(limit));
  const solutions = must(await sb.from("solutions").select("id,created_at,user_choice,recommended_option,followed_recommendation,saving,target_delivery_ids,sap_write_back,agent_explanation").order("created_at", { ascending: false }).limit(limit));
  return { persisted: true as const, incidents, solutions };
}

/** Restore shared demo state in one transaction; never report a local-only reset. */
export async function resetDemoData(operationId: string, revision: number | null) {
  const sb = serverDb();
  if (!sb) throw new Error("Shared persistence is not configured. Demo data was not reset.");
  const { error } = await sb.rpc("recovery_reset_demo", {
    p_operation_id: operationId,
    p_revision: revision,
    p_seed: {
      hubs: mockHubs.map(hubRow), lanes: mockLanes.map(laneRow),
      vehicles: mockVehicles.map(vehicleRow),
      deliveries: mockDeliveries.map(d => ({ ...deliveryRow(d), updated_at: new Date().toISOString() })),
      incidentTypes: INCIDENT_CATALOG.map(templateRow), plan: mockPlan,
    },
  });
  if (error) {
    if (error.code === "40001" || error.code === "PT409") throw new DemoToolsDatabaseError("Shared data changed. Refresh before resetting the demo.", 409);
    console.error("[db] demo reset failed", { code: error.code, message: error.message });
    throw new DemoToolsDatabaseError(error.code === "PGRST202" || error.code === "42883"
      ? "The demo reset function is unavailable. Apply the demo reset migrations before retrying."
      : "Demo reset was not confirmed. Refresh before retrying; check the server log for the database error if it still fails.");
  }
}

/** Load reference data, or restore the complete starting demo atomically. */
export async function seedReferenceData(reset: boolean) {
  if (reset) await resetDemoData(randomUUID(), null);
  const sb = serverDb(); if (!sb) return { persisted: false as const };
  if (reset) return { persisted: true as const, hubs: mockHubs.length, lanes: mockLanes.length, vehicles: mockVehicles.length, deliveries: mockDeliveries.length, incidentTypes: INCIDENT_CATALOG.length, reset };
  must(await sb.from("hubs").upsert(mockHubs.map(hubRow)));
  must(await sb.from("lanes").upsert(mockLanes.map(laneRow)));
  must(await sb.from("vehicles").upsert(mockVehicles.map(vehicleRow)));
  must(await sb.from("deliveries").upsert(mockDeliveries.map(deliveryRow)));
  must(await sb.from("incident_types").upsert(INCIDENT_CATALOG.map(templateRow)));
  if (!(must(await sb.from("route_plans").select("id").limit(1)) as unknown[]).length)
    must(await sb.from("route_plans").insert({ kind: "initial", plan: mockPlan }));
  return { persisted: true as const, hubs: mockHubs.length, lanes: mockLanes.length, vehicles: mockVehicles.length, deliveries: mockDeliveries.length, incidentTypes: INCIDENT_CATALOG.length, reset };
}

/** Policies: plain-text rules + their compiled form. Status active/inactive; the browser reads them back on load. */
export async function savePolicy(p: { text: string; rules: PolicyRule[]; compiledBy: string; source: string }) {
  const sb = serverDb(); if (!sb) return { persisted: false as const };
  const row = must(await sb.from("policies").insert({ text: p.text, rules: p.rules, status: "active", compiled_by: p.compiledBy, source: p.source }).select("id").single()) as { id: string };
  return { persisted: true as const, id: row.id };
}
export async function setPolicyStatus(id: string, active: boolean) {
  const sb = serverDb(); if (!sb) return { persisted: false as const };
  must(await sb.from("policies").update({ status: active ? "active" : "inactive" }).eq("id", id).select("id").single()); return { persisted: true as const };
}
export async function deletePolicy(id: string) {
  const sb = serverDb(); if (!sb) return { persisted: false as const };
  must(await sb.from("policies").delete().eq("id", id).select("id").single()); return { persisted: true as const };
}
/** Audit trail of every agent run (which agents ran, tools used, timings). Best effort. */
export async function logAgentRun(r: { kind: string; input: string; output: unknown; trace: AgentStep[]; model?: string }) {
  const sb = serverDb(); if (!sb) return { persisted: false as const };
  must(await sb.from("agent_runs").insert({ kind: r.kind, input: r.input, output: r.output, trace: r.trace, model: r.model ?? null })); return { persisted: true as const };
}

/** Demo Tools never falls back to local state; all related writes are one server-only RPC transaction. */
export interface DemoToolsSnapshot {
  hubs: Record<string, unknown>[]; lanes: Record<string, unknown>[]; vehicles: Record<string, unknown>[];
  deliveries: Record<string, unknown>[]; incidents: Record<string, unknown>[]; issues: Record<string, unknown>[];
  route: Record<string, unknown> | null;
  recoveryRevision: number;
}
export class DemoToolsDatabaseError extends Error {
  constructor(message: string, public readonly status = 503) { super(message); }
}
function demoSnapshot(value: unknown): DemoToolsSnapshot {
  if (!value || typeof value !== "object") throw new DemoToolsDatabaseError("The shared fleet returned an invalid snapshot. Check the Demo Tools migration.");
  const row = value as Record<string, unknown>;
  const rows = (key: string): Record<string, unknown>[] => {
    const items = row[key];
    if (!Array.isArray(items) || !items.every((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item)))
      throw new DemoToolsDatabaseError("The shared fleet returned an incomplete snapshot. Check the Demo Tools migration.");
    return items;
  };
  if (row.route !== null && (!row.route || typeof row.route !== "object" || Array.isArray(row.route)))
    throw new DemoToolsDatabaseError("The shared route plan could not be loaded.");
  if (!Number.isInteger(row.recoveryRevision)) throw new DemoToolsDatabaseError("The recovery migration is required to load the shared fleet safely.");
  return { hubs: rows("hubs"), lanes: rows("lanes"), vehicles: rows("vehicles"), deliveries: rows("deliveries"),
    incidents: rows("incidents"), issues: rows("issues"), route: row.route as Record<string, unknown> | null, recoveryRevision: row.recoveryRevision as number };
}
export async function loadDemoToolsSnapshot(): Promise<DemoToolsSnapshot> {
  const sb = serverDb();
  if (!sb) throw new DemoToolsDatabaseError("Shared Supabase persistence is not configured. Configure the server credentials before using Demo Tools.");
  const { data, error } = await sb.rpc("demo_tools_snapshot");
  if (error) throw new DemoToolsDatabaseError("Could not load the shared fleet. Check Supabase connectivity and apply the Demo Tools migration.");
  return demoSnapshot(data);
}
export async function mutateDemoTools(input: {
  expected: DemoToolsSnapshot;
  inserts: IncidentLogInput[];
  updates: IncidentLogInput[];
  clearIds: string[];
}): Promise<DemoToolsSnapshot> {
  const sb = serverDb();
  if (!sb) throw new DemoToolsDatabaseError("Shared Supabase persistence is not configured. No incidents were changed.");
  const { data, error } = await sb.rpc("demo_tools_mutate", {
    p_expected: input.expected,
    p_inserts: input.inserts.map((i) => ({ ...incidentLogRow(i), issues: issueRows("", i.issues) })),
    p_updates: input.updates.map((i) => ({ ...incidentLogRow(i), id: i.incident.logId, issues: issueRows("", i.issues) })),
    p_clear_ids: input.clearIds,
  });
  if (error) {
    if (error.code === "40001") throw new DemoToolsDatabaseError("The shared fleet changed during confirmation. Reload the fleet, review the preview, and try again.", 409);
    if (error.code === "23505") throw new DemoToolsDatabaseError("One or more selected TomTom reports are already active. Reload the fleet and review your selection.", 409);
    throw new DemoToolsDatabaseError("The shared incident transaction could not be confirmed. Reload the fleet before retrying; check Supabase connectivity and the Demo Tools migration.");
  }
  return demoSnapshot(data);
}

export interface ChatMutationReceipt {
  policy: Record<string, unknown> | null;
  incidentId: string | null;
  alreadyCompleted: boolean;
}
/** One confirmed chat action, checked against the same fleet and policy snapshots it previews. */
export async function confirmChatMutation(input: {
  id: string; expected: DemoToolsSnapshot; expectedPolicies: Record<string, unknown>[];
  threadId: string; runId: string;
  policy?: { text: string; rules: PolicyRule[]; compiledBy: string };
  incident?: IncidentLogInput; clearIds: string[];
}): Promise<ChatMutationReceipt> {
  const db = serverDb();
  if (!db) throw new DemoToolsDatabaseError("Shared persistence is not configured. No action was saved.");
  const { data, error } = await db.rpc("confirm_chat_history_action", {
    p_thread_id: input.threadId, p_run_id: input.runId,
    p_action_id: input.id, p_expected_fleet: input.expected, p_expected_policies: input.expectedPolicies,
    p_policy: input.policy ? { text: input.policy.text, rules: input.policy.rules, compiled_by: input.policy.compiledBy } : null,
    p_incident: input.incident ? { ...incidentLogRow(input.incident), issues: issueRows("", input.incident.issues) } : null,
    p_clear_ids: input.clearIds,
  });
  if (error) {
    if (error.code === "40001" || error.code === "PT409") throw new DemoToolsDatabaseError("The fleet, policies, or conversation changed during confirmation. Reload and request a new preview.", 409);
    if (error.code === "PT404") throw new DemoToolsDatabaseError("This conversation was deleted. Request a fresh preview in a new chat.", 404);
    throw new DemoToolsDatabaseError("The chat action transaction could not be confirmed. Apply the chat migrations and check shared persistence before retrying.");
  }
  if (!data || typeof data !== "object" || typeof data.alreadyCompleted !== "boolean") throw new DemoToolsDatabaseError("The chat action receipt was invalid. Reload before retrying.");
  return data as ChatMutationReceipt;
}
