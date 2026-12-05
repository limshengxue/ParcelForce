import assert from "node:assert/strict";
import { test } from "node:test";
import { archiveMessage, restoreMessages } from "../src/modules/agents/historyArchive";
import { isArchivedMessage } from "../src/modules/agents/historyValidation";
import { readChatStream } from "../src/modules/agents/chatClient";
import { loadChatSession, newChatSession, saveChatSession } from "../src/modules/agents/chatSession";
import { signRecovery, verifyRecovery } from "../src/modules/agents/historyRecovery";
import type { ChatEvent, ChatMessage } from "../src/modules/agents/chatTypes";
import type { HistoryThread } from "../src/modules/agents/historyTypes";
import { partsText, type MessagePart } from "../src/modules/agents/mentions";
import { chatRequestMessages } from "../src/modules/agents/chatClient";

const message: ChatMessage = { id: "assistant-message", role: "assistant", content: "A policy was proposed.", status: "complete", result: {
  status: "ready", answer: "A policy was proposed.", details: [], results: [],
  actions: [{ id: "proposed-action", kind: "activate_policy", label: "Activate policy", token: "private-live-approval", status: "pending" }],
} };
const thread: HistoryThread = { id: "new-fork-thread", heading: null, preview: "Second participant question", revision: 2, createdAt: "2026-12-04T00:00:00Z", lastMessageAt: "2026-12-04T00:00:01Z", completedReplies: 1, parentId: "original-thread", headingStatus: "queued", activeRunId: null };
function storage() { const data = new Map<string, string>(); return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); } }; }

test("archived policy proposals retain evidence but cannot replay live approvals", () => {
  const archived = archiveMessage(message, 2, "completed-run");
  assert.equal(isArchivedMessage(archived), true);
  assert.doesNotMatch(JSON.stringify(archived), /private-live-approval|\"token\"/);
  const restored = restoreMessages([archived])[0];
  assert.equal(restored.content, message.content);
  assert.equal(restored.historical, true);
  assert.deepEqual(restored.result?.actions, []);
  assert.equal(restored.historicalActions?.[0].label, "Activate policy");
  assert.equal(isArchivedMessage({ ...archived, actions: [{ ...archived.actions[0], token: "forged-approval" }] }), false);
});

test("admission metadata redirects a concurrent response into its actual conversation", async () => {
  const events: ChatEvent[] = [
    { type: "CUSTOM", name: "history.admitted", value: { thread, assistantId: message.id, forked: true, duplicate: false, messages: [archiveMessage(message, 2)], olderCursor: null } },
    { type: "CUSTOM", name: "history.saved", value: { thread, assistantId: message.id, forked: true, duplicate: false } },
    { type: "RUN_FINISHED", threadId: thread.id, runId: "second-run" },
  ];
  const received: ChatEvent[] = [], bytes = new TextEncoder().encode(events.map(e => `data: ${JSON.stringify(e)}\n\n`).join(""));
  const response = new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }), { headers: { "content-type": "text/event-stream" } });
  await readChatStream(response, event => received.push(event));
  const admitted = received.find(e => e.type === "CUSTOM" && e.name === "history.admitted");
  assert.ok(admitted?.type === "CUSTOM" && admitted.name === "history.admitted");
  assert.equal(admitted.value.thread.parentId, "original-thread");
  assert.equal(admitted.value.thread.id, "new-fork-thread");
  assert.equal(restoreMessages(admitted.value.messages!)[0].historicalActions?.[0].status, "pending");
  assert.equal(received.at(-1)?.type, "RUN_FINISHED");
});

test("unsaved signed response recovery survives reload without becoming a saved conversation", () => {
  const saved = storage(), session = newChatSession();
  session.unsaved = true;
  session.recovery = { threadId: session.threadId, runId: "failed-save-run", participantId: "tab-participant", message: archiveMessage(message, 0), token: "local-recovery-signature" };
  session.messages = restoreMessages([session.recovery.message]);
  session.draft = "Keep this unsent follow-up";
  saveChatSession(saved, session);
  const restored = loadChatSession(saved);
  assert.equal(restored.unsaved, true);
  assert.equal(restored.persisted, false);
  assert.equal(restored.recovery?.token, session.recovery.token);
  assert.equal(restored.draft, session.draft);
  assert.deepEqual(restored.messages[0].result?.actions, []);
});

