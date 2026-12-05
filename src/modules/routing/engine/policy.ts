import type { Delivery, FleetState, Option, PolicyRule, Vehicle, Weights } from "@/shared/types";
import { vehicleOf, type Eff } from "./model";

const num = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const prio = (x: unknown): x is 1 | 2 | 3 => x === 1 || x === 2 || x === 3;

/** Validate rules coming from an LLM (or a user). Invalid rules are dropped with a message, never executed. */
export function validateRules(raw: unknown): { rules: PolicyRule[]; errors: string[] } {
  const rules: PolicyRule[] = [], errors: string[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    try { rules.push(validateRule(r)); } catch (e: any) { errors.push(e.message); }
  }
  return { rules, errors };
}
function validateRule(r: any): PolicyRule {
  switch (r?.type) {
    case "weight": if (!["D", "C", "G", "R"].includes(r.term) || !num(r.multiplier) || r.multiplier <= 0 || r.multiplier > 10) throw new Error("weight rule needs term D/C/G/R and a multiplier between 0 and 10"); return { type: "weight", term: r.term, multiplier: r.multiplier };
    case "priority_boost": if (!prio(r.priority) || !num(r.multiplier) || r.multiplier < 1 || r.multiplier > 10) throw new Error("priority_boost needs priority 1-3 and multiplier 1-10"); return { type: "priority_boost", priority: r.priority, multiplier: r.multiplier };
    case "forbid_move": { const ids = Array.isArray(r.deliveryIds) ? r.deliveryIds.filter((x: unknown) => typeof x === "string") : undefined;
      if (!prio(r.priority) && !ids?.length) throw new Error("forbid_move needs a priority or delivery IDs"); return { type: "forbid_move", ...(prio(r.priority) ? { priority: r.priority } : {}), ...(ids?.length ? { deliveryIds: ids } : {}) }; }
    case "exclude_vehicle": { const ids = Array.isArray(r.vehicleIds) ? r.vehicleIds.filter((x: unknown) => typeof x === "string") : []; if (!ids.length) throw new Error("exclude_vehicle needs vehicle IDs"); return { type: "exclude_vehicle", vehicleIds: ids }; }
    case "min_speed_for_priority": if (!prio(r.priority) || !num(r.minSpeedFactor) || r.minSpeedFactor < 1 || r.minSpeedFactor > 2) throw new Error("min_speed_for_priority needs priority 1-3 and minSpeedFactor 1-2"); return { type: "min_speed_for_priority", priority: r.priority, minSpeedFactor: r.minSpeedFactor };
    case "max_driver_load": if (!num(r.value) || r.value < 0.3 || r.value > 1) throw new Error("max_driver_load needs a value between 0.3 and 1"); return { type: "max_driver_load", value: r.value };
    case "forbid_hub_redirect": return { type: "forbid_hub_redirect" };
    case "max_moves": if (!num(r.value) || r.value < 0 || r.value > 50) throw new Error("max_moves needs a number between 0 and 50"); return { type: "max_moves", value: Math.round(r.value) };
    default: throw new Error(`unknown rule type "${r?.type}"`);
  }
}

const PN = { 1: "priority-1", 2: "priority-2", 3: "priority-3" } as const;
const TERM = { D: "SLA delay (D)", C: "transport cost (C)", G: "hub congestion (G)", R: "change cost (R)" } as const;
/** Plain-English reading of a compiled rule. Shown to the dispatcher so they confirm what the system actually understood. */
export function describeRule(r: PolicyRule): string {
  switch (r.type) {
    case "weight": return `Weight ${TERM[r.term]} x${r.multiplier}`;
    case "priority_boost": return `Late/failed ${PN[r.priority]} parcels cost x${r.multiplier}`;
    case "forbid_move": return `Keep ${r.priority ? PN[r.priority] + " parcels" : r.deliveryIds!.join(", ")} with their original driver unless the original vehicle is down`;
    case "exclude_vehicle": return `Do not use ${r.vehicleIds.join(", ")}`;
    case "min_speed_for_priority": return `${PN[r.priority]} parcels only to drivers with speed >= ${r.minSpeedFactor}x`;
    case "max_driver_load": return `Fill drivers to at most ${r.value} of capacity`;
    case "forbid_hub_redirect": return "No hub redirects";
    case "max_moves": return `At most ${r.value} parcels may change driver or hub`;
  }
}

