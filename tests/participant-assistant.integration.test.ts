import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import type { Client } from "pg";
import * as recovery from "../src/app/api/recovery/route";
import { getRecoveryPage, postRecoveryAction } from "../src/modules/recovery/server";
import { prepareParticipantMessage, saveParticipantExchange, submitPreparedParticipantMessage } from "../src/modules/recovery/participantAssistant";
import type { Language, Participant, RecoveryAction, RecoveryPage } from "../src/modules/recovery/types";
import { connectTestDatabase, prepareTestDatabase, resetTestFleet, startFixtureGateway, testEnvironment, type FixtureGateway } from "./support/demo-stack";
import { fleet } from "./support/demo-fixtures";

// Controlled HTTP model responses prove validation/persistence, not real-model language quality.
let db: Client, gateway: FixtureGateway, modelServer: Server;
let upstream: unknown, calls: Record<string, unknown>[] = [];
let modelGate: Promise<void> | undefined, onModel: (() => void) | undefined;
before(async () => {
  Object.assign(process.env, testEnvironment);
  db = await connectTestDatabase(); await prepareTestDatabase(db); gateway = await startFixtureGateway();
  modelServer = createServer(async (req, res) => {
    let body = ""; for await (const chunk of req) body += chunk;
    const input = JSON.parse(body); calls.push(JSON.parse(input.messages.at(-1).content));
    onModel?.(); if (modelGate) await modelGate;
    if (upstream === null) { res.writeHead(503); res.end(JSON.stringify({ error: { message: "controlled outage" } })); return; }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ model: "controlled-participant-fixture", choices: [{ message: { content: typeof upstream === "string" ? upstream : JSON.stringify(upstream) } }] }));
  });
  const listening = Promise.withResolvers<void>(); modelServer.listen(0, "127.0.0.1", listening.resolve); await listening.promise;
  const address = modelServer.address(); assert.ok(address && typeof address !== "string");
  process.env.LLM_BASE_URL = `http://127.0.0.1:${address.port}`; process.env.LLM_API_KEY = "isolated-model-validation-fixture";
});
beforeEach(async () => { await resetTestFleet(db, fleet()); upstream = null; calls = []; modelGate = undefined; onModel = undefined; });
after(async () => {
  if (modelServer) { const closed = Promise.withResolvers<void>(); modelServer.close(() => closed.resolve()); await closed.promise; }
  if (gateway) { const closed = Promise.withResolvers<void>(); gateway.server.close(() => closed.resolve()); await closed.promise; }
  if (db) await db.end();
});
const customer: Participant = { role: "customer", id: "D1" }, driver: Participant = { role: "driver", id: "V1" };
async function send(participant: Participant, text: string, operationId = randomUUID(), requestId?: string) {
  const input: RecoveryAction = { action: "message", participant, text, operationId, ...(requestId ? { requestId } : {}) };
  const response = await recovery.POST(new Request("http://localhost/api/recovery", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) }));
  return { status: response.status, body: await response.json() as RecoveryPage & { error?: string } };
}
async function operational() {
  const context = (await getRecoveryPage()).snapshot;
  const counts = (await db.query("select (select count(*) from recovery_requests)::int requests,(select count(*) from solutions)::int solutions,(select count(*) from recovery_outbox)::int outbox,(select count(*) from recovery_messages where kind in ('notice','instruction'))::int commitments")).rows[0];
  const revisions = (await db.query("select scope,revision from recovery_updates where scope in ('state','requests') order by scope")).rows;
  return { state: context.state, fleet: context.fleet, counts, revisions };
}
function question(language: Language, answer: string, evidence = ["parcel"]) { return { status: "question", language, english: "Question about the selected saved records", answer, evidence }; }
function nextDate(date: string) { const day = new Date(`${date}T00:00:00Z`); day.setUTCDate(day.getUTCDate() + 1); return day.toISOString().slice(0, 10); }

