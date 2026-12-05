import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { after, before, beforeEach, test } from "node:test";
import type { Client } from "pg";
import { connectTestDatabase, prepareTestDatabase, resetTestFleet, startFixtureGateway, testEnvironment, type FixtureGateway } from "./support/demo-stack";
import { fleet } from "./support/demo-fixtures";
import type { AgentPlan, AgentToolArgs } from "../src/modules/agents/chatTypes";
import type { VoiceContext, VoiceTurnResult } from "../src/modules/voice/types";
import type * as VoiceTurnRoutes from "../src/app/api/voice/turn/route";
import type * as VoiceStore from "../src/modules/voice/store";
import type * as VoiceHttp from "../src/modules/voice/http";

interface TestVoiceSession { id: string; browserId: string; cookie: string; context: VoiceContext }

let db: Client, gateway: FixtureGateway, model: Server;
let routes: typeof VoiceTurnRoutes;
let store: typeof VoiceStore;
let http: typeof VoiceHttp;
let mode: "question" | "policy" | "ambiguous" | "blocked" | "malformed" | "participant-request" | "tower-clarify" | "participant-clarification" | "participant-blocked" = "question";
let planningCalls = 0;
let sourceLanguage: "en" | "ms" | "zh" = "en";

before(async () => {
  Object.assign(process.env, testEnvironment);
  process.env.OPENAI_VOICE_API_KEY = "isolated-voice-test-key";
  process.env.OPENAI_VOICE_MAX_CONCURRENT = "20";
  process.env.OPENAI_VOICE_PER_BROWSER_LIMIT = "100";
  process.env.OPENAI_VOICE_GLOBAL_LIMIT = "1000";
  db = await connectTestDatabase();
  await prepareTestDatabase(db);
  gateway = await startFixtureGateway();
  model = createServer(async (request, response) => {
    let raw = ""; for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw || "{}");
    response.setHeader("content-type", "application/json");
    if (request.url === "/agents/plan") {
      planningCalls++;
      const args: AgentToolArgs = { deliveryId: null, targets: null, status: null, priority: null, vehicleId: null, hubId: null, limit: null, preset: null, category: null, templateId: null, extraPolicy: null };
      const plan: AgentPlan = mode === "policy" ? {
        version: 1, route: "policy", tools: [], question: null, message: null,
        policy: { clauses: [{ kind: "preserve_assignment", source: body.request, priority: 3, deliveryIds: [], vehicleIds: [], term: null, value: null, unit: null, driverReference: "original", releaseCondition: "original_vehicle_down", changeScope: null, conditions: [] }], clarifications: [], unresolved: [] },
      } : mode === "tower-clarify" ? { version: 1, route: "clarify", tools: [], policy: null, question: body.responseLanguage === "en" ? "Which exact delivery do you mean?" : "您指的是哪个包裹？", message: null }
        : { version: 1, route: "fleet", tools: [{ name: "state_summary", args }], policy: null, question: null, message: null };
      response.end(JSON.stringify({ version: 1, model: "controlled-agent-boundary", plan })); return;
    }
    if (request.url === "/agents/narrate") {
      response.end(JSON.stringify({ version: 1, model: "controlled-agent-boundary", answer: body.responseLanguage === "en" || sourceLanguage === "en" ? "The current fleet overview is available in the verified result card." : "当前车队概览可在核实结果中查看。" })); return;
    }
    if (request.url === "/agents/heading") { response.end(JSON.stringify({ version: 1, model: "controlled-agent-boundary", heading: "Voice test" })); return; }
    const system = body.messages?.[0]?.content ?? "";
    if (system.startsWith("Interpret logistics")) {
      const input = JSON.parse(body.messages.at(-1).content);
      const live = body.messages.some((message: { role: string; content: string }) => message.role === "system" && message.content.includes("English-only live voice"));
      const meaning = mode === "participant-request"
        ? { status: "ready", language: sourceLanguage, english: "Supported participant request", intent: input.participant.role === "customer"
          ? { type: "reschedule", date: input.simulationAt.date, windowStart: 720, windowEnd: 840 }
          : { type: "delay", until: { date: input.simulationAt.date, minute: input.simulationAt.minute + 30 } } }
        : mode === "participant-clarification" ? { status: "clarification", language: sourceLanguage, english: "A delay was reported without its duration", missing: "duration" }
        : { status: mode === "participant-blocked" ? "blocked" : "question", language: sourceLanguage, english: "Explain selected saved information", answer: live || sourceLanguage === "en" ? "Your selected saved information is available." : "您的已保存信息可供查看。", evidence: [input.participant.role === "customer" ? "parcel" : "vehicle"] };
      response.end(JSON.stringify({ model: "controlled-participant-boundary", choices: [{ message: { content: JSON.stringify(meaning) } }] })); return;
    }
    const input = system.startsWith("Prepare a voice Tower request") ? JSON.parse(body.messages.at(-1).content) : null;
    const output = system.startsWith("Prepare a voice Tower request") ? mode === "malformed" ? "not JSON" : JSON.stringify({
      kind: mode === "blocked" ? "blocked" : mode === "policy" ? "request" : "question", language: sourceLanguage,
      englishReadback: sourceLanguage === "en" ? input.text : mode === "policy" ? "Keep priority-3 parcels with the original driver unless that vehicle is down" : "Show current fleet information",
      references: mode === "ambiguous" ? [{ kind: "driver", query: "Shared driver" }] : [],
    }) : "The full answer is available on screen.";
    response.end(JSON.stringify({ model: "controlled-voice-planning", choices: [{ message: { content: output } }] }));
  });
  const ready = Promise.withResolvers<void>();
  model.listen(0, "127.0.0.1", ready.resolve);
  await ready.promise;
  const address = model.address(); assert.ok(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  process.env.LLM_BASE_URL = base; process.env.LLM_API_KEY = "isolated-text-key";
  process.env.AGENT_SERVICE_SECRET = "isolated-agent-key"; process.env.OPTIMIZER_URL = base;
  // Match existing chat integration tests: install isolated endpoint configuration before loading modules that capture it.
  routes = await import("../src/app/api/voice/turn/route");
  store = await import("../src/modules/voice/store");
  http = await import("../src/modules/voice/http");
});
beforeEach(async () => {
  mode = "question"; planningCalls = 0; sourceLanguage = "en";
  await resetTestFleet(db, fleet());
  // Own isolated voice metadata only. Never point this suite at hosted data.
  await db.query("truncate voice_sessions,voice_requests cascade");
});
after(async () => {
  if (model) {
    const closed = Promise.withResolvers<void>();
    model.close(() => closed.resolve()); model.closeAllConnections(); await closed.promise;
  }
  if (gateway) {
    const closed = Promise.withResolvers<void>();
    gateway.server.close(() => closed.resolve()); gateway.server.closeAllConnections(); await closed.promise;
  }
  await db?.end();
});

