import { COST_PARAMS as P, HUB_RULES, PRESETS, STATUS_RULES } from "@/config/simulation";
import { legMin, type LegTrace } from "@/shared/geo";
import type { DStatus, Delivery, FleetState, Hub, Plan, Score, Status, Vehicle, VehicleStatus, Weights, Zone } from "@/shared/types";

// All tunable numbers live in src/config/simulation.ts
export { P, PRESETS };

export interface Eff { hubs: Hub[]; vehicles: Vehicle[]; zones: Zone[] }
/** Apply active incidents on top of the base fleet state. */
export function effective(s: FleetState, trace = false): Eff {
  // Recovery eligibility is projected separately; never overwrite the saved base mechanical state.
  const hubs = s.hubs.map((h) => ({ ...h })), vehicles = s.vehicles.map((v) => ({ ...v, broken: v.broken || v.recoveryUnavailable, availableMin: v.broken ? undefined : v.availableMin })), zones: Zone[] = [], factor: Record<string, number> = {};
  for (const i of s.incidents) {
    if (i.zone) zones.push(i.zone.delayMin != null || trace ? { ...i.zone, incidentId: i.id } : i.zone);
    const v = vehicles.find((x) => x.id === i.vehicleId); if (v) { v.broken = true; v.availableMin = undefined; }
    const h = hubs.find((x) => x.id === i.hubId);
    if (h) { if (i.type === "hub_down") h.down = true; h.load = Math.max(h.load, i.loadBoost ?? h.load); if (i.capacityFactor != null) factor[h.id] = Math.min(factor[h.id] ?? 1, i.capacityFactor); }
  }
  // A flood etc. cuts usable capacity: same parcels on hand, so the load share goes up.
  for (const h of hubs) { const f = factor[h.id] ?? 1; h.capacityNow = h.capacity * f; if (f < 1) h.load = h.load / f; }
  return { hubs, vehicles, zones };
}
export const vehicleOf = (plan: Plan, id: string) => Object.keys(plan).find((v) => plan[v].includes(id));
const congestion = (h: Hub | undefined, load: number) => (!h ? 0 : h.down ? HUB_RULES.downFactor : Math.min(HUB_RULES.congestionCap, Math.max(0, (load - HUB_RULES.congestionStartLoad) / HUB_RULES.congestionRange)));

