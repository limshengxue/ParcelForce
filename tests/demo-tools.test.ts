import assert from "node:assert/strict";
import { test } from "node:test";
import { derive, effective, evaluate, PRESETS } from "../src/modules/routing/engine/model";
import { greedy } from "../src/modules/routing/engine/solver";
import { generateOptions } from "../src/modules/routing/engine/options";
import { previewImpact, candidateImpacts } from "../src/modules/incidents/impact";
import { planRefresh } from "../src/modules/incidents/refresh";
import { haversineKm } from "../src/shared/geo";
import { fleetVersion } from "../src/shared/tomtom";
import { atRiskFleet, fleet, incident, scan } from "./support/demo-fixtures";
import type { FleetState, Incident } from "../src/shared/types";

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-7, `${a} != ${b}`);
const eta = (state: FleetState, id: string) => derive(state).score.perDelivery[id].eta!;
const withIncidents = (state: FleetState, incidents: Incident[]) => ({ ...state, incidents });

test("one incident delays each vehicle once, not every matching stop", () => {
  const base = atRiskFleet(), report = incident("wide", 10, 0, 15), next = withIncidents(base, [report]);
  for (const d of base.deliveries) close(eta(next, d.id) - eta(base, d.id), 10);
  assert.equal(previewImpact(base, [report]).vehicleIds.length, 2);
  close(previewImpact(base, [report]).addedMin, 40);
});

test("overlapping first encounters take the maximum, while later distinct incidents add", () => {
  const base = fleet(), next = withIncidents(base, [incident("small", 5), incident("large", 12), incident("later", 7, 0.04)]);
  close(eta(next, "D1") - eta(base, "D1"), 12);
  close(eta(next, "D2") - eta(base, "D2"), 19);
  close(eta(next, "D3") - eta(base, "D3"), 19);
  close(eta(next, "D4") - eta(base, "D4"), 12);
});

test("overlap does not sum candidate cards and respects the current incident baseline", () => {
  const base = atRiskFleet(), a = incident("a", 10), b = incident("b", 15);
  const alone = previewImpact(base, [a]).addedMin + previewImpact(base, [b]).addedMin;
  assert.ok(previewImpact(base, [a, b]).addedMin < alone);
  const active = withIncidents(base, [a]);
  close(previewImpact(active, [a, b]).deliveries.find((d) => d.deliveryId === "D1")!.addedMin, 5);
});

test("scan candidates use delayed/critical status with no ten-minute minimum", () => {
  for (const priority of [1, 3] as const) {
    const base = atRiskFleet(), reports = [incident("short", 5), incident("ten", 10), incident("longer", 12)];
    base.deliveries.forEach((delivery) => { delivery.priority = priority; });
    const candidates = candidateImpacts(base, scan(base, reports));
    assert.deepEqual(candidates.map((c) => c.incident.sourceId), ["short", "ten", "longer"]);
    for (const candidate of candidates) {
      const view = derive(withIncidents(base, [candidate.incident]));
      assert.equal(view.del.D1, priority === 3 ? "critical" : "delayed");
      assert.ok(candidate.impact.deliveries.every((delivery) => view.del[delivery.deliveryId] !== "ok"));
    }
  }
});

test("large ETA increases that remain on time are not scan impact", () => {
  const base = fleet(), report = incident("on-time", 25), next = withIncidents(base, [report]);
  for (const delivery of base.deliveries) {
    close(eta(next, delivery.id) - eta(base, delivery.id), 25);
    assert.equal(derive(next).del[delivery.id], "ok");
  }
  assert.deepEqual(previewImpact(base, [report]).deliveries, []);
  assert.deepEqual(candidateImpacts(base, scan(base, [report])), []);
});

test("sub-minute lateness qualifies but arrival exactly at the promise stays on time", () => {
  const base = fleet(), report = incident("fraction", 0.125);
  base.deliveries[0].promiseEnd = eta(withIncidents(base, [report]), "D1");
  assert.equal(derive(withIncidents(base, [report])).del.D1, "ok");
  assert.deepEqual(candidateImpacts(base, scan(base, [report])), []);
  base.deliveries[0].promiseEnd -= 0.01;
  for (const priority of [1, 3] as const) {
    base.deliveries[0].priority = priority;
    const candidates = candidateImpacts(base, scan(base, [report]));
    assert.equal(derive(withIncidents(base, [report])).del.D1, priority === 3 ? "critical" : "delayed");
    assert.deepEqual(candidates[0].impact.deliveries.map((delivery) => delivery.deliveryId), ["D1"]);
    close(candidates[0].impact.deliveries[0].addedMin, 0.125);
    close(candidates[0].impact.deliveries[0].lateMin, 0.01);
  }
});