async function session(context: VoiceContext = { screen: "tower", threadId: randomUUID() }): Promise<TestVoiceSession> {
  const browser = http.voiceBrowser(new Request("http://localhost/api/voice/session"));
  const id = randomUUID();
  await store.admitVoice(browser.browserId, { id, context, language: "en" });
  return { id, browserId: browser.browserId, cookie: browser.cookie!.split(";")[0], context };
}
async function turn(current: TestVoiceSession, text: string, extra: { itemId?: string; readbackId?: string; interrupted?: boolean } = {}) {
  const itemId = extra.itemId ?? randomUUID();
  const response = await routes.POST(new Request("http://localhost/api/voice/turn", { method: "POST", headers: { "content-type": "application/json", cookie: current.cookie, origin: "http://localhost" }, body: JSON.stringify({ sessionId: current.id, itemId, text, ...extra }) }));
  return { response, body: await response.json() as VoiceTurnResult & { error?: string }, itemId };
}
async function noOperationalWrites() {
  const { rows } = await db.query("select (select count(*) from policies)::int policies,(select count(*) from solutions)::int solutions,(select count(*) from incident_log)::int incidents,(select count(*) from recovery_requests)::int requests");
  assert.deepEqual(rows[0], { policies: 0, solutions: 0, incidents: 0, requests: 0 });
}

