import type { Delivery, FleetState, Option, RouteStop } from "@/shared/types";
import { applyOption } from "@/modules/routing/engine/apply";
import { effective, evaluate, vehicleOf } from "@/modules/routing/engine/model";
import { generateOptions } from "@/modules/routing/engine/options";
import { boostOf, effectiveWeights } from "@/modules/routing/engine/policy";
import type { RecoveryPlan, RecoveryPlanInput, RecoveryState, RecoveryTask, SimulationTime } from "./types";

/** Calendar arithmetic is UTC arithmetic on Malaysia calendar labels, never host-local time. */
export function calendarMinutes(time: SimulationTime): number {
  return Date.parse(`${time.date}T00:00:00+08:00`) / 60000 + time.minute;
}
export function validSimulationTime(time: SimulationTime): boolean {
  const instant = Date.parse(`${time.date}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(time.date) && Number.isFinite(instant)
    && new Date(instant).toISOString().slice(0, 10) === time.date
    && Number.isInteger(time.minute) && time.minute >= 0 && time.minute < 1440;
}

export function projectFleet(fleet: FleetState, state: RecoveryState): FleetState {
  const schedules = new Map(state.schedules.map((s) => [s.deliveryId, s]));
  const custody = new Map(state.custody.map((c) => [c.deliveryId, c]));
  const availability = new Map(state.availability.map((a) => [a.vehicleId, a]));
  const deliveries = fleet.deliveries.map((d): Delivery => {
    const schedule = schedules.get(d.id);
    const originalDate = schedule?.originalDate ?? d.recovery?.originalDate ?? state.initialDate ?? state.clock.date;
    const originalWindowStart = schedule?.originalWindowStart ?? d.recovery?.originalWindowStart ?? d.windowStart;
    const originalPromiseEnd = schedule?.originalPromiseEnd ?? d.recovery?.originalPromiseEnd ?? d.promiseEnd;
    const holder = custody.get(d.id) ?? { deliveryId: d.id, holderType: d.atHub ? "hub" as const : "vehicle" as const, holderId: d.atHub ? d.hubId : d.vehicleId };
    const originalReadyMin = d.recovery?.originalReadyMin ?? d.readyMin;
    const readyAt = state.readyAt?.[d.id] ?? (originalReadyMin === undefined ? undefined : { date: state.initialDate ?? state.clock.date, minute: originalReadyMin });
    const future = !!schedule && schedule.date > state.clock.date;
    const returning = holder.holderType === "vehicle" && (!!schedule && schedule.date > schedule.originalDate || state.tasks.some((t) => t.kind === "return" && t.status === "pending" && t.deliveryIds.includes(d.id)));
    const source = holder.holderType === "vehicle" ? fleet.vehicles.find((v) => v.id === holder.holderId) : undefined;
    const hub = fleet.hubs.find((h) => h.id === d.hubId);
    const dayOffset = calendarMinutes({ date: schedule?.date ?? originalDate, minute: 0 }) - calendarMinutes({ date: state.clock.date, minute: 0 });
    return { ...d, atHub: holder.holderType === "hub",
      windowStart: future ? originalWindowStart : dayOffset + (schedule ? schedule.windowStart ?? 0 : originalWindowStart),
      promiseEnd: future ? originalPromiseEnd : dayOffset + (schedule ? schedule.windowEnd ?? 1439 : originalPromiseEnd),
      readyMin: readyAt ? Math.max(0, calendarMinutes(readyAt) - calendarMinutes({ date: state.clock.date, minute: 0 })) : undefined,
      recovery: { date: schedule?.date, excluded: future || returning, originalDate, originalWindowStart, originalPromiseEnd, originalReadyMin, custody: { holderType: holder.holderType, holderId: holder.holderId },
        ...(schedule?.windowEnd !== undefined && !future ? { hardWindowEnd: dayOffset + schedule.windowEnd } : {}),
        ...(source && !returning && !future ? { pickup: { vehicleId: source.id, lat: source.lat, lng: source.lng } } : {}),
        ...(returning && hub ? { returnTo: { hubId: hub.id, lat: hub.lat, lng: hub.lng } } : {}) } };
  });
  const eligible = new Set(deliveries.filter((d) => !d.recovery?.excluded).map((d) => d.id));
  const plan = Object.fromEntries(Object.entries(fleet.plan).map(([id, ids]) => [id, ids.filter((d) => eligible.has(d))]));
  const deliveryById = new Map(deliveries.map((d) => [d.id, d]));
  const completed = new Set(state.tasks.filter((task) => task.status !== "pending").map((task) => task.id));
  const routeTasks = fleet.routeTasks && Object.fromEntries(Object.entries(fleet.routeTasks).map(([id, stops]) => [id, stops.filter((s) => {
    if (s.kind === "delivery") return s.deliveryIds.every((d) => eligible.has(d));
    if (s.taskId && completed.has(s.taskId)) return false;
    return s.kind === "return"
      ? s.deliveryIds.some((d) => deliveryById.get(d)?.recovery?.returnTo)
      : s.deliveryIds.some((d) => custody.get(d)?.holderType === "vehicle" && custody.get(d)?.holderId === s.sourceId && s.sourceId !== id);
  })]));
  return { ...fleet, nowMin: state.clock.minute, deliveries, plan, routeTasks,
    vehicles: fleet.vehicles.map((v) => {
      const { availableMin: _old, recoveryUnavailable: _oldUnavailable, ...base } = v, a = availability.get(v.id);
      if (!a || calendarMinutes(a.until) <= calendarMinutes(state.clock)) return base;
      return { ...base, recoveryUnavailable: a.kind === "breakdown" || a.until.date !== state.clock.date, ...(a.until.date === state.clock.date ? { availableMin: a.until.minute } : {}) };
    }) };
}

export async function planRecovery(input: RecoveryPlanInput): Promise<RecoveryPlan> {
  const { fleet, requests, weights, rules, solve } = input;
  const initialDate = input.state.initialDate ?? requests.reduce((date, r) => r.simulationAt.date < date ? r.simulationAt.date : date, input.state.clock.date);
  const state: RecoveryState = { ...input.state, initialDate, schedules: [...input.state.schedules], availability: [...input.state.availability], availabilityReports: { ...input.state.availabilityReports }, readyAt: { ...input.state.readyAt }, custody: [...input.state.custody], tasks: [...input.state.tasks] };
  if (!validSimulationTime(state.clock)) throw new Error("Invalid simulation clock");
  const seen = new Map<string, string>();
  const selectedDeliveries = new Set<string>(), targets = new Set(input.targets);
  for (const request of requests) {
    if (request.status !== "ready" || !request.intent) throw new Error(`Request ${request.id} is not ready`);
    const key = `${request.participant.role}:${request.participant.id}`;
    const intent = request.intent, meaning = JSON.stringify(intent);
    if (seen.has(key) && seen.get(key) !== meaning) throw new Error(`Conflicting requests for ${key}; select compatible current requests`);
    seen.set(key, meaning);
    if (intent.type === "reschedule") {
      const d = fleet.deliveries.find((d) => d.id === request.participant.id);
      if (request.participant.role !== "customer" || !d) throw new Error("Unknown customer parcel");
      if (!validSimulationTime({ date: intent.date, minute: 0 }) || intent.date < state.clock.date
        || (intent.windowStart === undefined) !== (intent.windowEnd === undefined)
        || intent.windowStart !== undefined && (!Number.isInteger(intent.windowStart) || !Number.isInteger(intent.windowEnd) || intent.windowStart < 0 || intent.windowEnd! >= 1440 || intent.windowStart > intent.windowEnd!)) throw new Error("Invalid delivery date or receiving window");
      const old = state.schedules.find((s) => s.deliveryId === d.id);
      state.schedules = state.schedules.filter((s) => s.deliveryId !== d.id);
      state.schedules.push({ deliveryId: d.id, date: intent.date, windowStart: intent.windowStart, windowEnd: intent.windowEnd,
        originalDate: old?.originalDate ?? d.recovery?.originalDate ?? initialDate, originalWindowStart: old?.originalWindowStart ?? d.recovery?.originalWindowStart ?? d.windowStart, originalPromiseEnd: old?.originalPromiseEnd ?? d.recovery?.originalPromiseEnd ?? d.promiseEnd, requestId: request.id });
      selectedDeliveries.add(d.id); targets.add(d.id);
    } else {
      const v = fleet.vehicles.find((v) => v.id === request.participant.id);
      if (request.participant.role !== "driver" || !v) throw new Error("Unknown driver vehicle");
      const previous = state.availabilityReports![v.id];
      if (previous && previous.requestId !== request.id && Date.parse(request.createdAt) <= Date.parse(previous.createdAt)) throw new Error(`Driver report ${request.id} is older than the current approved report`);
      state.availabilityReports![v.id] = { requestId: request.id, createdAt: request.createdAt };
      if (intent.type !== "recovery" && (!validSimulationTime(intent.until) || calendarMinutes(intent.until) < calendarMinutes(request.simulationAt))) throw new Error("Invalid reported availability time");
      state.availability = state.availability.filter((a) => a.vehicleId !== v.id);
      if (intent.type !== "recovery") state.availability.push({ vehicleId: v.id, kind: intent.type, until: { ...intent.until }, requestId: request.id });
      for (const d of fleet.deliveries) if (d.vehicleId === v.id || vehicleOf(fleet.plan, d.id) === v.id || state.custody.some((c) => c.deliveryId === d.id && c.holderType === "vehicle" && c.holderId === v.id)) targets.add(d.id);
    }
  }
  for (const d of fleet.deliveries) if (!state.custody.some((c) => c.deliveryId === d.id)) state.custody.push({ deliveryId: d.id, holderType: d.atHub ? "hub" : "vehicle", holderId: d.atHub ? d.hubId : d.vehicleId });
  const projected = projectFleet(fleet, state);
  // With no explicit incident targets, ordinary recovery still plans the active dispatch queue.
  if (!targets.size) for (const d of projected.deliveries) if (!d.recovery?.excluded || d.recovery.returnTo) targets.add(d.id);
  const result = await generateOptions(projected, [...targets], weights, solve, rules);
  const eff = effective(projected), w = effectiveWeights(weights, rules), boost = boostOf(rules);
  // The baseline remains the actual currently accepted commitments, not a silently accepted request.
  const current = projectFleet(fleet, { ...input.state, initialDate }), baseline = evaluate(current, effective(current), current.plan, w, new Set(result.ids), boost);
  for (const option of result.options) {
    option.violations ??= [];
    if (option.id === "none") {
      option.score = baseline;
      if (requests.length) option.violations.push("Baseline does not accept the selected requests");
    }
    for (const d of option.deliveries) if (selectedDeliveries.has(d.id)) {
      if (d.recovery?.excluded && d.recovery.date! <= state.clock.date) option.violations.push(`${d.id} cannot satisfy a current-day booking while return to hub is pending`);
      if (!d.recovery?.excluded && option.score.perDelivery[d.id]?.eta == null) option.violations.push(`${d.id} selected request cannot be accepted by dropping the parcel`);
    }
    option.violations = [...new Set(option.violations)];
    option.savings = baseline.total - option.score.total;
  }
  const eligible = result.options.filter((o) => !o.violations?.length);
  const recommended = eligible.reduce<Option | undefined>((best, o) => !best || o.score.total < best.score.total ? o : best, undefined);
  return { ...result, recommendedId: requests.length ? recommended?.id ?? "" : eligible.some((o) => o.id === result.recommendedId) ? result.recommendedId : recommended?.id ?? "", state };
}

export function applyRecovery(fleet: FleetState, state: RecoveryState, option: Option, revision: string): { fleet: FleetState; state: RecoveryState } {
  if (option.violations?.length) throw new Error("Cannot approve an ineligible recovery option");
  const applied = applyOption(fleet, option);
  const tasks: RecoveryTask[] = [];
  const routeTasks: Record<string, RouteStop[]> = {};
  for (const [vehicleId, stops] of Object.entries(option.routeTasks ?? {})) {
    routeTasks[vehicleId] = stops.map((stop) => {
      if (stop.kind === "delivery" || stop.kind === "collection" && stop.sourceId === vehicleId) return { ...stop };
      const ids = [...stop.deliveryIds].sort();
      const id = `${revision}:${stop.kind}:${vehicleId}:${ids.join(",")}`;
      tasks.push({ id, kind: stop.kind, deliveryIds: ids, vehicleId, fromId: stop.sourceId!, toId: stop.destinationId!, lat: stop.lat, lng: stop.lng, status: "pending", planRevision: revision });
      return { ...stop, taskId: id };
    });
  }
  const currentIds = new Set(tasks.map((task) => task.id));
  for (const task of state.tasks) if (task.status === "pending" && !currentIds.has(task.id)) tasks.push({ ...task, status: "superseded" });
  const readyAt = { ...state.readyAt };
  for (const delivery of option.deliveries) {
    const before = fleet.deliveries.find((d) => d.id === delivery.id);
    if (delivery.readyMin === undefined || delivery.readyMin === before?.readyMin) continue;
    const local = new Date(Date.parse(`${state.clock.date}T00:00:00Z`) + delivery.readyMin * 60000);
    readyAt[delivery.id] = { date: local.toISOString().slice(0, 10), minute: local.getUTCHours() * 60 + local.getUTCMinutes() };
  }
  const updatedState = { ...state, tasks, readyAt };
  return { fleet: projectFleet({ ...applied, routeTasks: option.routeTasks ? routeTasks : applied.routeTasks, vehicles: fleet.vehicles }, updatedState), state: updatedState };
}
