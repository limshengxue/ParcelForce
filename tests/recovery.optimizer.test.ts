import assert from "node:assert/strict";
import { test } from "node:test";
import type { FleetState } from "../src/shared/types";
import type { RecoveryRequest, RecoverySolve, RecoveryState } from "../src/modules/recovery/types";
import { applyRecovery, planRecovery, projectFleet } from "../src/modules/recovery/planning";
import { derive, effective, evaluate, P, PRESETS } from "../src/modules/routing/engine/model";
import { greedy } from "../src/modules/routing/engine/solver";
import { legMin } from "../src/shared/geo";
import { fleet, incident } from "./support/demo-fixtures";

const date = "2026-12-04";
const state = (): RecoveryState => ({ revision: 0, clock: { date, minute: 600, timeZone: "Asia/Kuala_Lumpur" }, initialDate: date, schedules: [], availability: [], custody: [], tasks: [] });
const request = (intent: RecoveryRequest["intent"], role: "customer" | "driver" = "customer", id = "D1"): RecoveryRequest => ({ id: `request-${id}`, version: 1, participant: { role, id }, originalText: "test request", english: "test request", language: "en", status: "ready", intent, createdAt: "2026-12-04T02:00:00.000Z", simulationAt: { date, minute: 600 } });
const fallback: RecoverySolve = async (p) => ({ ...greedy(p), solver: "fallback" });
const real: RecoverySolve = async (p) => {
  const url = process.env.DEMO_TEST_OPTIMIZER_URL ?? "http://127.0.0.1:55441";
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname));
  const response = await fetch(`${url}/optimize`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(p), signal: AbortSignal.timeout(8000) });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.notEqual(result.solver, "fallback", "Tiny optimizer case must use actual OR-Tools");
  return { ...result, solver: result.solver ?? "ortools" };
};
function small(): FleetState {
  const s = fleet();
  s.deliveries = s.deliveries.slice(0, 1); s.vehicles = s.vehicles.slice(0, 1); s.plan = { V1: ["D1"] };
  s.deliveries[0].atHub = true;
  return s;
}
async function plan(s: FleetState, recovery: RecoveryState, requests: RecoveryRequest[], solve = fallback, weights = PRESETS.balanced) {
  return planRecovery({ fleet: s, state: recovery, requests, targets: ["D1"], weights, rules: [], solve });
}