test("Tower voice question uses existing results and durable shared history without an operational write", async () => {
  const current = await session();
  const result = await turn(current, "What is the current fleet status?");
  assert.equal(result.response.status, 200, result.body.error);
  assert.ok(result.body.tower?.messages.at(-1)?.result?.results.some(row => row.tool === "state_summary"));
  assert.equal(result.body.pending, null);
  assert.equal(planningCalls, 1, "the validated plan is reused by execution");
  const { rows } = await db.query("select body from chat_history_messages where thread_id=$1 order by seq", [result.body.tower!.threadId]);
  assert.ok(rows.length >= 2);
  await noOperationalWrites();
});

test("live policy requires exact completed readback and a new confirmed turn; repeats produce one durable result", async () => {
  mode = "policy";
  const current = await session();
  const pending = await turn(current, "Keep priority-3 parcels with the original driver unless that vehicle is down");
  assert.equal(pending.response.status, 200, pending.body.error);
  assert.equal(pending.body.pending?.kind, "request");
  assert.match(pending.body.reply, /not operational approval/);
  await noOperationalWrites();
  const incomplete = await turn(current, "yes");
  assert.equal(incomplete.body.pending?.id, pending.body.pending!.id);
  const interrupted = await turn(current, "yes", { readbackId: pending.body.pending!.id, interrupted: true });
  assert.equal(interrupted.body.pending?.id, pending.body.pending!.id);
  const confirmed = await turn(current, "yes", { readbackId: pending.body.pending!.id });
  assert.equal(confirmed.body.pending, null);
  assert.equal(confirmed.body.tower?.messages.at(-1)?.result?.actions[0]?.kind, "activate_policy");
  await noOperationalWrites();
  const before = await db.query("select count(*) from chat_history_messages");
  const repeated = await turn(current, "yes", { itemId: confirmed.itemId, readbackId: pending.body.pending!.id });
  assert.equal(repeated.body.replay, true);
  assert.equal((await db.query("select count(*) from chat_history_messages")).rows[0].count, before.rows[0].count);
});

test("cancel and correction cannot reuse prior spoken authorization", async () => {
  mode = "policy"; const current = await session();
  const first = await turn(current, "Keep priority-3 parcels with their original driver");
  const corrected = await turn(current, "Only when the original vehicle is not down");
  assert.notEqual(corrected.body.pending?.id, first.body.pending?.id);
  const oldYes = await turn(current, "yes", { readbackId: first.body.pending!.id });
  assert.equal(oldYes.body.pending?.id, corrected.body.pending!.id);
  const canceled = await turn(current, "cancel");
  assert.equal(canceled.body.pending, null); assert.match(canceled.body.reply, /Canceled/);
  await noOperationalWrites();
});

test("changed fleet facts invalidate the old readback before a policy preview can be submitted", async () => {
  mode = "policy"; const current = await session();
  const first = await turn(current, "Keep priority-3 parcels with the original driver unless that vehicle is down");
  await db.query("update vehicles set speed_factor=0.8 where id='V1'");
  const changed = await turn(current, "yes", { readbackId: first.body.pending!.id });
  assert.ok(changed.body.pending);
  assert.notEqual(changed.body.pending.id, first.body.pending!.id);
  assert.equal(changed.body.tower?.messages.at(-1)?.result?.actions.length ?? 0, 0);
  await noOperationalWrites();
});