test("reports can worsen existing late deliveries by less than ten minutes", () => {
  const base = atRiskFleet(), active = incident("active", 10);
  base.incidents = [active];
  const reports = [active, incident("extra-five", 15), incident("extra-ten", 20)];
  const candidates = candidateImpacts(base, scan(base, reports));
  assert.deepEqual(candidates.map((c) => c.incident.sourceId), ["extra-five", "extra-ten"]);
  assert.ok(candidates[0].impact.deliveries.every((delivery) => derive(base).del[delivery.deliveryId] !== "ok"));
  for (const delivery of candidates[0].impact.deliveries) close(delivery.addedMin, 5);
});

test("partly absorbed delay qualifies when its remaining ETA change still causes lateness", () => {
  const base = fleet(), report = incident("absorbed-partly", 10);
  base.deliveries = base.deliveries.map((d) => ({ ...d, windowStart: 615 }));
  base.deliveries[1].promiseEnd = 623;
  base.deliveries[2].promiseEnd = 631;
  const impact = previewImpact(base, [report]);
  assert.deepEqual(impact.deliveries.map((delivery) => delivery.deliveryId), ["D2", "D3"]);
  assert.ok(impact.deliveries.every((delivery) => delivery.addedMin > 0 && delivery.addedMin < 10 && delivery.lateMin > 0));
  assert.deepEqual(candidateImpacts(base, scan(base, [report])).map((c) => c.incident.sourceId), ["absorbed-partly"]);
});

test("a refresh retains lower-impact source data without deleting an existing saved incident", () => {
  const base = fleet(), active = { ...incident("active", 20), logId: "00000000-0000-4000-8000-000000000001" };
  base.incidents = [active];
  const refreshed = planRefresh(base, scan(base, [incident("active", 5)]));
  assert.equal(refreshed.updates[0].zone!.delayMin, 5);
  assert.equal(refreshed.removals.length, 0);
});

test("fully absorbed delay does not qualify merely because deliveries are already late", () => {
  const base = fleet(), report = incident("absorbed", 2);
  base.deliveries = base.deliveries.map((d) => ({ ...d, windowStart: 650, promiseEnd: 655 }));
  assert.equal(derive(base).del.D2, "delayed");
  assert.equal(previewImpact(base, [report]).deliveries.length, 0);
  assert.deepEqual(candidateImpacts(base, scan(base, [report])), []);
});

test("service and ready times continue to absorb or propagate reported delay", () => {
  const base = fleet();
  base.deliveries[1].readyMin = 700;
  const next = withIncidents(base, [incident("first", 10)]);
  close(eta(next, "D1") - eta(base, "D1"), 10);
  close(eta(next, "D2"), 700);
  close(eta(next, "D3"), eta(base, "D3"));
});

test("stranded deliveries do not receive invented finite arrival times", () => {
  const base = atRiskFleet();
  base.incidents = [{ id: "breakdown", type: "breakdown", vehicleId: "V1", label: "Broken test truck" }];
  const impact = previewImpact(base, [...base.incidents, incident("jam", 10)]);
  assert.deepEqual(impact.deliveries.map((d) => d.deliveryId), ["D4"]);
  assert.equal(derive(withIncidents(base, [...base.incidents, incident("jam", 10)])).score.perDelivery.D1.eta, null);
});

test("endpoint inside and exactly on the influence boundary match, outside does not", () => {
  const base = fleet(), report = incident("boundary", 4, -0.01);
  report.zone!.radiusKm = haversineKm(base.vehicles[0], report.zone!);
  close(eta(withIncidents(base, [report]), "D1") - eta(base, "D1"), 4);
  report.zone!.radiusKm -= 0.001;
  close(eta(withIncidents(base, [report]), "D1"), eta(base, "D1"));
  report.zone!.radiusKm += 0.002;
  close(eta(withIncidents(base, [report]), "D1") - eta(base, "D1"), 4);
});

