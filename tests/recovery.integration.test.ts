import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import type { Client } from "pg";
import * as recovery from "../src/app/api/recovery/route";
import { POST as previewRoute } from "../src/app/api/options/route";
import { POST as approveRoute } from "../src/app/api/solutions/route";
import { connectTestDatabase, prepareTestDatabase, resetTestFleet, startFixtureGateway, testEnvironment, type FixtureGateway } from "./support/demo-stack";
import { fleet } from "./support/demo-fixtures";
import { PRESETS } from "../src/modules/routing/engine/model";
import { fmtTime } from "../src/shared/geo";
import type { Participant, RecoveryAction, RecoveryPage, RecoveryPreview, RecoveryApproval, RequestIntent } from "../src/modules/recovery/types";
import { mockDeliveries, mockHubs, mockPlan, mockVehicles } from "../src/lib/mock/seed";
import { seedReferenceData } from "../src/lib/supabase/db";

let db: Client, gateway: FixtureGateway, modelServer: Server;
let upstream: unknown = null;
let interpretationGate: Promise<void> | undefined, onInterpretation: (() => void) | undefined;
const interpretedContexts: { originalText: string; simulationAt: { date: string; minute: number }; clarificationReplies: string[] }[] = [];
// Scripted upstream HTTP results exercise validation/outages deterministically. These tests do not claim live-model language acceptance.
before(async () => {
  Object.assign(process.env, testEnvironment);
  db = await connectTestDatabase(); await prepareTestDatabase(db); gateway = await startFixtureGateway();
  modelServer = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    if (!input.messages?.[0]?.content?.startsWith("Interpret logistics") || upstream === null) { res.writeHead(503); res.end(JSON.stringify({ error: { message: "controlled upstream unavailable" } })); return; }
    interpretedContexts.push(JSON.parse(input.messages[1].content));
    onInterpretation?.(); if (interpretationGate) await interpretationGate;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ model: "controlled-validation-fixture", choices: [{ message: { content: typeof upstream === "string" ? upstream : JSON.stringify(upstream) } }] }));
  });
  const listening = Promise.withResolvers<void>(); modelServer.listen(0, "127.0.0.1", listening.resolve); await listening.promise;
  const address = modelServer.address(); assert.ok(address && typeof address !== "string");
  process.env.LLM_BASE_URL = `http://127.0.0.1:${address.port}`; process.env.LLM_API_KEY = "isolated-model-validation-fixture";
});
beforeEach(async () => { await resetTestFleet(db, fleet()); gateway.setMode("normal"); gateway.setDatabaseAvailable(true); upstream = null; interpretedContexts.length = 0; interpretationGate = undefined; onInterpretation = undefined; });
after(async () => {
  if (modelServer) { const closed = Promise.withResolvers<void>(); modelServer.close(() => closed.resolve()); await closed.promise; }
  if (gateway) { const closed = Promise.withResolvers<void>(); gateway.server.close(() => closed.resolve()); await closed.promise; }
  if (db) await db.end();
});
function request(path: string, body: unknown, origin?: string) { return new Request(`http://localhost${path}`, { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body) }); }
async function page(participant?: Participant, before?: string) {
  const params = new URLSearchParams(participant ? { role: participant.role, id: participant.id } : {}); if (before) params.set("before", before);
  const response = await recovery.GET(new Request(`http://localhost/api/recovery?${params}`)); const body = await response.json(); assert.equal(response.status, 200, body.error); return body as RecoveryPage;
}
async function action(input: RecoveryAction) { const response = await recovery.POST(request("/api/recovery", input)); return { status: response.status, body: await response.json() as RecoveryPage & { error?: string } }; }
async function send(participant: Participant, text: string, result: unknown, requestId?: string) {
  upstream = result; const sent = await action({ action: "message", operationId: randomUUID(), participant, text, ...(requestId ? { requestId } : {}) }); assert.equal(sent.status, 200, sent.body.error); return sent.body;
}
async function ready(participant: Participant, intent: RequestIntent, text = "Participant recovery request", language = "en") {
  const sent = await send(participant, text, { status: "ready", language, english: "Requested supported recovery", intent });
  const found = sent.snapshot.requests.find(r => r.participant.id === participant.id && r.status === "ready"); assert.ok(found); return found;
}
async function preview(requestIds: string[] = [], targets: string[] = []) {
  const response = await previewRoute(request("/api/options", { targets, requestIds, weights: PRESETS.balanced, rules: [], preset: "balanced" })); const body = await response.json(); assert.equal(response.status, 200, body.error); return body as RecoveryPreview;
}
interface ApprovalResult { status: number; body: RecoveryApproval & { error?: string }; operationId: string }
async function approve(proposal: RecoveryPreview, operationId = randomUUID(), optionId?: string): Promise<ApprovalResult> {
  const response = await approveRoute(request("/api/solutions", { approvalToken: proposal.approvalToken, optionId: optionId ?? proposal.recommendedId, operationId }));
  return { status: response.status, body: await response.json() as RecoveryApproval & { error?: string }, operationId };
}
async function future(days = 2) { const p = await page(); const d = new Date(`${p.snapshot.state.clock.date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); }
async function counts() { return (await db.query("select (select count(*) from solutions)::int solutions,(select count(*) from recovery_outbox)::int outbox,(select count(*) from recovery_messages where kind in ('notice','instruction'))::int commitments")).rows[0]; }

test("unavailable/invalid interpretation preserves original and manual review; duplicate submission saves once", async () => {
  const participant: Participant = { role: "customer", id: "D1" }, operationId = randomUUID();
  const initial = await page(); const input: RecoveryAction = { action: "message", operationId, participant, text: "请改星期五，我明天不在" };
  const [first, repeated] = await Promise.all([action(input), action(input)]); assert.equal(first.status, 200); assert.equal(repeated.status, 200);
  assert.equal(first.body.snapshot.requests[0].originalText, input.text); assert.equal(first.body.snapshot.requests[0].status, "manual_review"); assert.match(first.body.snapshot.requests[0].error!, /unavailable or invalid/);
  assert.equal((await db.query("select count(*) from recovery_messages where kind='message'")).rows[0].count, "1");
  assert.deepEqual((await page()).snapshot.fleet.plan, initial.snapshot.fleet.plan); assert.equal((await counts()).commitments, 0);
  const invalid = await send({ role: "driver", id: "V1" }, "Cancel somebody else's parcel", { status: "ready", language: "en", english: "Wrong role", intent: { type: "reschedule", date: await future() } });
  assert.equal(invalid.snapshot.requests.find(r => r.participant.id === "V1")?.status, "manual_review");
  const malformed = await send({ role: "customer", id: "D2" }, "Move my date please", "not a JSON object");
  assert.equal(malformed.snapshot.requests.find(r => r.participant.id === "D2")?.status, "manual_review");
  const unsupported = await send({ role: "customer", id: "D3" }, "Cancel and change my address", { status: "manual_review", language: "en", english: "Unsupported cancellation and address change" });
  assert.equal(unsupported.snapshot.requests.find(r => r.participant.id === "D3")?.intent, undefined);
  assert.equal((await action({ action: "message", operationId: randomUUID(), participant: { role: "customer", id: "unknown" }, text: "hello" })).status, 404);
});

test("dispatcher can resolve interrupted interpretation and a late model result cannot overwrite that outcome", async () => {
  const participant: Participant = { role: "customer", id: "D1" };
  const initial = await send(participant, "Please move my delivery date", { status: "clarification", language: "en", english: "Missing date", missing: "date" });
  const requestId = initial.snapshot.requests[0].id;
  const reached = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  interpretationGate = release.promise; onInterpretation = reached.resolve;
  upstream = { status: "ready", language: "en", english: "Concrete future date", intent: { type: "reschedule", date: await future() } };
  const pending = action({ action: "message", operationId: randomUUID(), participant, text: "Two days later", requestId });
  await reached.promise;
  try {
    const saved = (await page()).snapshot.requests[0]; assert.equal(saved.status, "interpreting");
    const rejected = await action({ action: "reject", operationId: randomUUID(), requestId: saved.id, version: saved.version, text: "Manual decision while interpretation is unavailable" }); assert.equal(rejected.status, 200);
  } finally { release.resolve(); }
  const finished = await pending; assert.equal(finished.status, 200); const outcome = finished.body.snapshot.requests[0]; assert.equal(outcome.status, "rejected"); assert.equal(outcome.intent, undefined); assert.equal((await counts()).solutions, 0);
});

test("clarification continues one request anchored to original simulation timestamp across midnight", async () => {
  const participant: Participant = { role: "driver", id: "V1" };
  const first = await send(participant, "stuck in jam", { status: "clarification", language: "en", english: "Traffic delay without duration", missing: "duration" });
  const original = first.snapshot.requests[0]; assert.equal(original.status, "clarification"); assert.equal(original.intent, undefined);
  assert.equal(first.messages.filter(m => m.kind === "clarification").length, 1); assert.match(first.messages.find(m => m.kind === "receipt")!.text, /No delivery or route change/);
  const clock = await action({ action: "clock", operationId: randomUUID(), date: await future(1), minute: 5, revision: first.snapshot.state.revision }); assert.equal(clock.status, 200);
  const continued = await send(participant, "one hour from my first message", { status: "ready", language: "en", english: "One-hour delay from the original report", intent: { type: "delay", until: { date: original.simulationAt.date, minute: original.simulationAt.minute + 60 } } }, original.id);
  const current = continued.snapshot.requests.find(r => r.id === original.id)!; assert.equal(current.status, "ready"); assert.equal(current.originalText, "stuck in jam"); assert.deepEqual(current.simulationAt, original.simulationAt); assert.equal(continued.snapshot.requests.length, 1);
  assert.deepEqual(interpretedContexts.at(-1)!.simulationAt, original.simulationAt); assert.ok(interpretedContexts.at(-1)!.clarificationReplies.includes("one hour from my first message"));
});

test("validated EN/MS/ZH/mixed upstream meanings preserve originals and localized non-commitment receipts", async () => {
  const date = await future();
  for (const [id, text, language, receiptText] of [["D1", "Please deliver in two days", "en", "No delivery"], ["D2", "Saya tidak ada, hantar lusa", "ms", "Tiada perubahan"], ["D3", "后天可以收货", "zh", "尚未批准"], ["D4", "Saya busy 明天, two days later boleh", "ms", "Tiada perubahan"]]) {
    const result = await send({ role: "customer", id }, text, { status: "ready", language, english: "Delivery requested on the concrete date", intent: { type: "reschedule", date } });
    const current = result.snapshot.requests.find(r => r.participant.id === id)!; assert.equal(current.originalText, text); assert.deepEqual(current.intent, { type: "reschedule", date });
    assert.ok(result.messages.some(m => m.kind === "receipt" && m.text.includes(receiptText)));
  }
  assert.equal((await counts()).commitments, 0);
});

test("future booking saves exact date, preserves promise/custody, and requires eligible return before future dispatch", async () => {
  const date = await future(), originalPromise = (await db.query("select promise_end from deliveries where id='D1'")).rows[0].promise_end;
  const req = await ready({ role: "customer", id: "D1" }, { type: "reschedule", date });
  const proposal = await preview([req.id]); assert.equal((await counts()).commitments, 0); assert.equal((await counts()).solutions, 0);
  const approved = await approve(proposal); assert.equal(approved.status, 200, approved.body.error);
  const state = approved.body.snapshot.state, task = state.tasks.find(t => t.kind === "return" && t.deliveryIds.includes("D1"))!; assert.ok(task);
  assert.deepEqual(state.custody.find(c => c.deliveryId === "D1"), { deliveryId: "D1", holderType: "vehicle", holderId: "V1" });
  assert.equal(Object.values(approved.body.fleet.plan).flat().includes("D1"), false);
  assert.equal((await db.query("select promise_end from deliveries where id='D1'")).rows[0].promise_end, originalPromise);
  assert.equal(state.schedules.find(schedule => schedule.deliveryId === "D1")?.date, date);
  const customer = await page({ role: "customer", id: "D1" });
  const notice = customer.messages.find(message => message.kind === "notice" && message.requestId === req.id);
  assert.ok(notice?.text.includes(date));
  assert.equal((await action({ action: "confirm_task", operationId: randomUUID(), participant: { role: "driver", id: "V2" }, taskId: task.id })).status, 409);
  const moved = await action({ action: "clock", operationId: randomUUID(), date, minute: 600, revision: state.revision }); assert.equal(moved.status, 200);
  assert.equal(Object.values(moved.body.snapshot.fleet.plan).flat().includes("D1"), false);
  const operationId = randomUUID(), confirm: RecoveryAction = { action: "confirm_task", operationId, participant: { role: "driver", id: "V1" }, taskId: task.id };
  const returned = await action(confirm); assert.equal(returned.status, 200); assert.equal((await action(confirm)).status, 200);
  assert.deepEqual(returned.body.snapshot.state.custody.find(c => c.deliveryId === "D1"), { deliveryId: "D1", holderType: "hub", holderId: "H" });
  assert.equal((await action({ ...confirm, operationId: randomUUID() })).status, 409);
  const planned = await approve(await preview([], ["D1"])); assert.equal(planned.status, 200, planned.body.error);
  assert.ok(Object.values(planned.body.fleet.plan).flat().includes("D1"));
});

test("combined exact batch leaves unselected requests pending; duplicate and competing approvals have one durable outcome", async () => {
  const date = await future();
  const customer = await ready({ role: "customer", id: "D1" }, { type: "reschedule", date });
  const driver = await ready({ role: "driver", id: "V1" }, { type: "breakdown", until: { date: (await page()).snapshot.state.clock.date, minute: 1320 } });
  const unselected = await ready({ role: "customer", id: "D4" }, { type: "reschedule", date });
  const proposal = await preview([customer.id, driver.id]), operationId = randomUUID();
  const results = await Promise.all([approve(proposal, operationId), approve(proposal, operationId)]); results.forEach(r => assert.equal(r.status, 200, r.body.error));
  const unavailableReturn = results[0].body.snapshot.state.tasks.find(t => t.kind === "return" && t.vehicleId === "V1"); assert.ok(unavailableReturn);
  const beforePhysicalAttempt = results[0].body.snapshot.state.clock;
  assert.equal((await action({ action: "confirm_task", operationId: randomUUID(), participant: { role: "driver", id: "V1" }, taskId: unavailableReturn.id })).status, 409);
  assert.deepEqual((await page()).snapshot.state.clock, beforePhysicalAttempt);
  assert.equal((await counts()).solutions, 1);
  const rows = (await db.query("select id,status from recovery_requests")).rows;
  assert.equal(rows.find(r => r.id === customer.id).status, "approved"); assert.equal(rows.find(r => r.id === driver.id).status, "approved"); assert.equal(rows.find(r => r.id === unselected.id).status, "ready");
  assert.equal((await approve(proposal)).status, 409);
  const beforeRetry = await counts(), retry = await approve(proposal, operationId); assert.equal(retry.body.alreadyCompleted, true); assert.deepEqual(await counts(), beforeRetry);
});

test("atomic outbox-write failure rolls back plan, schedules, requests, tasks, solution audit and commitments", async () => {
  const req = await ready({ role: "customer", id: "D1" }, { type: "reschedule", date: await future() }), proposal = await preview([req.id]);
  const before = (await page()).snapshot;
  await db.query("create function public.fail_recovery_write() returns trigger language plpgsql as $$ begin raise exception 'controlled outbox persistence failure'; end $$; create trigger fail_recovery_write before insert on recovery_outbox for each row execute function public.fail_recovery_write()");
  try {
    const result = await approve(proposal); assert.equal(result.status, 503);
    assert.deepEqual(await counts(), { solutions: 0, outbox: 0, commitments: 0 });
    const after = (await page()).snapshot; assert.deepEqual(after.state, before.state); assert.deepEqual(after.fleet.plan, before.fleet.plan); assert.equal(after.requests.find(r => r.id === req.id)?.status, "ready");
  } finally { await db.query("drop trigger fail_recovery_write on recovery_outbox; drop function public.fail_recovery_write()"); }
});

test("failed communication remains a saved plan; retry delivers once without applying again", async () => {
  const req = await ready({ role: "customer", id: "D1" }, { type: "reschedule", date: await future() });
  await db.query("create function public.fail_recovery_delivery() returns trigger language plpgsql as $$ begin if new.kind in ('notice','instruction') then raise exception 'controlled inbox outage'; end if; return new; end $$; create trigger fail_recovery_delivery before insert on recovery_messages for each row execute function public.fail_recovery_delivery()");
  let saved: ApprovalResult;
  try {
    saved = await approve(await preview([req.id])); assert.equal(saved.status, 200, saved.body.error); assert.equal(saved.body.persisted, true); assert.ok(saved.body.snapshot.notificationStatus!.failed > 0); assert.equal((await counts()).commitments, 0);
  } finally { await db.query("drop trigger fail_recovery_delivery on recovery_messages; drop function public.fail_recovery_delivery()"); }
  const revision = saved!.body.snapshot.state.revision;
  const retry = await action({ action: "retry_delivery", operationId: saved!.operationId }); assert.equal(retry.status, 200); assert.equal(retry.body.snapshot.state.revision, revision); assert.equal(retry.body.snapshot.notificationStatus!.failed, 0);
  const once = await counts(); assert.ok(once.commitments >= 2); assert.equal(once.solutions, 1);
  assert.equal((await action({ action: "retry_delivery", operationId: saved!.operationId })).status, 200); assert.deepEqual(await counts(), once);
});

test("clock, policy and request changes invalidate exact preview authority; altered tokens cannot approve", async () => {
  const req = await ready({ role: "customer", id: "D1" }, { type: "reschedule", date: await future() });
  const oldClock = await preview([req.id]), current = await page();
  assert.equal((await action({ action: "clock", operationId: randomUUID(), date: current.snapshot.state.clock.date, minute: 601, revision: current.snapshot.state.revision })).status, 200);
  assert.equal((await approve(oldClock)).status, 409);
  const oldPolicy = await preview([req.id]); await db.query("insert into policies(text,rules,status) values ('capacity rule','[{\"type\":\"max_driver_load\",\"value\":0.8}]','active')"); assert.equal((await approve(oldPolicy)).status, 409);
  const oldRequest = await preview([req.id]); assert.equal((await action({ action: "clarify", operationId: randomUUID(), requestId: req.id, version: req.version, text: "Please confirm the date" })).status, 200); assert.equal((await approve(oldRequest)).status, 409);
  assert.equal((await approve({ ...oldRequest, approvalToken: oldRequest.approvalToken.slice(0, -2) + "xx" })).status, 409); assert.equal((await counts()).solutions, 0);
});

test("approved repair estimate restores availability only at current estimate and never auto-activates routes", async () => {
  const date = (await page()).snapshot.state.clock.date;
  const first = await ready({ role: "driver", id: "V1" }, { type: "breakdown", until: { date, minute: 1320 } });
  const proposal = await preview([first.id], ["D1", "D2", "D3"]);
  assert.equal(proposal.playback.before.vehicles.find((v) => v.id === "V1")?.availableMin, undefined);
  assert.equal(proposal.playback.proposedVehicles.find((v) => v.id === "V1")?.availableMin, 1320);
  assert.equal((await page()).snapshot.fleet.vehicles.find((v) => v.id === "V1")?.availableMin, undefined, "Playback inputs must not accept the proposed availability");
  const initial = await approve(proposal); assert.equal(initial.status, 200, initial.body.error);
  const revised = await ready({ role: "driver", id: "V1" }, { type: "breakdown", until: { date, minute: 1380 } });
  const revisedProposal = await preview([revised.id]);
  assert.equal(revisedProposal.playback.before.vehicles.find((v) => v.id === "V1")?.availableMin, 1320);
  assert.equal(revisedProposal.playback.proposedVehicles.find((v) => v.id === "V1")?.availableMin, 1380);
  const saved = await approve(revisedProposal); assert.equal(saved.status, 200, saved.body.error); const before = await counts();
  for (const minute of [1319, 1320, 1379, 1380]) {
    const current = await page(); const advanced = await action({ action: "clock", operationId: randomUUID(), date, minute, revision: current.snapshot.state.revision }); assert.equal(advanced.status, 200);
    assert.equal(advanced.body.snapshot.state.availability.some(a => a.vehicleId === "V1"), minute < 1380); assert.deepEqual(await counts(), before);
  }
});

test("availability restoration cannot authorize an undated pending return without new route approval", async () => {
  const deliveryDate = await future(2), repairDate = await future(3);
  const customer = await ready({ role: "customer", id: "D1" }, { type: "reschedule", date: deliveryDate });
  const driver = await ready({ role: "driver", id: "V1" }, { type: "breakdown", until: { date: repairDate, minute: 600 } });
  const saved = await approve(await preview([customer.id, driver.id])); assert.equal(saved.status, 200, saved.body.error);
  const task = saved.body.snapshot.state.tasks.find(t => t.kind === "return" && t.deliveryIds.includes("D1")); assert.ok(task);
  const pendingStop = saved.body.fleet.routeTasks?.[task.vehicleId]?.find(s => s.taskId === task.id); assert.equal(pendingStop?.eta, null);
  const advanced = await action({ action: "clock", operationId: randomUUID(), date: repairDate, minute: 600, revision: saved.body.snapshot.state.revision }); assert.equal(advanced.status, 200); assert.equal(advanced.body.snapshot.state.availability.length, 0);
  const confirm = await action({ action: "confirm_task", operationId: randomUUID(), participant: { role: "driver", id: task.vehicleId }, taskId: task.id }); assert.equal(confirm.status, 409); assert.match(confirm.body.error!, /planning and approval/);
  assert.equal((await page()).snapshot.state.custody.find(c => c.deliveryId === "D1")?.holderType, "vehicle");
});

test("reassignment instructs collection before delivery and never transfers custody until current task confirmation", async () => {
  const req = await ready({ role: "driver", id: "V1" }, { type: "breakdown", until: { date: (await page()).snapshot.state.clock.date, minute: 1320 } });
  const saved = await approve(await preview([req.id], ["D1", "D2", "D3"]), randomUUID(), "reassign"); assert.equal(saved.status, 200, saved.body.error);
  const task = saved.body.snapshot.state.tasks.find(t => t.kind === "collection")!; assert.ok(task);
  for (const id of task.deliveryIds) assert.equal(saved.body.snapshot.state.custody.find(c => c.deliveryId === id)?.holderId, "V1");
  const inbox = await page({ role: "driver", id: task.vehicleId }), instruction = inbox.snapshot.currentInstruction!; assert.ok(instruction); const collectionIndex = instruction.stops!.findIndex(s => s.taskId === task.id); assert.ok(collectionIndex >= 0);
  for (const id of task.deliveryIds) assert.ok(instruction.stops!.findIndex(s => s.kind === "delivery" && s.deliveryIds.includes(id)) > collectionIndex);
  const notices = (await db.query("select participant_id,data->>'planRevision' revision from recovery_messages where kind='notice'")).rows;
  for (const id of task.deliveryIds) assert.ok(notices.some(n => n.participant_id === id && n.revision === saved.operationId));
  assert.equal((await action({ action: "confirm_task", operationId: randomUUID(), participant: { role: "driver", id: "V1" }, taskId: task.id })).status, 409);
  const confirmed = await action({ action: "confirm_task", operationId: randomUUID(), participant: { role: "driver", id: task.vehicleId }, taskId: task.id }); assert.equal(confirmed.status, 200);
  for (const id of task.deliveryIds) assert.equal(confirmed.body.snapshot.state.custody.find(c => c.deliveryId === id)?.holderId, task.vehicleId);
  const vehicle = confirmed.body.snapshot.fleet.vehicles.find(v => v.id === task.vehicleId)!; assert.deepEqual({ lat: vehicle.lat, lng: vehicle.lng }, { lat: task.lat, lng: task.lng });
  assert.deepEqual(confirmed.body.snapshot.state.clock, saved.body.snapshot.state.clock);
  assert.equal((await action({ action: "confirm_task", operationId: randomUUID(), participant: { role: "driver", id: task.vehicleId }, taskId: task.id })).status, 409);
});

test("current-version acknowledgements stay separate from delivery and stale versions cannot accept newer instructions", async () => {
  const date = await future(), a = await ready({ role: "customer", id: "D1" }, { type: "reschedule", date });
  assert.equal((await approve(await preview([a.id]))).status, 200);
  const participant: Participant = { role: "driver", id: "V1" }, first = (await page(participant)).snapshot.currentInstruction!; assert.equal(first.acknowledgedAt, null);
  assert.equal((await action({ action: "acknowledge", operationId: randomUUID(), participant, messageId: first.id })).status, 200);
  const b = await ready({ role: "customer", id: "D2" }, { type: "reschedule", date }); assert.equal((await approve(await preview([b.id]))).status, 200);
  const next = (await page(participant)).snapshot.currentInstruction!; assert.notEqual(next.id, first.id); assert.equal(next.acknowledgedAt, null);
  assert.equal((await action({ action: "acknowledge", operationId: randomUUID(), participant, messageId: first.id })).status, 409);
  assert.ok((await db.query("select data->>'acknowledgedAt' acknowledged from recovery_messages where id=$1", [first.id])).rows[0].acknowledged);
});

test("bounded history pages retain stable ordering and current instruction independently of recent messages", async () => {
  const a = await ready({ role: "customer", id: "D1" }, { type: "reschedule", date: await future() }); assert.equal((await approve(await preview([a.id]))).status, 200);
  const participant: Participant = { role: "driver", id: "V1" }, current = (await page(participant)).snapshot.currentInstruction!;
  const sample = { participant, direction: "inbound", kind: "message", text: "historical report", language: "en", createdAt: new Date().toISOString(), simulationAt: (await page()).snapshot.state.clock };
  await db.query("insert into recovery_messages(id,participant_role,participant_id,kind,data) select x.id,'driver','V1','message',$1::jsonb||jsonb_build_object('id',x.id) from (select gen_random_uuid() id from generate_series(1,55)) x", [JSON.stringify(sample)]);
  const latest = await page(participant); assert.equal(latest.messages.length, 50); assert.ok(latest.nextCursor); assert.equal(latest.snapshot.currentInstruction?.id, current.id); assert.equal(latest.messages.some(m => m.id === current.id), false);
  const older = await page(participant, latest.nextCursor!); assert.ok(older.messages.some(m => m.id === current.id)); assert.equal(older.messages.some(m => latest.messages.some(n => n.id === m.id)), false);
  const response = await recovery.GET(new Request("http://localhost/api/recovery?role=customer&id=D1")); const customer = await response.json(); assert.ok(customer.messages.every((m: { participant: Participant }) => m.participant.role === "customer" && m.participant.id === "D1"));
});

test("hard receiving windows cannot be violated or dropped, and incompatible selected meanings are explicit conflicts", async () => {
  const date = (await page()).snapshot.state.clock.date;
  const impossible = await ready({ role: "customer", id: "D4" }, { type: "reschedule", date, windowStart: 600, windowEnd: 601 });
  const noRoute = await preview([impossible.id]); assert.equal(noRoute.recommendedId, "");
  assert.equal((await approve(noRoute, randomUUID(), "reassign")).status, 409); assert.equal((await counts()).solutions, 0);
  const feasible = await ready({ role: "customer", id: "D4" }, { type: "reschedule", date, windowStart: 630, windowEnd: 660 });
  const conflictResponse = await previewRoute(request("/api/options", { targets: [], requestIds: [impossible.id, feasible.id], weights: PRESETS.balanced, rules: [], preset: "balanced" }));
  assert.equal(conflictResponse.status, 422); assert.match((await conflictResponse.json()).error, /Conflicting requests/);
  const saved = await approve(await preview([feasible.id])); assert.equal(saved.status, 200, saved.body.error);
  const stop = Object.values(saved.body.fleet.routeTasks ?? {}).flat().find(s => s.kind === "delivery" && s.deliveryIds.includes("D4")); assert.ok(stop && stop.eta !== null && stop.eta >= 630 && stop.eta <= 660);
});

test("dispatcher clarification/rejection is a persisted non-commitment outcome with retained history", async () => {
  const req = await ready({ role: "customer", id: "D1" }, { type: "reschedule", date: await future() });
  const initial = await page();
  const clarified = await action({ action: "clarify", operationId: randomUUID(), requestId: req.id, version: req.version, text: "Please confirm your receiving date" }); assert.equal(clarified.status, 200);
  const waiting = clarified.body.snapshot.requests.find(r => r.id === req.id)!; assert.equal(waiting.status, "clarification"); assert.equal(waiting.intent, undefined);
  const rejected = await action({ action: "reject", operationId: randomUUID(), requestId: req.id, version: waiting.version, text: "Receiving date was not confirmed" }); assert.equal(rejected.status, 200);
  assert.equal(rejected.body.snapshot.requests.find(r => r.id === req.id)?.status, "rejected");
  const history = await page({ role: "customer", id: "D1" }); assert.ok(history.messages.some(m => m.kind === "outcome" && m.text.includes("Receiving date was not confirmed") && m.text.includes("No plan change")));
  assert.deepEqual(history.snapshot.fleet.plan, initial.snapshot.fleet.plan); assert.equal((await counts()).solutions, 0);
  const historyStatuses = (await db.query("select data->>'status' status,data->>'originalText' original from recovery_request_history where request_id=$1 order by version", [req.id])).rows;
  for (const status of ["ready", "clarification", "rejected"]) assert.ok(historyStatuses.some(row => row.status === status && row.original === req.originalText));
});

test("active review pagination transitions to terminal history without losing or duplicating outcomes", async () => {
  const current = await page();
  const sample = { version: 1, participant: { role: "customer", id: "D1" }, originalText: "historical fixture request", english: "Concrete date request", language: "en", status: "ready", intent: { type: "reschedule", date: await future() }, createdAt: new Date().toISOString(), simulationAt: current.snapshot.state.clock };
  await db.query("insert into recovery_requests(id,status,participant_role,participant_id,data) select x.id,'ready','customer','D1',$1::jsonb||jsonb_build_object('id',x.id) from (select gen_random_uuid() id from generate_series(1,51)) x", [JSON.stringify(sample)]);
  await db.query("insert into recovery_requests(id,status,participant_role,participant_id,data) select x.id,'rejected','customer','D1',$1::jsonb||jsonb_build_object('id',x.id,'status','rejected') from (select gen_random_uuid() id) x", [JSON.stringify(sample)]);
  const first = await page(); assert.equal(first.snapshot.requests.length, 50); assert.match(first.snapshot.requestCursor!, /^active:/);
  const secondResponse = await recovery.GET(new Request(`http://localhost/api/recovery?requestBefore=${first.snapshot.requestCursor}`)); const second = await secondResponse.json() as RecoveryPage; assert.equal(second.snapshot.requests.length, 1); assert.match(second.snapshot.requestCursor!, /^history:/);
  const terminalResponse = await recovery.GET(new Request(`http://localhost/api/recovery?requestBefore=${second.snapshot.requestCursor}`)); const terminal = await terminalResponse.json() as RecoveryPage; assert.equal(terminal.snapshot.requests.length, 1); assert.equal(terminal.snapshot.requests[0].status, "rejected"); assert.equal(terminal.snapshot.requestCursor, null);
  assert.equal(new Set([...first.snapshot.requests, ...second.snapshot.requests, ...terminal.snapshot.requests].map(r => r.id)).size, 52);
});

