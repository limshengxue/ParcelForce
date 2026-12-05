import assert from "node:assert/strict";
import { test } from "node:test";
import { searchDrivers } from "../src/modules/recovery/driverSelection";
import { readDeliveryChange } from "../src/modules/routing/components/readDeliveryChange";
import { sapLine } from "../src/modules/routing/engine/solutionPayload";
import type { Hub, Vehicle } from "../src/shared/types";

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