test("ambiguous spoken driver names keep Unicode labels in an English selection and retain the chosen real reference", async () => {
  mode = "ambiguous";
  sourceLanguage = "zh";
  await db.query("update vehicles set driver='Shared driver 李'");
  const current = await session();
  await db.query("update voice_sessions set language='zh' where id=$1", [current.id]);
  const ambiguous = await turn(current, "Shared driver 在哪里？");
  assert.equal(ambiguous.body.pending?.kind, "selection");
  assert.ok(ambiguous.body.pending.choices!.length > 1);
  assert.equal(ambiguous.body.pending.language, "en");
  assert.match(ambiguous.body.reply, /^Which record do you mean/);
  assert.match(ambiguous.body.reply, /Shared driver 李/);
  assert.equal(planningCalls, 0);
  const selected = await turn(current, "two");
  assert.equal(selected.body.pending, null);
  assert.ok(selected.body.tower?.messages.some(message => message.parts?.some(part => part.type === "mention" && part.ref.id === ambiguous.body.pending!.choices![1].parts.find(part => part.type === "mention")?.ref.id)));
  await noOperationalWrites();
});

test("final operational voice requests are refused without calling operational executors", async () => {
  mode = "blocked";
  for (const text of ["Activate that policy", "Confirm the simulation", "Approve the route", "Acknowledge instructions", "Confirm the parcel handover"]) {
    const current = await session(); const result = await turn(current, text);
    assert.match(result.body.reply, /on-screen buttons/);
    assert.equal(result.body.pending, null);
  }
  assert.equal(planningCalls, 0);
  await noOperationalWrites();
});

test("receipt recovery after ending media never reexecutes a completed turn", async () => {
  const current = await session(); const result = await turn(current, "What is fleet status?");
  await store.endVoiceSession(current.id, current.browserId);
  const receipt = await routes.GET(new Request(`http://localhost/api/voice/turn?sessionId=${current.id}&itemId=${result.itemId}`, { headers: { cookie: current.cookie } }));
  assert.equal(receipt.status, 200); assert.equal((await receipt.json()).replay, true);
  assert.equal(planningCalls, 1);
  const unknown = await routes.GET(new Request(`http://localhost/api/voice/turn?sessionId=${current.id}&itemId=missing`, { headers: { cookie: current.cookie } }));
  assert.equal(unknown.status, 202); assert.equal(planningCalls, 1);
});

test("cross-browser turns, cross-origin requests, malformed interpretation, and oversized transcripts fail safely", async () => {
  const current = await session();
  const stranger = await routes.POST(new Request("http://localhost/api/voice/turn", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: current.id, itemId: randomUUID(), text: "What is status?" }) }));
  assert.ok(stranger.status >= 400);
  const foreign = await routes.POST(new Request("http://localhost/api/voice/turn", { method: "POST", headers: { "content-type": "application/json", origin: "https://foreign.invalid", cookie: current.cookie }, body: "{}" }));
  assert.equal(foreign.status, 403);
  const tooLong = await turn(current, "x".repeat(4001)); assert.equal(tooLong.response.status, 400);
  mode = "malformed";
  const malformed = await turn(current, "What is status?");
  assert.match(malformed.body.reply, /could not be interpreted/);
  await noOperationalWrites();
});

test("participant live questions share conversation-only history and create no recovery work", async () => {
  for (const role of ["driver", "customer"] as const) {
    const current = await session({ screen: role, participant: { role, id: role === "driver" ? "V1" : "D1" } });
    const result = await turn(current, role === "driver" ? "What is my saved vehicle information?" : "What is my saved delivery schedule?");
    assert.equal(result.response.status, 200, result.body.error);
    assert.equal(result.body.pending, null);
    assert.ok(result.body.page?.messages.some(message => message.kind === "answer"));
    await noOperationalWrites();
  }
});