test("typed EN/MS/ZH/mixed questions save exact scoped exchanges without dispatcher work or operational revisions", async () => {
  const initial = await operational();
  for (const [text, language, answer] of [
    ["What is my parcel schedule?", "en", "The selected parcel has a saved delivery date, not a guaranteed ETA."],
    ["Bila jadual bungkusan saya?", "ms", "Tarikh penghantaran tersimpan bukan jaminan masa ketibaan."],
    ["我的包裹什么时候到？", "zh", "此包裹有已保存的配送日期，但没有保证的到达时间。"],
    ["Saya nak tahu 包裹 schedule", "ms", "Jadual tersimpan tidak menjamin waktu ketibaan."],
  ] as const) {
    upstream = question(language, answer);
    const operationId = randomUUID(), result = await send(customer, text, operationId); assert.equal(result.status, 200, result.body.error);
    const inbound = result.body.messages.find(m => m.text === text); assert.equal(inbound?.kind, "question"); assert.equal(inbound?.language, language); assert.equal(inbound?.requestId, undefined);
    assert.ok(result.body.messages.some(m => m.kind === "answer" && m.text.startsWith(answer) && m.language === language));
    const count = calls.length; assert.equal((await send(customer, text, operationId)).status, 200); assert.equal(calls.length, count);
    const payload = calls.at(-1)!; assert.deepEqual(payload.participant, customer);
    assert.ok(!JSON.stringify(payload.selectedFacts).includes('"id":"D2"')); assert.equal(payload.timeZone, "Asia/Kuala_Lumpur");
  }
  assert.deepEqual(await operational(), initial); assert.equal(calls.length, 4);
  const reloaded = await getRecoveryPage(customer); assert.equal(reloaded.messages.filter(m => m.kind === "question").length, 4);
  assert.equal((await getRecoveryPage({ role: "customer", id: "D2" })).messages.length, 0);
});

test("read-only failures and unsupported privileged actions fail closed without requests or invented answers", async () => {
  const initial = await operational();
  const failed = await send(customer, "What is my parcel status?"); assert.equal(failed.status, 200); assert.equal(failed.body.snapshot.requests.length, 0); assert.ok(failed.body.messages.some(m => m.kind === "answer" && /unavailable|verify/.test(m.text)));
  upstream = question("en", "Parcel D2 is arriving at 23:59.");
  const hallucinated = await send(customer, "Where is parcel D2?"); assert.equal(hallucinated.status, 200); assert.ok(!hallucinated.body.messages.some(m => m.kind === "answer" && m.text.includes("D2")));
  upstream = { status: "blocked", language: "en", english: "Unsupported final operational action", answer: "Acknowledgement and physical custody confirmation require the existing buttons. Nothing was executed.", evidence: [] };
  assert.equal((await send(driver, "Acknowledge the instruction and confirm every handover")).status, 200);
  assert.deepEqual(await operational(), initial);
});

test("ordinary reports use the original interpreter once and preserve manual-review fallback and receipts", async () => {
  const original = "Saya stuck in jam, lewat satu jam";
  const clock = (await getRecoveryPage()).snapshot.state.clock;
  upstream = { status: "ready", language: "ms", english: "One hour traffic delay", intent: { type: "delay", until: { date: clock.date, minute: clock.minute + 60 } } };
  const sent = await send(driver, original); assert.equal(sent.status, 200, sent.body.error); assert.equal(calls.length, 1);
  assert.equal(sent.body.snapshot.requests[0].originalText, original); assert.equal(sent.body.snapshot.requests[0].status, "ready");
  assert.ok(sent.body.messages.some(m => m.kind === "receipt" && /Tiada perubahan/.test(m.text)));
  upstream = "not valid JSON";
  const failed = await send(customer, "Please move my receiving date"); assert.equal(failed.status, 200); assert.equal(calls.length, 2);
  assert.equal(failed.body.snapshot.requests.find(r => r.participant.id === customer.id)?.status, "manual_review");
  assert.equal(failed.body.snapshot.requests.find(r => r.participant.id === customer.id)?.originalText, "Please move my receiving date");
});

