import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { connectTestDatabase, prepareTestDatabase, resetTestFleet, startFixtureGateway, testEnvironment, testRestUrl } from "./support/demo-stack";
import type { FixtureGateway } from "./support/demo-stack";
import type * as HistoryCollection from "../src/app/api/agents/history/route";
import type * as HistoryItem from "../src/app/api/agents/history/[threadId]/route";
import type * as HistoryUpdates from "../src/app/api/agents/history/updates/route";
import type { ArchivedMessage, HistoryAdmission, HistoryList, HistoryPage, HistoryThread } from "../src/modules/agents/historyTypes";

let client: Client, gateway: FixtureGateway;
let collection: typeof HistoryCollection;
let item: typeof HistoryItem;
let updates: typeof HistoryUpdates;
before(async () => {
  Object.assign(process.env, testEnvironment);
  client = await connectTestDatabase(); await prepareTestDatabase(client);
  gateway = await startFixtureGateway();
  // These handlers import the chat/solver boundary, which captures isolated endpoints on module load.
  collection = await import("../src/app/api/agents/history/route");
  item = await import("../src/app/api/agents/history/[threadId]/route");
  updates = await import("../src/app/api/agents/history/updates/route");
});
beforeEach(async () => { await resetTestFleet(client); });
after(async () => {
  if (gateway) { const closed = Promise.withResolvers<void>(); gateway.server.close(() => closed.resolve()); await closed.promise; }
  if (client) await client.end();
});
const request = (path: string, body?: unknown, method = "POST", origin = "http://localhost") => new Request(`http://localhost${path}`, { method, headers: { origin, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const message = (role: "user" | "assistant", content: string, status?: ArchivedMessage["status"]): ArchivedMessage => ({ id: randomUUID(), seq: 0, role, content, ...(status ? { status } : {}), actions: [] });
async function rpc<T>(name: string, args: unknown = {}): Promise<T> {
  const response = await fetch(`${testRestUrl}/rpc/${name}`, { method: "POST", headers: { authorization: `Bearer ${testEnvironment.SUPABASE_SECRET_KEY}`, "content-type": "application/json" }, body: JSON.stringify(args) });
  assert.ok(response.status === 200 || response.status === 204, await (!response.ok ? response.clone().text() : Promise.resolve(`Unexpected RPC status ${response.status}`)));
  return response.status === 204 ? null as T : response.json();
}
interface Submission {
  p_thread_id: string;
  p_run_id: string;
  p_participant_id: string;
  p_expected_revision: number;
  p_user: { id: string; content: string };
}
function submission(threadId: string = randomUUID(), revision = 0, participant: string = randomUUID(), content = "Inspect the fleet"): Submission {
  return { p_thread_id: threadId, p_run_id: randomUUID(), p_participant_id: participant, p_expected_revision: revision, p_user: { id: randomUUID(), content } };
}
const admit = (s: Submission) => rpc<HistoryAdmission>("chat_history_admit", s);
async function finish(s: Submission, admission: HistoryAdmission, content = "Verified fleet evidence", status: ArchivedMessage["status"] = "complete", extras: Partial<ArchivedMessage> = {}) {
  const assistant = { ...message("assistant", content, status), id: admission.assistantId, ...extras };
  return rpc<HistoryThread>("chat_history_complete", { p_thread_id: admission.thread.id, p_run_id: s.p_run_id, p_assistant: assistant });
}
async function load(id: string, before?: number, limit?: number): Promise<HistoryPage> {
  const query = new URLSearchParams(); if (before !== undefined) query.set("before", String(before)); if (limit) query.set("limit", String(limit));
  const response = await item.GET(new Request(`http://localhost/api/agents/history/${id}?${query}`), { params: { threadId: id } });
  assert.equal(response.status, 200, await (!response.ok ? response.clone().text() : Promise.resolve(""))); return response.json();
}
async function list(q = "", cursor?: string, limit = 30): Promise<HistoryList> {
  const query = new URLSearchParams({ q, limit: String(limit) }); if (cursor) query.set("cursor", cursor);
  const response = await collection.GET(new Request(`http://localhost/api/agents/history?${query}`)); assert.equal(response.status, 200); return response.json();
}
async function importThread(id: string, messages: unknown[]) {
  const response = await collection.POST(request("/api/agents/history", { threadId: id, messages }));
  assert.equal(response.status, 200, await (!response.ok ? response.clone().text() : Promise.resolve(""))); return response.json() as Promise<HistoryPage>;
}
async function rpcStatus(name: string, args: unknown, status: number) {
  const response = await fetch(`${testRestUrl}/rpc/${name}`, { method: "POST", headers: { authorization: `Bearer ${testEnvironment.SUPABASE_SECRET_KEY}`, "content-type": "application/json" }, body: JSON.stringify(args) });
  assert.equal(response.status, status, await response.text());
}

test("durable import is idempotent, strips credentials, preserves historical cards and interruptions, and paginates the entire transcript", async () => {
  const id = randomUUID(), actionId = randomUUID();
  const messages = Array.from({ length: 72 }, (_, i) => message(i % 2 ? "assistant" : "user", `Saved exchange ${i}`, i % 2 ? "complete" : undefined));
  messages[1] = { ...messages[1], progress: ["Checking routes", "Provider failed"], result: { status: "complete", answer: "Evidence", details: [], results: [{ id: "card", tool: "state_summary", result: { scope: "shared", deliveries: 4, ok: 4, delayed: 0, critical: 0, systemJ: 100, vehiclesDown: [], busiestHubs: [], incidents: [], activePolicies: [], oneOffConstraints: [], activeConstraints: [], token: "nested-secret", api_key: "private-key" } }] }, actions: [{ id: actionId, kind: "activate_policy", label: "Old proposal", status: "pending", token: "executable-secret" } as never] };
  messages[3] = { ...messages[3], status: "running" };
  const first = await importThread(id, messages), retry = await importThread(id, messages);
  assert.equal(first.thread.id, retry.thread.id); assert.equal(first.thread.revision, retry.thread.revision);
  assert.equal(first.thread.headingStatus, "queued");
  const transcript: ArchivedMessage[] = []; let page = await load(id, undefined, 13);
  for (;;) { transcript.unshift(...page.messages); if (page.olderCursor === null) break; page = await load(id, page.olderCursor, 13); }
  assert.deepEqual(transcript.map(m => m.content), messages.map(m => m.content));
  assert.equal(transcript[3].status, "interrupted"); assert.deepEqual(transcript[1].progress, ["Checking routes", "Provider failed"]);
  assert.equal(transcript[1].actions[0].status, "stale"); assert.equal(transcript[1].result?.results[0].tool, "state_summary");
  assert.doesNotMatch(JSON.stringify(transcript), /executable-secret|nested-secret|private-key/);
  const obsolete = await importThread(randomUUID(), [{ ...message("user", "Old local text"), draft: "unsent-private-draft" }, { ...message("assistant", "Legacy answer", "complete"), result: { obsolete: true, token: "obsolete-token" } }]);
  assert.equal(obsolete.messages[1].content, "Legacy answer"); assert.equal(obsolete.messages[1].result, undefined);
  assert.doesNotMatch(JSON.stringify(obsolete), /unsent-private-draft|obsolete-token/);
});

test("normal resume stays on the thread; only different-participant overlap forks the last completed snapshot and submission retries stay idempotent", async () => {
  const first = submission(), initial = await admit(first), complete = await finish(first, initial, "Completed baseline");
  const original = submission(first.p_thread_id, complete.revision, first.p_participant_id, "Original in-flight question"), a = await admit(original);
  await rpc("chat_history_checkpoint", { p_thread_id: a.thread.id, p_run_id: original.p_run_id, p_assistant: message("assistant", "Unfinished private context", "running") });
  const sameTab = submission(a.thread.id, a.thread.revision, original.p_participant_id, "Extra click");
  await rpcStatus("chat_history_admit", sameTab, 409);
  const overlap = submission(a.thread.id, complete.revision, randomUUID(), "Independent overlapping question");
  const [fork, duplicate] = await Promise.all([admit(overlap), admit(overlap)]);
  assert.equal(fork.thread.id, duplicate.thread.id); assert.equal([fork.duplicate, duplicate.duplicate].filter(Boolean).length, 1);
  assert.notEqual(fork.thread.id, a.thread.id); assert.equal(fork.thread.parentId, a.thread.id); assert.equal(fork.thread.completedReplies, 0);
  assert.deepEqual(fork.messages.filter(m => m.role === "user").map(m => m.content), [first.p_user.content, overlap.p_user.content]);
  assert.doesNotMatch(JSON.stringify(fork.messages), /Original in-flight question|Unfinished private context/);
  const retryOriginal = await admit(original); assert.equal(retryOriginal.thread.id, a.thread.id); assert.equal(retryOriginal.duplicate, true);
  const originalDone = await finish(original, a, "Original finished"); await finish(overlap, fork, "Separate finished");
  const stale = submission(a.thread.id, complete.revision, randomUUID(), "Stale non-overlapping question"); await rpcStatus("chat_history_admit", stale, 409);
  const resumed = await admit(submission(a.thread.id, originalDone.revision, randomUUID(), "Normal continuation")); assert.equal(resumed.thread.id, a.thread.id); assert.equal(resumed.forked, false);
  assert.equal((await list()).threads.length, 2);
});

test("abandoned runs restore as Interrupted; explicit interrupt resolves fork identity and late completion cannot rewrite interrupted output", async () => {
  const s = submission(), a = await admit(s);
  await rpc("chat_history_checkpoint", { p_thread_id: a.thread.id, p_run_id: s.p_run_id, p_assistant: message("assistant", "Partial saved output", "running") });
  await client.query("update chat_history_runs set lease_until=clock_timestamp()-interval '1 second' where id=$1", [s.p_run_id]);
  const restored = await load(a.thread.id); assert.equal(restored.thread.activeRunId, null); assert.equal(restored.messages.at(-1)?.status, "interrupted");
  await finish(s, a, "Late success"); assert.equal((await load(a.thread.id)).messages.at(-1)?.content, "Partial saved output");
  assert.equal((await load(a.thread.id)).thread.completedReplies, 0);
  const next = submission(a.thread.id, restored.thread.revision), running = await admit(next), other = submission(a.thread.id, restored.thread.revision), fork = await admit(other);
  const interrupted = await item.POST(request(`/api/agents/history/${a.thread.id}`, { runId: other.p_run_id, participantId: other.p_participant_id }), { params: { threadId: a.thread.id } });
  assert.equal(interrupted.status, 200); assert.equal((await interrupted.json()).thread.id, fork.thread.id);
  assert.equal((await load(running.thread.id)).thread.activeRunId, next.p_run_id); assert.equal((await load(fork.thread.id)).messages.at(-1)?.status, "interrupted");
});

test("signed-snapshot recovery finalizes an interrupted latest run once and rejects changed or superseded recovery", async () => {
  const s = submission(), a = await admit(s), assistant = { ...message("assistant", "Recovered generated answer", "complete"), id: a.assistantId };
  await client.query("update chat_history_runs set lease_until=clock_timestamp()-interval '1 second' where id=$1", [s.p_run_id]);
  assert.equal((await load(a.thread.id)).messages.at(-1)?.status, "interrupted");
  const args = { p_thread_id: a.thread.id, p_run_id: s.p_run_id, p_participant_id: s.p_participant_id, p_assistant: assistant };
  const recovered = await rpc<HistoryThread>("chat_history_recover", args), retry = await rpc<HistoryThread>("chat_history_recover", args);
  assert.equal(recovered.completedReplies, 1); assert.equal(retry.revision, recovered.revision);
  await rpcStatus("chat_history_recover", { ...args, p_assistant: { ...assistant, content: "Changed answer" } }, 409);
  await admit(submission(a.thread.id, recovered.revision)); await rpcStatus("chat_history_recover", args, 409);
});

test("heading search is literal, case insensitive, heading-only and applied before pagination; publication does not change activity ordering", async () => {
  const target = randomUUID(); await importThread(target, [message("user", "TRUCK %_ punctuation"), message("assistant", "body-only unique needle", "complete")]);
  for (let i = 0; i < 5; i++) await importThread(randomUUID(), [message("user", `Newer topic ${i}`)]);
  const all: string[] = []; let cursor: string | undefined;
  do { const page = await list("", cursor, 2); all.push(...page.threads.map(t => t.id)); cursor = page.nextCursor ?? undefined; } while (cursor);
  assert.equal(new Set(all).size, 6); assert.equal(all.at(-1), target);
  assert.deepEqual((await list("truck %_", undefined, 1)).threads.map(t => t.id), [target]);
  assert.equal((await list("body-only unique needle")).threads.length, 0); assert.equal((await list("does-not-match")).threads.length, 0);
  const before = await load(target), job = await rpc<{ id: string }>("chat_history_claim_heading", { p_worker_id: "search-test" });
  assert.equal((await rpc<{ published: boolean }>("chat_history_finish_heading", { p_job_id: job.id, p_heading: "Changed heading" })).published, true);
  const after = await load(target); assert.equal(after.thread.lastMessageAt, before.thread.lastMessageAt); assert.equal(after.thread.revision, before.thread.revision);
  assert.equal((await list("truck %_")).threads.length, 0); assert.deepEqual((await list("CHANGED HEADING")).threads.map(t => t.id), [target]);
  assert.deepEqual((await list()).threads.map(t => t.id), all);
});

test("heading failures retry only on completed activity, regular 5/10 checkpoints persist, and duplicate completions cannot enqueue duplicate attempts", async () => {
  const s = submission(), a = await admit(s), initial = await rpc<{ id: string }>("chat_history_claim_heading", { p_worker_id: "cadence-test" });
  await rpc("chat_history_finish_heading", { p_job_id: initial.id, p_error: "Provider unavailable" });
  assert.equal((await load(a.thread.id)).thread.heading, null); await list(); await load(a.thread.id);
  assert.equal(await rpc("chat_history_claim_heading", { p_worker_id: "restart" }), null);
  let thread = await finish(s, a, "Clarification is a completed reply"), job = await rpc<{ id: string; messages: { content: string }[] }>("chat_history_claim_heading", { p_worker_id: "cadence-test" });
  assert.ok(job); await rpc("chat_history_finish_heading", { p_job_id: job.id, p_heading: "Recovered first heading" });
  for (let n = 2; n <= 10; n++) {
    const next = submission(thread.id, thread.revision, randomUUID(), `Topic question ${n}`), accepted = await admit(next);
    thread = await finish(next, accepted, `Topic answer ${n}`); const duplicate = await finish(next, accepted, `Topic answer ${n}`); assert.equal(duplicate.completedReplies, n);
    const claimed = await rpc<{ id: string; messages: { content: string }[] } | null>("chat_history_claim_heading", { p_worker_id: "cadence-test" });
    if (n === 5 || n === 10) {
      assert.ok(claimed); assert.equal(claimed.messages.length, 10);
      assert.match(claimed.messages.at(-1)!.content, new RegExp(`Topic answer ${n}`));
      if (n === 10) assert.doesNotMatch(JSON.stringify(claimed.messages), /Topic (question|answer) [1-5]"/);
      await rpc("chat_history_finish_heading", { p_job_id: claimed.id, p_heading: `Heading at ${n}` });
      assert.equal(await rpc("chat_history_claim_heading", { p_worker_id: "duplicate-delivery" }), null);
    } else assert.equal(claimed, null);
  }
  const failed = submission(thread.id, thread.revision), fa = await admit(failed); thread = await finish(failed, fa, "Failure is evidence", "failed");
  const interrupted = submission(thread.id, thread.revision), ia = await admit(interrupted); thread = await finish(interrupted, ia, "Interrupted evidence", "interrupted");
  assert.equal(thread.completedReplies, 10); assert.equal(await rpc("chat_history_claim_heading", { p_worker_id: "cadence-test" }), null);
});

test("latest heading wins; failed refresh keeps old heading; abandoned claims wait for activity and a retry at reply five is deduplicated", async () => {
  const s = submission(), a = await admit(s), old = await rpc<{ id: string }>("chat_history_claim_heading", { p_worker_id: "old-worker" });
  let thread = await finish(s, a);
  for (let n = 2; n <= 5; n++) { const next = submission(thread.id, thread.revision), accepted = await admit(next); thread = await finish(next, accepted); }
  const current = await rpc<{ id: string }>("chat_history_claim_heading", { p_worker_id: "new-worker" });
  await rpc("chat_history_finish_heading", { p_job_id: current.id, p_heading: "Current topic" });
  assert.equal((await rpc<{ published: boolean }>("chat_history_finish_heading", { p_job_id: old.id, p_heading: "Obsolete topic" })).published, false);
  assert.equal((await load(thread.id)).thread.heading, "Current topic");
  for (let n = 6; n <= 10; n++) { const next = submission(thread.id, thread.revision), accepted = await admit(next); thread = await finish(next, accepted); }
  const refresh = await rpc<{ id: string }>("chat_history_claim_heading", { p_worker_id: "abandoned-worker" });
  await client.query("update chat_history_heading_jobs set lease_until=clock_timestamp()-interval '1 second' where id=$1", [refresh.id]);
  assert.equal(await rpc("chat_history_claim_heading", { p_worker_id: "restart" }), null);
  assert.equal((await load(thread.id)).thread.heading, "Current topic"); assert.equal((await load(thread.id)).thread.headingStatus, "failed");
  const next = submission(thread.id, thread.revision), accepted = await admit(next); thread = await finish(next, accepted);
  const retry = await rpc<{ id: string }>("chat_history_claim_heading", { p_worker_id: "retry-worker" }); assert.ok(retry);
  await rpc("chat_history_finish_heading", { p_job_id: retry.id, p_heading: "Recovered refreshed topic" });
  assert.equal((await load(thread.id)).thread.heading, "Recovered refreshed topic");
  // Separate conversation: the failed initial title and regular fifth checkpoint are one event.
  const other = submission(), admitted = await admit(other); let otherThread = await finish(other, admitted);
  const pending = await rpc<{ id: string }>("chat_history_claim_heading", { p_worker_id: "fifth-retry" });
  for (let n = 2; n <= 4; n++) { const send = submission(otherThread.id, otherThread.revision), accepted = await admit(send); otherThread = await finish(send, accepted); }
  await rpc("chat_history_finish_heading", { p_job_id: pending.id, p_error: "Failed just before checkpoint" });
  const fifth = submission(otherThread.id, otherThread.revision), fifthAccepted = await admit(fifth); await finish(fifth, fifthAccepted);
  assert.ok(await rpc("chat_history_claim_heading", { p_worker_id: "fifth-retry" })); assert.equal(await rpc("chat_history_claim_heading", { p_worker_id: "fifth-retry" }), null);
});

test("delete permanently erases content and queued/running work; stale callbacks cannot resurrect it and copies and operational state remain independent", async () => {
  const s = submission(), a = await admit(s), beforeFleet = await client.query("select id from policies order by id");
  const heading = await rpc<{ id: string }>("chat_history_claim_heading", { p_worker_id: "deleted-worker" });
  const overlap = submission(a.thread.id, 0), fork = await admit(overlap); await finish(overlap, fork, "Independent copy survives");
  const deleted = await collection.DELETE(request("/api/agents/history", { threadId: a.thread.id }, "DELETE")); assert.equal(deleted.status, 200);
  assert.equal((await item.GET(new Request(`http://localhost/api/agents/history/${a.thread.id}`), { params: { threadId: a.thread.id } })).status, 404);
  const reimport = await collection.POST(request("/api/agents/history", { threadId: a.thread.id, messages: [message("user", "Resurrect")] })); assert.equal(reimport.status, 404);
  await rpcStatus("chat_history_admit", s, 404);
  await rpcStatus("chat_history_complete", { p_thread_id: a.thread.id, p_run_id: s.p_run_id, p_assistant: message("assistant", "Late answer", "complete") }, 404);
  await rpcStatus("chat_history_checkpoint", { p_thread_id: a.thread.id, p_run_id: s.p_run_id, p_assistant: message("assistant", "Late progress", "running") }, 404);
  assert.equal((await rpc<{ published: boolean }>("chat_history_finish_heading", { p_job_id: heading.id, p_heading: "Late heading" })).published, false);
  assert.equal((await load(fork.thread.id)).messages.at(-1)?.content, "Independent copy survives");
  assert.deepEqual((await client.query("select id from policies order by id")).rows, beforeFleet.rows);
  assert.equal((await list()).threads.length, 1);
  assert.equal((await client.query("select count(*)::int as n from chat_history_heading_jobs where thread_id=$1", [a.thread.id])).rows[0].n, 0);
  const removedCopy = await collection.DELETE(request("/api/agents/history", { threadId: fork.thread.id }, "DELETE")); assert.equal(removedCopy.status, 200);
  // A retry through its still-known original identity cannot recreate a deleted fork.
  await rpcStatus("chat_history_admit", overlap, 404);
});

test("unprivileged REST clients cannot read hidden job inputs or invoke history writes, and browser mutations enforce origin/JSON", async () => {
  const s = submission(), a = await admit(s);
  for (const table of ["chat_history_threads", "chat_history_messages", "chat_history_runs", "chat_history_heading_jobs", "chat_history_tombstones"]) {
    const response = await fetch(`${testRestUrl}/${table}?select=*`, { headers: { authorization: `Bearer ${testEnvironment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}` } });
    assert.ok([401, 403].includes(response.status), `${table}: ${response.status}`);
  }
  for (const [name, args] of [["chat_history_delete", { p_thread_id: a.thread.id }], ["chat_history_claim_heading", { p_worker_id: "browser" }], ["chat_history_admit", submission()]] as const) {
    const response = await fetch(`${testRestUrl}/rpc/${name}`, { method: "POST", headers: { authorization: `Bearer ${testEnvironment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}`, "content-type": "application/json" }, body: JSON.stringify(args) });
    assert.ok([401, 403, 404].includes(response.status), `${name}: ${response.status}`);
  }
  assert.equal((await collection.DELETE(request("/api/agents/history", { threadId: a.thread.id }, "DELETE", "https://evil.example"))).status, 403);
  assert.equal((await collection.POST(new Request("http://localhost/api/agents/history", { method: "POST", body: "{}" }))).status, 415);
  assert.equal((await collection.POST(request("/api/agents/history", { threadId: randomUUID(), messages: [] }))).status, 400);
  assert.equal((await list()).threads.length, 1);
});

test("policy confirmation and its archived receipt commit together, remain idempotent, and do not mutate operational state on stale previews", async () => {
  const s = submission(), a = await admit(s), actionId = randomUUID();
  const thread = await finish(s, a, "Policy ready for approval", "complete", {
    actions: [{ id: actionId, kind: "activate_policy", label: "Activate verified policy", status: "pending" }],
  });
  const args = {
    p_thread_id: thread.id, p_run_id: s.p_run_id, p_action_id: actionId,
    p_expected_fleet: await rpc("demo_tools_snapshot"), p_expected_policies: [],
    p_policy: { text: "Keep priority-3 parcels on their original vehicle", rules: [{ type: "forbid_move", priority: 3 }], compiled_by: "test" },
    p_incident: null, p_clear_ids: [],
  };
  const confirmed = await rpc<{ policy: { id: string }; alreadyCompleted: boolean }>("confirm_chat_history_action", args);
  assert.equal(confirmed.policy.id, actionId); assert.equal(confirmed.alreadyCompleted, false);
  const saved = await load(thread.id);
  assert.equal(saved.messages.at(-1)?.actions[0].status, "done");
  assert.equal(saved.messages.at(-1)?.actions[0].outcome?.policyId, actionId);
  assert.equal(saved.thread.revision, thread.revision + 1);
  const again = await rpc<{ alreadyCompleted: boolean }>("confirm_chat_history_action", args);
  assert.equal(again.alreadyCompleted, true); assert.equal((await load(thread.id)).thread.revision, saved.thread.revision);
  const next = submission(thread.id, saved.thread.revision), accepted = await admit(next), staleId = randomUUID();
  const current = await finish(next, accepted, "New proposal", "complete", { actions: [{ id: staleId, kind: "activate_policy", label: "Second policy", status: "pending" }] });
  await rpcStatus("confirm_chat_history_action", args, 409);
  await rpcStatus("confirm_chat_history_action", { ...args, p_run_id: next.p_run_id, p_action_id: staleId, p_expected_policies: [] }, 409);
  assert.equal((await client.query("select count(*)::int as n from policies")).rows[0].n, 1);
  assert.equal((await load(current.id)).messages.at(-1)?.actions[0].status, "stale");
  await collection.DELETE(request("/api/agents/history", { threadId: current.id }, "DELETE"));
  assert.equal((await client.query("select id from policies")).rows[0].id, actionId);
});

test("verified read-only handoff outcomes are archived once without replaying an operational action", async () => {
  const s = submission(), a = await admit(s), actionId = randomUUID();
  const thread = await finish(s, a, "Recovery options", "complete", { actions: [{ id: actionId, kind: "open_resolve", label: "Open recovery", status: "pending" }] });
  const args = { p_thread_id: thread.id, p_run_id: s.p_run_id, p_action_id: actionId, p_outcome: { persisted: false, message: "Recovery options opened.", token: "must-not-store" } };
  await rpc("chat_history_record_action", args); const saved = await load(thread.id);
  await rpc("chat_history_record_action", args);
  assert.equal((await load(thread.id)).thread.revision, saved.thread.revision);
  assert.deepEqual(saved.messages.at(-1)?.actions[0].outcome, { persisted: false, message: "Recovery options opened." });
  assert.equal((await client.query("select count(*)::int as n from solutions")).rows[0].n, 0);
  assert.equal((await client.query("select count(*)::int as n from incident_log")).rows[0].n, 0);
});

test("deleting only a conflict copy leaves its original usable but permanently rejects the original submission retry", async () => {
  const s = submission(), original = await admit(s), overlap = submission(original.thread.id, 0), copy = await admit(overlap);
  await collection.DELETE(request("/api/agents/history", { threadId: copy.thread.id }, "DELETE"));
  await rpcStatus("chat_history_admit", overlap, 404);
  const done = await finish(s, original, "Original survives");
  const continued = await admit(submission(done.id, done.revision));
  assert.equal(continued.thread.id, original.thread.id); assert.equal((await list()).threads.length, 1);
});

test("explicit cancellation cannot be relabeled as a completed response by a late recovery snapshot", async () => {
  const s = submission(), a = await admit(s);
  await rpc("chat_history_interrupt", { p_thread_id: a.thread.id, p_run_id: s.p_run_id, p_participant_id: s.p_participant_id });
  await rpcStatus("chat_history_recover", { p_thread_id: a.thread.id, p_run_id: s.p_run_id, p_participant_id: s.p_participant_id, p_assistant: message("assistant", "Late canceled answer", "complete") }, 409);
  assert.equal((await load(a.thread.id)).messages.at(-1)?.status, "interrupted");
  assert.equal((await load(a.thread.id)).thread.completedReplies, 0);
});

test("a stale admission after lease expiration requests resynchronization instead of creating an overlap copy", async () => {
  const s = submission(), a = await admit(s);
  await client.query("update chat_history_runs set lease_until=clock_timestamp()-interval '1 second' where id=$1", [s.p_run_id]);
  const rejected = await rpc<{ error: string; status: number }>("chat_history_admit", submission(a.thread.id, a.thread.revision));
  assert.equal(rejected.status, 409); assert.match(rejected.error, /Reload/);
  const restored = await load(a.thread.id);
  assert.equal(restored.thread.activeRunId, null); assert.equal(restored.messages.at(-1)?.status, "interrupted");
  assert.equal((await list()).threads.length, 1);
});

test("batched visible heading updates return metadata only, omit deleted IDs, and never create work on a read", async () => {
  const s = submission(), a = await admit(s), removed = randomUUID();
  await importThread(removed, [message("user", "Delete this heading")]);
  await collection.DELETE(request("/api/agents/history", { threadId: removed }, "DELETE"));
  const job = await rpc<{ id: string }>("chat_history_claim_heading", { p_worker_id: "visible-headings" });
  await rpc("chat_history_finish_heading", { p_job_id: job.id, p_heading: "Published visible heading" });
  const response = await updates.GET(new Request(`http://localhost/api/agents/history/updates?${new URLSearchParams({ ids: [a.thread.id, removed, randomUUID(), a.thread.id].join(",") })}`));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.version, 1); assert.equal(body.threads.length, 1); assert.equal(body.threads[0].heading, "Published visible heading");
  assert.equal(body.threads[0].id, a.thread.id); assert.equal(body.messages, undefined); assert.equal(body.threads[0].messages, undefined);
  assert.equal(await rpc("chat_history_claim_heading", { p_worker_id: "read-does-not-retry" }), null);
  assert.equal((await updates.GET(new Request(`http://localhost/api/agents/history/updates?${new URLSearchParams({ ids: Array.from({ length: 101 }, () => randomUUID()).join(",") })}`))).status, 400);
});

test("interrupting before admission permanently cancels that run without deleting the shared conversation", async () => {
  const s = submission(), a = await admit(s), done = await finish(s, a, "Shared baseline remains");
  const canceled = submission(done.id, done.revision);
  const response = await item.POST(request(`/api/agents/history/${done.id}`, { runId: canceled.p_run_id, participantId: canceled.p_participant_id }), { params: { threadId: done.id } });
  assert.equal(response.status, 404);
  await rpcStatus("chat_history_admit", canceled, 404);
  const preserved = await load(done.id);
  assert.equal(preserved.messages.length, 2); assert.equal(preserved.messages.at(-1)?.content, "Shared baseline remains");
  assert.equal(preserved.thread.revision, done.revision); assert.equal(preserved.thread.activeRunId, null);
  const next = await admit(submission(done.id, done.revision));
  assert.equal(next.thread.id, done.id); assert.equal(next.forked, false);
});