test("cross-origin mutations and browser-supplied plans cannot bypass server authority", async () => {
  const denied = await recovery.POST(request("/api/recovery", { action: "message", operationId: randomUUID(), participant: { role: "customer", id: "D1" }, text: "hello" }, "https://foreign.example")); assert.equal(denied.status, 403);
  const legacy = await approveRoute(request("/api/solutions", { choice: "reassign", plan: { V2: ["D1"] } })); assert.equal(legacy.status, 400);
  const browserState = await previewRoute(request("/api/options", { state: fleet(), targets: ["D1"], weights: PRESETS.balanced })); assert.equal(browserState.status, 400);
  const { rows } = await db.query("select has_table_privilege('anon','public.recovery_messages','select') messages,has_function_privilege('anon','public.recovery_commit(uuid,jsonb,jsonb,jsonb)','execute') mutation,has_table_privilege('anon','public.recovery_updates','select') metadata"); assert.deepEqual(rows[0], { messages: false, mutation: false, metadata: true });
});

test("approval persists original promise minutes rather than repeatedly offsetting yesterday's deadline", async () => {
  const initial = await page(), original = initial.snapshot.fleet.deliveries.find((d) => d.id === "D1")!;
  const date = await future(1);
  const advanced = await action({ action: "clock", operationId: randomUUID(), date, minute: 600, revision: initial.snapshot.state.revision });
  assert.equal(advanced.status, 200);
  for (let attempt = 0; attempt < 2; attempt++) {
    const saved = await approve(await preview([], ["D1"]), randomUUID(), "none");
    assert.equal(saved.status, 200, saved.body.error);
    const raw = (await db.query("select window_start,promise_end from deliveries where id='D1'")).rows[0];
    assert.equal(raw.window_start, original.recovery?.originalWindowStart ?? original.windowStart);
    assert.equal(raw.promise_end, original.recovery?.originalPromiseEnd ?? original.promiseEnd);
    const reloaded = saved.body.fleet.deliveries.find((d) => d.id === "D1")!;
    assert.equal(reloaded.promiseEnd, original.promiseEnd - 1440, "Reloading an approved plan must apply the calendar offset exactly once");
    assert.equal(reloaded.recovery?.originalDate, initial.snapshot.state.clock.date);
  }
});

