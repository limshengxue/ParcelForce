import { createHmac, timingSafeEqual } from "node:crypto";
import { gzipSync, gunzipSync } from "node:zlib";
import { NOW_MIN } from "@/lib/mock/seed";
import { mutateDemoTools, type DemoToolsSnapshot } from "@/lib/supabase/db";
import { loadRecoveryContext } from "@/modules/recovery/persistence";
import { projectFleet } from "@/modules/recovery/planning";
import { activeIncidentFromRow, deliveryFromRow, hubFromRow, laneFromRow, vehicleFromRow } from "@/lib/supabase/mappers";
import { detectIssues } from "@/modules/routing/engine/issues";
import { derive } from "@/modules/routing/engine/model";
import { previewImpact } from "./impact";
import { planRefresh } from "./refresh";
import { scanTomTom } from "./tomtom";
import { fleetVersion, type DemoRequest, type DemoResponse, type TomTomScan } from "@/shared/tomtom";
import type { FleetState, Incident, Plan } from "@/shared/types";
import type { IncidentLogInput } from "@/shared/db-types";

const SNAPSHOT_LIFETIME_MS = 10 * 60 * 1000, MAX_SNAPSHOT_BYTES = 8 * 1024 * 1024;
export class DemoToolsError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}
function secret(): string {
  const value = process.env.DEMO_TOOLS_SCAN_SECRET || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!value) throw new DemoToolsError("Scan signing is not configured. Set DEMO_TOOLS_SCAN_SECRET or the Supabase server credential.", 503);
  return value;
}
function signScan(scan: TomTomScan): TomTomScan {
  const payload = JSON.stringify({ version: 1, expires: Date.now() + SNAPSHOT_LIFETIME_MS, scan: { ...scan, token: "" } });
  if (Buffer.byteLength(payload) > MAX_SNAPSHOT_BYTES) throw new DemoToolsError("The scan contains too much data to review safely. Reduce the fleet's planned coverage and retry.", 422);
  const packed = gzipSync(payload).toString("base64url"), signature = createHmac("sha256", secret()).update(packed).digest("base64url");
  return { ...scan, token: `${packed}.${signature}` };
}
function verifiedScan(token: string): TomTomScan {
  if (token.length > MAX_SNAPSHOT_BYTES * 2) throw new DemoToolsError("The scan snapshot is too large. Scan again.");
  const parts = token.split(".");
  if (parts.length !== 2 || !parts.every((p) => /^[A-Za-z0-9_-]+$/.test(p))) throw new DemoToolsError("The scan snapshot is invalid. Scan again.");
  const expected = createHmac("sha256", secret()).update(parts[0]).digest(), submitted = Buffer.from(parts[1], "base64url");
  if (submitted.length !== expected.length || !timingSafeEqual(expected, submitted)) throw new DemoToolsError("The scan snapshot was changed or is no longer valid. Scan again.");
  try {
    // The authenticated payload was generated exclusively by signScan; browsers cannot supply source fields.
    const snapshot = JSON.parse(gunzipSync(Buffer.from(parts[0], "base64url"), { maxOutputLength: MAX_SNAPSHOT_BYTES }).toString("utf8")) as { version: number; expires: number; scan: TomTomScan };
    if (snapshot.version !== 1 || !Number.isFinite(snapshot.expires) || snapshot.expires <= Date.now()) throw new Error("expired");
    return snapshot.scan;
  } catch { throw new DemoToolsError("The scan snapshot expired or could not be read. Scan again before confirming.", 409); }
}