for (const [name, solve] of [["fallback", fallback], ["OR-Tools", real]] as const) {
  test(`${name}: date-only planning never wraps tomorrow's ETA into today's calendar`, async () => {
    const recovery = state(); recovery.clock.minute = 1439;
    const result = await plan(small(), recovery, [request({ type: "reschedule", date })], solve);
    assert.equal(result.recommendedId, "");
    assert.ok(result.options.every((o) => o.violations!.length > 0));
    assert.ok(result.options.every((o) => Object.values(o.routeTasks ?? {}).flat().every((stop) => stop.eta == null || stop.eta < 1440)));
    assert.equal(result.state.schedules[0].windowEnd, undefined, "The calendar boundary must not become an invented receiving window");
  });
  for (const contextual of [false, true]) test(`${name}: ${contextual ? "route-state" : "static"} hard receiving windows cannot be paid away or accepted by dropping`, async () => {
    const s = small();
    if (contextual) s.incidents = [incident("window", 0.5)];
    const feasible = await plan(s, state(), [request({ type: "reschedule", date, windowStart: 610, windowEnd: 630 })], solve, { ...PRESETS.balanced, w1: 0 });
    const accepted = feasible.options.find((o) => o.id === feasible.recommendedId)!;
    assert.ok(accepted && !accepted.violations?.length);
    assert.ok(accepted.score.perDelivery.D1.eta! >= 610 && accepted.score.perDelivery.D1.eta! <= 630);
    const impossible = await plan(s, state(), [request({ type: "reschedule", date, windowStart: 600, windowEnd: 600 })], solve);
    assert.equal(impossible.recommendedId, "");
    assert.ok(impossible.options.every((o) => o.violations!.length > 0));
  });
  for (const contextual of [false, true]) test(`${name}: ${contextual ? "route-state" : "static"} truck collections precede delivery and include travel and capacity`, async () => {
    const s = fleet(), recovery = state();
    s.deliveries = s.deliveries.slice(0, 1); s.plan = { V1: ["D1"], V2: [] };
    s.vehicles[0].lat = 0.04; s.vehicles[0].lng = 0.03;
    if (contextual) s.incidents = [incident("collection", 0.5)];
    recovery.custody = [{ deliveryId: "D1", holderType: "vehicle", holderId: "V1" }];
    const breakdown = request({ type: "breakdown", until: { date: "2026-12-05", minute: 600 } }, "driver", "V1");
    const proposed = await plan(s, recovery, [breakdown], solve);
    const chosen = proposed.options.find((o) => o.id === proposed.recommendedId)!;
    assert.ok(chosen && !chosen.violations?.length);
    assert.deepEqual(chosen.plan.V2, ["D1"]);
    const stops = chosen.routeTasks!.V2;
    assert.equal(stops[0].kind, "collection"); assert.equal(stops[1].kind, "delivery");
    assert.equal(stops[0].lat, s.vehicles[0].lat);
    const first = legMin(s.vehicles[1], s.vehicles[0], s.vehicles[1].speedFactor, effective(projectFleet(s, proposed.state)).zones);
    const second = legMin(s.vehicles[0], s.deliveries[0], s.vehicles[1].speedFactor, effective(projectFleet(s, proposed.state)).zones);
    assert.ok(stops[1].eta! >= s.nowMin + first.min + second.min - 1e-6);
    assert.ok(Math.abs(chosen.score.C - (first.km + second.km) * P.perKm * PRESETS.balanced.w2) < 1e-6);
    const saved = applyRecovery(s, proposed.state, chosen, "revision");
    assert.equal(saved.state.custody[0].holderId, "V1", "Approval cannot fabricate a handover");
    assert.equal(saved.state.tasks.filter((t) => t.status === "pending").length, 1);
    assert.equal(saved.fleet.routeTasks!.V2[0].taskId, saved.state.tasks[0].id);
    assert.equal(evaluate(saved.fleet, effective(projectFleet(saved.fleet, saved.state)), saved.fleet.plan, PRESETS.balanced).perDelivery.D1.eta, chosen.score.perDelivery.D1.eta);
    if (contextual) assert.ok(derive(saved.fleet, "D1").score.perDelivery.D1.attribution!.incidentIds.includes(s.incidents[0].id), "Collection-leg incident delay must remain attributable on the delivery");
    const completed = { ...saved.state, custody: [{ deliveryId: "D1", holderType: "vehicle" as const, holderId: "V2" }], tasks: saved.state.tasks.map((t) => ({ ...t, status: "confirmed" as const })) };
    const arrived = { ...saved.fleet, vehicles: saved.fleet.vehicles.map((v) => v.id === "V2" ? { ...v, lat: s.vehicles[0].lat, lng: s.vehicles[0].lng } : v) };
    const afterHandover = projectFleet(arrived, completed);
    assert.deepEqual(afterHandover.routeTasks!.V2.map((stop) => stop.kind), ["delivery"]);
    const resumed = evaluate(afterHandover, effective(afterHandover), afterHandover.plan, PRESETS.balanced);
    assert.ok(Math.abs(resumed.C - second.km * P.perKm * PRESETS.balanced.w2) < 1e-6, "A confirmed collection cannot charge the old collection trip again");
    s.deliveries[0].units = s.vehicles[1].capacity + 1;
    const overCapacity = await plan(s, recovery, [breakdown], solve);
    assert.ok(overCapacity.options.every((o) => !o.plan.V2?.includes("D1") || o.violations!.length > 0), "No eligible replacement route may collect a parcel exceeding capacity");
    for (const option of overCapacity.options.filter((o) => !o.violations?.length)) assert.equal(option.score.failed, 1, "Uncollected work must remain visibly unserved, not silently delivered");
  });
}

