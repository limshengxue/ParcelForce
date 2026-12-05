import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { spawn, type ChildProcess } from "node:child_process";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { connectTestDatabase, prepareTestDatabase, resetTestFleet, startFixtureGateway, testEnvironment, testOptimizerPort } from "./support/demo-stack";
import type { FixtureGateway } from "./support/demo-stack";
import { agentFixtureUrl, startAgentFixture, type AgentFixture } from "./support/agent-fixture";
import { atRiskFleet, incident } from "./support/demo-fixtures";
import { POST as compileSpecial } from "../src/app/api/agents/policy/route";
import { GET as policies, PATCH as updatePolicy, DELETE as deletePolicy } from "../src/app/api/policies/route";
import { getDemoTools } from "../src/modules/incidents/server";
import { derive } from "../src/modules/routing/engine/model";
import type { ChatAction, ChatEvent, ChatResult, ChatRunInput } from "../src/modules/agents/chatTypes";
import { loadConversation } from "../src/modules/agents/historyServer";
import { ChatError } from "../src/modules/agents/chatValidation";
import { POST as recoverResponse } from "../src/app/api/agents/history/recover/route";
import { partsText, type EntityReference, type MessagePart } from "../src/modules/agents/mentions";

async function selectedRef(kind: EntityReference["kind"], id: string): Promise<EntityReference> {
  const { GET } = await import("../src/app/api/agents/mentions/route");
  const response = await GET(new Request(`http://localhost/api/agents/mentions?kind=${kind}&q=${encodeURIComponent(id)}`));
  assert.equal(response.status, 200);
  const page = await response.json();
  const item = page.items.find((item: { ref: EntityReference }) => item.ref.kind === kind && item.ref.id === id);
  assert.ok(item, `No selectable ${kind} ${id}`);
  return item.ref;
}
function tagged(run: ChatRunInput, parts: MessagePart[]): ChatRunInput {
  run.messages[run.messages.length - 1] = { ...run.messages[run.messages.length - 1], content: partsText(parts), parts };
  return run;
}
const providerCount = () => fixture.requests.filter(row => row.stage === "plan" || row.stage === "narrate").length;

