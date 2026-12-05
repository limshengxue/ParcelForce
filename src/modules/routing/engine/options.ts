import { HUB_RULES, STATUS_RULES } from "@/config/simulation";
import { legMin, roadKm } from "@/shared/geo";
import type { Delivery, FleetState, Option, Plan, PolicyRule, RouteStop, Vehicle, Weights } from "@/shared/types";
import { effective, evaluate, vehicleOf, type Eff } from "./model";
import { allowedFor, boostOf, capScaleOf, effectiveWeights, excludedVehicles, hubAllowed, violationsOf } from "./policy";
import { buildProblem, type Problem, type SolverOut } from "./solver";

type Solve = (p: Problem) => Promise<SolverOut & { solver: string; error?: string }>;

function timeTasks(s: FleetState, eff: Eff, routes: Record<string, RouteStop[]>, preserveUnplanned = false): Record<string, RouteStop[]> {
  const deliveries = new Map(s.deliveries.map((d) => [d.id, d]));
  return Object.fromEntries(Object.entries(routes).map(([vehicleId, stops]) => {
    const v = eff.vehicles.find((v) => v.id === vehicleId)!;
    let pos: { lat: number; lng: number } = v, t = Math.max(s.nowMin, v.availableMin ?? 0);
    const encountered = new Set<string>();
    return [vehicleId, stops.map((stop) => {
      if (preserveUnplanned && stop.kind !== "delivery" && stop.eta == null) return { ...stop };
      const d = deliveries.get(stop.deliveryIds[0])!;
      t += legMin(pos, stop, v.speedFactor, eff.zones, encountered).min;
      if (stop.kind === "delivery") t = Math.max(t, d.windowStart, d.readyMin ?? 0);
      const runnable = (!v.broken || v.availableMin !== undefined) && (stop.kind !== "return" || !eff.hubs.find((h) => h.id === stop.destinationId)?.down);
      const eta = runnable && t < 1440 ? t : null;
      pos = stop; if (stop.kind === "delivery") t += d.serviceMin;
      return { ...stop, eta };
    })];
  }));
}

/**
 * Solver agent core: scope the incident, score "do nothing" as the baseline, then ask the solver for candidate fixes
 * and score every one with the same J = w1*D + w2*C + w3*G + w4*R. Active policies (compiled from plain text) reshape
 * the weights, constraints and eligible drivers; options that still break a hard rule are never recommended.
 */