test("participant read-back confirms one reviewed request and never approves fleet changes", async () => {
  mode = "participant-request";
  for (const role of ["driver", "customer"] as const) {
    const current = await session({ screen: role, participant: { role, id: role === "driver" ? "V1" : "D1" } });
    const first = await turn(current, role === "driver" ? "I am delayed thirty minutes." : "Please deliver today between noon and two.");
    assert.equal(first.body.pending?.kind, "request", first.body.reply);
    const before = await db.query("select count(*) from recovery_requests");
    const confirmed = await turn(current, "Yes, please.", { readbackId: first.body.pending!.id });
    assert.equal(confirmed.body.pending, null, confirmed.body.reply);
    assert.ok(confirmed.body.page?.snapshot.requests.some(request => request.participant.role === role && request.status === "ready"), confirmed.body.reply);
    assert.equal(Number((await db.query("select count(*) from recovery_requests")).rows[0].count), Number(before.rows[0].count) + 1);
    const repeated = await turn(current, "Yes, please.", { itemId: confirmed.itemId, readbackId: first.body.pending!.id });
    assert.equal(repeated.body.replay, true);
    assert.equal(Number((await db.query("select count(*) from recovery_requests")).rows[0].count), Number(before.rows[0].count) + 1);
    assert.equal((await db.query("select count(*) from solutions")).rows[0].count, "0");
  }
});

test("participant facts changing after read-back require a fresh confirmation", async () => {
  mode = "participant-request";
  const current = await session({ screen: "driver", participant: { role: "driver", id: "V1" } });
  const first = await turn(current, "I am delayed thirty minutes.");
  assert.ok(first.body.pending, first.body.reply);
  await db.query("update vehicles set driver='New assignment' where id='V1'");
  const changed = await turn(current, "yes", { readbackId: first.body.pending.id });
  assert.ok(changed.body.pending, changed.body.reply);
  assert.notEqual(changed.body.pending.id, first.body.pending.id);
  await noOperationalWrites();
});

test("foreign source detection and old session preferences never select foreign live Tower replies or clarification", async () => {
  sourceLanguage = "zh";
  const current = await session();
  await db.query("update voice_sessions set language='ms' where id=$1", [current.id]);
  const original = "请用中文告诉我车队目前的状态";
  const result = await turn(current, original);
  assert.equal(result.body.reply, "The current fleet overview is available in the verified result card.");
  assert.equal(result.body.spoken, result.body.reply);
  assert.ok(result.body.tower?.messages.some(message => message.role === "user" && message.content === original));
  mode = "tower-clarify";
  const clarification = await turn(current, "那个包裹呢？");
  assert.equal(clarification.body.reply, "Which exact delivery do you mean?");
  assert.equal(clarification.body.spoken, clarification.body.reply);
  assert.equal(clarification.body.tower?.messages.at(-1)?.result?.clarification?.question, clarification.body.reply);
  await noOperationalWrites();
});

test("English policy readback retains foreign captured source and cannot reuse legacy foreign authorization", async () => {
  sourceLanguage = "zh"; mode = "policy";
  const current = await session(), original = "优先级3的包裹保留原司机，除非原车辆故障";
  const first = await turn(current, original);
  assert.equal(first.body.pending?.language, "en");
  assert.equal(first.body.pending?.text, original);
  assert.match(first.body.reply, /Submit for review: Keep priority-3 parcels/);
  assert.equal(first.body.reply.includes(original), false);
  assert.equal(first.body.pending?.towerPlan?.plan.policy?.clauses[0].source, original);
  const legacy = { ...first.body.pending!, language: "zh", readback: "旧的中文确认内容" };
  await db.query("update voice_sessions set pending=$2,language='zh' where id=$1", [current.id, legacy]);
  const regenerated = await turn(current, "yes", { readbackId: legacy.id });
  assert.equal(regenerated.body.pending?.language, "en");
  assert.notEqual(regenerated.body.pending?.id, legacy.id);
  assert.equal(regenerated.body.tower?.messages.at(-1)?.result?.actions.length ?? 0, 0);
  const repeated = await turn(current, "yes", { interrupted: true, readbackId: regenerated.body.pending!.id });
  assert.equal(repeated.body.reply, regenerated.body.reply);
  assert.equal(repeated.body.spoken, regenerated.body.reply);
  const canceled = await turn(current, "cancel");
  assert.equal(canceled.body.reply, "Canceled. No request was submitted.");
  await noOperationalWrites();
});

