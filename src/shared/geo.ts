import { TRAVEL } from "@/config/simulation";
import type { Zone } from "./types";
export const SPEED_KPH = TRAVEL.speedKph;
export const DETOUR = TRAVEL.detour;
type P = { lat: number; lng: number };
export function haversineKm(a: P, b: P) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}
export const roadKm = (a: P, b: P) => haversineKm(a, b) * DETOUR;
export const touchesZone = (a: P, b: P, z: Zone) => haversineKm(a, z) <= z.radiusKm || haversineKm(b, z) <= z.radiusKm;
/** Optional collector reused across the one route requested for an explanation. */
export interface LegTrace { baseMin: number; incidentIds: Set<string>; factorIds: Set<string>; delayIds: Set<string> }
/** Manual factors apply on every matching leg; fixed reports apply once per route.
 * Pass a fresh encounter set for each vehicle/evaluation. Reports first met together use their maximum delay.
 */
export function legMin(a: P, b: P, speedFactor: number, zones: Zone[], encountered?: Set<string>, trace?: LegTrace) {
  const km = roadKm(a, b);
  let factor = 1, delay = 0;
  if (trace) { trace.factorIds.clear(); trace.delayIds.clear(); }
  for (const z of zones) {
    if (!touchesZone(a, b, z)) continue;
    if (trace && z.factor > factor) trace.factorIds.clear();
    if (trace && z.factor > 1 && z.factor >= factor && z.incidentId) trace.factorIds.add(z.incidentId);
    factor = Math.max(factor, z.factor);
    if (z.delayMin == null || !Number.isFinite(z.delayMin) || z.delayMin <= 0) continue;
    if (z.incidentId && encountered?.has(z.incidentId)) continue;
    if (trace && z.delayMin > delay) trace.delayIds.clear();
    if (trace && z.delayMin >= delay && z.incidentId) trace.delayIds.add(z.incidentId);
    delay = Math.max(delay, z.delayMin);
    if (z.incidentId) encountered?.add(z.incidentId);
  }
  const baseMin = (km / (SPEED_KPH * speedFactor)) * 60;
  if (trace) {
    trace.baseMin = baseMin;
    for (const id of trace.factorIds) trace.incidentIds.add(id);
    for (const id of trace.delayIds) trace.incidentIds.add(id);
  }
  return { km, min: baseMin * factor + delay };
}
/** Round once so hour carries and calendar offsets agree on every surface. */
export function fmtTime(minute: number): string {
  const rounded = Math.round(minute), day = Math.floor(rounded / 1440);
  const withinDay = ((rounded % 1440) + 1440) % 1440;
  return `${String(Math.floor(withinDay / 60)).padStart(2, "0")}:${String(withinDay % 60).padStart(2, "0")}${day ? ` (${day > 0 ? "+" : ""}${day} day${Math.abs(day) === 1 ? "" : "s"})` : ""}`;
}
