import type { IncidentTemplate } from "@/config/simulation";
import type { ActionInput, IncidentLogInput, IssueInput, SolutionPayload } from "@/shared/db-types";
import { validateRules } from "@/modules/routing/engine/policy";
import type { Delivery, Hub, Incident, Lane, Policy, Vehicle } from "@/shared/types";

// ---------- DB row (snake_case) -> app model (camelCase) ----------
export const hubFromRow = (r: any): Hub => ({ id: r.id, name: r.name, type: r.type, lat: r.lat, lng: r.lng, capacity: Number(r.capacity_parcels ?? 20), load: Number(r.load) });
export const laneFromRow = (r: any): Lane => ({ id: r.id, from: r.from_hub, to: r.to_hub });
export const vehicleFromRow = (r: any): Vehicle => ({ id: r.id, plate: r.plate, driver: r.driver, model: r.model ?? "", hubId: r.hub_id, lat: r.lat, lng: r.lng, speedFactor: Number(r.speed_factor), capacity: Number(r.capacity_parcels ?? 6) });
export const deliveryFromRow = (r: any): Delivery => ({
  id: r.id, label: r.label, lat: r.lat, lng: r.lng, windowStart: r.window_start, promiseEnd: r.promise_end, serviceMin: r.service_min, priority: r.priority, units: Number(r.parcel_units ?? 1),
  vehicleId: r.vehicle_id, hubId: r.hub_id, atHub: r.at_hub, origVehicleId: r.orig_vehicle_id ?? r.vehicle_id, origHubId: r.orig_hub_id ?? r.hub_id,
  transferKm: Number(r.transfer_km ?? 0), readyMin: r.ready_min ?? undefined });
export const templateFromRow = (r: any): IncidentTemplate => ({ id: r.id, category: r.category, label: r.label, vehicleId: r.vehicle_id ?? undefined, hubId: r.hub_id ?? undefined, loadBoost: r.load_boost == null ? undefined : Number(r.load_boost), capacityFactor: r.capacity_factor == null ? undefined : Number(r.capacity_factor), zone: r.zone ?? undefined });
export const policyFromRow = (r: any): Policy => ({ id: r.id, text: r.text, rules: validateRules(r.rules).rules, active: r.status === "active", compiledBy: r.compiled_by ?? "" });
/** An incident_log row with status 'active' -> in-memory Incident (so a page reload keeps the running incidents). */
export const activeIncidentFromRow = (r: any): Incident => ({ ...(r.params ?? {}), id: r.params?.source === "tomtom" ? `tomtom:${r.params.sourceId}` : r.category,
  type: r.category, templateId: r.incident_type_id ?? undefined, label: r.label, logId: r.id });

// ---------- app model -> DB row (used by seeding and the DML in db.ts) ----------
export const hubRow = (h: Hub) => ({ id: h.id, name: h.name, type: h.type, lat: h.lat, lng: h.lng, capacity_parcels: h.capacity, load: h.load });
export const laneRow = (l: Lane) => ({ id: l.id, from_hub: l.from, to_hub: l.to });
export const vehicleRow = (v: Vehicle) => ({ id: v.id, plate: v.plate, driver: v.driver, model: v.model, hub_id: v.hubId, lat: v.lat, lng: v.lng, speed_factor: v.speedFactor, capacity_parcels: v.capacity });
export const deliveryRow = (d: Delivery) => ({
  id: d.id, label: d.label, lat: d.lat, lng: d.lng, window_start: d.windowStart, promise_end: d.promiseEnd, service_min: d.serviceMin, priority: d.priority, parcel_units: d.units,
  vehicle_id: d.vehicleId, hub_id: d.hubId, at_hub: d.atHub, orig_vehicle_id: d.origVehicleId, orig_hub_id: d.origHubId, transfer_km: d.transferKm ?? 0, ready_min: d.readyMin ?? null });
export const templateRow = (t: IncidentTemplate) => ({ id: t.id, category: t.category, label: t.label, vehicle_id: t.vehicleId ?? null, hub_id: t.hubId ?? null, load_boost: t.loadBoost ?? null, capacity_factor: t.capacityFactor ?? null, zone: t.zone ?? null });

export const incidentLogRow = (i: IncidentLogInput) => ({
  incident_type_id: i.incident.templateId ?? null, category: i.incident.type, label: i.incident.label,
  params: { vehicleId: i.incident.vehicleId, hubId: i.incident.hubId, loadBoost: i.incident.loadBoost, capacityFactor: i.incident.capacityFactor, zone: i.incident.zone,
    source: i.incident.source, sourceId: i.incident.sourceId, sourceData: i.incident.sourceData },
  triggered_by: i.triggeredBy, session_id: i.sessionId ?? null });
export const issueRows = (incidentId: string, issues: IssueInput[]) => issues.map((x) => ({
  incident_id: incidentId, delivery_id: x.deliveryId, issue_type: x.issueType, severity: x.severity, cause: x.cause,
  vehicle_id: x.vehicleId, eta_min: x.etaMin, late_min: x.lateMin, promise_end: x.promiseEnd }));
export const solutionRow = (p: SolutionPayload) => ({
  preset: p.preset, weights: p.weights, target_delivery_ids: p.targets, options: p.options, recommended_option: p.recommendedId, agent_explanation: p.explanation,
  solver: p.solver, user_choice: p.choice, decided_at: new Date().toISOString(), j_baseline: p.jBaseline, j_chosen: p.jChosen,
  sap_write_back: p.sapLines, policies_applied: p.rules, status: p.choice === "none" ? "no_action" : "applied" });
export const actionRows = (solutionId: string, actions: ActionInput[]) => actions.map((a) => ({
  solution_id: solutionId, delivery_id: a.deliveryId, action_type: a.actionType, from_vehicle_id: a.fromVehicleId, to_vehicle_id: a.toVehicleId,
  from_hub_id: a.fromHubId, to_hub_id: a.toHubId, stop_sequence: a.stopSequence, status_before: a.statusBefore, status_after: a.statusAfter,
  eta_before: a.etaBefore, eta_after: a.etaAfter, sap_log: a.sapLine }));
