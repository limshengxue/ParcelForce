import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import type { Client } from "pg";
import { connectTestDatabase, prepareTestDatabase, resetTestFleet, startFixtureGateway, testEnvironment, testRestUrl, type FixtureGateway } from "./support/demo-stack";
import { fleet, incident } from "./support/demo-fixtures";
import { partsText, type EntityReference, type MentionSearchPage, type MessagePart } from "../src/modules/agents/mentions";
import type { ChatRunInput } from "../src/modules/agents/chatTypes";
import type { HistoryAdmission, HistoryPage } from "../src/modules/agents/historyTypes";
import type * as MentionRoute from "../src/app/api/agents/mentions/route";
import type * as MentionServer from "../src/modules/agents/mentionsServer";

let client: Client, gateway: FixtureGateway, route: typeof MentionRoute, server: typeof MentionServer;
before(async () => {
  Object.assign(process.env, testEnvironment);
  client = await connectTestDatabase(); await prepareTestDatabase(client);
  gateway = await startFixtureGateway();
  // Handler imports transitively capture optimizer/provider endpoints; load only after isolated env setup.
  route = await import("../src/app/api/agents/mentions/route");
  server = await import("../src/modules/agents/mentionsServer");
});
beforeEach(async () => { gateway.setDatabaseAvailable(true); await resetTestFleet(client); });
after(async () => {
  if (gateway) { const closed = Promise.withResolvers<void>(); gateway.server.close(() => closed.resolve()); await closed.promise; }
  if (client) await client.end();
});
async function search(q = "", kind = "all", cursor?: string): Promise<MentionSearchPage> {
  const query = new URLSearchParams({ q, kind }); if (cursor) query.set("cursor", cursor);
  const response = await route.GET(new Request(`http://localhost/api/agents/mentions?${query}`));
  assert.equal(response.status, 200, response.ok ? "" : await response.clone().text());
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response.json();
}
async function rpc<T>(name: string, args: unknown = {}, status = 200): Promise<T> {
  const response = await fetch(`${testRestUrl}/rpc/${name}`, { method: "POST", headers: { authorization: `Bearer ${testEnvironment.SUPABASE_SECRET_KEY}`, "content-type": "application/json" }, body: JSON.stringify(args) });
  assert.equal(response.status, status, response.ok ? "" : await response.clone().text());
  return response.status === 204 ? null as T : response.json();
}
function tagged(ref: EntityReference): MessagePart { return { type: "mention", ref }; }
function state(): ChatRunInput["state"] { return { fleet: fleet(), policies: [], oneOff: [{ type: "max_moves", value: 2 }] }; }

// Query values are bound and punctuation never acquires wildcard meaning.
test("live categories use literal case-insensitive exact, prefix, substring and plate matching", async () => {
  await client.query("update deliveries set label=case id when 'D1' then 'ALPHA' when 'D2' then 'Alpha next' when 'D3' then 'xAlpha' else 'literal %_\\ token' end");
  await client.query("update vehicles set driver='Same Name',plate=case id when 'V1' then 'AB-123' else 'AB-124' end");
  assert.deepEqual((await search("aLpHa", "delivery")).items.map(i => i.ref.id), ["D1", "D2", "D3"]);
  assert.deepEqual((await search("%_\\", "delivery")).items.map(i => i.ref.id), ["D4"]);
  const drivers = (await search("same name", "driver")).items;
  assert.deepEqual(drivers.map(i => i.ref.id), ["V1", "V2"]);
  assert.equal(drivers[0].ref.assignment, "Same Name"); assert.match(drivers[0].detail, /V1.*AB-123/);
  assert.deepEqual((await search("ab-124", "driver")).items.map(i => i.ref.id), ["V2"]);
  assert.deepEqual((await search("test HUB", "hub")).items.map(i => i.ref.id), ["H"]);
  assert.equal((await search("not-a-real-target")).items.length, 0);
});

