import { haversineKm, legMin, roadKm } from "@/shared/geo";
import type { Delivery, FleetState, Vehicle, Weights } from "@/shared/types";
import { P, type Eff } from "./model";

/** Solver-agnostic VRPTW instance. Nodes: [vehicle starts (m)] + [stops (k)] + [open ends (m)]. Times are minutes from now. */
export interface Problem {
  m: number; k: number; km: number[][]; time: number[][][]; earliest: number[]; due: number[]; priority: number[]; prev: number[];
  wKm: number; wLate: number; wFail: number; wMove: number;
  allowed: (number[] | null)[]; // per stop: vehicle indices allowed (null = any)
  capacity: number[]; demand: number[]; // per vehicle / per stop, in parcel units
  locked: boolean; // true = stops may only stay with their original driver (re-sequence only)
  incidents?: { id: string; delayMin: number; at: boolean[] }[]; // membership at starts + stops; never baked into static arcs
  latest?: (number | null)[];
  starts?: number[];
  pairs?: [number, number][];
  pickupOwners?: number[]; // pair indices: confirmed holder needs no collection from its own truck
  required?: boolean[];
  stops?: Delivery[];
}
export interface SolverOut { routes: number[][]; dropped: number[] }

export function buildProblem(s: FleetState, eff: Eff, V: Vehicle[], S: Delivery[], w: Weights, locked = false, pol: { boost?: (d: Delivery) => number; allowed?: (number[] | null)[]; capScale?: number } = {}): Problem {
  const original = S;
  const nodes: Delivery[] = [], source: number[] = [], pairs: [number, number][] = [];
  for (const [i, d] of original.entries()) {
    if (d.recovery?.excluded) {
      if (d.recovery.returnTo && d.recovery.custody?.holderType === "vehicle") {
        const holder = eff.vehicles.find((v) => v.id === d.recovery!.custody!.holderId);
        if (holder?.broken && holder.availableMin === undefined) continue; // an explicit pending return, not today's executable route
        const h = d.recovery.returnTo;
        nodes.push({ ...d, id: `return:${d.id}`, lat: h.lat, lng: h.lng, windowStart: 0, promiseEnd: 1439, serviceMin: 0, readyMin: undefined, recovery: { task: { kind: "return", deliveryId: d.id, sourceId: d.recovery.custody.holderId, destinationId: h.hubId } } }); source.push(i);
      }
      continue;
    }
    const delivery = nodes.length;
    nodes.push(d); source.push(i);
    if (d.recovery?.pickup) {
      const p = d.recovery.pickup;
      pairs.push([nodes.length, delivery]);
      nodes.push({ ...d, id: `collection:${d.id}`, lat: p.lat, lng: p.lng, units: 0, atHub: false, windowStart: 0, promiseEnd: 1439, serviceMin: 0, readyMin: undefined, recovery: { task: { kind: "collection", deliveryId: d.id, sourceId: p.vehicleId } } }); source.push(i);
    }
  }
  S = nodes;
  const extended = original.some((d) => d.recovery !== undefined) || V.some((v) => v.availableMin !== undefined);
  const m = V.length, k = S.length;
  const pts = [...V, ...S, ...V] as { lat: number; lng: number }[], end = (i: number) => i >= m + k;
  const km = pts.map((a, i) => pts.map((b, j) => (end(i) || end(j) ? 0 : roadKm(a, b))));
  const fixed = eff.zones.filter((z) => z.delayMin != null && Number.isFinite(z.delayMin) && z.delayMin > 0);
  const incidents = fixed.map((z) => ({ id: z.incidentId!, delayMin: z.delayMin!, at: pts.slice(0, m + k).map((p) => haversineKm(p, z) <= z.radiusKm) }))
    .filter((z) => z.at.some(Boolean));
  // Retain fractional minutes for route-state solving. The legacy no-incident instance stays unchanged.
  const travelZones = fixed.length ? eff.zones.filter((z) => !fixed.includes(z)).concat(fixed.map((z) => ({ ...z, delayMin: undefined }))) : eff.zones;
  const time = V.map((v) => pts.map((a, i) => pts.map((b, j) => {
    if (end(i) || end(j)) return 0;
    const min = legMin(a, b, v.speedFactor, travelZones).min + (i >= m ? S[i - m].serviceMin : 0);
    return incidents.length || extended ? min : Math.round(min);
  })));
  const allowed = S.map((d, i) => {
    if (d.recovery?.task?.kind === "return") return eff.hubs.find((h) => h.id === d.recovery!.task!.destinationId)?.down ? [] : V.flatMap((v, j) => v.id === d.recovery!.task!.sourceId ? [j] : []);
    if (d.atHub && eff.hubs.find((h) => h.id === d.hubId)?.down) return [];
    return pol.allowed?.[source[i]] ?? null;
  });
  return {
    m, k, km, time, ...(incidents.length ? { incidents } : {}),
    ...(extended ? { stops: S, pairs, pickupOwners: pairs.map(([a]) => V.findIndex((v) => v.id === S[a].recovery?.task?.sourceId)), starts: V.map((v) => Math.max(0, (v.availableMin ?? s.nowMin) - s.nowMin)), latest: S.map((d) => Math.min(1439, d.recovery?.hardWindowEnd ?? 1439) - s.nowMin), required: S.map((d) => d.recovery?.task?.kind === "return" || d.recovery?.date !== undefined || d.recovery?.hardWindowEnd !== undefined) } : {}),
    earliest: S.map((d) => Math.max(0, Math.max(d.windowStart, d.readyMin ?? 0) - s.nowMin)),
    allowed, capacity: V.map((v) => Math.max(1, Math.floor(v.capacity * (pol.capScale ?? 1)))), demand: S.map((d) => d.units),
    due: S.map((d) => incidents.length || extended ? d.promiseEnd - s.nowMin : Math.max(0, d.promiseEnd - s.nowMin)), priority: S.map((d) => d.recovery?.task ? 0 : d.priority * (pol.boost ? pol.boost(d) : 1)),
    prev: S.map((d) => d.recovery?.task?.kind === "collection" ? -1 : V.findIndex((v) => v.id === (d.recovery?.task?.sourceId ?? d.origVehicleId))),
    wKm: w.w2 * P.perKm, wLate: w.w1 * P.latePerMin, wFail: w.w1 * P.failureCap, wMove: w.w4 * P.reassign, locked,
  };
}