export function fleetFromSnapshot(snapshot: DemoToolsSnapshot): FleetState {
  const plan: Plan = {}, storedPlan = snapshot.route?.plan;
  if (storedPlan !== undefined && (!storedPlan || typeof storedPlan !== "object" || Array.isArray(storedPlan)))
    throw new DemoToolsError("The shared route plan is invalid. Restore a valid plan before using Demo Tools.", 503);
  for (const [vehicleId, ids] of Object.entries(storedPlan ?? {})) {
    if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === "string"))
      throw new DemoToolsError("The shared route plan has invalid stops. Restore it before using Demo Tools.", 503);
    plan[vehicleId] = ids;
  }
  const storedTasks = snapshot.route?.route_tasks ?? {};
  if (!storedTasks || typeof storedTasks !== "object" || Array.isArray(storedTasks))
    throw new DemoToolsError("The shared route tasks are invalid. Restore a valid route before planning.", 503);
  const validStop = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const stop = value as Record<string, unknown>;
    return ["delivery", "collection", "return"].includes(String(stop.kind))
      && Array.isArray(stop.deliveryIds) && stop.deliveryIds.length > 0 && stop.deliveryIds.every((id) => typeof id === "string")
      && typeof stop.lat === "number" && Number.isFinite(stop.lat) && typeof stop.lng === "number" && Number.isFinite(stop.lng)
      && (stop.eta === null || typeof stop.eta === "number" && Number.isFinite(stop.eta))
      && [stop.taskId, stop.sourceId, stop.destinationId].every((id) => id === undefined || typeof id === "string");
  };
  if (!Object.values(storedTasks).every((stops) => Array.isArray(stops) && stops.every(validStop)))
    throw new DemoToolsError("The shared route has invalid collection or delivery tasks. Restore it before planning.", 503);
  return { nowMin: NOW_MIN, hubs: snapshot.hubs.map(hubFromRow), lanes: snapshot.lanes.map(laneFromRow), vehicles: snapshot.vehicles.map(vehicleFromRow),
    deliveries: snapshot.deliveries.map(deliveryFromRow), plan, routeTasks: storedTasks as FleetState["routeTasks"], incidents: snapshot.incidents.map(activeIncidentFromRow) };
}

function incidentInput(before: FleetState, after: FleetState, incident: Incident): IncidentLogInput {
  const issues = detectIssues(before, after, incident), known = new Set(issues.map((i) => i.deliveryId));
  // A report can worsen an already-late delivery without changing its status band. It is still a genuine late issue.
  const impact = previewImpact(before, after.incidents), state = derive(after), deliveries = new Map(after.deliveries.map((d) => [d.id, d]));
  for (const item of impact.deliveries) {
    if (known.has(item.deliveryId)) continue;
    const delivery = deliveries.get(item.deliveryId)!;
    issues.push({ deliveryId: item.deliveryId, issueType: "late", severity: state.del[item.deliveryId] as "delayed" | "critical",
      cause: incident.type === "flood" ? "flood_slowdown" : "traffic_slowdown", vehicleId: item.vehicleId,
      etaMin: item.afterEta, lateMin: item.lateMin, promiseEnd: delivery.promiseEnd });
  }
  return { incident, triggeredBy: "api", issues };
}

export function parseDemoRequest(value: unknown): DemoRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new DemoToolsError("Send a valid Demo Tools action.");
  const body = value as Record<string, unknown>;
  if (body.action === "scan") return { action: "scan" };
  if (body.action === "clear") {
    if (body.all === true) return { action: "clear", all: true };
    if (Array.isArray(body.ids) && body.ids.length > 0 && body.ids.every((id): id is string => typeof id === "string" && id.startsWith("tomtom:") && id.length > 7))
      return { action: "clear", ids: [...new Set(body.ids)] };
    throw new DemoToolsError("Choose active TomTom incidents to clear.");
  }
  if ((body.action === "inject" || body.action === "refresh") && typeof body.scanToken === "string" && body.scanToken && typeof body.expectedVersion === "string" && body.expectedVersion) {
    if (body.action === "refresh") return { action: "refresh", scanToken: body.scanToken, expectedVersion: body.expectedVersion };
    if (Array.isArray(body.sourceIds) && body.sourceIds.length > 0 && body.sourceIds.every((id): id is string => typeof id === "string" && !!id))
      return { action: "inject", scanToken: body.scanToken, expectedVersion: body.expectedVersion, sourceIds: [...new Set(body.sourceIds)] };
  }
  throw new DemoToolsError("Choose a valid action and selection, or scan again before confirming.");
}

export async function getDemoTools(): Promise<DemoResponse> {
  const context = await loadRecoveryContext();
  return { fleet: projectFleet(fleetFromSnapshot(context.fleet), context.state) };
}

