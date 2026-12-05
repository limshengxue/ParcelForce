import type { Delivery, Plan, RouteStop, Vehicle } from "@/shared/types";
import type { MapPoint } from "./types";
export interface NavigationStop extends MapPoint { label: string; kind: RouteStop["kind"] }
/** Preserve the complete saved stop order, including custody tasks and intermediate deliveries. */
export function navigationStops(vehicle: Vehicle, plan: Plan, deliveries: Delivery[], tasks?: Record<string, RouteStop[]>): NavigationStop[] {
  const byId = new Map(deliveries.map((d) => [d.id, d]));
  if (tasks?.[vehicle.id]) return tasks[vehicle.id].filter((s) => s.kind === "delivery"
    ? s.deliveryIds.some((id) => byId.has(id) && !byId.get(id)?.recovery?.excluded) : s.eta !== null)
    .map((s) => ({ lat: s.lat, lng: s.lng, kind: s.kind, label: `${s.kind === "collection" ? "Collect" : s.kind === "return" ? "Return" : "Deliver"} ${s.deliveryIds.join(", ")}` }));
  return (plan[vehicle.id] ?? []).flatMap((id) => {
    const d = byId.get(id);
    return d && !d.recovery?.excluded ? [{ lat: d.lat, lng: d.lng, label: d.id, kind: "delivery" as const }] : [];
  });
}