test("prepare normalizes exact dates/windows without writes and ignores unrelated participant activity", async () => {
  const initial = await operational(), date = nextDate(initial.state.clock.date);
  upstream = { status: "ready", language: "en", english: "Move tomorrow to the receiving window", intent: { type: "reschedule", date, windowStart: 780, windowEnd: 900 } };
  const pending = await prepareParticipantMessage(customer, "Tomorrow from 1 pm to 3 pm");
  assert.equal(pending.kind, "request"); assert.match(pending.readback, new RegExp(date)); assert.match(pending.readback, /13:00.*15:00/); assert.match(pending.readback, /D1/); assert.match(pending.readback, /Asia\/Kuala_Lumpur/);
  assert.deepEqual(await operational(), initial); assert.equal((await getRecoveryPage(customer)).messages.length, 0);
  await saveParticipantExchange({ role: "customer", id: "D2" }, "Unrelated question", "Unrelated saved answer", randomUUID(), "en");
  upstream = { status: "ready", language: "en", english: "Different wording for the same normalized request", intent: { type: "reschedule", date, windowStart: 780, windowEnd: 900 } };
  const repeated = await prepareParticipantMessage(customer, "Tomorrow from 1 pm to 3 pm"); assert.equal(repeated.fingerprint, pending.fingerprint); assert.equal(repeated.readback, pending.readback);
  await db.query("update deliveries set label='Changed selected parcel' where id='D1'");
  const changed = await prepareParticipantMessage(customer, "Tomorrow from 1 pm to 3 pm"); assert.notEqual(changed.fingerprint, pending.fingerprint);
});

test("confirmed live submission saves precisely the validated readback once and never re-interprets after validation", async () => {
  const clock = (await getRecoveryPage()).snapshot.state.clock, text = "Tomorrow please";
  const intent = { type: "reschedule", date: nextDate(clock.date) };
  upstream = { status: "ready", language: "en", english: "Requested tomorrow", intent };
  const pending = await prepareParticipantMessage(customer, text), operationId = randomUUID();
  assert.equal((await operational()).counts.requests, 0);
  const submitted = await submitPreparedParticipantMessage(customer, text, operationId, pending.fingerprint, pending.readback);
  assert.equal(calls.length, 2); assert.equal(submitted.snapshot.requests.length, 1); assert.deepEqual(submitted.snapshot.requests[0].intent, intent); assert.equal(submitted.snapshot.requests[0].originalText, text);
  upstream = null;
  const repeated = await submitPreparedParticipantMessage(customer, text, operationId, pending.fingerprint, pending.readback);
  assert.equal(calls.length, 2); assert.equal(repeated.snapshot.requests.length, 1); assert.equal(repeated.messages.filter(m => m.kind === "message").length, 1);
  assert.equal((await operational()).counts.commitments, 0);
});

test("changed meaning or selected facts cannot reuse a live confirmation", async () => {
  const initial = await operational(), date = nextDate(initial.state.clock.date), text = "Tomorrow please";
  upstream = { status: "ready", language: "en", english: "Tomorrow", intent: { type: "reschedule", date } };
  const pending = await prepareParticipantMessage(customer, text);
  upstream = { status: "ready", language: "en", english: "A different date", intent: { type: "reschedule", date: nextDate(date) } };
  await assert.rejects(submitPreparedParticipantMessage(customer, text, randomUUID(), pending.fingerprint, pending.readback), /fresh read-back/);
  upstream = { status: "ready", language: "en", english: "Tomorrow", intent: { type: "reschedule", date } };
  await db.query("update deliveries set vehicle_id='V2' where id='D1'");
  await assert.rejects(submitPreparedParticipantMessage(customer, text, randomUUID(), pending.fingerprint, pending.readback), /fresh read-back/);
  assert.equal((await operational()).counts.requests, 0); assert.equal((await getRecoveryPage(customer)).messages.length, 0);
});

test("live clarification remains attached to original report and original simulation time across midnight", async () => {
  upstream = { status: "clarification", language: "en", english: "Missing delay duration", missing: "duration" };
  const sent = await send(driver, "Stuck in jam"), original = sent.body.snapshot.requests[0];
  const incomplete = await prepareParticipantMessage(driver, "Still stuck", original.id); assert.equal(incomplete.kind, "request"); assert.match(incomplete.readback, /incomplete|Missing/);
  const clock = sent.body.snapshot.state.clock;
  await postRecoveryAction({ action: "clock", operationId: randomUUID(), date: nextDate(clock.date), minute: 5, revision: sent.body.snapshot.state.revision });
  const until = { date: original.simulationAt.date, minute: original.simulationAt.minute + 60 };
  upstream = { status: "ready", language: "en", english: "One hour from original report", intent: { type: "delay", until } };
  const pending = await prepareParticipantMessage(driver, "One hour from my original report", original.id);
  assert.match(pending.readback, new RegExp(original.simulationAt.date)); assert.deepEqual(calls.at(-1)!.simulationAt, original.simulationAt);
  const result = await submitPreparedParticipantMessage(driver, "One hour from my original report", randomUUID(), pending.fingerprint, pending.readback, original.id);
  assert.equal(result.snapshot.requests.length, 1); assert.equal(result.snapshot.requests[0].id, original.id); assert.equal(result.snapshot.requests[0].originalText, "Stuck in jam"); assert.deepEqual(result.snapshot.requests[0].simulationAt, original.simulationAt); assert.deepEqual(result.snapshot.requests[0].intent, { type: "delay", until });
});