let client: Client, gateway: FixtureGateway, fixture: AgentFixture, python: ChildProcess;
let chat: (request: Request) => Promise<Response>, action: (request: Request) => Promise<Response>;
const env = { ...testEnvironment, LLM_API_KEY: "test-provider-key", AGENT_SERVICE_SECRET: "test-agent-secret", LLM_BASE_URL: `${agentFixtureUrl}/v1`, LLM_MODEL: "test-structured", LLM_TIMEOUT_MS: "2000" };
let serviceLogs = "";
before(async () => {
  Object.assign(process.env, env);
  // Exercise the module-loading boundary after test configuration is installed: the solver captures its endpoint on import.
  ({ POST: chat } = await import("../src/app/api/agents/chat/route"));
  ({ POST: action } = await import("../src/app/api/agents/actions/route"));
  client = await connectTestDatabase(); await prepareTestDatabase(client);
  gateway = await startFixtureGateway(); fixture = await startAgentFixture();
  python = spawn(join(resolve("services/optimizer/.venv"), process.platform === "win32" ? "Scripts/python.exe" : "bin/python"), ["-B", "-m", "uvicorn", "main:app", "--app-dir", resolve("services/optimizer"), "--host", "127.0.0.1", "--port", String(testOptimizerPort)], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  python.stdout?.on("data", chunk => { serviceLogs = (serviceLogs + String(chunk)).slice(-8000); });
  python.stderr?.on("data", chunk => { serviceLogs = (serviceLogs + String(chunk)).slice(-8000); });
  for (let attempt = 0; attempt < 3000; attempt++) {
    if (python.exitCode !== null) throw new Error(`Isolated agent service exited: ${serviceLogs}`);
    try { if ((await fetch(`${env.OPTIMIZER_URL}/health`)).ok) return; } catch { /* Startup only; no application request is retried. */ }
    await delay(50);
  }
  throw new Error(`Isolated agent service did not start: ${serviceLogs}`);
});
beforeEach(async () => {
  const fleet = atRiskFleet(); fleet.deliveries.forEach(d => { d.priority = 3; });
  await resetTestFleet(client, fleet); fixture.setMode("policy");
});
after(async () => {
  fixture?.releasePending();
  if (python && python.exitCode === null) { const exited = Promise.withResolvers<void>(); python.once("exit", () => exited.resolve()); python.kill(); await exited.promise; }
  if (fixture) await fixture.close();
  if (gateway) { const closed = Promise.withResolvers<void>(); gateway.server.close(() => closed.resolve()); await closed.promise; }
  if (client) await client.end();
});
const request = (url: string, body: unknown) => new Request(`http://localhost${url}`, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost" }, body: JSON.stringify(body) });
async function input(content = "Keep priority-3 parcels with their original driver unless the original vehicle is down.", threadId: string = randomUUID()): Promise<ChatRunInput> {
  const fleet = (await getDemoTools()).fleet, list = await (await policies()).json();
  let expectedRevision = 0;
  try { expectedRevision = (await loadConversation(threadId)).thread.revision; } catch (error) { if (!(error instanceof ChatError && error.status === 404)) throw error; }
  return { threadId, runId: randomUUID(), participantId: "test-participant", expectedRevision, messages: [{ id: randomUUID(), role: "user", content }], state: { fleet, policies: list.policies, oneOff: [] }, tools: [], context: [], forwardedProps: { version: 1 } };
}
async function readEvents(response: Response): Promise<ChatEvent[]> {
  assert.equal(response.status, 200, await (!response.ok ? response.clone().text() : Promise.resolve("")));
  return (await response.text()).split(/\r?\n\r?\n/).filter(s => s.startsWith("data: ")).map(s => JSON.parse(s.slice(6)) as ChatEvent);
}
function result(events: ChatEvent[]): ChatResult {
  const found = events.filter((e): e is Extract<ChatEvent, { type: "CUSTOM"; name: "tower.result" }> => e.type === "CUSTOM" && e.name === "tower.result").at(-1);
  assert.ok(found, "The chat must provide a result visible to its consumer."); return found.value;
}
async function submitAction(card: ChatAction, run: ChatRunInput, checkOnly = false) {
  const response = await action(request("/api/agents/actions", { token: card.token, threadId: run.threadId, state: run.state, checkOnly }));
  return { response, body: await response.json() };
}

test("real progress arrives before the provider responds; interpretation alone saves nothing", async () => {
  const release = fixture.deferNextResponse();
  const response = await chat(request("/api/agents/chat", await input()));
  const reader = response.body!.getReader(), decoder = new TextDecoder();
  let progress = "";
  while (!progress.includes("Interpreting your request")) {
    const next = await reader.read(); assert.equal(next.done, false);
    progress += decoder.decode(next.value, { stream: true });
  }
  assert.match(progress, /RUN_STARTED/); assert.match(progress, /Interpreting your request/);
  assert.doesNotMatch(progress, /tower\.result/);
  release();
  let rest = ""; for (;;) { const next = await reader.read(); if (next.done) break; rest += new TextDecoder().decode(next.value); }
  const events = (progress + rest).split("\n\n").filter(Boolean).map(s => JSON.parse(s.slice(6)) as ChatEvent);
  const compiled = result(events);
  assert.equal(compiled.status, "ready"); assert.equal(compiled.actions[0].kind, "activate_policy");
  assert.deepEqual(compiled.policy?.rules, [{ type: "forbid_move", priority: 3 }]);
  assert.equal((await client.query("select count(*) from policies")).rows[0].count, "0");
  assert.ok(events.some(e => e.type === "RUN_FINISHED"));
});

test("policy confirmation is explicit, current, persistent, and idempotent", async () => {
  const run = await input(), preview = result(await readEvents(await chat(request("/api/agents/chat", run))));
  assert.equal((await submitAction(preview.actions[0], run, true)).body.valid, true);
  const activated = await submitAction(preview.actions[0], run);
  assert.equal(activated.response.status, 200); assert.equal(activated.body.persisted, true);
  assert.match(activated.body.policy.text, /priority-3/);
  assert.equal((await submitAction(preview.actions[0], run)).body.persisted, true);
  assert.equal((await client.query("select count(*) from policies")).rows[0].count, "1");
  const id = activated.body.policy.id;
  const patch = await updatePolicy(new Request("http://localhost/api/policies", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id, active: false }) }));
  assert.equal((await patch.json()).persisted, true);
  assert.equal((await (await policies()).json()).policies[0].active, false);
  const deleted = await deletePolicy(new Request("http://localhost/api/policies", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id }) }));
  assert.equal((await deleted.json()).persisted, true); assert.deepEqual((await (await policies()).json()).policies, []);
});

