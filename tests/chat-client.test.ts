import assert from "node:assert/strict";
import test from "node:test";
import { chatRequestMessages, isChatToolResult, isClarification, MAX_MESSAGE, readChatStream } from "../src/modules/agents/chatClient";
import { boundChatSession, CHAT_STORAGE_KEY, invalidateChatActions, loadChatSession, newChatSession, saveChatSession } from "../src/modules/agents/chatSession";
import type { ChatEvent, ChatMessage, ChatResult } from "../src/modules/agents/chatTypes";
import { runTool } from "../src/modules/agents/towerTools";
import { greedy, solve } from "../src/modules/routing/engine/solver";
import { fleet, incident } from "./support/demo-fixtures";

const encoder = new TextEncoder();
const end: ChatEvent = { type: "RUN_FINISHED", threadId: "thread", runId: "run" };
function response(chunks: Uint8Array[]): Response {
  return new Response(new ReadableStream<Uint8Array>({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); } }), { headers: { "content-type": "text/event-stream" } });
}
function sse(events: ChatEvent[], newline = "\n"): Uint8Array {
  return encoder.encode(events.map((event) => `data: ${JSON.stringify(event)}${newline}${newline}`).join(""));
}
function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } };
}
const ready: ChatResult = { status: "ready", answer: "Policy ready to review.", results: [], details: [], actions: [
  { id: "pending", kind: "activate_policy", label: "Activate policy", token: "signed-preview", status: "pending" },
  { id: "completed", kind: "simulate_incident", label: "Simulate incident", token: "signed-incident", status: "done" },
] };

test("SSE reconstructs split UTF-8, CRLF and message/event boundaries", async () => {
  const expected: ChatEvent[] = [{ type: "RUN_STARTED", threadId: "thread", runId: "run" }, { type: "TEXT_MESSAGE_CONTENT", messageId: "message", delta: "Klang → 槟城" }, end];
  const bytes = sse(expected, "\r\n");
  const chunks = Array.from(bytes, (byte) => Uint8Array.of(byte));
  const events: ChatEvent[] = [];
  await readChatStream(response(chunks), (event) => events.push(event));
  assert.deepEqual(events, expected);
});

test("SSE accepts comment heartbeats and multi-line data without inventing progress", async () => {
  const body = ': keepalive\n\ndata: {"type":"RUN_FINISHED",\ndata: "threadId":"thread","runId":"run"}\n\n';
  const events: ChatEvent[] = [];
  await readChatStream(response([encoder.encode(body)]), (event) => events.push(event));
  assert.deepEqual(events, [end]);
});

test("broken, malformed and incompatible streams fail instead of remaining busy", async () => {
  await assert.rejects(readChatStream(response([sse([{ type: "STEP_STARTED", stepName: "Planning" }])]), () => {}), /interrupted/);
  await assert.rejects(readChatStream(response([encoder.encode("data: not-json\n\n")]), () => {}), /malformed event/);
  await assert.rejects(readChatStream(response([encoder.encode('data: {"type":"UNKNOWN"}\n\n')]), () => {}), /incompatible event/);
  await assert.rejects(readChatStream(response([encoder.encode(`data: ${"x".repeat(1024 * 1024)}`)]), () => {}), /size limit/);
  await assert.rejects(readChatStream(response([Uint8Array.of(0xff)]), () => {}));
});

test("aborting a quiet open stream releases it and reports interruption", async () => {
  let canceled = false;
  const stream = new ReadableStream<Uint8Array>({ cancel() { canceled = true; } });
  const controller = new AbortController();
  const consuming = readChatStream(new Response(stream, { headers: { "content-type": "text/event-stream" } }), () => {}, controller.signal);
  controller.abort();
  await assert.rejects(consuming, /interrupted/);
  assert.equal(canceled, true);
});