test("a necessary higher-cost recovery never describes its increased cost as a saving", async () => {
  const date = (await page()).snapshot.state.clock.date;
  const report = await ready({ role: "driver", id: "V1" }, { type: "breakdown", until: { date, minute: 1400 } });
  upstream = null;
  const response = await previewRoute(request("/api/options", { targets: [], requestIds: [report.id],
    weights: { ...PRESETS.balanced, w4: 100 }, rules: [], preset: "preserve assignments" }));
  const proposal = await response.json() as RecoveryPreview;
  assert.equal(response.status, 200);
  const chosen = proposal.options.find((option) => option.id === proposal.recommendedId)!;
  assert.ok(chosen && chosen.savings < 0, "Accepted downtime must have a real higher-cost feasible recovery in this case");
  assert.equal(proposal.explanationMeta?.source, "template");
  assert.ok(proposal.explanation.includes(`Estimated cost: RM ${chosen.score.raw.toFixed(0)}.`));
  assert.ok(proposal.explanation.includes(`Current plan cost: RM ${proposal.options[0].score.raw.toFixed(0)}.`));
  assert.doesNotMatch(proposal.explanation, /falls|saves RM/);
  assert.equal((await counts()).solutions, 0, "Explaining the proposal must not approve it");
});

test("delivered instruction text and route-card time agree at a fractional hour boundary", async () => {
  const base = fleet(), vehicle = base.vehicles[0], delivery = base.deliveries[0];
  base.vehicles = [vehicle]; base.deliveries = [delivery]; base.plan = { [vehicle.id]: [] };
  vehicle.lat = 0; vehicle.lng = 0; vehicle.speedFactor = 1;
  delivery.lat = (59.8 * 30 / (60 * 1.3 * 6371)) * 180 / Math.PI; delivery.lng = 0;
  delivery.atHub = true; delivery.windowStart = 600; delivery.promiseEnd = 900;
  await resetTestFleet(db, base);
  const saved = await approve(await preview([], [delivery.id]), randomUUID(), "resequence");
  assert.equal(saved.status, 200, saved.body.error);
  const inbox = await page({ role: "driver", id: vehicle.id });
  const instruction = inbox.snapshot.currentInstruction!;
  const stop = instruction.stops!.find((item) => item.kind === "delivery")!;
  assert.ok(Math.abs(stop.eta! - 659.8) < 1e-6);
  assert.equal(fmtTime(stop.eta!), "11:00");
  assert.ok(instruction.text.includes(`${saved.body.snapshot.state.clock.date} ${fmtTime(stop.eta!)}`), "The saved notice must show the same clock time as its route card");
  assert.equal(fmtTime(1439.8), "00:00 (+1 day)");
  assert.equal(fmtTime(-0.6), "23:59 (-1 day)");
});