test("driver context separates current/historical instructions and excludes unrelated routes", async () => {
  const state = (await getRecoveryPage()).snapshot.state, activeId = randomUUID(), oldId = randomUUID();
  for (const [id, active, text] of [[activeId, true, "Current saved route D1 then D2. No confirmed ETA."], [oldId, false, "Old saved route D2 then D1."]] as const) {
    const message = { id, participant: driver, kind: "instruction", direction: "outbound", text, language: "en", active, acknowledgedAt: null, createdAt: new Date().toISOString(), simulationAt: state.clock };
    await db.query("select recovery_save_message($1::jsonb)", [JSON.stringify(message)]);
  }
  upstream = question("en", "Follow only the current saved instruction; the older instruction is historical.", [`message:${activeId}`, `message:${oldId}`]);
  const initial = await operational(), answer = await send(driver, "Show my current and old route"); assert.equal(answer.status, 200, answer.body.error);
  assert.ok(answer.body.messages.some(m => m.kind === "answer" && /HISTORICAL, DO NOT EXECUTE/.test(m.text) && /CURRENT SAVED INSTRUCTION/.test(m.text)));
  const facts = JSON.stringify(calls.at(-1)!.selectedFacts); assert.ok(!facts.includes('"id":"V2"')); assert.ok(!facts.includes('"id":"D3"'));
  assert.deepEqual(await operational(), initial); assert.equal(answer.body.snapshot.currentInstruction?.acknowledgedAt, null);
});

test("driver route answers ground numbered stop order and reject invented stop numbers", async () => {
  const state = fleet();
  state.deliveries.forEach((delivery, index) => { delivery.id = `DLV-${48201 + index}`; delivery.label = `Parcel ${String.fromCharCode(65 + index)}`; });
  state.plan = { V1: ["DLV-48201", "DLV-48202", "DLV-48203"], V2: ["DLV-48204"] };
  await resetTestFleet(db, state);
  const initial = await operational();
  const answer = "1. DLV-48201\n2. DLV-48202\n3. DLV-48203\nNo confirmed ETA is available.";
  upstream = question("en", answer, ["route"]);
  const saved = await send(driver, "What is my saved stop order, and is an ETA confirmed?");
  assert.equal(saved.status, 200, saved.body.error);
  assert.ok(saved.body.messages.some(message => message.kind === "answer" && message.text.startsWith(answer)));
  const invented = "4. DLV-48201";
  upstream = question("en", invented, ["route"]);
  const rejected = await send(driver, "What is my fourth saved stop?");
  assert.equal(rejected.status, 200, rejected.body.error);
  assert.equal(rejected.body.messages.some(message => message.kind === "answer" && message.text.startsWith(invented)), false);
  assert.deepEqual(await operational(), initial);
});

test("an empty saved driver route supports zero stops without inventing an ETA", async () => {
  const state = fleet(); state.plan.V1 = [];
  await resetTestFleet(db, state);
  const initial = await operational();
  const answer = "You have 0 saved remaining stops. No confirmed ETA is available.";
  upstream = question("en", answer, ["route"]);
  const saved = await send(driver, "How many saved stops remain, and is an ETA confirmed?");
  assert.equal(saved.status, 200, saved.body.error);
  assert.ok(saved.body.messages.some(message => message.kind === "answer" && message.text.startsWith(answer)));
  assert.deepEqual(await operational(), initial);
});

