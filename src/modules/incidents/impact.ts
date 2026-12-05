import { PRESETS, dStatus, effective, evaluate, vehicleOf } from "@/modules/routing/engine/model";
import type { FleetState, Incident, Score } from "@/shared/types";
import type { IncidentCandidate, IncidentImpact, TomTomScan } from "@/shared/tomtom";

/** Compare added ETA only for delayed/critical deliveries, using the dashboard's status rules. */
export function previewImpact(base: FleetState, nextIncidents: Incident[]): IncidentImpact {
  const before = evaluate(base, effective(base), base.plan, PRESETS.balanced);
  const next = { ...base, incidents: nextIncidents };
  const after = evaluate(next, effective(next), next.plan, PRESETS.balanced);
  return compareImpact(base, before, after);
}

function compareImpact(base: FleetState, before: Score, after: Score): IncidentImpact {
  const deliveries: IncidentImpact["deliveries"] = [], vehicles = new Set<string>();
  let addedMin = 0;
  for (const delivery of base.deliveries) {
    const a = before.perDelivery[delivery.id], b = after.perDelivery[delivery.id];
    if (a?.eta == null || b?.eta == null || !Number.isFinite(a.eta) || !Number.isFinite(b.eta) || b.eta <= a.eta || dStatus(b, delivery) === "ok") continue;
    const vehicleId = vehicleOf(base.plan, delivery.id);
    if (!vehicleId) continue;
    const increase = b.eta - a.eta;
    if (!Number.isFinite(increase)) continue;
    deliveries.push({ deliveryId: delivery.id, vehicleId, beforeEta: a.eta, afterEta: b.eta, addedMin: increase, lateMin: b.late });
    vehicles.add(vehicleId); addedMin += increase;
  }
  return { deliveries, vehicleIds: [...vehicles], addedMin };
}

/** New impactful reports only; existing manual and live incidents remain in every candidate's baseline. */
export function candidateImpacts(base: FleetState, scan: TomTomScan): IncidentCandidate[] {
  const active = new Set(base.incidents.filter((i) => i.source === "tomtom").map((i) => i.sourceId));
  const seen = new Set<string>(), candidates: IncidentCandidate[] = [];
  let before: Score | undefined;
  for (const incident of scan.incidents) {
    if (incident.source !== "tomtom" || !incident.sourceId || active.has(incident.sourceId) || seen.has(incident.sourceId)) continue;
    seen.add(incident.sourceId);
    const delay = incident.zone?.delayMin;
    if (delay == null || !Number.isFinite(delay) || delay <= 0) continue;
    before ??= evaluate(base, effective(base), base.plan, PRESETS.balanced);
    const next = { ...base, incidents: [...base.incidents, incident] };
    const impact = compareImpact(base, before, evaluate(next, effective(next), next.plan, PRESETS.balanced));
    if (impact.deliveries.length) candidates.push({ incident, impact });
  }
  return candidates;
}