test("demo reset clears incidents, participant history and approved reroutes and restores starting state", async () => {
  const customer = await ready({ role: "customer", id: "D1" }, { type: "reschedule", date: await future() });
  const approved = await approve(await preview([customer.id]));
  assert.equal(approved.status, 200, approved.body.error);
  await ready({ role: "driver", id: "V1" }, { type: "breakdown", until: { date: await future(), minute: 900 } });
  await db.query("insert into incident_log(category,label,params) values ('traffic','Previous incident','{}')");
  await db.query("insert into policies(text,rules,status) values ('Preserve saved policy','[]','active')");
  const before = await page(), staleProposal = await preview([], ["D2"]);
  const reset: RecoveryAction = { action: "reset", operationId: randomUUID(), revision: before.snapshot.state.revision };
  const result = await action(reset);
  assert.equal(result.status, 200, result.body.error);
  const { state, fleet: restored, requests, notificationStatus } = result.body.snapshot;
  assert.deepEqual(restored.plan, mockPlan);
  assert.deepEqual(restored.hubs, [...mockHubs].sort((a,b) => a.id.localeCompare(b.id)));
  assert.deepEqual(restored.vehicles, [...mockVehicles].sort((a,b) => a.id.localeCompare(b.id)));
  assert.deepEqual(restored.deliveries.map(({ recovery: _recovery, ...d }) => ({ ...d, transferKm: d.transferKm ?? 0, readyMin: d.readyMin })), [...mockDeliveries].sort((a,b) => a.id.localeCompare(b.id)).map(d => ({ ...d, transferKm: d.transferKm ?? 0, readyMin: d.readyMin })));
  assert.equal(restored.hubs.find(h => h.id === "H-PNG")?.lng, 100.435);
  assert.equal(restored.vehicles.find(v => v.id === "V-PNG-2")?.lng, 100.43);
  assert.equal(restored.deliveries.find(d => d.id === "DLV-48224")?.lng, 100.425);
  assert.equal(restored.deliveries.find(d => d.id === "DLV-48221")?.lng, 100.427);
  assert.deepEqual(restored.incidents, []);
  assert.deepEqual(requests, []);
  assert.deepEqual(notificationStatus, { pending: 0, failed: 0 });
  assert.deepEqual(state.schedules, []);
  assert.deepEqual(state.tasks, []);
  assert.deepEqual(state.availability, []);
  assert.deepEqual(state.custody, [...mockDeliveries].sort((a,b) => a.id.localeCompare(b.id)).map(d => ({ deliveryId: d.id, holderType: d.atHub ? "hub" : "vehicle", holderId: d.atHub ? d.hubId : d.vehicleId })));
  assert.equal(state.clock.minute, 600);
  assert.equal(state.clock.date, (await db.query("select to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD') as reset_date")).rows[0].reset_date);
  assert.ok(state.revision > before.snapshot.state.revision);
  assert.equal(state.resetRevision, state.revision);
  for (const table of ["incident_log", "delivery_issues", "solutions", "solution_actions", "solution_incidents", "recovery_requests", "recovery_request_history", "recovery_messages", "recovery_outbox", "recovery_task_history"]) {
    assert.equal((await db.query(`select count(*)::int n from ${table}`)).rows[0].n, 0, table);
  }
  assert.equal((await db.query("select count(*)::int n from route_plans where kind='initial'")).rows[0].n, 1);
  assert.equal((await db.query("select count(*)::int n from policies")).rows[0].n, 1);
  assert.equal((await approve(staleProposal)).status, 409);
  assert.deepEqual((await page({ role: "driver", id: mockVehicles[0].id })).messages, []);
  assert.deepEqual((await page({ role: "customer", id: mockDeliveries[0].id })).messages, []);
  const newer = await action({ action: "clock", operationId: randomUUID(), date: state.clock.date, minute: 610, revision: state.revision });
  assert.equal(newer.status, 200);
  assert.equal((await action(reset)).body.snapshot.state.clock.minute, 610, "retry must not erase a newer demo run");
  assert.equal((await action({ ...reset, operationId: randomUUID() })).status, 409, "stale reset must not erase new work");
});

