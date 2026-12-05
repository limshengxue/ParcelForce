import assert from "node:assert/strict";
import { test } from "node:test";
import { compileIntent } from "../src/modules/agents/policyIntent";
import type { PolicyClause, PolicyEntities, PolicyInterpretation } from "../src/modules/agents/chatTypes";
import type { FleetState, PolicyRule } from "../src/shared/types";
import { effective, PRESETS, vehicleOf } from "../src/modules/routing/engine/model";
import { generateOptions } from "../src/modules/routing/engine/options";
import { allowedFor, describeRule, violationsOf } from "../src/modules/routing/engine/policy";
import { greedy } from "../src/modules/routing/engine/solver";
import { fleet } from "./support/demo-fixtures";

function fixture(): FleetState {
  const s = fleet();
  s.deliveries = s.deliveries.slice(0, 2);
  s.deliveries[0].priority = 3;
  s.vehicles[1].speedFactor = 2;
  s.plan = { V1: ["D1", "D2"], V2: [] };
  return s;
}
function catalog(s: FleetState): PolicyEntities {
  return { vehicles: s.vehicles, hubs: s.hubs, deliveries: s.deliveries };
}
function clause(kind: PolicyClause["kind"], values: Partial<Omit<PolicyClause, "kind">> = {}): PolicyClause {
  return {
    kind, source: "Dispatcher request", priority: null, deliveryIds: [], vehicleIds: [], term: null, value: null,
    unit: null, driverReference: null, releaseCondition: null, changeScope: null, conditions: [], ...values,
  };
}
function interpretation(...clauses: PolicyClause[]): PolicyInterpretation {
  return { clauses, clarifications: [], unresolved: [] };
}
function rulesFor(s: FleetState, ...clauses: PolicyClause[]): PolicyRule[] {
  const result = compileIntent(interpretation(...clauses), catalog(s));
  assert.equal(result.status, "ready", result.details.join("; "));
  assert.deepEqual(result.descriptions, result.rules.map(describeRule));
  return result.rules;
}
async function optionsFor(s: FleetState, rules: PolicyRule[] = []) {
  return generateOptions(s, s.deliveries.map((d) => d.id), PRESETS.balanced,
    async (problem) => ({ ...greedy(problem), solver: "fallback" }), rules);
}
const preserve = (values: Partial<Omit<PolicyClause, "kind">> = {}) => clause("preserve_assignment", {
  priority: 3, driverReference: "original", releaseCondition: "original_vehicle_down", ...values,
});

test("all scoring terms retain their exact engine meaning and priority boosts affect penalties only", async () => {
  const s = fixture();
  s.nowMin = 800;
  s.hubs[0].load = 0.9;
  s.deliveries.forEach((d) => { d.atHub = true; });
  s.deliveries[1].origVehicleId = "V2";
  const baseline = (await optionsFor(s)).options[0].score;
  for (const term of ["D", "C", "G", "R"] as const) {
    assert.ok(baseline[term] > 0, `${term} must have an observable cost`);
    const rules = rulesFor(s, clause("weight", { term, value: 3, unit: "multiplier" }));
    const actual = (await optionsFor(s, rules)).options[0].score;
    assert.equal(actual[term], baseline[term] * 3);
    for (const other of ["D", "C", "G", "R"] as const) if (other !== term) assert.equal(actual[other], baseline[other]);
  }
  s.deliveries = s.deliveries.slice(0, 1); s.plan = { V1: ["D1"], V2: [] };
  const unboosted = (await optionsFor(s)).options[0].score;
  const boosted = (await optionsFor(s, rulesFor(s, clause("priority_boost", { priority: 3, value: 2, unit: "multiplier" })))).options[0].score;
  assert.equal(boosted.D, unboosted.D * 2);
  assert.equal(boosted.C, unboosted.C);
  assert.equal(boosted.G, unboosted.G);
  assert.equal(boosted.R, unboosted.R);
});

test("original-driver preservation is a standing condition, not a current-driver lock or compiled status snapshot", async () => {
  const s = fixture();
  s.deliveries = s.deliveries.slice(0, 1);
  s.deliveries[0].vehicleId = "V2";
  s.plan = { V1: [], V2: ["D1"] };
  const rules = rulesFor(s, preserve());
  const working = (await optionsFor(s, rules)).options.find((o) => o.id === "reassign")!;
  assert.equal(vehicleOf(working.plan, "D1"), "V1");
  assert.deepEqual(working.violations, []);
  const moved = { ...working, plan: { V1: [], V2: ["D1"] } };
  assert.ok(violationsOf(moved, rules, s, effective(s)).some((message) => message.includes("policy forbids")));
  assert.deepEqual(allowedFor(rules, s.vehicles, s.deliveries, effective(s).vehicles), [[0]]);
  s.incidents = [{ id: "breakdown", type: "breakdown", label: "Original down", vehicleId: "V1" }];
  const down = (await optionsFor(s, rules)).options.find((o) => o.id === "reassign")!;
  assert.equal(vehicleOf(down.plan, "D1"), "V2");
  assert.deepEqual(down.violations, []);
  assert.deepEqual(allowedFor(rules, [s.vehicles[1]], s.deliveries, effective(s).vehicles), [null]);
  s.incidents = [];
  const recovered = (await optionsFor(s, rules)).options.find((o) => o.id === "reassign")!;
  assert.equal(vehicleOf(recovered.plan, "D1"), "V1");
});