test("response recovery rejects altered content or another conversation", () => {
  const old = process.env.AGENT_SERVICE_SECRET;
  process.env.AGENT_SERVICE_SECRET = "isolated-recovery-signing-key";
  try {
    const recovery = signRecovery("original-thread", "completed-run", "tab-participant", archiveMessage(message, 0));
    assert.equal(verifyRecovery(recovery).message.content, message.content);
    assert.throws(() => verifyRecovery({ ...recovery, threadId: "another-thread" }), /no longer matches/);
    assert.throws(() => verifyRecovery({ ...recovery, message: { ...recovery.message, content: "Changed outcome" } }), /no longer matches/);
    assert.throws(() => verifyRecovery({ ...recovery, token: recovery.token + "modified" }), /changed/);
  } finally { if (old === undefined) delete process.env.AGENT_SERVICE_SECRET; else process.env.AGENT_SERVICE_SECRET = old; }
});

test("tagged drafts and historical messages retain Unicode labels, ordering and exact assignment identities", () => {
  const parts: MessagePart[] = [
    { type: "text", text: "Compare " },
    { type: "mention", ref: { kind: "driver", id: "V1", label: "阿里 🚚", assignment: "阿里 🚚" } },
    { type: "text", text: " with " },
    { type: "mention", ref: { kind: "driver", id: "V2", label: "阿里 🚚", assignment: "阿里 🚚" } },
  ];
  const session = newChatSession(), saved = storage();
  session.draft = partsText(parts); session.draftParts = parts;
  session.messages = [{ id: "tagged-user", role: "user", content: session.draft, parts }];
  saveChatSession(saved, session);
  const loaded = loadChatSession(saved);
  assert.equal(loaded.draft, session.draft);
  assert.deepEqual(loaded.draftParts, parts);
  const archived = archiveMessage(loaded.messages[0], 1);
  assert.equal(isArchivedMessage(archived), true);
  const restored = restoreMessages([archived])[0];
  assert.deepEqual(restored.parts, parts);
  assert.equal(restored.historical, true);
  assert.equal(restored.parts?.[1].type === "mention" && restored.parts[1].ref.id, "V1");
  assert.equal(restored.parts?.[3].type === "mention" && restored.parts[3].ref.id, "V2");
});

test("ten repeated tags survive local recovery and context bounding while an eleventh cannot replace the saved draft", () => {
  const parts: MessagePart[] = Array.from({ length: 10 }, () => ({ type: "mention", ref: { kind: "delivery", id: "D1", label: "Parcel 一" } }));
  const session = newChatSession(), saved = storage();
  session.draft = partsText(parts); session.draftParts = parts;
  saveChatSession(saved, session);
  const messages = chatRequestMessages(Array.from({ length: 11 }, (_, i) => ({ id: String(i), role: "assistant" as const, content: "Older answer ".repeat(300) })), { id: "current-tags", role: "user", content: session.draft, parts });
  assert.equal(messages.at(-1)?.content, session.draft);
  assert.deepEqual(messages.at(-1)?.parts, parts);
  const tooMany = [...parts, parts[0]];
  assert.throws(() => saveChatSession(saved, { ...session, draft: partsText(tooMany), draftParts: tooMany }), /10 tags/);
  assert.deepEqual(loadChatSession(saved).draftParts, parts);
});

test("mismatched reference text fails recovery explicitly and malformed archived tags cannot enter a chat stream", async () => {
  const parts: MessagePart[] = [{ type: "mention", ref: { kind: "hub", id: "H1", label: "Hub One" } }];
  const session = newChatSession(), saved = storage();
  saved.setItem("tower.chat.v2", JSON.stringify({ ...session, draft: "Different text", draftParts: parts }));
  assert.throws(() => loadChatSession(saved), /draft tags are invalid/);
  const bad = { ...archiveMessage({ id: "bad-tag", role: "user", content: partsText(parts), parts }), parts: [{ type: "mention", ref: { kind: "hub", id: "OTHER", label: "Hub One" } }] };
  const event = { type: "CUSTOM", name: "history.admitted", value: { thread, assistantId: "assistant", forked: false, duplicate: false, messages: [bad], olderCursor: null } };
  const bytes = new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\ndata: ${JSON.stringify({ type: "RUN_FINISHED", threadId: thread.id, runId: "run" })}\n\n`);
  await assert.rejects(readChatStream(new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }), { headers: { "content-type": "text/event-stream" } }), () => {}), /invalid|malformed|incompatible/i);
});