/** Exact route-context cost for fixed-delay insertion; recomputed after every order/assignment change. */
function routeCost(p: Problem, v: number, route: number[]): number {
  let node = v, time = p.starts?.[v] ?? 0, load = 0, cost = 0;
  const seen = new Set<string>();
  for (const [pairIndex, [pickup, delivery]] of (p.pairs ?? []).entries()) {
    const a = route.indexOf(pickup), b = route.indexOf(delivery);
    if (p.pickupOwners?.[pairIndex] === v) { if (a >= 0) return Infinity; continue; }
    if ((a < 0) !== (b < 0) || b >= 0 && a >= b) return Infinity;
  }
  for (const i of route) {
    if (p.allowed[i] && !p.allowed[i]!.includes(v) || p.locked && p.prev[i] >= 0 && p.prev[i] !== v) return Infinity;
    load += p.demand[i];
    if (load > p.capacity[v]) return Infinity;
    const next = p.m + i;
    let delay = 0;
    for (const z of p.incidents ?? []) if (!seen.has(z.id) && (z.at[node] || z.at[next])) {
      delay = Math.max(delay, z.delayMin); seen.add(z.id);
    }
    time = Math.max(time + p.time[v][node][next] + delay, p.earliest[i]);
    if (p.latest?.[i] != null && time > p.latest[i]! + 1e-9) return Infinity;
    cost += p.wKm * p.km[node][next] + Math.min(Math.max(0, time - p.due[i]) * p.wLate, p.wFail) * p.priority[i]
      + (p.prev[i] >= 0 && p.prev[i] !== v ? p.wMove : 0);
    node = next;
  }
  return cost;
}