test("an excluded healthy original never masquerades as a broken original in candidate construction", async () => {
  const s = fixture();
  s.deliveries = s.deliveries.slice(0, 1); s.plan = { V1: ["D1"], V2: [] };
  // Separate saved policies can conflict even though the compiler rejects a new conflicting request.
  const rules = [...rulesFor(s, preserve()), ...rulesFor(s, clause("exclude_vehicles", { vehicleIds: ["V1"] }))];
  assert.deepEqual(allowedFor(rules, [s.vehicles[1]], s.deliveries, effective(s).vehicles), [[]]);
  const healthy = (await optionsFor(s, rules)).options.find((o) => o.id === "reassign")!;
  assert.equal(vehicleOf(healthy.plan, "D1"), undefined);
  assert.ok(healthy.violations?.some((message) => message.includes("policy forbids")));
  s.incidents = [{ id: "breakdown", type: "breakdown", label: "Original down", vehicleId: "V1" }];
  const down = (await optionsFor(s, rules)).options.find((o) => o.id === "reassign")!;
  assert.equal(vehicleOf(down.plan, "D1"), "V2");
  assert.deepEqual(down.violations, []);
});

test("explicit delivery scopes preserve only the named deliveries", () => {
  const s = fixture();
  const rules = rulesFor(s, preserve({ priority: null, deliveryIds: ["D2"] }));
  assert.deepEqual(allowedFor(rules, s.vehicles, s.deliveries, effective(s).vehicles), [null, [0]]);
  const futureScope = rulesFor(s, preserve({ priority: 2 }));
  assert.deepEqual(allowedFor(futureScope, s.vehicles, s.deliveries, effective(s).vehicles), [null, null]);
});

test("vehicle exclusion and minimum speed constrain real generated assignments", async () => {
  const s = fixture();
  for (const c of [clause("exclude_vehicles", { vehicleIds: ["V1"] }), clause("minimum_speed", { priority: 3, value: 2, unit: "speed_factor" })]) {
    const candidate = (await optionsFor(s, rulesFor(s, c))).options.find((o) => o.id === "reassign")!;
    assert.equal(vehicleOf(candidate.plan, "D1"), "V2");
    assert.deepEqual(candidate.violations, []);
    if (c.kind === "exclude_vehicles") assert.deepEqual(candidate.plan.V1, []);
  }
});

test("maximum load caps assignment capacity instead of rounding the requested fraction", async () => {
  const s = fixture();
  s.deliveries.forEach((d) => { d.units = 4; });
  const baseline = (await optionsFor(s)).options.find((o) => o.id === "reassign")!;
  assert.equal(baseline.score.failed, 0);
  const rules = rulesFor(s, clause("maximum_load", { value: 0.333, unit: "fraction" }));
  const capped = (await optionsFor(s, rules)).options.find((o) => o.id === "reassign")!;
  assert.equal(capped.score.failed, 2);
  assert.equal(capped.score.peakDriver, 0);
  assert.deepEqual(capped.violations, []);
  assert.match(rules.map(describeRule).join(), /0\.333/);
});

test("hub redirect prohibition removes redirect candidates and rejects redirected finished plans", async () => {
  const s = fixture();
  s.hubs[0].load = 1;
  s.deliveries.forEach((d) => { d.atHub = true; });
  s.hubs.push({ ...s.hubs[0], id: "H2", name: "Backup", lng: 0.02, load: 0.1 });
  s.vehicles.push({ ...s.vehicles[1], id: "V3", hubId: "H2" }); s.plan.V3 = [];
  const open = await optionsFor(s);
  const redirect = open.options.find((o) => o.id === "hub");
  assert.ok(redirect, "An unconstrained redirect must be available in this small fixture");
  const rules = rulesFor(s, clause("no_hub_redirect"));
  const constrained = await optionsFor(s, rules);
  assert.equal(constrained.options.some((o) => o.id === "hub"), false);
  assert.ok(violationsOf(redirect, rules, s, effective(s)).includes("redirects parcels to another hub"));
});