test("participant foreign input keeps English information, corrections, readbacks and saved receipts on both live screens", async () => {
  sourceLanguage = "zh";
  for (const role of ["driver", "customer"] as const) {
    const current = await session({ screen: role, participant: { role, id: role === "driver" ? "V1" : "D1" } });
    await db.query("update voice_sessions set language='zh' where id=$1", [current.id]);
    mode = "question";
    const question = await turn(current, "请用中文解释已保存的信息");
    assert.equal(question.body.reply, "Your selected saved information is available.");
    assert.equal(question.body.spoken, question.body.reply);
    mode = "participant-blocked";
    const blocked = await turn(current, "直接批准路线");
    assert.equal(blocked.body.reply, "Your selected saved information is available.");
    assert.equal(blocked.body.pending, null);
    mode = "participant-request";
    const original = role === "driver" ? "我将延误三十分钟" : "请今天十二点到两点送达";
    const first = await turn(current, original);
    assert.equal(first.body.pending?.language, "en");
    assert.match(first.body.reply, /Confirm submission for dispatcher review only/);
    const corrected = await turn(current, "请保持这个时间");
    assert.equal(corrected.body.pending?.text, `${original}\nCorrection: 请保持这个时间`);
    assert.notEqual(corrected.body.pending?.id, first.body.pending?.id);
    const confirmed = await turn(current, "yes", { readbackId: corrected.body.pending!.id });
    assert.equal(confirmed.body.pending, null, confirmed.body.reply);
    assert.equal(confirmed.body.spoken, confirmed.body.reply);
    const request = confirmed.body.page?.snapshot.requests.find(request => request.participant.role === role);
    assert.equal(request?.originalText, corrected.body.pending?.text);
    assert.equal(request?.language, "en");
    assert.equal(request?.status, "ready");
    const replies = confirmed.body.page?.messages.filter(message => message.direction === "outbound" && message.requestId === request?.id);
    assert.deepEqual([...new Set(replies?.map(message => message.language))], ["en"]);
    assert.ok(confirmed.body.page?.messages.some(message => message.kind === "message" && message.text === corrected.body.pending?.text));
  }
  assert.equal((await db.query("select count(*) from solutions")).rows[0].count, "0");
});

test("foreign participant clarification is read back and saved in English without translating its original report", async () => {
  sourceLanguage = "ms"; mode = "participant-clarification";
  const current = await session({ screen: "driver", participant: { role: "driver", id: "V1" } });
  const original = "Saya masih tersangkut dalam kesesakan";
  const first = await turn(current, original);
  assert.equal(first.body.pending?.text, original);
  assert.match(first.body.reply, /English interpretation: “A delay was reported without its duration”/);
  assert.equal(first.body.pending?.language, "en");
  assert.equal(first.body.reply.includes(original), false);
  const confirmed = await turn(current, "yes", { readbackId: first.body.pending!.id });
  assert.equal(confirmed.body.pending, null, confirmed.body.reply);
  const request = confirmed.body.page?.snapshot.requests[0];
  assert.equal(request?.originalText, original);
  assert.equal(request?.language, "en");
  assert.equal(request?.status, "clarification");
  assert.equal(request?.intent, undefined);
  const replies = confirmed.body.page?.messages.filter(message => message.direction === "outbound" && message.requestId === request?.id);
  assert.deepEqual([...new Set(replies?.map(message => message.language))], ["en"]);
});