test("a crossing with both endpoints outside remains unmatched by the documented approximation", () => {
  const base = fleet(), crossing = incident("crossing", 10, 0.01, 0.1);
  assert.equal(previewImpact(base, [crossing]).deliveries.length, 0);
});

test("sub-minute delay is not rounded away and separate evaluations have no encounter leakage", () => {
  const base = fleet(), next = withIncidents(base, [incident("fraction", 0.125, 0, 15)]);
  for (let i = 0; i < 2; i++) close(eta(next, "D3") - eta(base, "D3"), 0.125);
  const reverse = { ...next, plan: { ...next.plan, V1: [...next.plan.V1].reverse() } };
  const without = { ...reverse, incidents: [] };
  close(eta(reverse, "D1") - eta(without, "D1"), 0.125);
});

test("existing manual slowdown factors coexist with fixed reported delay", () => {
  const base = fleet(), manual: Incident = { id: "traffic", type: "traffic", label: "Manual jam", zone: { kind: "traffic", lat: 0, lng: 0, radiusKm: 15, factor: 2 } };
  base.incidents = [manual];
  const next = withIncidents(base, [manual, incident("live", 10, 0, 15)]);
  for (const d of base.deliveries) close(eta(next, d.id) - eta(base, d.id), 10);
  assert.equal(next.incidents.length, 2);
});

test("Resolve candidate scores agree with route evaluation after reorder and reassignment", async () => {
  const base = fleet();
  base.incidents = [incident("live", 50), incident("later", 8, 0.04)];
  const out = await generateOptions(base, ["D1", "D2", "D3"], PRESETS.balanced, async (p) => ({ ...greedy(p), solver: "fallback" }));
  assert.ok(out.options.some((o) => o.id === "resequence"));
  assert.ok(out.options.some((o) => o.id === "reassign"));
  for (const option of out.options) {
    const candidate = { ...base, deliveries: option.deliveries, plan: option.plan };
    const direct = evaluate(candidate, effective(candidate), candidate.plan, PRESETS.balanced, new Set(out.ids));
    close(option.score.total, direct.total);
    assert.deepEqual(option.score.perDelivery, direct.perDelivery);
  }
});

test("refresh uses successful source coverage, not the filtered new-candidate list", () => {
  const base = fleet(), old = { ...incident("live", 10), logId: "00000000-0000-4000-8000-000000000001" };
  base.incidents = [old, { id: "traffic", type: "traffic", label: "Manual traffic" }];
  const updated = incident("live", 15);
  const proposed = planRefresh(base, scan(base, [updated]));
  assert.equal(proposed.updates.length, 1);
  assert.equal(proposed.updates[0].logId, old.logId);
  assert.equal(proposed.updates[0].zone!.delayMin, 15);
  assert.equal(proposed.removals.length, 0);
  const removed = planRefresh(base, scan(base, []));
  assert.deepEqual(removed.removals.map((i) => i.sourceId), ["live"]);
});

test("failed, unscanned and incompletely covered areas never remove existing incidents", () => {
  const base = fleet(); base.incidents = [{ ...incident("live", 10), logId: "00000000-0000-4000-8000-000000000001" }];
  const failed = scan(base, []); failed.status = "error"; failed.areas[0].status = "failed";
  assert.equal(planRefresh(base, failed).removals.length, 0);
  const unscanned = scan(base, []); unscanned.areas = [];
  assert.equal(planRefresh(base, unscanned).removals.length, 0);
  const partial = scan(base, []); partial.status = "partial"; partial.areas[0].bbox = [0, 0, 0.1, 0.1];
  base.incidents[0].sourceData!.geometry = { type: "LineString", coordinates: [[-0.01, 0], [0.01, 0]] };
  assert.equal(planRefresh(base, partial).removals.length, 0);
});

test("fleet revision detects plan and incident changes independent of row ordering", () => {
  const base = fleet(), reordered = { ...base, vehicles: [...base.vehicles].reverse(), deliveries: [...base.deliveries].reverse() };
  assert.equal(fleetVersion(base), fleetVersion(reordered));
  assert.notEqual(fleetVersion(base), fleetVersion({ ...base, plan: { ...base.plan, V1: [...base.plan.V1].reverse() } }));
  assert.notEqual(fleetVersion(base), fleetVersion(withIncidents(base, [incident("live", 10)])));
});
