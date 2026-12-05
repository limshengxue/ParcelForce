import type { FleetState, Option } from "@/shared/types";
import { vehicleOf } from "./model";

/** State after the dispatcher approves an option ("do nothing" leaves it unchanged). Hub loads follow the parcels that moved. */
export function applyOption(s: FleetState, o: Option): FleetState {
  if (o.id === "none") return s;
  const before = Object.fromEntries(s.deliveries.map((d) => [d.id, d])), delta: Record<string, number> = {};
  for (const d of o.deliveries) { const b = before[d.id]; if (b && b.hubId !== d.hubId) { delta[d.hubId] = (delta[d.hubId] ?? 0) + d.units; delta[b.hubId] = (delta[b.hubId] ?? 0) - d.units; } }
  return {
    ...s, plan: o.plan, routeTasks: o.routeTasks,
    hubs: s.hubs.map((h) => (delta[h.id] ? { ...h, load: Math.max(0, Math.round((h.load + delta[h.id] / h.capacity) * 10000) / 10000) } : h)),
    deliveries: o.deliveries.map((d) => { const v = vehicleOf(o.plan, d.id) ?? d.vehicleId; return { ...d, vehicleId: v, origVehicleId: v, origHubId: d.hubId, transferKm: 0 }; }),
  };
}