test("new requests, changed fleet state, altered tokens, and another thread cannot approve an old preview", async () => {
  const run = await input(), preview = result(await readEvents(await chat(request("/api/agents/chat", run)))), card = preview.actions[0];
  const forged = await submitAction({ ...card, token: card.token.slice(0, -3) + "abc" }, run);
  assert.equal(forged.response.status, 403);
  assert.equal((await submitAction(card, { ...run, threadId: randomUUID() })).response.status, 403);
  await client.query("update hubs set load = 0.4 where id = 'H'");
  assert.equal((await submitAction(card, run)).response.status, 409);
  const current = await input("Create a policy", run.threadId), second = result(await readEvents(await chat(request("/api/agents/chat", current))));
  assert.equal((await submitAction(card, run)).response.status, 409);
  assert.equal(second.status, "ready");
  assert.equal((await client.query("select count(*) from policies")).rows[0].count, "0");
});

test("clarification retains the original request and cannot activate until resolved", async () => {
  fixture.setMode("clarify");
  const first = await input("Keep premium parcels with their driver"), question = result(await readEvents(await chat(request("/api/agents/chat", first))));
  assert.equal(question.status, "needs_clarification"); assert.equal(question.actions.length, 0); assert.ok(question.clarification?.question);
  const follow = await input("Original driver; allow reassignment if that vehicle is down", first.threadId);
  follow.state.clarification = { ...question.clarification!, answers: ["Original driver; allow reassignment if that vehicle is down"] };
  fixture.setMode("policy");
  const ready = result(await readEvents(await chat(request("/api/agents/chat", follow))));
  assert.equal(ready.status, "ready");
  assert.equal((await client.query("select count(*) from policies")).rows[0].count, "0");
});

test("unsupported and invalid native outputs fail closed, without partial policies", async () => {
  for (const mode of ["unsupported", "malformed", "refusal", "native-unsupported"] as const) {
    fixture.setMode(mode);
    const events = await readEvents(await chat(request("/api/agents/chat", await input()))), output = result(events);
    assert.ok(["unsupported", "failed"].includes(output.status), `${mode}: ${output.status}`);
    assert.equal(output.actions.length, 0); assert.equal(output.policy?.rules.length ?? 0, 0);
  }
  assert.equal((await client.query("select count(*) from policies")).rows[0].count, "0");
});

test("fleet tools return verified overview, list and explanation without changing operational data", async () => {
  const initial = (await getDemoTools()).fleet;
  for (const mode of ["overview", "list", "explain"] as const) {
    fixture.setMode(mode);
    const output = result(await readEvents(await chat(request("/api/agents/chat", await input("Inspect the fleet")))));
    assert.equal(output.status, "complete", JSON.stringify(output.details)); assert.equal(output.results.length, 1);
    const data = output.results[0].result as Record<string, unknown>;
    if (mode === "overview") {
      assert.equal(data.deliveries, initial.deliveries.length); assert.equal(data.systemJ, Math.round(derive(initial).score.total));
      assert.equal(data.scope, "shared"); assert.deepEqual(data.activePolicies, []); assert.deepEqual(data.oneOffConstraints, []);
    }
    if (mode === "list") assert.ok(Array.isArray(data.deliveries));
    if (mode === "explain") {
      assert.equal(data.id, "D1");
      const attribution = data.attribution as { kind: string; incidents: unknown[]; incidentDelayMin: number };
      assert.equal(attribution.kind, "on_schedule"); assert.deepEqual(attribution.incidents, []); assert.equal(attribution.incidentDelayMin, 0);
    }
  }
  assert.deepEqual((await getDemoTools()).fleet, initial);
  assert.equal((await client.query("select count(*) from incident_log")).rows[0].count, "0");
});

