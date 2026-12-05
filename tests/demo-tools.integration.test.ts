import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import type { Client } from "pg";
import { connectTestDatabase, prepareTestDatabase, resetTestFleet, startFixtureGateway, testEnvironment } from "./support/demo-stack";
import type { FixtureGateway } from "./support/demo-stack";
import * as api from "../src/app/api/demo-tools/route";
import { POST as saveSolution } from "../src/app/api/solutions/route";
import { POST as previewSolution } from "../src/app/api/options/route";
import { randomUUID } from "node:crypto";
import { atRiskFleet, fleet, incident } from "./support/demo-fixtures";
import { fleetVersion, type DemoResponse } from "../src/shared/tomtom";
import { candidateImpacts, previewImpact } from "../src/modules/incidents/impact";
import { planRefresh } from "../src/modules/incidents/refresh";
import { derive, PRESETS } from "../src/modules/routing/engine/model";
import { haversineKm } from "../src/shared/geo";

let client: Client;
let gateway: FixtureGateway;

before(async () => {
  Object.assign(process.env, testEnvironment);
  client = await connectTestDatabase();
  await prepareTestDatabase(client);
  gateway = await startFixtureGateway();
});
beforeEach(async () => { await resetTestFleet(client, atRiskFleet()); gateway.setMode("normal"); });
after(async () => {
  if (gateway) { const closed = Promise.withResolvers<void>(); gateway.server.close(() => closed.resolve()); await closed.promise; }
  if (client) await client.end();
});