test("verified results arrive intact before terminal narration failure", async () => {
  const result: ChatResult = { status: "failed", answer: "Summary unavailable. Verified results are retained.", results: [{ id: "overview", tool: "state_summary", result: { scope: "shared", deliveries: 3, ok: 2, delayed: 1, critical: 0, vehiclesDown: [], incidents: [], busiestHubs: [], activePolicies: [], oneOffConstraints: [], activeConstraints: [], systemJ: 24 } }], actions: [], details: ["Narration failed"] };
  const expected: ChatEvent[] = [{ type: "CUSTOM", name: "tower.result", value: result }, { type: "RUN_ERROR", message: "Narration failed" }];
  const events: ChatEvent[] = [];
  await readChatStream(response([sse(expected)]), (event) => events.push(event));
  assert.deepEqual(events, expected);
});

test("malformed result-card data is rejected at the stream boundary", async () => {
  const malformed = { ...ready, results: [{ id: "list", tool: "list_deliveries", result: { deliveries: [{ id: "D-1", status: { fabricated: true } }] } }] };
  const body = `data: ${JSON.stringify({ type: "CUSTOM", name: "tower.result", value: malformed })}\n\n`;
  await assert.rejects(readChatStream(response([encoder.encode(body)]), () => {}), /incompatible event/);
});

test("reload preserves request, draft and completed actions while interrupting unfinished work", () => {
  const storage = memoryStorage();
  const session = newChatSession();
  session.draft = "Keep the original driver";
  session.clarification = { request: "Protect priority 3", answers: ["Original driver"], question: "Release when their vehicle is down?" };
  session.messages = [{ id: "reply", role: "assistant", content: ready.answer, status: "running", result: ready }];
  saveChatSession(storage, session);
  const restored = loadChatSession(storage);
  assert.equal(restored.threadId, session.threadId);
  assert.equal(restored.draft, session.draft);
  assert.deepEqual(restored.clarification, session.clarification);
  assert.equal(restored.messages[0].status, "interrupted");
  assert.deepEqual(restored.messages[0].result?.actions.map((action) => action.status), ["stale", "done"]);
});

test("editing permanently retires old approvals, including across reload", () => {
  const storage = memoryStorage();
  const session = newChatSession();
  session.messages = [{ id: "reply", role: "assistant", content: ready.answer, status: "complete", result: ready }];
  const edited = invalidateChatActions(session);
  saveChatSession(storage, edited);
  const restored = loadChatSession(storage);
  assert.deepEqual(restored.invalidatedActions, ["pending"]);
  assert.equal(restored.messages[0].result?.actions[1].status, "done");
  assert.equal(session.messages[0].result?.actions[0].status, "pending");
});

test("history stays bounded without discarding pending clarification context", () => {
  const session = newChatSession();
  session.clarification = { request: "Protect original assignments", answers: [], question: "Which priority?" };
  session.messages = Array.from({ length: 50 }, (_, index) => ({ id: String(index), role: index % 2 ? "assistant" as const : "user" as const, content: `Message ${index}`, status: "complete" as const }));
  const storage = memoryStorage();
  saveChatSession(storage, session);
  const restored = loadChatSession(storage);
  assert.equal(restored.messages[0].content, "Message 26");
  assert.equal(restored.messages.at(-1)?.content, "Message 49");
  assert.deepEqual(restored.clarification, session.clarification);
  assert.equal(boundChatSession(session).messages.length, 24);
});

test("unavailable or corrupt storage is explicit rather than silently claiming retention", () => {
  const storage = memoryStorage();
  storage.setItem(CHAT_STORAGE_KEY, "not-json");
  assert.throws(() => loadChatSession(storage), /could not be read/);
  const blocked = { getItem() { throw new Error("Storage blocked"); }, setItem() { throw new Error("Quota exceeded"); }, removeItem() {} };
  assert.throws(() => loadChatSession(blocked), /Storage blocked/);
  assert.throws(() => saveChatSession(blocked, newChatSession()), /Quota exceeded/);
});