test("what-if stays read-only until confirmed, then simulation is persistent and idempotent", async () => {
  fixture.setMode("what-if");
  const run = await input("What if truck V1 breaks down?"), output = result(await readEvents(await chat(request("/api/agents/chat", run))));
  assert.equal(output.status, "complete", JSON.stringify(output.details));
  assert.equal((await client.query("select count(*) from incident_log")).rows[0].count, "0");
  const card = output.actions.find(a => a.kind === "simulate_incident"); assert.ok(card);
  const confirmed = await submitAction(card, run);
  assert.equal(confirmed.response.status, 200, JSON.stringify(confirmed.body)); assert.equal(confirmed.body.persisted, true);
  assert.equal(confirmed.body.fleet.incidents[0].vehicleId, "V1");
  assert.equal((await submitAction(card, run)).body.persisted, true);
  assert.equal((await client.query("select count(*) from incident_log")).rows[0].count, "1");
  fixture.setMode("overview");
  const followUp = result(await readEvents(await chat(request("/api/agents/chat", await input("Which incidents are active now?", run.threadId)))));
  const shared = followUp.results[0].result as { scope: string; vehiclesDown: string[]; incidents: { id: string; lifecycle: string; source: string; label: string }[] };
  assert.equal(shared.scope, "shared"); assert.ok(shared.vehiclesDown.includes("V1"));
  assert.deepEqual(shared.incidents.map(i => ({ id: i.id, lifecycle: i.lifecycle, source: i.source, label: i.label })), [{ id: confirmed.body.fleet.incidents[0].logId, lifecycle: "active", source: "simulation", label: "Truck V1 broke down" }]);
});

test("resolve handoff preserves targets and constraints without applying a route plan", async () => {
  fixture.setMode("resolve");
  const affectedFleet = atRiskFleet(); affectedFleet.incidents = [incident("resolve-delay", 12)];
  await resetTestFleet(client, affectedFleet);
  const run = await input("Resolve all affected"), output = result(await readEvents(await chat(request("/api/agents/chat", run))));
  const resolved = output.results[0].result as { options?: { solver?: string }[] };
  assert.ok(resolved.options?.some(option => option.solver === "ortools"), "The workflow must exercise the real configured optimizer, not silently use the greedy fallback.");
  const card = output.actions.find(a => a.kind === "open_resolve"); assert.ok(card, JSON.stringify(output));
  const checked = await submitAction(card, run);
  assert.equal(checked.response.status, 200); assert.deepEqual(checked.body.targets, []); assert.deepEqual(checked.body.rules, []);
  assert.equal((await client.query("select count(*) from solutions")).rows[0].count, "0");
});

test("narration failure retains verified result cards and reports an unsuccessful run", async () => {
  fixture.setMode("narration-error");
  const events = await readEvents(await chat(request("/api/agents/chat", await input("Inspect the fleet")))), output = result(events);
  assert.equal(output.status, "failed"); assert.equal(output.results.length, 1); assert.equal(output.results[0].error, undefined);
  assert.match(output.answer, /summary failed/); assert.ok(events.some(e => e.type === "RUN_ERROR"));
  assert.ok(!events.some(e => e.type === "RUN_FINISHED"));
});

test("unsupported narration numbers fail the checked-summary step and expose bounded numeric diagnostics", async () => {
  fixture.setMode("narration-ungrounded");
  const events = await readEvents(await chat(request("/api/agents/chat", await input("Inspect the fleet")))), output = result(events);
  assert.equal(output.status, "failed"); assert.equal(output.results[0].error, undefined);
  assert.match(output.details.join(" "), /987654321987654321987654321/);
  assert.doesNotMatch(output.details.join(" "), /There are/);
  assert.ok(events.some(e => e.type === "STEP_STARTED" && e.stepName === "Preparing checked summary"));
  assert.ok(!events.some(e => e.type === "STEP_FINISHED" && e.stepName === "Preparing checked summary"));
  assert.ok(events.some(e => e.type === "RUN_ERROR")); assert.ok(!events.some(e => e.type === "RUN_FINISHED"));
});

test("Resolve special requests use the same strict intent compiler", async () => {
  const run = await input();
  const response = await compileSpecial(request("/api/agents/policy", { text: run.messages[0].content, state: run.state })), output = await response.json();
  assert.equal(response.status, 200); assert.equal(output.status, "ready");
  assert.deepEqual(output.rules, [{ type: "forbid_move", priority: 3 }]);
  fixture.setMode("unsupported");
  const rejected = await (await compileSpecial(request("/api/agents/policy", { text: "Avoid flooded roads", state: run.state }))).json();
  assert.equal(rejected.status, "unsupported"); assert.deepEqual(rejected.rules, []);
});