test("Dated work keeps identity and original promise, activates on its date with the current fleet, and has no invented ETA", async () => {
  const s = small(), recovery = state(), originalPromise = s.deliveries[0].promiseEnd;
  const proposed = await plan(s, recovery, [request({ type: "reschedule", date: "2026-12-05" })]);
  const chosen = proposed.options.find((o) => o.id === proposed.recommendedId)!;
  assert.ok(chosen && !chosen.violations?.length);
  assert.equal(chosen.score.failed, 0); assert.equal(chosen.score.perDelivery.D1, undefined);
  assert.equal(proposed.state.schedules[0].originalPromiseEnd, originalPromise);
  assert.equal(proposed.state.schedules[0].windowEnd, undefined);
  const saved = applyRecovery(s, proposed.state, chosen, "future");
  assert.deepEqual(saved.fleet.deliveries.map((d) => d.id), ["D1"]);
  assert.equal(derive(projectFleet(saved.fleet, saved.state)).del.D1, undefined);
  saved.state.clock = { ...saved.state.clock, date: "2026-12-05" };
  saved.fleet.vehicles[0].speedFactor = 0.5;
  const activated = projectFleet(saved.fleet, saved.state);
  assert.equal(activated.deliveries[0].recovery!.excluded, false);
  assert.equal(activated.deliveries[0].promiseEnd, 1439);
  assert.deepEqual(activated.plan.V1, [], "Calendar eligibility must not automatically approve a route");
  const later = await plan(saved.fleet, saved.state, []);
  const routed = later.options.find((o) => o.id === "reassign")!;
  assert.ok(routed.score.perDelivery.D1.eta! >= 600 + legMin(saved.fleet.vehicles[0], s.deliveries[0], 0.5, []).min - 1e-6);
  assert.equal(saved.state.schedules[0].originalPromiseEnd, originalPromise);
  assert.deepEqual(recovery.schedules, [], "Preview cannot mutate accepted schedules");
});

test("Deferred truck stock requires a versioned return and cannot dispatch until confirmed custody is at the hub", async () => {
  const s = small(); s.deliveries[0].atHub = false;
  const proposed = await plan(s, state(), [request({ type: "reschedule", date: "2026-12-05" })]);
  const option = proposed.options.find((o) => o.id === proposed.recommendedId)!;
  const saved = applyRecovery(s, proposed.state, option, "return-revision");
  const task = saved.state.tasks.find((t) => t.kind === "return" && t.status === "pending")!;
  assert.ok(task); assert.equal(task.planRevision, "return-revision");
  assert.equal(saved.state.custody[0].holderType, "vehicle");
  saved.state.clock.date = "2026-12-05";
  assert.equal(projectFleet(saved.fleet, saved.state).deliveries[0].recovery!.excluded, true);
  const confirmed = { ...saved.state, custody: [{ deliveryId: "D1", holderType: "hub" as const, holderId: "H" }], tasks: saved.state.tasks.map((t) => ({ ...t, status: "confirmed" as const })) };
  assert.equal(projectFleet(saved.fleet, confirmed).deliveries[0].recovery!.excluded, false);
});

test("Availability uses absolute reported time, revised estimates win, expiry restores eligibility without routing, and legacy score is retained", async () => {
  const s = small(), recovery = state();
  s.deliveries[0].atHub = false;
  const baseline = evaluate(s, effective(s), s.plan, PRESETS.balanced);
  const first = await plan(s, recovery, [request({ type: "delay", until: { date, minute: 620 } }, "driver", "V1")]);
  assert.equal(projectFleet(s, first.state).vehicles[0].availableMin, 620);
  assert.equal(projectFleet(projectFleet(s, first.state), first.state).vehicles[0].availableMin, 620);
  assert.equal(first.options[0].score.total, baseline.total);
  assert.ok(first.options.find((o) => o.id === "reassign")!.routeTasks!.V1.every((s) => s.kind === "delivery"), "A driver already holding a parcel needs no collection from their own truck");
  const revisedRequest = { ...request({ type: "breakdown", until: { date, minute: 640 } }, "driver", "V1"), id: "revised", createdAt: "2026-12-04T02:01:00.000Z" };
  const revised = await plan(s, first.state, [revisedRequest]);
  revised.state.clock.minute = 620;
  assert.equal(effective(projectFleet(s, revised.state)).vehicles[0].broken, true);
  assert.equal(projectFleet(s, revised.state).vehicles[0].availableMin, 640);
  revised.state.clock.minute = 640;
  const restored = projectFleet(projectFleet(s, revised.state), revised.state);
  assert.ok(!effective(restored).vehicles[0].broken);
  assert.equal(restored.vehicles[0].availableMin, undefined);
  assert.deepEqual(restored.plan, s.plan);
  assert.deepEqual(recovery.availability, []);
  const recovered = await plan(s, revised.state, [{ ...request({ type: "recovery" }, "driver", "V1"), id: "recovered", createdAt: "2026-12-04T02:02:00.000Z" }]);
  assert.deepEqual(recovered.state.availability, []);
  await assert.rejects(plan(s, recovered.state, [revisedRequest]), /older than/);
});

