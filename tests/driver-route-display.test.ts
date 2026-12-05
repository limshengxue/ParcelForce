import assert from "node:assert/strict";
import { test } from "node:test";
import { deliveryWindow, taskNeedsRoute } from "../src/modules/recovery/routeDisplay";
import type { Delivery, FleetState } from "../src/shared/types";
import type { RecoveryTask } from "../src/modules/recovery/types";

const delivery: Delivery = { id: "D1", label: "P1", lat: 0, lng: 0, windowStart: 600, promiseEnd: 720, serviceMin: 5, priority: 3, units: 1, vehicleId: "V1", hubId: "H1", atHub: false, origVehicleId: "V1", origHubId: "H1" };

test("delivery window is a promise, not an invented ETA", () => {
  assert.equal(deliveryWindow(delivery), "Receiving window 10:00–12:00 MYT");
  assert.equal(deliveryWindow({ ...delivery, recovery: { date: "2026-12-05" } }), "5 Dec 2026 · Time not agreed");
  assert.equal(deliveryWindow({ ...delivery, recovery: { date: "2026-12-05", hardWindowEnd: 780 } }), "5 Dec 2026 · Receiving window 10:00–13:00 MYT");
});

test("parcel tasks require their own routed stop and a non-null ETA", () => {
  const task: RecoveryTask = { id: "T1", kind: "collection", deliveryIds: ["D1"], vehicleId: "V1", fromId: "V2", toId: "V1", lat: 0, lng: 0, status: "pending", planRevision: "R1" };
  const fleet: FleetState = { nowMin: 600, hubs: [], lanes: [], vehicles: [], deliveries: [], plan: {}, incidents: [] };
  assert.equal(taskNeedsRoute(task, fleet), true);
  fleet.routeTasks = { V1: [{ kind: "collection", deliveryIds: ["D1"], taskId: "OTHER", lat: 0, lng: 0, eta: 600 }] };
  assert.equal(taskNeedsRoute(task, fleet), true);
  fleet.routeTasks.V1[0].taskId = "T1";
  fleet.routeTasks.V1[0].eta = null;
  assert.equal(taskNeedsRoute(task, fleet), true);
  fleet.routeTasks.V1[0].eta = 0;
  assert.equal(taskNeedsRoute(task, fleet), false);
  assert.equal(taskNeedsRoute({ ...task, status: "confirmed" }, { ...fleet, routeTasks: undefined }), false);
});