// ---- how the formula-based engine consumes the rules ----
export function effectiveWeights(w: Weights, rules: PolicyRule[]): Weights {
  const o = { ...w }; const k = { D: "w1", C: "w2", G: "w3", R: "w4" } as const;
  for (const r of rules) if (r.type === "weight") o[k[r.term]] *= r.multiplier;
  return o;
}
export const boostOf = (rules: PolicyRule[]) => (d: Delivery) => rules.reduce((a, r) => (r.type === "priority_boost" && r.priority === d.priority ? a * r.multiplier : a), 1);
export const excludedVehicles = (rules: PolicyRule[]) => new Set(rules.flatMap((r) => (r.type === "exclude_vehicle" ? r.vehicleIds : [])));
export const capScaleOf = (rules: PolicyRule[]) => Math.min(1, ...rules.map((r) => (r.type === "max_driver_load" ? r.value : 1)));
export const hubAllowed = (rules: PolicyRule[]) => !rules.some((r) => r.type === "forbid_hub_redirect");
export const maxMovesOf = (rules: PolicyRule[]) => { const m = rules.flatMap((r) => (r.type === "max_moves" ? [r.value] : [])); return m.length ? Math.min(...m) : null; };
const scoped = (r: { priority?: 1 | 2 | 3; deliveryIds?: string[] }, d: Delivery) => (r.priority !== undefined && r.priority === d.priority) || !!r.deliveryIds?.includes(d.id);

/** Per stop: eligible vehicle indices (null = any). Original status comes from the full effective fleet, never the filtered pool. */
export function allowedFor(rules: PolicyRule[], V: Vehicle[], S: Delivery[], originalVehicles: Vehicle[]): (number[] | null)[] {
  const originals = new Map(originalVehicles.map((v) => [v.id, v]));
  return S.map((d) => {
    let ok = V.map((_, i) => i);
    for (const r of rules) {
      if (r.type === "min_speed_for_priority" && r.priority === d.priority) ok = ok.filter((i) => V[i].speedFactor >= r.minSpeedFactor);
      if (r.type === "forbid_move" && scoped(r, d) && !originals.get(d.origVehicleId)?.broken) ok = ok.filter((i) => V[i].id === d.origVehicleId);
    }
    return ok.length === V.length ? null : ok;
  });
}

/** Hard-rule check of a finished option. Options with violations are never recommended. */
export function violationsOf(o: Option, rules: PolicyRule[], s: FleetState, eff: Eff): string[] {
  const out: string[] = [], vm = Object.fromEntries(eff.vehicles.map((v) => [v.id, v])), old = Object.fromEntries(s.deliveries.map((d) => [d.id, d]));
  for (const r of rules) {
    if (r.type === "max_moves" && o.changes.length > r.value) out.push(`${o.changes.length} changes exceed the cap of ${r.value}`);
    if (r.type === "max_driver_load" && o.score.peakDriver > r.value + 1e-6) out.push(`peak driver load ${Math.round(o.score.peakDriver * 100)}% exceeds ${Math.round(r.value * 100)}%`);
    if (r.type === "forbid_hub_redirect" && o.deliveries.some((d) => d.hubId !== old[d.id].hubId)) out.push("redirects parcels to another hub");
    for (const d of o.deliveries) {
      const v = vehicleOf(o.plan, d.id), orig = vm[d.origVehicleId];
      if (r.type === "exclude_vehicle" && v && r.vehicleIds.includes(v) && v !== d.origVehicleId) out.push(`${d.id} assigned to excluded ${v}`);
      if (r.type === "forbid_move" && scoped(r, d) && orig && !orig.broken && v !== d.origVehicleId) out.push(`${d.id} moved but policy forbids it`);
      if (r.type === "min_speed_for_priority" && r.priority === d.priority && v && (vm[v]?.speedFactor ?? 1) < r.minSpeedFactor) out.push(`${d.id} (${PN[d.priority]}) on slower driver ${v}`);
    }
  }
  return [...new Set(out)].slice(0, 5);
}