export async function postDemoTools(request: DemoRequest): Promise<DemoResponse> {
  const context = await loadRecoveryContext(), snapshot = context.fleet, fleet = projectFleet(fleetFromSnapshot(snapshot), context.state);
  if (request.action === "scan") {
    // Check signing before consuming upstream quota.
    secret();
    try { return { fleet, scan: signScan(await scanTomTom(fleet)) }; }
    catch (error) {
      if (error instanceof DemoToolsError) throw error;
      throw new DemoToolsError(error instanceof Error && /^(TomTom|The fleet|A planned)/.test(error.message) ? error.message : "The TomTom scan could not complete. Retry the scan.", 503);
    }
  }
  const inserts: IncidentLogInput[] = [], updates: IncidentLogInput[] = [], clearIds: string[] = [];
  if (request.action === "clear") {
    const active = fleet.incidents.filter((i) => i.source === "tomtom");
    const selected = "all" in request ? active : active.filter((i) => request.ids.includes(i.id));
    if (!("all" in request) && selected.length !== request.ids.length) throw new DemoToolsError("Some selected incidents are no longer active TomTom reports. Reload the fleet and select again.", 409);
    for (const incident of selected) {
      if (!incident.logId) throw new DemoToolsError("A selected report has no shared incident identity. Reload the fleet.", 409);
      clearIds.push(incident.logId);
    }
  } else {
    if (request.expectedVersion !== fleetVersion(fleet)) throw new DemoToolsError("The shared fleet changed since this preview. Reload the fleet and review the selection before confirming.", 409);
    const scan = verifiedScan(request.scanToken);
    if (scan.status === "error") throw new DemoToolsError("No scan areas completed successfully. Scan again before confirming.", 409);
    if (request.action === "inject") {
      const selected = scan.incidents.filter((i) => request.sourceIds.includes(i.sourceId!));
      if (selected.length !== request.sourceIds.length) throw new DemoToolsError("The selection contains reports that were not in this validated scan.");
      if (selected.some((i) => fleet.incidents.some((old) => old.source === "tomtom" && old.sourceId === i.sourceId)))
        throw new DemoToolsError("A selected TomTom report is already active. Reload the fleet and choose new reports.", 409);
      for (const incident of selected) if (!previewImpact(fleet, [...fleet.incidents, incident]).deliveries.length)
        throw new DemoToolsError("Each selected report must affect a delayed or critical delivery. ETA changes that remain on time do not qualify. Review the scan and choose impactful reports.", 409);
      const next = { ...fleet, incidents: [...fleet.incidents, ...selected] };
      if (!previewImpact(fleet, next.incidents).deliveries.length) throw new DemoToolsError("This selection has no additional estimated delivery impact.", 409);
      for (const incident of selected) inserts.push(incidentInput({ ...fleet, incidents: next.incidents.filter((i) => i.id !== incident.id) }, next, incident));
    } else {
      const plan = planRefresh(fleet, scan), removed = new Set(plan.removals.map((i) => i.id)), changed = new Map(plan.updates.map((i) => [i.id, i]));
      const next = { ...fleet, incidents: fleet.incidents.filter((i) => !removed.has(i.id)).map((i) => changed.get(i.id) ?? i) };
      for (const incident of plan.updates) updates.push(incidentInput({ ...next, incidents: next.incidents.filter((i) => i.id !== incident.id) }, next, incident));
      for (const incident of plan.removals) {
        if (!incident.logId) throw new DemoToolsError("An active report has no shared incident identity. Reload the fleet.", 409);
        clearIds.push(incident.logId);
      }
    }
  }
  const result = await mutateDemoTools({ expected: snapshot, inserts, updates, clearIds });
  return { fleet: projectFleet(fleetFromSnapshot(result), context.state), persisted: true,
    message: request.action === "inject" ? `${inserts.length} TomTom report(s) injected.` : request.action === "refresh" ? `${updates.length} report(s) updated; ${clearIds.length} cleared.` : `${clearIds.length} TomTom report(s) cleared.` };
}