async function call(body?: unknown): Promise<{ status: number; body: DemoResponse & { error?: string } }> {
  const response = body === undefined ? await api.GET() : await api.POST(new Request("http://localhost/api/demo-tools", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
}
async function scanNow() {
  const result = await call({ action: "scan" });
  assert.equal(result.status, 200, result.body.error);
  assert.ok(result.body.scan);
  return result.body as Required<Pick<DemoResponse, "fleet" | "scan">>;
}
async function inject(sourceIds: string[]) {
  const scanned = await scanNow();
  const result = await call({ action: "inject", scanToken: scanned.scan.token, sourceIds, expectedVersion: fleetVersion(scanned.fleet) });
  assert.equal(result.status, 200, result.body.error);
  assert.equal(result.body.persisted, true);
  return result.body;
}

test("scan parses real HTTP responses but writes nothing and does not fabricate fleet damage", async () => {
  const scanned = await scanNow();
  assert.equal(scanned.scan.status, "complete");
  assert.equal((await client.query("select count(*) from incident_log")).rows[0].count, "0");
  const ids = scanned.scan.incidents.map((i) => i.sourceId);
  for (const excluded of ["closure", "missing", "negative", "bad-number", "infinite", "future", "indefinite"]) assert.ok(!ids.includes(excluded));
  assert.ok(ids.includes("fraction"));
  assert.equal(scanned.scan.incidents.find((i) => i.sourceId === "fraction")!.zone!.delayMin, 0.125);
  for (const id of ["third-party-breakdown", "flood"]) {
    const report = scanned.scan.incidents.find((i) => i.sourceId === id)!;
    assert.ok(report); assert.equal(report.vehicleId, undefined); assert.equal(report.hubId, undefined); assert.equal(report.capacityFactor, undefined);
    assert.ok(report.zone!.radiusKm >= 1);
  }
  const line = scanned.scan.incidents.find((i) => i.sourceId === "line")!;
  assert.equal(line.sourceData!.geometry.type, "LineString");
  if (line.sourceData!.geometry.type === "LineString") for (const [lng, lat] of line.sourceData!.geometry.coordinates)
    assert.ok(haversineKm({ lat, lng }, line.zone!) <= line.zone!.radiusKm - 1 + 1e-7);
  const candidates = candidateImpacts(scanned.fleet, scanned.scan);
  assert.ok(candidates.some((c) => c.incident.sourceId === "jam-first"));
  assert.ok(!candidates.some((c) => c.incident.sourceId === "no-impact"));
  for (const visible of ["minor", "just-below", "flood", "third-party-breakdown"])
    assert.ok(candidates.some((c) => c.incident.sourceId === visible));
  for (const hidden of ["fraction", "line"])
    assert.ok(!candidates.some((c) => c.incident.sourceId === hidden));
  assert.ok(scanned.scan.areas.every((a) => a.status === "success"));
  assert.ok(!JSON.stringify(scanned).includes(testEnvironment.TOMTOMAPI_KEY));
  assert.ok(!JSON.stringify(scanned).includes(testEnvironment.SUPABASE_SECRET_KEY));
});

test("same-origin loopback aliases are accepted but cross-origin browser submissions are rejected", async () => {
  const submit = (origin: string) => api.POST(new Request("http://localhost:3307/api/demo-tools", {
    method: "POST", headers: { host: "127.0.0.1:3307", origin, "content-type": "application/json" }, body: JSON.stringify({ action: "scan" }),
  }));
  const sameOrigin = await submit("http://127.0.0.1:3307");
  assert.equal(sameOrigin.status, 200);
  assert.ok((await sameOrigin.json()).scan);
  const crossOrigin = await submit("https://unrelated.example");
  assert.equal(crossOrigin.status, 403);
  assert.equal((await client.query("select count(*) from incident_log")).rows[0].count, "0");
});

test("injection rejects on-time reports and mixed non-impactful selections, but accepts short late impacts", async () => {
  await resetTestFleet(client, fleet());
  const healthy = await scanNow();
  assert.deepEqual(candidateImpacts(healthy.fleet, healthy.scan), []);
  for (const sourceIds of [["minor"], ["jam-first"], ["jam-first", "overlap"]]) {
    const result = await call({ action: "inject", scanToken: healthy.scan.token, sourceIds, expectedVersion: fleetVersion(healthy.fleet) });
    assert.equal(result.status, 409);
    assert.match(result.body.error!, /delayed or critical/);
    assert.equal((await client.query("select count(*) from incident_log")).rows[0].count, "0");
  }
  await resetTestFleet(client, atRiskFleet());
  const scanned = await scanNow();
  const mixed = await call({ action: "inject", scanToken: scanned.scan.token, sourceIds: ["no-impact", "jam-first"], expectedVersion: fleetVersion(scanned.fleet) });
  assert.equal(mixed.status, 409);
  assert.equal((await client.query("select count(*) from incident_log")).rows[0].count, "0");
  const short = await call({ action: "inject", scanToken: scanned.scan.token, sourceIds: ["minor"], expectedVersion: fleetVersion(scanned.fleet) });
  assert.equal(short.status, 200, short.body.error);
  assert.equal(short.body.fleet.incidents[0].zone!.delayMin, 5);
  assert.ok(Object.values(derive(short.body.fleet).del).every((status) => status === "delayed"));
});

test("injection accepts less than ten minutes of worsening impact on already-late deliveries", async () => {
  await inject(["jam-first"]);
  const scanned = await scanNow(), before = derive(scanned.fleet);
  assert.ok(candidateImpacts(scanned.fleet, scanned.scan).some((candidate) => candidate.incident.sourceId === "overlap"));
  const result = await call({ action: "inject", scanToken: scanned.scan.token, sourceIds: ["overlap"], expectedVersion: fleetVersion(scanned.fleet) });
  assert.equal(result.status, 200, result.body.error);
  const after = derive(result.body.fleet);
  for (const delivery of scanned.fleet.deliveries) {
    assert.equal(before.del[delivery.id], "delayed");
    assert.ok(after.score.perDelivery[delivery.id].late > before.score.perDelivery[delivery.id].late);
  }
  assert.equal((await client.query("select count(*) from incident_log where status='active'")).rows[0].count, "2");
});

test("several same-category incidents persist with distinct identity and exact effects after reload", async () => {
  const scanned = await scanNow(), selected = scanned.scan.incidents.filter((report) => ["jam-first", "jam-later"].includes(report.sourceId!));
  const preview = previewImpact(scanned.fleet, [...scanned.fleet.incidents, ...selected]);
  const injected = await call({ action: "inject", scanToken: scanned.scan.token, sourceIds: selected.map((report) => report.sourceId!), expectedVersion: fleetVersion(scanned.fleet) });
  assert.equal(injected.status, 200, injected.body.error);
  const result = injected.body;
  assert.equal(result.fleet.incidents.length, 2);
  assert.equal(new Set(result.fleet.incidents.map((i) => i.id)).size, 2);
  const reloaded = await call();
  assert.equal(reloaded.status, 200);
  assert.deepEqual(reloaded.body.fleet.incidents, result.fleet.incidents);
  assert.deepEqual(derive(reloaded.body.fleet).score.perDelivery, derive(result.fleet).score.perDelivery);
  assert.ok(reloaded.body.fleet.incidents.every((i) => i.logId && i.sourceData?.geometry && i.sourceId));
  const affected = Object.entries(derive(reloaded.body.fleet).del).filter(([, status]) => status !== "ok").map(([id]) => id).sort();
  assert.deepEqual(affected, preview.deliveries.map((delivery) => delivery.deliveryId).sort());
  assert.deepEqual(affected, ["D1", "D2", "D3", "D4"]);
  assert.deepEqual((await client.query("select distinct delivery_id from delivery_issues order by delivery_id")).rows.map((row) => row.delivery_id), affected);
});

test("duplicate concurrent confirmation has one active source and stale previews are rejected", async () => {
  const scanned = await scanNow();
  const body = { action: "inject", scanToken: scanned.scan.token, sourceIds: ["jam-first"], expectedVersion: fleetVersion(scanned.fleet) };
  const responses = await Promise.all([call(body), call(body)]);
  assert.ok(responses.some((r) => r.status === 200));
  assert.equal((await client.query("select count(*) from incident_log where status='active' and params->>'sourceId'='jam-first'")).rows[0].count, "1");
  const stale = await call({ ...body, sourceIds: ["jam-later"] });
  assert.equal(stale.status, 409);
  assert.equal((await client.query("select count(*) from incident_log where status='active'")).rows[0].count, "1");
});

test("tampered snapshots and unscanned source IDs cannot inject arbitrary incidents", async () => {
  const scanned = await scanNow();
  const badToken = await call({ action: "inject", scanToken: `${scanned.scan.token}tampered`, sourceIds: ["jam-first"], expectedVersion: fleetVersion(scanned.fleet) });
  assert.ok(badToken.status >= 400);
  const unknown = await call({ action: "inject", scanToken: scanned.scan.token, sourceIds: ["not-in-scan"], expectedVersion: fleetVersion(scanned.fleet) });
  assert.ok(unknown.status >= 400);
  assert.equal((await client.query("select count(*) from incident_log")).rows[0].count, "0");
});

test("clearing selected and all TomTom incidents preserves manual incidents, history and plans", async () => {
  const base = atRiskFleet();
  base.incidents = [{ id: "traffic", type: "traffic", label: "Manual retained", logId: "00000000-0000-4000-8000-000000000001" }];
  await resetTestFleet(client, base);
  const injected = await inject(["jam-first", "jam-later"]);
  const selected = injected.fleet.incidents.find((i) => i.sourceId === "jam-first")!;
  const planBefore = (await client.query("select plan from route_plans order by created_at desc limit 1")).rows[0].plan;
  const cleared = await call({ action: "clear", ids: [selected.id] });
  assert.equal(cleared.status, 200, cleared.body.error);
  assert.equal(cleared.body.fleet.incidents.filter((i) => i.source === "tomtom").length, 1);
  await call({ action: "clear", ids: [base.incidents[0].id] });
  assert.equal((await client.query("select status from incident_log where id=$1", [base.incidents[0].logId])).rows[0].status, "active");
  const all = await call({ action: "clear", all: true });
  assert.equal(all.status, 200);
  assert.deepEqual(all.body.fleet.incidents.map((i) => i.label), ["Manual retained"]);
  assert.equal((await client.query("select count(*) from incident_log where status='cleared'")).rows[0].count, "2");
  assert.deepEqual((await client.query("select plan from route_plans order by created_at desc limit 1")).rows[0].plan, planBefore);
  await inject(["jam-first"]);
  assert.equal((await client.query("select count(*) from incident_log where params->>'sourceId'='jam-first'")).rows[0].count, "2");
});

test("refresh requires confirmation and uses raw covered reports for updates and removals", async () => {
  await inject(["jam-first", "jam-later"]);
  gateway.setMode("changed");
  const scanned = await scanNow();
  const before = (await call()).body.fleet;
  assert.equal(before.incidents.find((i) => i.sourceId === "jam-first")!.zone!.delayMin, 10);
  const plan = planRefresh(before, scanned.scan);
  assert.equal(plan.updates.length, 1); assert.equal(plan.removals.length, 1);
  const refreshed = await call({ action: "refresh", scanToken: scanned.scan.token, expectedVersion: fleetVersion(scanned.fleet) });
  assert.equal(refreshed.status, 200, refreshed.body.error);
  assert.equal(refreshed.body.fleet.incidents.length, 1);
  assert.equal(refreshed.body.fleet.incidents[0].zone!.delayMin, 20);
  assert.equal((await client.query("select count(*) from incident_log where status='cleared'")).rows[0].count, "1");
});

test("partial provider failure permits good-area results but never removes failed-area incidents", async () => {
  const base = atRiskFleet(); base.vehicles[1].lng = 5; base.deliveries[3].lng = 5.02;
  base.incidents = [{ ...incident("east", 8, 5), logId: "00000000-0000-4000-8000-000000000002" }];
  await resetTestFleet(client, base); gateway.setMode("partial");
  const scanned = await scanNow();
  assert.equal(scanned.scan.status, "partial");
  assert.ok(scanned.scan.areas.some((a) => a.status === "failed"));
  assert.ok(candidateImpacts(scanned.fleet, scanned.scan).some((c) => c.incident.sourceId === "jam-first"));
  assert.equal(planRefresh(scanned.fleet, scanned.scan).removals.length, 0);
  const refreshed = await call({ action: "refresh", scanToken: scanned.scan.token, expectedVersion: fleetVersion(scanned.fleet) });
  assert.equal(refreshed.status, 200, refreshed.body.error);
  assert.ok(refreshed.body.fleet.incidents.some((i) => i.sourceId === "east"));
});

test("empty, upstream error, rate limit and no planned work do not mutate the fleet", async () => {
  for (const mode of ["empty", "error", "rate-limit"] as const) {
    gateway.setMode(mode);
    const result = await call({ action: "scan" });
    if (mode === "empty") { assert.equal(result.status, 200); assert.equal(result.body.scan!.incidents.length, 0); }
    else assert.ok(result.status >= 400 || result.body.scan?.status === "error");
    assert.equal((await client.query("select count(*) from incident_log")).rows[0].count, "0");
  }
  const base = fleet(); base.plan = { V1: [], V2: [] }; await resetTestFleet(client, base);
  const idle = await scanNow();
  assert.equal(idle.scan.areas.length, 0); assert.equal(idle.scan.incidents.length, 0);
});

test("failed issue persistence rolls back the incident rather than showing partial success", async () => {
  const base = atRiskFleet(); base.deliveries[0].promiseEnd = 608; await resetTestFleet(client, base);
  await client.query("create function fail_test_issue() returns trigger language plpgsql as $$ begin raise exception 'Controlled issue failure'; end $$; create trigger fail_test_issue before insert on delivery_issues for each row execute function fail_test_issue();");
  try {
    const scanned = await scanNow();
    const result = await call({ action: "inject", scanToken: scanned.scan.token, sourceIds: ["jam-first"], expectedVersion: fleetVersion(scanned.fleet) });
    assert.ok(result.status >= 400);
    assert.equal((await client.query("select count(*) from incident_log")).rows[0].count, "0");
    assert.equal((await client.query("select count(*) from delivery_issues")).rows[0].count, "0");
  } finally { await client.query("drop trigger fail_test_issue on delivery_issues; drop function fail_test_issue();"); }
});

test("normal Resolve persists a plan and solution links and retains the existing incident resolution lifecycle", async () => {
  const initial = atRiskFleet(); initial.vehicles[1].lng = 0.01;
  await resetTestFleet(client, initial);
  const injected = await inject(["jam-first"]), targets = ["D1", "D2", "D3"];
  const previewResponse = await previewSolution(new Request("http://localhost/api/options", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ targets, weights: PRESETS.balanced, rules: [], requestIds: [], preset: "balanced" }) }));
  const preview = await previewResponse.json();
  assert.equal(previewResponse.status, 200, preview.error);
  assert.ok(injected.fleet.incidents.length);
  const response = await saveSolution(new Request("http://localhost/api/solutions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ approvalToken: preview.approvalToken, optionId: "reassign", operationId: randomUUID() }) }));
  const result = await response.json();
  assert.equal(response.status, 200, result.error); assert.equal(result.persisted, true);
  assert.equal(derive(result.fleet).score.onTime, preview.options.find((o: { id: string }) => o.id === "reassign").score.onTime, "Persisted collection tasks must retain the reviewed arrival outcomes");
  assert.equal((await client.query("select count(*) from solutions")).rows[0].count, "1");
  assert.equal((await client.query("select count(*) from solution_incidents")).rows[0].count, "1");
  assert.deepEqual((await client.query("select plan from route_plans order by created_at desc limit 1")).rows[0].plan, result.fleet.plan);
  const openIssues = Number((await client.query("select count(*) from delivery_issues where status='open'")).rows[0].count);
  assert.equal((await client.query("select status from incident_log")).rows[0].status, openIssues ? "active" : "resolved");
  assert.equal((await call()).body.fleet.incidents.length, openIssues ? 1 : 0);
});
