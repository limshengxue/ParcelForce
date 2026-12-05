import assert from "node:assert/strict";
import { test } from "node:test";
import { searchDrivers } from "../src/modules/recovery/driverSelection";
import { botReplyText } from "../src/modules/recovery/botReply";
import { groupRecoveryQueue, REVIEW_STATUSES } from "../src/modules/recovery/reviewQueue";
import { readDeliveryChange } from "../src/modules/routing/components/readDeliveryChange";
import { sapLine } from "../src/modules/routing/engine/solutionPayload";
import type { Hub, Vehicle } from "../src/shared/types";
import type { RecoveryRequest } from "../src/modules/recovery/types";

const hubs: Hub[] = [{ id: "H-KLG", name: "Shah Alam", type: "hub", lat: 0, lng: 0, capacity: 100, load: 0 }];
const first: Vehicle = { id: "V-KLG-3", hubId: "H-KLG", driver: "Rachel Ádams", plate: "RTX-2993", model: "Van", lat: 0, lng: 0, speedFactor: 1, capacity: 10 };
const vehicles = [first, { ...first, id: "V-KLG-4", plate: "ABC-1234" }, { ...first, id: "V-UNKNOWN", hubId: "H-UNKNOWN", driver: "Mei Ling" }];

test("driver search accepts names, plates, vehicle IDs and hub names", () => {
  for (const query of ["rachel adams", "RTX2993", "v-klg-3", "Shah Alam RTX"]) {
    const found = searchDrivers(vehicles, hubs, query);
    assert.ok(found.some(v => v.id === first.id), query);
  }
  assert.equal(searchDrivers(vehicles, hubs, "adams").length, 2);
  assert.deepEqual(searchDrivers(vehicles, hubs, "Mei H-UNKNOWN").map(v => v.id), ["V-UNKNOWN"]);
  assert.deepEqual(searchDrivers(vehicles, hubs, "not a driver"), []);
  assert.equal(searchDrivers(vehicles, hubs, " ").length, 3);
});

test("session log presents vehicle IDs and hub changes without inventing confirmations", () => {
  const record = readDeliveryChange(sapLine({ id: "DLV-48221", text: "driver V-PNG-1 → V-PNG-2, hub H-PNG → H-IPH" }));
  assert.equal(record.id, "DLV-48221");
  assert.equal(record.label, "Vehicle and hub changed");
  assert.equal(record.vehicle, "V-PNG-1 → V-PNG-2");
  assert.equal(record.hub, "H-PNG → H-IPH");
});

test("unassigned and unknown records remain explicit", () => {
  const record = readDeliveryChange(sapLine({ id: "DLV-48222", text: "left unassigned" }));
  assert.equal(record.unassigned, true);
  assert.equal(record.vehicle, null);
  assert.equal(record.label, "No vehicle assigned");
  assert.equal(readDeliveryChange("unexpected log").label, "Details unavailable");
});

test("legacy AI replies show the question or answer without processing details", () => {
  const question = "What delivery date or receiving window works for you?";
  const clarification = `Correction: Tomorrow. Missing information: ${question} Report anchored at 2026-12-05 10:00 Asia/Kuala_Lumpur (UTC+08:00). Say yes to submit this request.`;
  const answer = "Your receiving window is 09:00–11:23 Malaysia time. No arrival time is confirmed.";
  const savedContext = "Parcel DLV-48201: SPXMY7100037. Saved delivery date 2026-12-05. Receiving window 09:00–11:23.";
  assert.equal(botReplyText(clarification), question);
  const chineseQuestion = "您希望改到哪天、哪个时段收货？";
  assert.equal(botReplyText(`按原文提交尚不完整的报告。缺少的信息：${chineseQuestion} 报告基准时间 2026-12-05 10:00 Asia/Kuala_Lumpur (UTC+08:00)。请说确认以提交此请求。`), chineseQuestion);
  assert.equal(botReplyText(`${answer}\n\n${savedContext}`), answer);
});

test("ordinary replies retain their complete text and paragraph breaks", () => {
  const answer = "Your request was saved.\n\nThe dispatcher will review it.";
  assert.equal(botReplyText(answer), answer);
  assert.equal(botReplyText("Please tell me what is missing. Missing information: an exact date."), "Please tell me what is missing. Missing information: an exact date.");
});

test("operator review lists urgent breakdowns first and separates requests awaiting replies", () => {
  const request = (id: string, status: RecoveryRequest["status"], hour: string, intent?: RecoveryRequest["intent"]): RecoveryRequest => ({
    id, status, version: 1, participant: { role: "driver", id: "V1" }, originalText: "", english: "", language: "en",
    createdAt: `2026-12-05T${hour}:00:00Z`, simulationAt: { date: "2026-12-05", minute: 600 }, intent,
  });
  const queue = [
    request("ready", "ready", "10"),
    request("waiting", "clarification", "13"),
    request("urgent", "ready", "09", { type: "breakdown", until: { date: "2026-12-05", minute: 780 } }),
    request("manual", "manual_review", "11"),
    request("saved", "approved", "12"),
  ];
  const groups = groupRecoveryQueue(queue);
  assert.deepEqual(groups.review.map(({ id }) => id), ["urgent", "manual", "ready"]);
  assert.deepEqual(groups.waiting.map(({ id }) => id), ["waiting"]);
  assert.deepEqual(groups.other.map(({ id }) => id), ["saved"]);
  assert.deepEqual(REVIEW_STATUSES, ["ready", "manual_review"]);
});