export async function generateOptions(s: FleetState, targets: string[], w: Weights, solve: Solve, rules: PolicyRule[] = []) {
  const eff = effective(s), tset = new Set(targets);
  const eW = effectiveWeights(w, rules), boost = boostOf(rules), excl = excludedVehicles(rules), capScale = capScaleOf(rules);
  const vOf = (id: string) => vehicleOf(s.plan, id) ?? s.deliveries.find((d) => d.id === id)!.vehicleId;
  const hubsIn = new Set(s.deliveries.filter((d) => tset.has(d.id)).map((d) => d.hubId));
  const targetVehicles = new Set(s.deliveries.filter((d) => tset.has(d.id)).map((d) => vOf(d.id)));
  const scopeVeh = eff.vehicles.filter((v) => hubsIn.has(v.hubId) || targetVehicles.has(v.id));
  const S0 = s.deliveries.filter((d) => scopeVeh.some((v) => v.id === vOf(d.id)) || tset.has(d.id));

  // Alternative hub when a target's hub is down or congested
  const h1 = [...hubsIn].map((id) => eff.hubs.find((h) => h.id === id)!).find((h) => h && (h.down || h.load >= HUB_RULES.stuckLoad));
  const movedUnits = S0.filter((d) => h1 && d.atHub && !d.recovery?.excluded && d.hubId === h1.id).reduce((a, d) => a + d.units, 0);
  const alt = h1 && hubAllowed(rules) ? eff.hubs.filter((h) => h.id !== h1.id && h.load + movedUnits / (h.capacityNow ?? h.capacity) <= HUB_RULES.hubMaxProjectedLoad
    && !h.down && h.load < HUB_RULES.altMaxLoad && eff.vehicles.some((v) => v.hubId === h.id) && roadKm(h, h1) < HUB_RULES.altMaxKm)
    .sort((a, b) => roadKm(a, h1) - roadKm(b, h1))[0] : undefined;
  const altVeh = alt ? eff.vehicles.filter((v) => v.hubId === alt.id) : [];
  const altDel = s.deliveries.filter((d) => altVeh.some((v) => v.id === vOf(d.id)) && !S0.includes(d));
  const ids = new Set([...S0, ...altDel].map((d) => d.id));
  const base = evaluate(s, eff, s.plan, eW, ids, boost);
  const baseTasks = s.routeTasks && timeTasks(s, eff, s.routeTasks, true);

  const mk = async (id: string, title: string, note: string, pool: Vehicle[], dels: Delivery[], locked: boolean): Promise<Option> => {
    const V = pool.filter((v) => (!v.broken || v.availableMin !== undefined) && !excl.has(v.id));
    const problem = buildProblem(s, eff, V, dels, eW, locked, { boost, allowed: allowedFor(rules, V, dels, eff.vehicles), capScale });
    const out = await solve(problem), nodes = problem.stops ?? dels;
    const affected = new Set(dels.map((d) => d.id));
    const plan: Plan = Object.fromEntries(Object.entries(s.plan).map(([id, stops]) => [id, stops.filter((d) => !affected.has(d))])); pool.forEach((v) => (plan[v.id] = []));
    let routeTasks: Record<string, RouteStop[]> | undefined = problem.stops ? Object.fromEntries(Object.entries(baseTasks ?? {}).map(([id, stops]) => [id, stops.filter((stop) => !stop.deliveryIds.some((d) => affected.has(d)))])) : undefined;
    if (routeTasks) for (const v of pool) routeTasks[v.id] = [];
    V.forEach((v, i) => {
      const route = out.routes[i] ?? [];
      plan[v.id] = route.flatMap((j) => nodes[j].recovery?.task ? [] : [nodes[j].id]);
      if (routeTasks) {
        routeTasks[v.id] = route.map((j) => {
          const d = nodes[j], task = d.recovery?.task;
          return { kind: task?.kind ?? "delivery", deliveryIds: [task?.deliveryId ?? d.id], lat: d.lat, lng: d.lng, eta: null, ...(task ? { sourceId: task.sourceId, destinationId: task.destinationId ?? v.id } : {}) };
        });
      }
    });
    let pendingReturn = false;
    if (routeTasks) for (const d of dels) {
      const r = d.recovery, holder = r?.custody?.holderType === "vehicle" ? eff.vehicles.find((v) => v.id === r.custody!.holderId) : undefined;
      if (!r?.returnTo || !holder?.broken || holder.availableMin !== undefined) continue;
      (routeTasks[holder.id] ??= []).push({ kind: "return", deliveryIds: [d.id], lat: r.returnTo.lat, lng: r.returnTo.lng, eta: null, sourceId: holder.id, destinationId: r.returnTo.hubId });
      pendingReturn = true;
    }
    const deliveries = s.deliveries.map((d) => dels.find((x) => x.id === d.id) ?? d), old = Object.fromEntries(s.deliveries.map((d) => [d.id, d]));
    if (routeTasks) routeTasks = { ...routeTasks, ...timeTasks({ ...s, deliveries }, eff, Object.fromEntries(V.map((v) => [v.id, routeTasks![v.id]]))) };
    const score = evaluate({ ...s, deliveries, routeTasks }, eff, plan, eW, ids, boost);
    const changes = dels.flatMap((d) => {
      if (d.recovery?.excluded) return [];
      const nv = vehicleOf(plan, d.id), t: string[] = [];
      if (nv !== vOf(d.id)) t.push(nv ? `driver ${vOf(d.id)} → ${nv}` : "left unassigned");
      if (d.hubId !== old[d.id].hubId) t.push(`hub ${old[d.id].hubId} → ${d.hubId}`);
      return t.length ? [{ id: d.id, text: t.join(", ") }] : [];
    });
    return { id, title, note: pendingReturn ? `${note} Return tasks await vehicle availability; those parcels remain in truck custody and blocked from dispatch, without a future ETA.` : note, plan, deliveries, routeTasks, score, changes, savings: base.total - score.total, solver: out.solver, solverError: out.error };
  };

  const options: Option[] = [{ id: "none", title: "Do nothing", note: "Keep the current plan and let the incident play out (baseline).", plan: s.plan, deliveries: s.deliveries, routeTasks: baseTasks, score: base, changes: [], savings: 0, violations: [] }];
  options.push(await mk("resequence", "Re-sequence only", scopeVeh.some((v) => v.broken) ? "Working drivers keep their own stops; only the broken truck's stops are redistributed. Lowest disruption." : "Same drivers, new stop order. Lowest disruption.", scopeVeh, S0, true));
  options.push(await mk("reassign", "Re-assign drivers", "Solver may also rebalance stops between working drivers, e.g. giving faster drivers more, when the saving beats the change cost (R).", scopeVeh, S0, false));
  if (alt && h1) {
    const moved = S0.map((d) => d.atHub && !d.recovery?.excluded && d.hubId === h1.id ? { ...d, hubId: alt.id, transferKm: roadKm(h1, alt), readyMin: s.nowMin + Math.round((roadKm(h1, alt) / HUB_RULES.transferKph) * 60) } : d);
    const pool = [...scopeVeh, ...altVeh.filter((v) => !scopeVeh.includes(v))];
    options.push(await mk("hub", `Redirect via ${alt.name}`, `Move parcels still at ${h1.name} to ${alt.name}, then re-plan drivers.`, pool, [...moved, ...altDel], false));
  }
  for (const o of options) {
    o.violations = o.id === "none" ? [] : violationsOf({ ...o, deliveries: o.deliveries.filter((d) => !d.recovery?.excluded) }, rules, s, eff);
    for (const d of o.deliveries) {
      const r = d.recovery;
      if (!r) continue;
      const assigned = vehicleOf(o.plan, d.id);
      if (r.excluded) {
        if (assigned) o.violations.push(`${d.id} is excluded from current dispatch`);
        const holder = r.custody?.holderType === "vehicle" ? eff.vehicles.find((v) => v.id === r.custody!.holderId) : undefined;
        if (r.returnTo && !Object.values(o.routeTasks ?? {}).some((stops) => stops.some((stop) => stop.kind === "return" && stop.deliveryIds.includes(d.id) && (stop.eta != null && stop.eta < 1440 || !!holder?.broken && holder.availableMin === undefined && stop.eta == null)))) o.violations.push(`${d.id} requires a feasible return or an explicit availability-blocked return task`);
        continue;
      }
      const eta = o.score.perDelivery[d.id]?.eta;
      if (r.date !== undefined && eta == null) o.violations.push(`${d.id} booked delivery requires a feasible route`);
      if (r.hardWindowEnd !== undefined && (eta == null || eta < d.windowStart || eta > r.hardWindowEnd + 1e-9)) o.violations.push(`${d.id} cannot be dropped or delivered outside its receiving window`);
      if (assigned && r.custody?.holderType === "vehicle" && assigned !== r.custody.holderId) {
        const stops = o.routeTasks?.[assigned] ?? [];
        const collection = stops.findIndex((stop) => stop.kind === "collection" && stop.sourceId === r.custody!.holderId && stop.deliveryIds.includes(d.id));
        const delivery = stops.findIndex((stop) => stop.kind === "delivery" && stop.deliveryIds.includes(d.id));
        if (collection < 0 || collection >= delivery) o.violations.push(`${d.id} requires collection before delivery`);
      }
    }
    if (s.deliveries.some((d) => d.recovery) && o.score.peakDriver > capScale + 1e-6) o.violations.push("Vehicle capacity exceeded");
  }
  const allowed = options.filter((o) => !o.violations?.length);
  const best = allowed.reduce<Option | undefined>((a, b) => !a || b.score.total < a.score.total ? b : a, undefined);
  return { options, recommendedId: best ? best.savings >= STATUS_RULES.minSavingRM || !allowed.some((o) => o.id === "none") ? best.id : "none" : "", ids: [...ids] };
}