function contextualGreedy(p: Problem): SolverOut {
  const routes = Array.from({ length: p.m }, () => [] as number[]), costs = Array(p.m).fill(0);
  const paired = new Set((p.pairs ?? []).map(([a]) => a));
  for (const i of [...Array(p.k).keys()].filter((j) => !paired.has(j)).sort((a, b) => Number(!!p.required?.[b]) - Number(!!p.required?.[a]) || p.due[a] - p.due[b])) {
    const pairIndex = p.pairs?.findIndex(([, b]) => b === i) ?? -1;
    let bestVehicle = -1, bestRoute: number[] = [], bestCost = 0, increment = p.required?.[i] ? Infinity : p.wFail * p.priority[i];
    for (let v = 0; v < p.m; v++) for (let at = 0; at <= routes[v].length; at++) {
      const pickup = pairIndex < 0 || p.pickupOwners?.[pairIndex] === v ? undefined : p.pairs![pairIndex][0];
      const deliveryRoute = [...routes[v].slice(0, at), i, ...routes[v].slice(at)];
      for (let pickAt = 0; pickAt <= (pickup === undefined ? 0 : at); pickAt++) {
        const route = pickup === undefined ? deliveryRoute : [...deliveryRoute.slice(0, pickAt), pickup, ...deliveryRoute.slice(pickAt)];
        const cost = routeCost(p, v, route);
        if (Number.isFinite(cost) && cost - costs[v] <= increment) {
          increment = cost - costs[v]; bestVehicle = v; bestRoute = route; bestCost = cost;
        }
      }
    }
    if (bestVehicle >= 0) { routes[bestVehicle] = bestRoute; costs[bestVehicle] = bestCost; }
  }
  const served = new Set(routes.flat());
  return { routes, dropped: [...Array(p.k).keys()].filter((i) => !served.has(i)) };
}

/** Greedy insertion by due time, same cost model; used when the OR-Tools service is unreachable. */
export function greedy(p: Problem): SolverOut {
  if (p.incidents?.length || p.stops || p.latest || p.pairs?.length || p.starts) return contextualGreedy(p);
  const st = Array.from({ length: p.m }, (_, v) => ({ node: v, t: 0, load: 0, r: [] as number[] })), dropped: number[] = [];
  for (const i of [...Array(p.k).keys()].sort((a, b) => p.due[a] - p.due[b])) {
    const n = p.m + i; let best = -1, bc = Infinity, bt = 0;
    for (let v = 0; v < p.m; v++) {
      const a = st[v].node, arr = Math.max(st[v].t + p.time[v][a][n], p.earliest[i]), late = Math.max(0, arr - p.due[i]);
      if (st[v].load + p.demand[i] > p.capacity[v]) continue;
      if (p.allowed[i] && !p.allowed[i]!.includes(v)) continue;
      if (late * p.wLate >= p.wFail || (p.locked && p.prev[i] >= 0 && p.prev[i] !== v)) continue;
      const c = p.wKm * p.km[a][n] + late * p.wLate * p.priority[i] + (p.prev[i] >= 0 && p.prev[i] !== v ? p.wMove : 0);
      if (c < bc) { bc = c; best = v; bt = arr; }
    }
    if (best < 0) { dropped.push(i); continue; }
    st[best].r.push(i); st[best].node = n; st[best].t = bt; st[best].load += p.demand[i];
  }
  return { routes: st.map((x) => x.r), dropped };
}

export const OPTIMIZER_URL = process.env.OPTIMIZER_URL ?? "http://127.0.0.1:8000"; // 127.0.0.1, not localhost: Node may resolve localhost to IPv6 (::1) while uvicorn listens on IPv4 only

export async function solve(p: Problem): Promise<SolverOut & { solver: "ortools" | "fallback"; error?: string }> {
  if (p.m === 0) return { routes: [], dropped: [...Array(p.k).keys()], solver: "fallback", error: "no available vehicles" };
  try {
    const r = await fetch(`${OPTIMIZER_URL}/optimize`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(p), signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const out = await r.json() as SolverOut & { solver?: "ortools" | "fallback"; error?: string };
    return { ...out, solver: out.solver ?? "ortools" };
  } catch (e: any) {
    const error = String(e?.cause?.code ?? e?.message ?? e);
    console.warn(`[solver] FALLBACK (${error}) calling ${OPTIMIZER_URL}`);
    return { ...greedy(p), solver: "fallback", error };
  }
}