test("conversation operation retries are atomic, conflict-safe and service-role-only", async () => {
  const initial = await operational(), operationId = randomUUID();
  await Promise.all([saveParticipantExchange(customer, "Question", "Answer", operationId, "en"), saveParticipantExchange(customer, "Question", "Answer", operationId, "en")]);
  assert.equal((await getRecoveryPage(customer)).messages.length, 2); assert.deepEqual(await operational(), initial);
  await assert.rejects(saveParticipantExchange(customer, "Different question", "Answer", operationId, "en"), /different input/);
  for (const role of ["anon", "authenticated"]) {
    const access = (await db.query("select has_function_privilege($1,'public.recovery_save_exchange(uuid,jsonb,jsonb)','execute') can_execute,has_function_privilege($1,'public.recovery_participant_facts(text,text)','execute') read_facts,has_table_privilege($1,'public.recovery_messages','insert') insert_messages", [role])).rows[0];
    assert.deepEqual(access, { can_execute: false, read_facts: false, insert_messages: false });
  }
  const rls = (await db.query("select relrowsecurity from pg_class where oid='public.recovery_messages'::regclass")).rows[0]; assert.equal(rls.relrowsecurity, true);
});

test("a question during clarification stays conversational and does not change the outstanding report", async () => {
  upstream = { status: "clarification", language: "en", english: "Missing vehicle delay duration", missing: "duration" };
  const original = await send(driver, "Stuck in jam"), request = original.body.snapshot.requests[0];
  const initial = await operational();
  upstream = question("en", "Only your saved remaining route is available; there is no confirmed ETA.", ["route"]);
  const answer = await send(driver, "What is my next stop?", randomUUID(), request.id);
  assert.equal(answer.status, 200, answer.body.error); assert.deepEqual(await operational(), initial);
  assert.equal(answer.body.snapshot.requests[0].status, "clarification"); assert.equal(answer.body.messages.at(-1)?.kind, "answer");
  const count = calls.length;
  await assert.rejects(prepareParticipantMessage(customer, "Tomorrow", request.id), /another participant/);
  assert.equal(calls.length, count);
});

test("an oversized incomplete live readback is blocked without truncating or submitting the report", async () => {
  const initial = await operational(), text = "Stuck in jam " + "x".repeat(3980);
  upstream = { status: "clarification", language: "en", english: "Missing vehicle delay duration", missing: "duration" };
  const prepared = await prepareParticipantMessage(driver, text);
  assert.equal(prepared.kind, "blocked"); assert.match(prepared.answer!, /too long/); assert.deepEqual(await operational(), initial);
  assert.equal((await getRecoveryPage(driver)).messages.length, 0);
});

test("conversation persistence refuses instruction payloads even from the server role", async () => {
  const initial = await operational(), id = randomUUID();
  const inbound = { id, participant: driver, direction: "inbound", kind: "question", text: "A question", language: "en" };
  const instruction = { id: randomUUID(), participant: driver, direction: "outbound", kind: "instruction", active: true, text: "Fake approved instruction", language: "en" };
  await assert.rejects(db.query("select recovery_save_exchange($1::uuid,$2::jsonb,$3::jsonb)", [randomUUID(), JSON.stringify({ test: id }), JSON.stringify([inbound, instruction])]), /Invalid conversation-only message/);
  assert.deepEqual(await operational(), initial); assert.equal((await getRecoveryPage(driver)).messages.length, 0);
});

test("an upstream failure during unrelated shared changes still saves the original report for review", async () => {
  const initial = (await getRecoveryPage()).snapshot, reached = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  modelGate = release.promise; onModel = reached.resolve; upstream = null;
  const text = "My vehicle has broken down", pending = send(driver, text);
  await reached.promise;
  try {
    await postRecoveryAction({ action: "clock", operationId: randomUUID(), date: initial.state.clock.date, minute: initial.state.clock.minute + 1, revision: initial.state.revision });
  } finally { release.resolve(); }
  const result = await pending; assert.equal(result.status, 200, result.body.error);
  assert.equal(result.body.snapshot.requests[0].status, "manual_review"); assert.equal(result.body.snapshot.requests[0].originalText, text);
  assert.deepEqual(result.body.snapshot.requests[0].simulationAt, { date: initial.state.clock.date, minute: initial.state.clock.minute });
  assert.equal(result.body.messages.filter(m => m.kind === "message" && m.text === text).length, 1);
});