test("changed-parcel limits count driver or hub changes once and block real options over the cap", async () => {
  const s = fixture();
  s.incidents = [{ id: "breakdown", type: "breakdown", label: "Down", vehicleId: "V1" }];
  const zero = rulesFor(s, clause("maximum_changes", { value: 0, unit: "parcels", changeScope: "driver_or_hub" }));
  const blocked = await optionsFor(s, zero);
  assert.equal(blocked.recommendedId, "none");
  assert.ok(blocked.options.find((o) => o.id === "reassign")!.violations?.some((message) => message.includes("2 changes exceed")));
  const two = rulesFor(s, clause("maximum_changes", { value: 2, unit: "parcels", changeScope: "driver_or_hub" }));
  const allowed = (await optionsFor(s, two)).options.find((o) => o.id === "reassign")!;
  assert.deepEqual(allowed.violations, []);
  assert.equal(allowed.changes.length, 2);
  const both = { ...allowed, deliveries: allowed.deliveries.map((d) => ({ ...d, hubId: "H2" })) };
  assert.deepEqual(violationsOf(both, two, s, effective(s)), []);
});

test("numeric bounds are exact, with no clamping, rounding, or implicit units", () => {
  const s = fixture();
  const cases: { kind: PolicyClause["kind"]; fields: Partial<PolicyClause>; valid: number[]; invalid: number[] }[] = [
    { kind: "weight", fields: { term: "D", unit: "multiplier" }, valid: [0.0001, 10], invalid: [0, -1, 10.0001] },
    { kind: "priority_boost", fields: { priority: 1, unit: "multiplier" }, valid: [1, 10], invalid: [0.999, 10.001] },
    { kind: "minimum_speed", fields: { priority: 2, unit: "speed_factor" }, valid: [1, 2], invalid: [0.999, 2.001] },
    { kind: "maximum_load", fields: { unit: "fraction" }, valid: [0.3, 0.333, 1], invalid: [0.2999, 1.0001] },
    { kind: "maximum_changes", fields: { unit: "parcels", changeScope: "driver_or_hub" }, valid: [0, 50], invalid: [-1, 50.001, 0.5] },
  ];
  for (const entry of cases) {
    for (const value of entry.valid) assert.equal(compileIntent(interpretation(clause(entry.kind, { ...entry.fields, value })), catalog(s)).status, "ready", `${entry.kind} ${value}`);
    for (const value of [...entry.invalid, NaN, Infinity]) {
      const rejected = compileIntent(interpretation(clause(entry.kind, { ...entry.fields, value })), catalog(s));
      assert.equal(rejected.status, "failed", `${entry.kind} ${value}`);
      assert.deepEqual(rejected.rules, []);
    }
  }
  for (const unit of [null, "fraction", "km/h", "percent"]) {
    const raw = interpretation(clause("minimum_speed", { priority: 3, value: 1.5, unit: unit as PolicyClause["unit"] }));
    assert.equal(compileIntent(raw, catalog(s)).status, "failed");
  }
});

test("strict structural validation fails closed for every missing field and malformed scalar or array", () => {
  const entities = catalog(fixture());
  const good = interpretation(preserve());
  for (const field of Object.keys(good.clauses[0])) {
    const bad = { ...good.clauses[0] } as Partial<PolicyClause>;
    delete bad[field as keyof PolicyClause];
    const result = compileIntent({ ...good, clauses: [bad] }, entities);
    assert.equal(result.status, "failed", field);
    assert.deepEqual(result.rules, []);
  }
  const malformed: unknown[] = [null, [], {}, { ...good, extra: true }, { ...good, clauses: {} }, { ...good, clarifications: [42] }, { ...good, unresolved: null },
    { ...good, clauses: [null] }, { ...good, clauses: [{ ...good.clauses[0], surprise: true }] },
    ...[{ priority: "3" }, { priority: 0 }, { source: " " }, { vehicleIds: [null] }, { deliveryIds: ["D1", "D1"] }, { value: "2" },
      { conditions: [""] }, { releaseCondition: "traffic" }, { driverReference: "invented" }, { kind: "new_rule" }].map((patch) => ({ ...good, clauses: [{ ...good.clauses[0], ...patch }] }))];
  malformed.push({ ...good, clarifications: new Array(1) }, { ...good, clauses: [good.clauses[0], { ...good.clauses[0], value: "2" }] });
  for (const raw of malformed) {
    const result = compileIntent(raw, entities);
    assert.equal(result.status, "failed"); assert.deepEqual(result.rules, []);
  }
});