test("request context drops oldest messages to preserve the complete newest request within the server budget", () => {
  const history: ChatMessage[] = Array.from({ length: 12 }, (_, index) => ({ id: String(index), role: index % 2 ? "assistant" : "user", content: String(index).padEnd(MAX_MESSAGE, "h") }));
  const request: ChatMessage = { id: "new", role: "user", content: "New request".padEnd(MAX_MESSAGE - 3, "n") + "END" };
  const messages = chatRequestMessages(history, request);
  assert.equal(messages.reduce((total, message) => total + message.content.length, 0), 24000);
  assert.deepEqual(messages.map((message) => message.id), ["7", "8", "9", "10", "11", "new"]);
  assert.deepEqual(messages.at(-1), request);
  const shortHistory = history.map((message) => ({ ...message, content: message.id }));
  assert.deepEqual(chatRequestMessages(shortHistory, request).map((message) => message.id), ["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "new"]);
});

test("oversize new requests and drafts fail explicitly instead of silently cutting instructions", () => {
  const request: ChatMessage = { id: "new", role: "user", content: "x".repeat(4001) };
  assert.throws(() => chatRequestMessages([], request), /at most 4000/);
  assert.equal(request.content.length, 4001);
  const session = { ...newChatSession(), draft: request.content };
  assert.throws(() => boundChatSession(session), /not been truncated/);
  assert.equal(session.draft, request.content);
  const messages = chatRequestMessages([{ id: "old", role: "assistant", content: "a".repeat(6000) }], { ...request, content: "Keep this request whole" });
  assert.equal(messages[0].content, "a".repeat(4000));
  assert.equal(messages[1].content, "Keep this request whole");
});

test("a stopped or failed blank reply cannot block the next request", () => {
  const history: ChatMessage[] = [
    { id: "question", role: "user", content: "Show the fleet" },
    { id: "stopped", role: "assistant", content: "", status: "interrupted" },
    { id: "failed", role: "assistant", content: " \n", status: "failed" },
  ];
  const request: ChatMessage = { id: "retry", role: "user", content: "Show the fleet again" };
  assert.deepEqual(chatRequestMessages(history, request), [history[0], request]);
  assert.equal(history.length, 3, "Visible history must remain available after interruption.");
});

test("the complete original request and eight clarification answers survive bounded history", () => {
  const session = newChatSession();
  session.clarification = { request: "original".padEnd(4000, "r"), question: "Which original vehicle?", answers: Array.from({ length: 8 }, (_, index) => String(index).padEnd(4000, "a")) };
  assert.equal(isClarification(session.clarification), true);
  assert.equal(isClarification({ ...session.clarification, answers: [...session.clarification.answers, "ninth"] }), false);
  session.messages = Array.from({ length: 30 }, (_, index) => ({ id: String(index), role: "user", content: "History" }));
  const storage = memoryStorage();
  saveChatSession(storage, session);
  assert.deepEqual(loadChatSession(storage).clarification, session.clarification);
});

test("what-if results accept actual minimal delivery samples and deterministic option metrics", () => {
  assert.equal(isChatToolResult({ id: "what-if", tool: "what_if", result: {
    scope: "preview", lifecycle: "preview", incident: "Truck V-PNG-1 broke down", affected: 1, affectedByPriority: { p1: 0, p2: 0, p3: 1 },
    sample: [{ id: "DLV-1", status: "critical" }], baselineJ: 40,
    recommended: { id: "reroute", title: "Reroute", J: 20, realCostRM: 12, onTime: "1/1", failed: 0, moves: 1, peakDriverPct: 50, peakHubPct: 40, violations: [] },
    options: [{ id: "reroute", title: "Reroute", J: 20, realCostRM: 12, onTime: "1/1", failed: 0, moves: 1, peakDriverPct: 50, peakHubPct: 40, violations: [] }],
  } }), true);
});

test("a real infeasible recovery result survives streaming without a fabricated recommendation", async () => {
  const state = fleet(); state.nowMin = 700;
  state.deliveries.forEach(d => { d.recovery = { date: "2026-12-04", hardWindowEnd: 660 }; });
  const output = await runTool("resolve", { targets: "all_affected" }, {
    state, policies: [], oneOff: [], rules: [], solve: async p => ({ ...greedy(p), solver: "fallback" }),
  }) as { feasible: boolean; recommendedId: string | null };
  assert.equal(output.feasible, false);
  assert.equal(output.recommendedId, null);
  const result: ChatResult = { status: "complete", answer: "No feasible plan is available.", results: [{ id: "resolve", tool: "resolve", result: output }], actions: [], details: [] };
  const received: ChatEvent[] = [], expected: ChatEvent[] = [{ type: "CUSTOM", name: "tower.result", value: result }, end];
  await readChatStream(response([sse(expected)]), event => received.push(event));
  assert.ok(received[0].type === "CUSTOM" && received[0].name === "tower.result");
  const evidence = received[0].value.results[0].result as typeof output;
  assert.equal(evidence.feasible, false);
  assert.equal(evidence.recommendedId, null);
  assert.equal(received.at(-1)?.type, "RUN_FINISHED");
  assert.equal(isChatToolResult({ ...result.results[0], result: { ...output, feasible: true } }), false);
});

test("actual structured fleet results survive the browser stream boundary and reject malformed provenance", async () => {
  const state = fleet(); state.incidents = [incident("preserved")];
  const policies = [{ id: "saved", text: "Exclude V2", active: true, compiledBy: "test", rules: [{ type: "exclude_vehicle" as const, vehicleIds: ["V2"] }] }];
  const data = await runTool("state_summary", {}, { state, policies, oneOff: [], rules: policies[0].rules, solve });
  const result: ChatResult = { status: "complete", answer: "The saved policy is active.", results: [{ id: "overview", tool: "state_summary", result: data }], actions: [], details: [] };
  const received: ChatEvent[] = [], expected: ChatEvent[] = [{ type: "CUSTOM", name: "tower.result", value: result }, end];
  await readChatStream(response([sse(expected)]), event => received.push(event));
  assert.deepEqual(received, expected);
  const output = data as Record<string, unknown>;
  assert.equal(output.totalHubs, state.hubs.length);
  assert.equal(output.totalVehicles, state.vehicles.length);
  for (const key of ["totalHubs", "totalVehicles", "scheduledDeliveries"]) {
    assert.equal(isChatToolResult({ ...result.results[0], result: { ...output, [key]: 0 } }), true);
    for (const invalid of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "2", null, true]) {
      const malformed = { ...result, results: [{ ...result.results[0], result: { ...output, [key]: invalid } }] };
      await assert.rejects(readChatStream(response([sse([{ type: "CUSTOM", name: "tower.result", value: malformed }, end])]), () => {}), /incompatible event/);
    }
  }
  const bad = structuredClone(result);
  const badOutput = bad.results[0].result;
  assert.ok(badOutput && typeof badOutput === "object" && "incidents" in badOutput && Array.isArray(badOutput.incidents));
  const badIncident = badOutput.incidents[0];
  assert.ok(badIncident && typeof badIncident === "object" && "source" in badIncident);
  badIncident.source = "unverified";
  await assert.rejects(readChatStream(response([sse([{ type: "CUSTOM", name: "tower.result", value: bad }, end])]), () => {}), /incompatible event/);
});

test("legacy chat migration preserves conversation, draft and clarification without replaying obsolete cards or approvals", () => {
  const storage = memoryStorage(), session = newChatSession();
  const legacy = { ...session, version: 1, draft: "Keep this draft", clarification: { request: "Protect parcels", answers: [], question: "Which priority?" }, messages: [{ id: "old-answer", role: "assistant", content: "The earlier fleet answer.", status: "complete", result: ready }], invalidatedActions: ["pending"] };
  storage.setItem("tower.chat.v1", JSON.stringify(legacy));
  const restored = loadChatSession(storage);
  assert.equal(restored.version, 2); assert.equal(restored.threadId, session.threadId);
  assert.equal(restored.draft, legacy.draft); assert.deepEqual(restored.clarification, legacy.clarification);
  assert.equal(restored.messages[0].content, legacy.messages[0].content);
  assert.equal(restored.messages[0].result, undefined); assert.deepEqual(restored.invalidatedActions, []);
  assert.match(restored.messages[0].progress!.at(-1)!, /fresh verified results/);
  assert.equal(storage.getItem("tower.chat.v1"), null);
  assert.equal(JSON.parse(storage.getItem(CHAT_STORAGE_KEY)!).version, 2);
  assert.equal(loadChatSession(storage).messages[0].content, legacy.messages[0].content);
});