/** J = w1*D (SLA delay) + w2*C (transport) + w3*G (hub congestion) + w4*R (change cost), counted over `ids` (default: all). */
export function evaluate(s: FleetState, eff: Eff, plan: Plan, w: Weights, ids?: Set<string>, boost?: (d: Delivery) => number, explainDeliveryId?: string): Score {
  const bw = (d: Delivery) => d.priority * (boost ? boost(d) : 1); // policy can raise a priority's delay cost
  const hub = Object.fromEntries(eff.hubs.map((h) => [h.id, h])), dl = Object.fromEntries(s.deliveries.map((d) => [d.id, d]));
  // Projected hub load = load now + (parcels redirected in - out) / usable capacity. Redirecting parcels fills the backup hub.
  const delta: Record<string, number> = {};
  for (const d of s.deliveries) if (d.hubId !== d.origHubId) { delta[d.hubId] = (delta[d.hubId] ?? 0) + d.units; delta[d.origHubId] = (delta[d.origHubId] ?? 0) - d.units; }
  const hubLoad = (id: string) => { const h = hub[id]; return h ? h.load + (delta[id] ?? 0) / (h.capacityNow ?? h.capacity) : 0; };
  let D = 0, C = 0, G = 0, R = 0, onTime = 0, failed = 0, n = 0, peakDriver = 0, peakHub = 0;
  const per: Score["perDelivery"] = {}, placed = new Set<string>(), counted = (id: string) => !ids || ids.has(id);
  const traceVehicle = explainDeliveryId ? vehicleOf(plan, explainDeliveryId) : undefined;
  const fail = (d: Delivery, kind: "vehicle_down" | "hub_down" | "unassigned" = "unassigned", incidentIds?: string[]) => {
    if (d.recovery?.excluded) return;
    per[d.id] = { eta: null, late: 0 };
    if (d.id === explainDeliveryId) per[d.id].attribution = { kind, incidentIds: incidentIds ?? [], incidentDelayMin: null, etaWithoutIncidents: null };
    if (counted(d.id)) { D += P.failureCap * bw(d); failed++; n++; }
  };
  for (const v of eff.vehicles) {
    let pos: { lat: number; lng: number } = v, t = Math.max(s.nowMin, v.availableMin ?? 0), used = 0;
    const encountered = new Set<string>();
    const collected = new Set<string>();
    let tracing = traceVehicle === v.id, withoutIncidents = t;
    const trace: LegTrace | undefined = tracing ? { baseMin: 0, incidentIds: new Set(), factorIds: new Set(), delayIds: new Set() } : undefined;
    const stops = s.routeTasks?.[v.id] ?? (plan[v.id] ?? []).map((id) => ({ kind: "delivery" as const, deliveryIds: [id], lat: dl[id]?.lat ?? v.lat, lng: dl[id]?.lng ?? v.lng, eta: null }));
    for (const stop of stops) {
      const id = stop.deliveryIds[0], d = dl[id]; if (!d) continue;
      if (stop.kind !== "delivery") {
        if (stop.eta == null) continue; // pending undated work is not an approved current-day movement
        if (d.recovery?.custody && (stop.kind === "collection" ? d.recovery.custody.holderType !== "vehicle" || d.recovery.custody.holderId !== stop.sourceId || stop.sourceId === v.id : d.recovery.custody.holderType !== "vehicle" || d.recovery.custody.holderId !== v.id)) continue;
        if (v.broken && v.availableMin === undefined) continue;
        const leg = legMin(pos, stop, v.speedFactor, eff.zones, encountered, tracing ? trace : undefined);
        t += leg.min; pos = stop;
        if (tracing && trace) withoutIncidents += trace.baseMin;
        if (stop.kind === "collection") for (const deliveryId of stop.deliveryIds) {
          const holder = dl[deliveryId]?.recovery?.custody;
          if (holder?.holderType === "vehicle" && holder.holderId === stop.sourceId) collected.add(deliveryId);
        }
        if (stop.deliveryIds.some(counted)) C += leg.km * P.perKm;
        if (stop.kind === "return") used += d.units;
        continue;
      }
      if (d.recovery?.excluded) continue;
      placed.add(id);
      if (d.recovery?.custody?.holderType === "vehicle" && d.recovery.custody.holderId !== v.id && !collected.has(id)) { fail(d); continue; }
      if ((v.broken && v.availableMin === undefined) || (d.atHub && hub[d.hubId]?.down)) {
        const kind = v.broken ? "vehicle_down" : "hub_down";
        fail(d, kind, d.id === explainDeliveryId ? s.incidents.filter(i => v.broken ? i.type === "breakdown" && i.vehicleId === v.id : i.type === "hub_down" && i.hubId === d.hubId).map(i => i.id) : undefined);
        if (d.id === explainDeliveryId) tracing = false;
        continue;
      }
      const { km, min } = legMin(pos, d, v.speedFactor, eff.zones, encountered, tracing ? trace : undefined);
      const eta = Math.max(t + min, d.windowStart, d.readyMin ?? 0), late = Math.max(0, eta - d.promiseEnd);
      if (d.recovery && (eta >= 1440 || d.recovery.hardWindowEnd !== undefined && eta > d.recovery.hardWindowEnd + 1e-9)) { fail(d); continue; }
      per[id] = { eta, late }; pos = d; t = eta + d.serviceMin;
      if (tracing && trace) {
        const baselineEta = Math.max(withoutIncidents + trace.baseMin, d.windowStart, d.readyMin ?? 0);
        const incidentDelayMin = Math.max(0, eta - baselineEta);
        if (incidentDelayMin <= 1e-9) trace.incidentIds.clear();
        withoutIncidents = baselineEta + d.serviceMin;
        if (id === explainDeliveryId) {
          per[id].attribution = { kind: incidentDelayMin > 1e-9 ? "incident_delay" : late > 0 ? "planned_route" : "on_schedule", incidentIds: [...trace.incidentIds], incidentDelayMin, etaWithoutIncidents: baselineEta };
          tracing = false;
        }
      }
      if (!counted(id)) continue;
      n++; if (late === 0) onTime++; used += d.units;
      D += Math.min(late * P.latePerMin, P.failureCap) * bw(d);
      C += km * P.perKm + (d.transferKm ?? 0) * P.perKm * HUB_RULES.transferKmCostShare;
      if (d.atHub) { G += P.gPerParcel * congestion(hub[d.hubId], hubLoad(d.hubId)); peakHub = Math.max(peakHub, hubLoad(d.hubId)); }
      if (v.id !== d.origVehicleId) R += P.reassign;
      if (d.hubId !== d.origHubId) { R += P.reassign * 2; peakHub = Math.max(peakHub, hubLoad(d.hubId)); }
    }
    if (used) peakDriver = Math.max(peakDriver, used / v.capacity);
  }
  for (const d of s.deliveries) if (!placed.has(d.id) && !d.recovery?.excluded) fail(d); // dated/blocked work is not a current failure
  const parts = { D: w.w1 * D, C: w.w2 * C, G: w.w3 * G, R: w.w4 * R };
  return { ...parts, peakDriver, peakHub, raw: D + C + G + R, total: parts.D + parts.C + parts.G + parts.R, onTime, failed, n, perDelivery: per };
}

export function dStatus(p: { eta: number | null; late: number } | undefined, d: Delivery): DStatus {
  if (!p || p.eta == null) return "critical";
  if (p.late > STATUS_RULES.criticalLateMin || (d.priority === 3 && p.late > 0)) return "critical";
  return p.late > 0 ? "delayed" : "ok";
}

/** Everything the UI needs to colour the fleet. */
export function derive(s: FleetState, explainDeliveryId?: string) {
  const eff = effective(s, explainDeliveryId !== undefined), score = evaluate(s, eff, s.plan, PRESETS.balanced, undefined, undefined, explainDeliveryId);
  const del: Record<string, DStatus> = {}, veh: Record<string, VehicleStatus> = {}, hub: Record<string, Status> = {};
  for (const d of s.deliveries) if (!d.recovery?.excluded) del[d.id] = dStatus(score.perDelivery[d.id], d);
  for (const v of eff.vehicles) { const ids = (s.plan[v.id] ?? []).filter((id) => del[id] !== undefined); veh[v.id] = v.broken ? "down" : !ids.length ? "idle" : ids.some((i) => del[i] !== "ok") ? "delayed" : "active"; }
  for (const h of eff.hubs) hub[h.id] = h.down || h.load >= STATUS_RULES.hubCriticalLoad ? "critical" : h.load >= STATUS_RULES.hubDegradedLoad ? "degraded" : "normal";
  return { eff, score, del, veh, hub };
}
export type Derived = ReturnType<typeof derive>;