test("All fairly interleaves available kinds and reaches rows beyond twenty with query-bound cursors", async () => {
  const s = fleet();
  for (let n = 0; n < 27; n++) s.deliveries.push({ ...s.deliveries[0], id: `PAGE-${String(n).padStart(2, "0")}`, label: `Page ${n}` });
  s.incidents = [{ id: "breakdown", type: "breakdown", label: "Active manual", vehicleId: "V1", logId: randomUUID() }];
  await resetTestFleet(client, s);
  const first = await search();
  assert.equal(first.items.length, 20); assert.ok(first.nextCursor);
  assert.deepEqual(first.items.slice(0, 4).map(i => i.ref.kind), ["incident", "delivery", "driver", "hub"]);
  const ids: string[] = first.items.map(i => `${i.ref.kind}:${i.ref.id}`);
  let cursor: string | null = first.nextCursor;
  while (cursor) { const page = await search("", "all", cursor); ids.push(...page.items.map(i => `${i.ref.kind}:${i.ref.id}`)); cursor = page.nextCursor; }
  assert.equal(ids.length, 35); assert.equal(new Set(ids).size, 35); assert.ok(ids.includes("delivery:PAGE-26"));
  assert.deepEqual((await search()).items, first.items);
  for (const query of [new URLSearchParams({ q: "different", kind: "all", cursor: first.nextCursor }), new URLSearchParams({ q: "", kind: "hub", cursor: first.nextCursor }), new URLSearchParams({ cursor: first.nextCursor + "x" })]) {
    assert.equal((await route.GET(new Request(`http://localhost/api/agents/mentions?${query}`))).status, 400);
  }
});

test("only active recorded incident UUIDs are suggested, including manual and TomTom; down centres remain selectable", async () => {
  const s = fleet(), manualId = randomUUID(), tomtomId = randomUUID();
  s.hubs[0].type = "center";
  s.incidents = [{ id: "hub_down", type: "hub_down", label: "Manual centre down", hubId: "H", logId: manualId }, { ...incident("live-jam"), logId: tomtomId }];
  await resetTestFleet(client, s);
  const resolvedId = randomUUID();
  await client.query("insert into incident_log(id,category,label,status) values($1,'traffic','Resolved hidden','resolved')", [resolvedId]);
  const page = await search("", "incident");
  assert.deepEqual(new Set(page.items.map(i => i.ref.id)), new Set([manualId, tomtomId]));
  assert.equal((await search("TRF-TEST", "incident")).items.length, 0);
  assert.equal((await search("Resolved", "incident")).items.length, 0);
  assert.equal((await search("jam-first", "incident")).items.length, 0);
  const hub = (await search("", "hub")).items[0]; assert.match(hub.detail, /Centre/);
  const checked = await server.resolveMentions([tagged(page.items.find(i => i.ref.id === tomtomId)!.ref), tagged(hub.ref)], state());
  assert.equal(checked.resolved[0].record.id, tomtomId); assert.equal(checked.resolved[0].record.fleetIncidentId, "tomtom:live-jam");
  assert.equal(checked.resolved[0].record.lifecycle, "active"); assert.equal(checked.resolved[1].record.down, true);
  assert.doesNotMatch(JSON.stringify(checked.resolved), /geometry|coordinates|sourceData|test-provider-key/);
});

test("resolution canonicalizes current labels and assignments, uses authoritative fleet/policies and retains clock and clarification", async () => {
  await client.query("update deliveries set label='Current delivery',parcel_units=7 where id='D1'");
  await client.query("insert into policies(text,rules,status) values('Current policy','[]','active')");
  const supplied = state(); supplied.fleet.nowMin = 713;
  supplied.clarification = { request: "Which one?", answers: ["This one"], question: "Confirm scope" };
  const parts: MessagePart[] = [{ type: "text", text: "Inspect " }, tagged({ kind: "delivery", id: "D1", label: "Untrusted stale label" }), tagged({ kind: "delivery", id: "D1", label: "Other stale label" })];
  const checked = await server.resolveMentions(parts, supplied);
  assert.equal(checked.resolved.length, 1); assert.equal(checked.resolved[0].ref.label, "Current delivery");
  assert.equal(checked.resolved[0].record.units, 7); assert.match(partsText(checked.parts), /Current delivery/);
  assert.equal(checked.state.fleet.deliveries.find(d => d.id === "D1")!.units, 7);
  assert.equal(checked.state.fleet.nowMin, 713); assert.deepEqual(checked.state.oneOff, supplied.oneOff);
  assert.deepEqual(checked.state.clarification, supplied.clarification); assert.equal(checked.state.policies[0].text, "Current policy");
  assert.equal(parts[1].type === "mention" && parts[1].ref.label, "Untrusted stale label");
});