test("demo reset rolls back every deletion on failure, rejects cross-origin requests and denies public RPC execution", async () => {
  await send({ role: "customer", id: "D1" }, "Retain this report if reset fails", null);
  const before = await page();
  const reset: RecoveryAction = { action: "reset", operationId: randomUUID(), revision: before.snapshot.state.revision };
  assert.equal((await recovery.POST(request("/api/recovery", reset, "https://other.example"))).status, 403);
  assert.equal((await db.query("select has_function_privilege('anon','public.recovery_reset_demo(uuid,integer,jsonb)','EXECUTE') allowed")).rows[0].allowed, false);
  await db.query("create function pg_temp.reject_demo_reset() returns trigger language plpgsql as $$ begin raise exception 'controlled reset failure'; end $$; create trigger reject_demo_reset before insert on route_plans for each row execute function pg_temp.reject_demo_reset()");
  try {
    const failed = await action(reset);
    assert.equal(failed.status, 503);
    assert.deepEqual((await page()).snapshot, before.snapshot);
    assert.equal((await page({ role: "customer", id: "D1" })).messages[0].text, "Retain this report if reset fails");
  } finally { await db.query("drop trigger reject_demo_reset on route_plans"); }
  const resetResult = await seedReferenceData(true);
  assert.equal(resetResult.persisted, true, "admin reset uses the same complete transaction");
  assert.deepEqual((await page()).snapshot.requests, []);
});