test("cross-origin submissions and untrusted browser tools are rejected before model execution", async () => {
  const run = await input();
  const crossOrigin = await chat(new Request("http://localhost/api/agents/chat", { method: "POST", headers: { "content-type": "application/json", origin: "https://unrelated.example" }, body: JSON.stringify(run) }));
  assert.equal(crossOrigin.status, 403);
  const injected = await chat(request("/api/agents/chat", { ...run, tools: [{ name: "activate_policy" }] }));
  assert.equal(injected.status, 400);
});

test("only the server role can execute the atomic chat approval transaction", async () => {
  const signature = "public.confirm_chat_action(uuid,jsonb,jsonb,jsonb,jsonb,uuid[])";
  const { rows } = await client.query("select has_function_privilege('anon', $1, 'EXECUTE') as anon, has_function_privilege('authenticated', $1, 'EXECUTE') as authenticated, has_function_privilege('service_role', $1, 'EXECUTE') as service", [signature]);
  assert.equal(rows[0].anon, false);
  assert.equal(rows[0].authenticated, false);
  assert.equal(rows[0].service, true);
});

test("a failed incident transaction cannot clear an existing incident or leave a partial insertion", async () => {
  const state = atRiskFleet();
  state.incidents = [{ id: "traffic", type: "traffic", label: "Existing manual traffic", zone: { kind: "traffic", lat: 0, lng: 0, radiusKm: 1, factor: 2 } }];
  await resetTestFleet(client, state);
  const snapshot = (await client.query("select public.demo_tools_snapshot() as fleet, (select coalesce(jsonb_agg(to_jsonb(p) order by p.id), '[]'::jsonb) from public.policies p) as policies")).rows[0];
  const oldId = snapshot.fleet.incidents[0].id, actionId = randomUUID();
  const invalid = { category: "traffic", label: "New simulation", params: {}, issues: [{ delivery_id: "UNKNOWN", issue_type: "late", severity: "critical", cause: "traffic_slowdown", late_min: 12 }] };
  await assert.rejects(client.query("select public.confirm_chat_action($1::uuid,$2::jsonb,$3::jsonb,null,$4::jsonb,$5::uuid[])", [actionId, JSON.stringify(snapshot.fleet), JSON.stringify(snapshot.policies), JSON.stringify(invalid), [oldId]]), { code: "23503" });
  assert.equal((await client.query("select status from incident_log where id=$1", [oldId])).rows[0].status, "active");
  assert.equal((await client.query("select count(*) from incident_log where id=$1", [actionId])).rows[0].count, "0");
});

test("a message-save failure does not start a provider request", async () => {
  const run = await input("Do not lose this unsaved instruction"), before = fixture.requests.filter(r => r.stage === "plan").length;
  gateway.setDatabaseAvailable(false);
  try {
    const response = await chat(request("/api/agents/chat", run));
    assert.equal(response.status, 503);
    assert.equal(fixture.requests.filter(r => r.stage === "plan").length, before);
  } finally { gateway.setDatabaseAvailable(true); }
  await assert.rejects(loadConversation(run.threadId), (error: unknown) => error instanceof ChatError && error.status === 404);
});