test("tagged context projects scheduled work, custody and vehicle availability without initializing recovery", async () => {
  const parts: MessagePart[] = [tagged({ kind: "delivery", id: "D1", label: "D1" }), tagged({ kind: "driver", id: "V1", label: "V1", assignment: "V1" })];
  await server.resolveMentions(parts, state());
  assert.equal((await client.query("select count(*)::integer n from recovery_state")).rows[0].n, 0);
  const original = fleet(), delivery = original.deliveries[0];
  const recovery = { revision: 1, initialDate: "2026-12-04", clock: { date: "2026-12-04", minute: 600, timeZone: "Asia/Kuala_Lumpur" },
    schedules: [{ deliveryId: delivery.id, date: "2026-12-05", originalDate: "2026-12-04", originalWindowStart: delivery.windowStart, originalPromiseEnd: delivery.promiseEnd, requestId: "reschedule" }],
    custody: [{ deliveryId: delivery.id, holderType: "vehicle", holderId: "V1" }], tasks: [],
    availability: [{ vehicleId: "V1", kind: "breakdown", until: { date: "2026-12-04", minute: 780 }, requestId: "breakdown" }] };
  await client.query("insert into recovery_state(id,data) values(true,$1)", [JSON.stringify(recovery)]);
  const checked = await server.resolveMentions(parts, state());
  const parcel = checked.resolved.find(row => row.ref.kind === "delivery")!;
  const driver = checked.resolved.find(row => row.ref.kind === "driver")!;
  assert.equal(parcel.record.scheduledDate, "2026-12-05");
  assert.equal(parcel.record.excludedFromToday, true);
  assert.equal(parcel.record.custodyId, "V1");
  assert.equal(checked.state.fleet.deliveries[0].recovery?.excluded, true);
  assert.ok(!checked.state.fleet.plan.V1.includes("D1"));
  assert.equal(driver.record.availableMin, 780);
  assert.equal(driver.record.recoveryUnavailable, true);
  await client.query("begin read only");
  try {
    const snapshot = (await client.query("select public.mention_context_snapshot() data")).rows[0].data;
    assert.equal(snapshot.recovery.revision, recovery.revision);
    assert.equal(snapshot.snapshot.recoveryRevision, recovery.revision);
  } finally { await client.query("rollback"); }
});

test("combined clarification keeps all ninety occurrences, deduplicates records, and bounds related IDs without changing the exact count", async () => {
  const s = fleet();
  for (let n = 0; n < 23; n++) s.deliveries.push({ ...s.deliveries[0], id: `RELATED-${n}` });
  await resetTestFleet(client, s);
  const ref = (await search("V1", "driver")).items.find(i => i.ref.id === "V1")!.ref;
  const parts = Array.from({ length: 90 }, () => tagged(ref));
  const checked = await server.resolveMentions(parts, state());
  assert.equal(checked.parts.length, 90); assert.equal(checked.resolved.length, 1);
  assert.equal(checked.resolved[0].relatedDeliveryIds.length, 20); assert.equal(checked.resolved[0].relatedDeliveryCount, 26);
});

test("stale references identify every invalid chip ordinal, including conflicting assignments on one vehicle", async () => {
  const activeId = randomUUID();
  await client.query("insert into incident_log(id,category,label,status) values($1,'traffic','Old jam','resolved')", [activeId]);
  const parts: MessagePart[] = [{ type: "text", text: "Compare " }, tagged({ kind: "driver", id: "V1", label: "V1", assignment: "V1" }), { type: "text", text: " and " }, tagged({ kind: "driver", id: "V1", label: "Old driver", assignment: "Previous driver" }), tagged({ kind: "delivery", id: "GONE", label: "Deleted delivery" }), tagged({ kind: "incident", id: activeId, label: "Old jam" })];
  await assert.rejects(server.resolveMentions(parts, state()), (error: unknown) => {
    assert.ok(error instanceof server.MentionValidationError); assert.equal(error.status, 422);
    assert.deepEqual(error.issues.map(i => i.index), [1, 2, 3]);
    assert.match(error.issues[0].reason, /driver.*changed/i); assert.match(error.issues[1].reason, /deleted/i); assert.match(error.issues[2].reason, /resolved/i);
    return true;
  });
  assert.equal((await client.query("select count(*)::int n from chat_history_threads")).rows[0].n, 0);
});