test("unknown references and ambiguous driver names cannot become ready policies", () => {
  const s = fixture();
  for (const c of [preserve({ priority: null, deliveryIds: ["missing"] }), clause("exclude_vehicles", { vehicleIds: ["unknown"] })]) {
    const result = compileIntent(interpretation(c), catalog(s));
    assert.equal(result.status, "failed"); assert.deepEqual(result.rules, []);
  }
  s.vehicles.forEach((v) => { v.driver = "Alex"; });
  const ambiguous = compileIntent(interpretation(clause("exclude_vehicles", { vehicleIds: ["Alex"] })), catalog(s));
  assert.equal(ambiguous.status, "needs_clarification");
  assert.match(ambiguous.question!, /V1.*V2/);
  assert.deepEqual(ambiguous.rules, []);
  s.vehicles[1].id = "V1";
  assert.equal(compileIntent(interpretation(preserve()), catalog(s)).status, "failed");
});

test("clarifications ask one specific question at a time without activating any clause", () => {
  const entities = catalog(fixture());
  const first = compileIntent(interpretation(preserve({ driverReference: "unspecified", releaseCondition: "unspecified" })), entities);
  assert.equal(first.status, "needs_clarification"); assert.match(first.question!, /original driver.*currently assigned/);
  assert.deepEqual(first.rules, []);
  const second = compileIntent(interpretation(preserve({ releaseCondition: "unspecified" })), entities);
  assert.equal(second.status, "needs_clarification"); assert.match(second.question!, /original vehicle is down/);
  assert.deepEqual(second.rules, []);
  const explicit = compileIntent({ ...interpretation(preserve()), clarifications: ["Which priority?", "Which exception?"] }, entities);
  assert.equal(explicit.question, "Which priority?"); assert.deepEqual(explicit.rules, []);
  assert.equal(compileIntent(interpretation(preserve()), entities).status, "ready");
});

test("unsupported meanings, irrelevant restrictions, unresolved or mixed clauses never yield partial ready rules", () => {
  const entities = catalog(fixture());
  const good = clause("weight", { term: "D", value: 2, unit: "multiplier" });
  const unsupported = [preserve({ driverReference: "current" }), preserve({ releaseCondition: "none" }),
    preserve({ conditions: ["unless the driver is late"] }), preserve({ deliveryIds: ["D1"] }),
    clause("maximum_changes", { value: 2, unit: "parcels", changeScope: "driver_only" }),
    clause("maximum_changes", { value: 2, unit: "parcels", changeScope: "hub_only" }),
    clause("unresolved", { source: "Keep cool parcels refrigerated" }),
    clause("weight", { term: "D", value: 2, unit: "multiplier", priority: 3 }),
    clause("priority_boost", { priority: 3, value: 2, unit: "multiplier", vehicleIds: ["V1"] }),
    preserve({ value: 2 }), clause("exclude_vehicles", { vehicleIds: ["V1"], priority: 3 }),
    clause("minimum_speed", { priority: 3, value: 1.5, unit: "speed_factor", deliveryIds: ["D1"] }),
    clause("maximum_changes", { value: 2, unit: "parcels", changeScope: "driver_or_hub", priority: 3 }),
    clause("no_hub_redirect", { deliveryIds: ["D1"] }), clause("maximum_load", { value: 0.5, unit: "fraction", vehicleIds: ["V1"] })];
  for (const c of unsupported) {
    for (const intent of [interpretation(c), interpretation(good, c)]) {
      const result = compileIntent(intent, entities);
      assert.equal(result.status, "unsupported", JSON.stringify(c));
      assert.deepEqual(result.rules, []); assert.deepEqual(result.descriptions, []);
    }
  }
  assert.equal(compileIntent(interpretation(), entities).status, "failed");
  const unresolved = compileIntent({ ...interpretation(good), unresolved: ["Only if rain is forecast"] }, entities);
  assert.equal(unresolved.status, "unsupported"); assert.deepEqual(unresolved.rules, []);
});

test("concrete overlapping preservation conflicts are explained, not silently weakened", () => {
  const s = fixture();
  for (const other of [clause("exclude_vehicles", { vehicleIds: ["V1"] }), clause("minimum_speed", { priority: 3, value: 2, unit: "speed_factor" })]) {
    const result = compileIntent(interpretation(preserve(), other), catalog(s));
    assert.equal(result.status, "unsupported"); assert.match(result.details.join(), /conflict while the original vehicle is working/);
    assert.deepEqual(result.rules, []);
  }
});

test("incomplete supported clauses cannot turn into empty or defaulted rules", () => {
  const entities = catalog(fixture());
  for (const c of [
    clause("weight", { value: 2, unit: "multiplier" }),
    clause("priority_boost", { value: 2, unit: "multiplier" }),
    preserve({ priority: null }),
    clause("exclude_vehicles"),
    clause("minimum_speed", { priority: 3, unit: "speed_factor" }),
    clause("maximum_load", { unit: "fraction" }),
    clause("maximum_changes", { unit: "parcels", changeScope: "driver_or_hub" }),
  ]) {
    const result = compileIntent(interpretation(c), entities);
    assert.equal(result.status, "failed");
    assert.deepEqual(result.rules, []);
  }
});