test("a generated unsaved response can be recovered without replaying the model or approval tokens", async () => {
  const run = await input(), release = fixture.deferNextResponse();
  const response = await chat(request("/api/agents/chat", run));
  const reader = response.body!.getReader(), decoder = new TextDecoder();
  let text = "";
  while (!text.includes("Interpreting your request")) { const part = await reader.read(); assert.equal(part.done, false); text += decoder.decode(part.value, { stream: true }); }
  gateway.setDatabaseAvailable(false); release();
  try {
    for (;;) { const part = await reader.read(); if (part.done) break; text += decoder.decode(part.value, { stream: true }); }
  } finally { reader.releaseLock(); gateway.setDatabaseAvailable(true); }
  const events = text.split(/\r?\n\r?\n/).filter(s => s.startsWith("data: ")).map(s => JSON.parse(s.slice(6)) as ChatEvent);
  const recovery = events.find((event): event is Extract<ChatEvent, { type: "CUSTOM"; name: "history.unsaved" }> => event.type === "CUSTOM" && event.name === "history.unsaved");
  assert.ok(recovery, text);
  assert.ok(events.some(event => event.type === "RUN_ERROR" && event.code === "SAVE_FAILED"));
  assert.ok(!events.some(event => event.type === "CUSTOM" && event.name === "tower.result" && event.value.actions.length));
  const calls = fixture.requests.filter(r => r.stage === "plan").length;
  const saved = await recoverResponse(request("/api/agents/history/recover", recovery.value));
  assert.equal(saved.status, 200, await (!saved.ok ? saved.clone().text() : Promise.resolve("")));
  const page = await saved.json();
  assert.equal(page.thread.completedReplies, 1);
  assert.equal(page.messages.at(-1).result.status, "ready");
  assert.doesNotMatch(JSON.stringify(page), /\"token\"/);
  assert.equal((await recoverResponse(request("/api/agents/history/recover", recovery.value))).status, 200);
  assert.equal((await loadConversation(run.threadId)).thread.completedReplies, 1);
  assert.equal(fixture.requests.filter(r => r.stage === "plan").length, calls);
});

test("two overlapping participant requests fork only the second and replay neither request", async () => {
  const seed = await input("Completed discussion before either concurrent question");
  await readEvents(await chat(request("/api/agents/chat", seed)));
  const first = await input("First participant overlapping instruction", seed.threadId);
  const second = { ...await input("Second participant independent instruction", seed.threadId), participantId: "second-participant" };
  const release = fixture.deferNextResponse();
  const originalResponse = await chat(request("/api/agents/chat", first));
  const copiedResponse = await chat(request("/api/agents/chat", second));
  release();
  const originalEvents = await readEvents(originalResponse), copiedEvents = await readEvents(copiedResponse);
  const admitted = copiedEvents.find(event => event.type === "CUSTOM" && event.name === "history.admitted");
  assert.ok(admitted?.type === "CUSTOM" && admitted.name === "history.admitted");
  assert.equal(admitted.value.forked, true);
  assert.notEqual(admitted.value.thread.id, seed.threadId);
  assert.equal(admitted.value.thread.parentId, seed.threadId);
  assert.ok(admitted.value.messages!.some(m => m.content === seed.messages[0].content));
  assert.ok(!admitted.value.messages!.some(m => m.content === first.messages[0].content));
  assert.ok(originalEvents.some(event => event.type === "RUN_FINISHED" && event.threadId === seed.threadId));
  assert.equal((await loadConversation(admitted.value.thread.id)).thread.completedReplies, 1);
  const calls = fixture.requests.filter(r => r.stage === "plan").length;
  const replay = await readEvents(await chat(request("/api/agents/chat", second)));
  const duplicate = replay.find(event => event.type === "CUSTOM" && event.name === "history.admitted");
  assert.ok(duplicate?.type === "CUSTOM" && duplicate.name === "history.admitted" && duplicate.value.duplicate);
  assert.equal(duplicate.value.thread.id, admitted.value.thread.id);
  assert.equal(fixture.requests.filter(r => r.stage === "plan").length, calls);
});

test("ten mixed tags resolve authoritative data, deduplicate overview context and retain all archived chip occurrences", async () => {
  const run = await input();
  const d = run.state.fleet.deliveries[0], v = run.state.fleet.vehicles[0], h = run.state.fleet.hubs[0];
  const [delivery, driver, hub] = await Promise.all([selectedRef("delivery", d.id), selectedRef("driver", v.id), selectedRef("hub", h.id)]);
  const parts: MessagePart[] = [driver, hub, ...Array.from({ length: 8 }, () => ({ ...delivery, label: "Old selection label" }))].map(ref => ({ type: "mention", ref }));
  tagged(run, parts);
  d.priority = 1; // The browser snapshot is deliberately stale; the isolated database still has priority 3.
  const events = await readEvents(await chat(request("/api/agents/chat", run))), output = result(events);
  assert.equal(output.status, "complete");
  assert.equal(output.actions.length, 0);
  const overview = output.results.find(row => row.tool === "entity_summary")?.result as { scope: string; entities: { ref: EntityReference; record: Record<string, unknown> }[] };
  assert.equal(overview.scope, "selected");
  assert.equal(overview.entities.length, 3);
  const verified = overview.entities.find(row => row.ref.kind === "delivery")!;
  assert.equal(verified.record.priority, 3);
  assert.equal(verified.ref.label, delivery.label);
  const saved = await loadConversation(run.threadId);
  const user = saved.messages.find(row => row.role === "user")!;
  assert.equal(user.parts?.filter(part => part.type === "mention").length, 10);
  assert.equal(user.content, partsText(user.parts!));
  assert.equal((await client.query("select count(*)::int as n from policies")).rows[0].n, 0);
  assert.equal((await client.query("select count(*)::int as n from solutions")).rows[0].n, 0);
});

test("multibyte reference context above 24 KB is rejected before admission even below the character limit", async () => {
  const run = await input(), before = providerCount();
  const hubs = Array.from({ length: 10 }, (_, index) => ({ id: `H-MENTION-BYTES-${index}`, name: "界".repeat(190) + index }));
  const deliveries = hubs.flatMap(hub => Array.from({ length: 20 }, (_, index) => ({
    id: `${hub.id}-${index}`.padEnd(70, "x"), hub: hub.id,
  })));
  await client.query(`insert into hubs(id,name,type,lat,lng,load,capacity_parcels)
    select id,name,'hub',0,0,0.5,20 from jsonb_to_recordset($1::jsonb) as h(id text,name text)`, [JSON.stringify(hubs)]);
  await client.query(`insert into deliveries(id,label,lat,lng,window_start,promise_end,hub_id,at_hub)
    select id,id,0,0,600,900,hub,true from jsonb_to_recordset($1::jsonb) as d(id text,hub text)`, [JSON.stringify(deliveries)]);
  const parts: MessagePart[] = hubs.map(hub => ({ type: "mention", ref: { kind: "hub", id: hub.id, label: hub.name } }));
  const expectedContext = JSON.stringify(hubs.map(hub => ({
    ref: { kind: "hub", id: hub.id, label: hub.name },
    record: { id: hub.id, name: hub.name, type: "hub", capacity: 20, load: 0.5, down: false },
    relatedDeliveryIds: deliveries.filter(delivery => delivery.hub === hub.id).map(delivery => delivery.id).sort(),
    relatedDeliveryCount: 20,
  })));
  assert.ok(expectedContext.length < 24_000 && Buffer.byteLength(expectedContext, "utf8") > 24_000, "The fixture must exercise bytes, not merely an oversized character count.");
  tagged(run, parts);
  const response = await chat(request("/api/agents/chat", run));
  assert.equal(response.status, 400, await response.clone().text());
  assert.match((await response.json()).error, /entity context is too large/);
  assert.equal(providerCount(), before);
  assert.equal((await client.query("select count(*)::int as n from chat_history_threads where id=$1", [run.threadId])).rows[0].n, 0);
});

test("tagged questions reach the reference-aware planner without granting mutation permission", async () => {
  fixture.setMode("entities");
  const run = await input(), ref = await selectedRef("hub", run.state.fleet.hubs[0].id);
  tagged(run, [{ type: "text", text: "Describe the current load at " }, { type: "mention", ref }]);
  const output = result(await readEvents(await chat(request("/api/agents/chat", run))));
  assert.equal(output.status, "complete");
  assert.deepEqual(output.actions, []);
  const overview = output.results.find(row => row.tool === "entity_summary")?.result as { entities: { ref: EntityReference }[] };
  assert.equal(overview.entities[0].ref.id, ref.id);
  assert.equal((await client.query("select count(*)::int as n from policies")).rows[0].n, 0);
});

test("a changed driver assignment blocks before admission and provider work", async () => {
  const run = await input(), ref = await selectedRef("driver", run.state.fleet.vehicles[0].id);
  tagged(run, [{ type: "mention", ref }]);
  await client.query("update vehicles set driver='Replacement driver' where id=$1", [ref.id]);
  const before = providerCount(), response = await chat(request("/api/agents/chat", run)), body = await response.json();
  assert.equal(response.status, 422);
  assert.equal(body.mentionIssues[0].kind, "driver");
  assert.equal(body.mentionIssues[0].id, ref.id);
  assert.equal(providerCount(), before);
  assert.equal((await client.query("select count(*)::int as n from chat_history_threads where id=$1", [run.threadId])).rows[0].n, 0);
});

test("a resolved incident and deleted delivery are rejected without saved turns or model calls", async () => {
  const state = atRiskFleet(); state.incidents = [incident("mention-incident", 12)];
  await resetTestFleet(client, state);
  const incidentRun = await input(), active = incidentRun.state.fleet.incidents[0];
  const ref = await selectedRef("incident", active.logId!);
  tagged(incidentRun, [{ type: "mention", ref }]);
  await client.query("update incident_log set status='resolved' where id=$1", [ref.id]);
  const before = providerCount(), resolved = await chat(request("/api/agents/chat", incidentRun));
  assert.equal(resolved.status, 422);
  assert.equal((await resolved.json()).mentionIssues[0].id, ref.id);
  const deliveryRun = await input(), delivery = await selectedRef("delivery", deliveryRun.state.fleet.deliveries[0].id);
  tagged(deliveryRun, [{ type: "mention", ref: delivery }]);
  await client.query("delete from deliveries where id=$1", [delivery.id]);
  const deleted = await chat(request("/api/agents/chat", deliveryRun));
  assert.equal(deleted.status, 422);
  assert.equal((await deleted.json()).mentionIssues[0].id, delivery.id);
  assert.equal(providerCount(), before);
  assert.equal((await client.query("select count(*)::int as n from chat_history_threads")).rows[0].n, 0);
});

test("an eleventh tag, malformed reference and mismatched text cannot create a conversation", async () => {
  const ref = await selectedRef("delivery", (await input()).state.fleet.deliveries[0].id);
  const before = providerCount();
  for (const parts of [
    Array.from({ length: 11 }, () => ({ type: "mention", ref })),
    [{ type: "mention", ref: { ...ref, kind: "parcel" } }],
    [{ type: "mention", ref: { ...ref, token: "not-a-reference-field" } }],
  ]) {
    const run = await input();
    const body = { ...run, messages: [{ ...run.messages[0], content: parts.map(() => `@delivery:${ref.id} (${ref.label})`).join(""), parts }] };
    assert.equal((await chat(request("/api/agents/chat", body))).status, 400);
  }
  const mismatch = tagged(await input(), [{ type: "mention", ref }]);
  mismatch.messages[0].content = "Different instruction";
  assert.equal((await chat(request("/api/agents/chat", mismatch))).status, 400);
  assert.equal(providerCount(), before);
  assert.equal((await client.query("select count(*)::int as n from chat_history_threads")).rows[0].n, 0);
});

test("a saved tagged submission replays after its driver changes and cannot accept altered reference metadata", async () => {
  const run = await input(), ref = await selectedRef("driver", run.state.fleet.vehicles[0].id);
  tagged(run, [{ type: "mention", ref }]);
  const first = result(await readEvents(await chat(request("/api/agents/chat", run))));
  assert.equal(first.status, "complete");
  await client.query("update vehicles set driver='New assignment' where id=$1", [ref.id]);
  const before = providerCount(), replay = await readEvents(await chat(request("/api/agents/chat", run)));
  const admission = replay.find(row => row.type === "CUSTOM" && row.name === "history.admitted");
  assert.ok(admission && admission.type === "CUSTOM" && admission.name === "history.admitted" && admission.value.duplicate);
  assert.equal(providerCount(), before);
  const saved = await loadConversation(run.threadId);
  assert.equal(saved.messages.filter(row => row.role === "user").length, 1);
  assert.equal(saved.messages[0].parts?.[0].type === "mention" && saved.messages[0].parts[0].ref.assignment, ref.assignment);
  const changed = structuredClone(run);
  if (changed.messages[0].parts?.[0].type === "mention") changed.messages[0].parts[0].ref.assignment = "New assignment";
  assert.equal((await chat(request("/api/agents/chat", changed))).status, 409);
  assert.equal(providerCount(), before);
});

test("clarification retains original reference identity and revalidates it before accepting an answer", async () => {
  fixture.setMode("clarify");
  const run = await input(), ref = await selectedRef("driver", run.state.fleet.vehicles[0].id);
  tagged(run, [{ type: "text", text: "Keep priority-3 parcels with " }, { type: "mention", ref }, { type: "text", text: " unless that driver is down." }]);
  const output = result(await readEvents(await chat(request("/api/agents/chat", run))));
  assert.equal(output.status, "needs_clarification");
  assert.deepEqual(output.clarification?.requestParts, (await loadConversation(run.threadId)).messages[0].parts);
  const answer = await input("Their original driver", run.threadId);
  answer.state.clarification = output.clarification;
  await client.query("update vehicles set driver='Different person' where id=$1", [ref.id]);
  const before = providerCount(), response = await chat(request("/api/agents/chat", answer));
  assert.equal(response.status, 422);
  assert.equal((await response.json()).mentionIssues[0].id, ref.id);
  assert.equal(providerCount(), before);
  assert.equal((await loadConversation(run.threadId)).messages.length, 2);
});