test("search and authoritative resolution report actual database outages, not empty success", async () => {
  for (const query of ["q=" + "x".repeat(201), "kind=parcel", "cursor=forged"]) assert.equal((await route.GET(new Request(`http://localhost/api/agents/mentions?${query}`))).status, 400);
  gateway.setDatabaseAvailable(false);
  try {
    const response = await route.GET(new Request("http://localhost/api/agents/mentions?q=D1"));
    assert.equal(response.status, 503); assert.match((await response.json()).error, /retry/i);
    await assert.rejects(server.resolveMentions([tagged({ kind: "delivery", id: "D1", label: "D1" })], state()), (error: unknown) => error instanceof Error && "status" in error && error.status === 503);
  } finally { gateway.setDatabaseAvailable(true); }
});

test("mention RPCs and history replay are invoker-only and denied to public, anon and authenticated", async () => {
  const functions = ["mention_search", "mention_context_snapshot", "chat_history_utf16_length", "chat_history_safe_parts", "chat_history_safe_message", "chat_history_replay", "chat_history_admit"];
  const rows = (await client.query("select proname,prosecdef,has_function_privilege('anon',oid,'execute') anon,has_function_privilege('authenticated',oid,'execute') authenticated,has_function_privilege('service_role',oid,'execute') service from pg_proc where pronamespace='public'::regnamespace and proname=any($1::text[])", [functions])).rows;
  assert.equal(rows.length, functions.length);
  for (const row of rows) { assert.equal(row.prosecdef, false); assert.equal(row.anon, false); assert.equal(row.authenticated, false); assert.equal(row.service, true); }
  const response = await fetch(`${testRestUrl}/rpc/mention_search`, { method: "POST", headers: { authorization: `Bearer ${testEnvironment.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}`, "content-type": "application/json" }, body: "{}" });
  assert.ok(response.status === 401 || response.status === 403, `Expected denied public RPC, received ${response.status}`);
});

test("durable tags retain display evidence, strip credentials and reject mismatched content and invalid parts", async () => {
  const ref: EntityReference = { kind: "driver", id: "V1", label: "Historical driver", assignment: "Original assignment" };
  const parts = [tagged(ref)], content = partsText(parts);
  const saved = await rpc<{ parts: MessagePart[] }>("chat_history_safe_message", { p_message: { id: randomUUID(), role: "user", content, parts: [{ ...parts[0], token: "outer-secret", ref: { ...ref, api_key: "inner-secret" } }], token: "message-secret" }, p_seq: 1 });
  assert.deepEqual(saved.parts, parts); assert.doesNotMatch(JSON.stringify(saved), /secret|api_key|token/);
  for (const invalid of [
    { content: "Not equivalent", parts },
    { content, parts: [{ type: "mention", ref: { kind: "driver", id: "V1", label: "Historical driver" } }] },
    { content, parts: [{ type: "mention", ref: { kind: "parcel", id: "V1", label: "Historical driver" } }] },
    { content: partsText(Array.from({ length: 11 }, () => parts[0])), parts: Array.from({ length: 11 }, () => parts[0]) },
    { content, parts: [{ type: "mention", ref: { kind: "driver", id: "V1", label: "Historical driver", assignment: "Original assignment", html: "<b>unsafe</b>" } }] },
  ]) await rpc("chat_history_safe_message", { p_message: { id: randomUUID(), role: "user", ...invalid }, p_seq: 1 }, 400);
});

