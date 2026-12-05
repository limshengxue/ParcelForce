import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeRecoveryMessages } from "../src/modules/recovery/messageHistory";
import type { SavedRecoveryMessage } from "../src/modules/recovery/types";

function saved(id: string, sequence: number, updates: Partial<SavedRecoveryMessage> = {}): SavedRecoveryMessage {
  return { id, sequence, participant: { role: "customer", id: "D1" }, direction: "inbound", kind: "question", text: "What is my saved schedule?", language: "en", createdAt: "2026-12-05T04:00:00.000Z", simulationAt: { date: "2026-12-05", minute: 600 }, ...updates };
}

test("a same-millisecond question remains before its answer despite reverse UUID order", () => {
  const question = saved("ffffffff-ffff-4fff-afff-ffffffffffff", 10);
  const answer = saved("00000000-0000-4000-8000-000000000000", 11, { kind: "answer", direction: "outbound", text: "No confirmed arrival time is available." });
  assert.deepEqual(mergeRecoveryMessages([], [question, answer]).map(message => message.direction), ["inbound", "outbound"]);
});

test("older pages and repeated live updates retain saved order and current acknowledgements across clock skew", () => {
  const previous = [saved("current-instruction", 30, { kind: "instruction", direction: "outbound" }), saved("newest", 40)];
  const incoming = [
    saved("oldest", 10, { createdAt: "2026-12-05T04:01:00.000Z" }),
    saved("older", 20, { createdAt: "2026-12-05T04:01:00.000Z" }),
    saved("current-instruction", 30, { kind: "instruction", direction: "outbound", acknowledgedAt: "2026-12-05T04:02:00.000Z" }),
  ];
  const merged = mergeRecoveryMessages(previous, incoming);
  assert.deepEqual(merged.map(message => message.id), ["oldest", "older", "current-instruction", "newest"]);
  assert.equal(merged.find(message => message.id === "current-instruction")!.acknowledgedAt, "2026-12-05T04:02:00.000Z");
  assert.deepEqual(mergeRecoveryMessages(merged, incoming), merged);
});
