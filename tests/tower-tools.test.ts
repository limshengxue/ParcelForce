import assert from "node:assert/strict";
import test from "node:test";
import { buildIncident, runTool } from "../src/modules/agents/towerTools";
import { solve } from "../src/modules/routing/engine/solver";
import { derive } from "../src/modules/routing/engine/model";
import { atRiskFleet, fleet, incident } from "./support/demo-fixtures";
import { projectFleet } from "../src/modules/recovery/planning";
import type { FleetState, Policy, PolicyRule } from "../src/shared/types";

const context = (state: FleetState, policies: Policy[] = [], oneOff: PolicyRule[] = []) => ({ state, policies, oneOff, rules: [...policies.filter(p => p.active).flatMap(p => p.rules), ...oneOff], solve });
async function explanation(state: FleetState, id = "D3") {
  return await runTool("explain_delivery", { id }, context(state)) as { why: string; attribution: { kind: string; incidentDelayMin: number | null; incidents: { id: string; label: string }[] } };
}

test("fleet totals include offline centres and down vehicles, beyond the busiest-hub sample", async () => {
  const state = fleet();
  state.hubs.push(...Array.from({ length: 4 }, (_, index) => ({
    ...state.hubs[0], id: `C${index}`, name: `Centre ${index}`, type: "center" as const, down: index === 0,
  })));
  state.vehicles[1].broken = true;
  const result = await runTool("state_summary", {}, context(state)) as {
    totalHubs: number; totalVehicles: number; busiestHubs: unknown[]; vehiclesDown: string[];
  };
  assert.equal(result.totalHubs, 5);
  assert.equal(result.totalVehicles, 2);
  assert.equal(result.busiestHubs.length, 4);
  assert.deepEqual(result.vehiclesDown, ["V2"]);
});

test("an empty fleet reports zero totals, not missing or sampled counts", async () => {
  const state: FleetState = { ...fleet(), hubs: [], vehicles: [], deliveries: [], plan: {} };
  const result = await runTool("state_summary", {}, context(state)) as { totalHubs: number; totalVehicles: number };
  assert.equal(result.totalHubs, 0);
  assert.equal(result.totalVehicles, 0);
});

test("fleet summary separates active saved policies from one-off constraints", async () => {
  const state = fleet(), policies: Policy[] = [
    { id: "enabled", text: "Avoid V2", active: true, compiledBy: "test", rules: [{ type: "exclude_vehicle", vehicleIds: ["V2"] }] },
    { id: "disabled", text: "Keep current hub", active: false, compiledBy: "test", rules: [{ type: "forbid_hub_redirect" }] },
  ];
  const result = await runTool("state_summary", {}, context(state, policies, [{ type: "max_moves", value: 2 }])) as { activePolicies: { id: string; text: string }[]; oneOffConstraints: string[]; activeConstraints: string[] };
  assert.deepEqual(result.activePolicies.map(p => ({ id: p.id, text: p.text })), [{ id: "enabled", text: "Avoid V2" }]);
  assert.equal(result.oneOffConstraints.length, 1);
  assert.ok(result.oneOffConstraints[0].includes("2"));
  assert.equal(result.activeConstraints.length, 2);
});

test("confirmed simulated incidents have explicit active shared-state context despite an old display label", async () => {
  const state = fleet();
  state.incidents = [{ id: "breakdown", type: "breakdown", vehicleId: "V1", logId: "saved-breakdown", label: "Truck V1 broke down (what-if)" }, incident("real-report")];
  const result = await runTool("state_summary", {}, context(state)) as { scope: string; incidents: { id: string; source: string; lifecycle: string }[] };
  assert.equal(result.scope, "shared");
  assert.deepEqual(result.incidents.map(i => ({ id: i.id, source: i.source, lifecycle: i.lifecycle })), [
    { id: "saved-breakdown", source: "simulation", lifecycle: "active" },
    { id: "tomtom:real-report", source: "tomtom", lifecycle: "active" },
  ]);
});

test("new custom incident labels are neutral; what-if output explicitly identifies preview scope without mutation", async () => {
  const state = fleet(); state.deliveries = []; state.plan = { V1: [], V2: [] };
  const before = structuredClone(state);
  const built = buildIncident({ category: "breakdown", vehicleId: "V1" }, state)!;
  assert.equal(built.label, "Truck V1 broke down");
  const result = await runTool("what_if", { category: "breakdown", vehicleId: "V1" }, context(state)) as { scope: string; lifecycle: string; affected: number };
  assert.equal(result.scope, "preview"); assert.equal(result.lifecycle, "preview"); assert.equal(result.affected, 0);
  assert.deepEqual(state, before);
});

test("delivery explanation names a real contributing incident including its downstream route delay", async () => {
  const state = atRiskFleet(); state.incidents = [incident("upstream", 10)];
  const plain = derive(state).score, result = await explanation(state);
  assert.equal(result.attribution.kind, "incident_delay");
  assert.deepEqual(result.attribution.incidents.map(i => i.id), ["tomtom:upstream"]);
  assert.equal(result.attribution.incidentDelayMin, 10);
  assert.match(result.why, /Jam upstream/);
  assert.deepEqual(derive(state).score, plain, "Explanation cannot alter scoring or leave route encounter state behind");
});