test("Selected requests reject incompatible parcel and vehicle constraints instead of last-message wins", async () => {
  const s = small();
  await assert.rejects(plan(s, state(), [request({ type: "reschedule", date }), { ...request({ type: "reschedule", date: "2026-12-05" }), id: "conflicting" }]), /Conflicting/);
  await assert.rejects(plan(s, state(), [request({ type: "delay", until: { date, minute: 620 } }, "driver", "V1"), { ...request({ type: "recovery" }, "driver", "V1"), id: "conflicting" }]), /Conflicting/);
});

test("Approving after midnight preserves the original promise date and does not reset unbooked SLA history", async () => {
  const s = small(), recovery = state(), original = s.deliveries[0];
  recovery.clock = { ...recovery.clock, date: "2026-12-05", minute: 30 };
  const nextDay = projectFleet(s, recovery);
  assert.equal(nextDay.deliveries[0].promiseEnd, original.promiseEnd - 1440);
  assert.equal(projectFleet(nextDay, recovery).deliveries[0].promiseEnd, original.promiseEnd - 1440, "Projection must not compound date offsets");
  const proposed = await plan(nextDay, recovery, [request({ type: "reschedule", date: "2026-12-06" })]);
  assert.equal(proposed.state.schedules[0].originalDate, date);
  assert.equal(proposed.state.schedules[0].originalPromiseEnd, original.promiseEnd);
  assert.equal(proposed.state.schedules[0].date, "2026-12-06");
  assert.equal(proposed.options[0].score.failed, 0);
  assert.ok(proposed.options[0].score.D > 0, "Elapsed pre-request lateness remains in baseline history");
  assert.equal(proposed.options.find((o) => o.id === proposed.recommendedId)!.score.perDelivery.D1, undefined);
});

test("A future booking can await an unavailable truck's return without inventing a future route or activating it on repair", async () => {
  const s = small(); s.deliveries[0].atHub = false;
  const proposed = await plan(s, state(), [
    request({ type: "reschedule", date: "2026-12-06" }),
    request({ type: "breakdown", until: { date: "2026-12-05", minute: 600 } }, "driver", "V1"),
  ]);
  const option = proposed.options.find((o) => o.id === proposed.recommendedId)!;
  assert.ok(option && !option.violations?.length);
  assert.equal(option.routeTasks!.V1[0].kind, "return");
  assert.equal(option.routeTasks!.V1[0].eta, null);
  assert.equal(option.score.C, 0, "An undated return is not a costed current-day trip");
  const saved = applyRecovery(s, proposed.state, option, "pending-return");
  assert.equal(effective(saved.fleet).vehicles[0].broken, true, "Applied output must already include approved availability");
  assert.equal(saved.state.custody[0].holderId, "V1");
  saved.state.clock = { ...saved.state.clock, date: "2026-12-05", minute: 600 };
  const repaired = projectFleet(saved.fleet, saved.state);
  assert.ok(!effective(repaired).vehicles[0].broken);
  assert.equal(repaired.routeTasks!.V1[0].eta, null, "Repair eligibility must not activate a new return route");
  assert.equal(evaluate(repaired, effective(repaired), repaired.plan, PRESETS.balanced).C, 0);
  const routed = await plan(saved.fleet, saved.state, []);
  const next = routed.options.find((o) => o.id === routed.recommendedId)!;
  assert.ok(next.routeTasks!.V1[0].eta !== null, "Dispatcher planning can now route the return");
});

test("hub readiness keeps its calendar date across projection, approval, and expiry", async () => {
  const original = small(), recovery = state();
  original.deliveries[0].readyMin = 660;
  recovery.clock.date = "2026-12-05";
  const expired = projectFleet(original, recovery);
  assert.equal(expired.deliveries[0].readyMin, 0, "Yesterday's transfer must not cause another wait today");
  recovery.readyAt = { D1: { date: recovery.clock.date, minute: 660 } };
  const readyToday = await plan(original, recovery, [request({ type: "reschedule", date: recovery.clock.date })]);
  const chosen = readyToday.options.find((option) => option.id === readyToday.recommendedId)!;
  assert.ok(chosen && !chosen.violations?.length);
  assert.ok(chosen.score.perDelivery.D1.eta! >= 660, "Today's transfer must still delay dispatch");
  const saved = applyRecovery(original, readyToday.state, chosen, "readiness");
  assert.equal(projectFleet(saved.fleet, saved.state).deliveries[0].readyMin, 660);
  const tomorrow = projectFleet(saved.fleet, { ...saved.state, clock: { ...saved.state.clock, date: "2026-12-06" } });
  assert.equal(tomorrow.deliveries[0].readyMin, 0);
});