test("request hashes replay original tagged submissions after canonical refresh, enforce identity and honor deletion", async () => {
  const originalParts = [tagged({ kind: "delivery", id: "D1", label: "Selected old name" })], acceptedParts = [tagged({ kind: "delivery", id: "D1", label: "Canonical name" })];
  const originalContent = partsText(originalParts), requestHash = createHash("sha256").update(JSON.stringify({ content: originalContent, parts: originalParts })).digest("hex");
  const args = { p_thread_id: randomUUID(), p_run_id: randomUUID(), p_participant_id: randomUUID(), p_expected_revision: 0, p_user: { id: randomUUID(), content: partsText(acceptedParts), parts: acceptedParts, requestHash } };
  const replayArgs = { p_thread_id: args.p_thread_id, p_run_id: args.p_run_id, p_participant_id: args.p_participant_id, p_user_id: args.p_user.id, p_request_hash: requestHash, p_content: originalContent };
  assert.equal(await rpc("chat_history_replay", replayArgs), null);
  const accepted = await rpc<HistoryAdmission>("chat_history_admit", args);
  const replay = await rpc<HistoryAdmission>("chat_history_replay", replayArgs);
  assert.equal(replay.duplicate, true); assert.equal(replay.assistantId, accepted.assistantId);
  assert.ok("parts" in replay.messages[0]); assert.deepEqual(replay.messages[0].parts, acceptedParts);
  const duplicate = await rpc<HistoryAdmission>("chat_history_admit", { ...args, p_user: { ...args.p_user, content: originalContent, parts: originalParts } });
  assert.equal(duplicate.duplicate, true); assert.equal(duplicate.messages[0].content, partsText(acceptedParts));
  for (const changed of [{ p_request_hash: "f".repeat(64) }, { p_participant_id: randomUUID() }, { p_user_id: randomUUID() }, { p_thread_id: randomUUID() }]) await rpc("chat_history_replay", { ...replayArgs, ...changed }, 409);
  await rpc("chat_history_admit", { ...args, p_user: { ...args.p_user, requestHash: "f".repeat(64) } }, 409);
  await rpc("chat_history_delete", { p_thread_id: accepted.thread.id }, 204);
  await rpc("chat_history_replay", replayArgs, 404); await rpc("chat_history_admit", args, 404);
});

test("legacy content identity and tagged overlap copies preserve their existing history invariants", async () => {
  const args = { p_thread_id: randomUUID(), p_run_id: randomUUID(), p_participant_id: randomUUID(), p_expected_revision: 0, p_user: { id: randomUUID(), content: "Legacy question" } };
  const admitted = await rpc<HistoryAdmission>("chat_history_admit", args);
  const replayArgs = { p_thread_id: args.p_thread_id, p_run_id: args.p_run_id, p_participant_id: args.p_participant_id, p_user_id: args.p_user.id, p_request_hash: null, p_content: "Legacy question" };
  assert.equal((await rpc<HistoryAdmission>("chat_history_replay", replayArgs)).duplicate, true);
  await rpc("chat_history_replay", { ...replayArgs, p_content: "Changed content" }, 409);
  const parts = [tagged({ kind: "hub", id: "H", label: "Historic hub" })];
  const overlap = { ...args, p_run_id: randomUUID(), p_participant_id: randomUUID(), p_user: { id: randomUUID(), content: partsText(parts), parts } };
  const fork = await rpc<HistoryAdmission>("chat_history_admit", overlap);
  assert.equal(fork.forked, true); assert.notEqual(fork.thread.id, admitted.thread.id);
  const forkPage = await rpc<HistoryPage>("chat_history_load", { p_thread_id: fork.thread.id });
  assert.ok("parts" in forkPage.messages[0]); assert.deepEqual(forkPage.messages[0].parts, parts);
  await rpc("chat_history_interrupt", { p_thread_id: admitted.thread.id, p_run_id: overlap.p_run_id, p_participant_id: overlap.p_participant_id });
  const restored = await rpc<HistoryPage>("chat_history_load", { p_thread_id: fork.thread.id });
  assert.ok("parts" in restored.messages[0]); assert.deepEqual(restored.messages[0].parts, parts);
});

test("Unicode labels obey portable UTF-16 bounds without splitting a displayed character", async () => {
  const supplementary = String.fromCodePoint(0x10400), name = "x".repeat(199) + supplementary;
  await client.query("update deliveries set label=$1 where id='D1'", [name]);
  const selected = (await search("D1", "delivery")).items[0].ref;
  assert.equal(selected.label, "x".repeat(199));
  const checked = await server.resolveMentions([tagged(selected)], state());
  assert.deepEqual(checked.resolved[0].ref, selected);
  const parts = [tagged({ kind: "hub", id: "H", label: supplementary.repeat(101) })];
  await rpc("chat_history_safe_message", { p_message: { id: randomUUID(), role: "user", content: partsText(parts), parts }, p_seq: 1 }, 400);
  const text = supplementary.repeat(2001);
  await rpc("chat_history_safe_message", { p_message: { id: randomUUID(), role: "user", content: text, parts: [{ type: "text", text }] }, p_seq: 1 }, 400);
});