test("unrelated active incidents are not blamed for pre-existing route lateness", async () => {
  const state = atRiskFleet(); state.deliveries[2].promiseEnd = 600; state.incidents = [incident("far-away", 20, 10)];
  const result = await explanation(state);
  assert.equal(result.attribution.kind, "planned_route");
  assert.deepEqual(result.attribution.incidents, []);
  assert.equal(result.attribution.incidentDelayMin, 0);
  assert.doesNotMatch(result.why, /Jam far-away/);
});

test("waiting time that fully absorbs an upstream incident is not reported as delay at the target", async () => {
  const state = atRiskFleet(); state.incidents = [incident("absorbed", 10)]; state.deliveries[1].readyMin = 720;
  const result = await explanation(state);
  assert.deepEqual(result.attribution.incidents, []);
  assert.equal(result.attribution.incidentDelayMin, 0);
  assert.doesNotMatch(result.why, /Jam absorbed/);
});

test("overlapping reports identify the maximum-delay report used by the route model", async () => {
  const state = atRiskFleet(); state.incidents = [incident("smaller", 8), incident("dominant", 12)];
  const result = await explanation(state);
  assert.equal(result.attribution.incidentDelayMin, 12);
  assert.deepEqual(result.attribution.incidents.map(i => i.id), ["tomtom:dominant"]);
});

test("a manual factor incident retains its identity in delivery attribution", async () => {
  const state = atRiskFleet(); state.incidents = [{ id: "flood", type: "flood", label: "Flood on first leg", zone: { kind: "flood", lat: 0, lng: 0, radiusKm: 0.2, factor: 3 } }];
  const result = await explanation(state);
  assert.equal(result.attribution.kind, "incident_delay");
  assert.ok(result.attribution.incidentDelayMin! > 0);
  assert.deepEqual(result.attribution.incidents.map(i => i.id), ["flood"]);
});

test("vehicle and hub outages identify the matching cause without inventing a finite arrival delay", async () => {
  const state = atRiskFleet(); state.incidents = [{ id: "breakdown", type: "breakdown", vehicleId: "V1", label: "Truck V1 stopped" }];
  const broken = await explanation(state);
  assert.equal(broken.attribution.kind, "vehicle_down"); assert.equal(broken.attribution.incidentDelayMin, null);
  assert.deepEqual(broken.attribution.incidents.map(i => i.id), ["breakdown"]);
  state.incidents = [{ id: "hub_down", type: "hub_down", hubId: "H", label: "Test hub offline" }]; state.deliveries[2].atHub = true;
  const hub = await explanation(state);
  assert.equal(hub.attribution.kind, "hub_down"); assert.equal(hub.attribution.incidentDelayMin, null);
  assert.deepEqual(hub.attribution.incidents.map(i => i.id), ["hub_down"]);
});

test("an unassigned parcel is explained as unassigned rather than on schedule", async () => {
  const state = atRiskFleet(); state.plan.V1 = ["D1", "D2"];
  const result = await explanation(state);
  assert.equal(result.attribution.kind, "unassigned");
  assert.match(result.why, /not assigned/i);
  assert.deepEqual(result.attribution.incidents, []);
});

test("future scheduled parcels remain explainable without appearing as affected or stranded", async () => {
  const original = fleet(), delivery = original.deliveries[0];
  const projected = projectFleet(original, {
    revision: 1, clock: { date: "2026-12-04", minute: 600, timeZone: "Asia/Kuala_Lumpur" },
    schedules: [{ deliveryId: delivery.id, date: "2026-12-05", originalDate: "2026-12-04",
      originalWindowStart: delivery.windowStart, originalPromiseEnd: delivery.promiseEnd, requestId: "customer-reschedule" }],
    custody: original.deliveries.map((d) => ({ deliveryId: d.id, holderType: d.atHub ? "hub" as const : "vehicle" as const, holderId: d.atHub ? d.hubId : d.vehicleId })),
    availability: [], tasks: [],
  });
  const result = await runTool("explain_delivery", { id: delivery.id }, context(projected)) as { status: string; eta: string; why: string };
  assert.equal(result.status, "scheduled");
  assert.match(result.eta, /2026-12-05/);
  assert.doesNotMatch(result.eta, /stranded/);
  const affected = await runTool("list_deliveries", { status: "affected" }, context(projected)) as { deliveries: { id: string }[] };
  assert.ok(affected.deliveries.every((d) => d.id !== delivery.id));
  const selected = await runTool("list_deliveries", { targets: [delivery.id, "D2"] }, context(projected)) as { deliveries: { id: string; status: string }[] };
  assert.deepEqual(selected.deliveries.map(d => d.id).sort(), [delivery.id, "D2"].sort());
  assert.equal(selected.deliveries.find(d => d.id === delivery.id)!.status, "scheduled");
  const selectedAffected = await runTool("list_deliveries", { targets: [delivery.id], status: "affected" }, context(projected)) as { matching: number };
  assert.equal(selectedAffected.matching, 0);
  const summary = await runTool("state_summary", {}, context(projected)) as { scheduledDeliveries: number; totalHubs: number; totalVehicles: number };
  assert.equal(summary.scheduledDeliveries, 1);
  assert.equal(summary.totalHubs, original.hubs.length);
  assert.equal(summary.totalVehicles, original.vehicles.length);
});
