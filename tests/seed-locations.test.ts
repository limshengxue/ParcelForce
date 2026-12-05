import assert from "node:assert/strict";
import test from "node:test";
import { mockDeliveries, mockHubs, mockVehicles } from "../src/lib/mock/seed";

// Inland Perai/Juru corridor, east of the strait shown in the reported map.
for (const [id, records] of [
  ["H-PNG", mockHubs],
  ["V-PNG-2", mockVehicles],
  ["DLV-48224", mockDeliveries],
  ["DLV-48221", mockDeliveries],
] as const) {
  test(`${id} is on the Penang mainland, not in the strait`, () => {
    const location = records.find((record) => record.id === id);
    assert.ok(location, `${id} must exist`);
    assert.ok(location.lat >= 5.30 && location.lat <= 5.38, `${id}: outside Perai/Juru`);
    assert.ok(location.lng >= 100.423 && location.lng <= 100.439, `${id}: outside the inland corridor`);
  });
}
