import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesFleetQuery } from "../src/modules/fleet/fleetSearch";
import { fleetCameraPadding, fleetCameraPoints } from "../src/modules/fleet/fleetCamera";
import type { FleetSceneProps } from "../src/modules/fleet/types";
import type { RoadRoute } from "../src/modules/navigation/types";

test("fleet search matches terms across plate, driver and status without case sensitivity", () => {
  assert.ok(matchesFleetQuery("  mei ACTIVE ", "TXO-4648", "Mei Ling", "active"));
  assert.ok(matchesFleetQuery("dlv-48221", "DLV-48221", "Petaling Jaya"));
  assert.ok(matchesFleetQuery("petaling hub", "SPX Petaling Jaya Hub"));
  assert.equal(matchesFleetQuery("Mei down", "TXO-4648", "Mei Ling", "active"), false);
  assert.equal(matchesFleetQuery("unknown", undefined, ""), false);
});

test("camera padding leaves usable map space beside desktop panels and above mobile sheets", () => {
  const desktop = fleetCameraPadding(1440, 800, true);
  assert.ok(desktop.left >= 396);
  assert.ok(1440 - desktop.left - desktop.right > 700);
  const mobile = fleetCameraPadding(375, 640, true);
  assert.ok(mobile.bottom >= 640 * 0.48);
  assert.ok(640 - mobile.top - mobile.bottom > 100);
  assert.ok(375 - mobile.left - mobile.right > 200);
  assert.ok(fleetCameraPadding(1440, 800, false).left < desktop.left);
  const docked = fleetCameraPadding(600, 800, true, true);
  assert.ok(docked.left < 100, "Docked panels must not reserve sidebar space twice");
  assert.ok(600 - docked.left - docked.right > 400);
  assert.ok(docked.bottom < 800 * 0.48, "A narrow desktop canvas must not get mobile-sheet padding");
});

test("camera includes route bends, intermediate stops and the selected location", () => {
  const scene = {
    hubs: [{ lat: 3, lng: 101 }, { lat: 4, lng: 102 }], roads: { results: {} },
    selectedLocation: { lat: 3.1, lng: 101.1 },
  } as unknown as FleetSceneProps;
  assert.deepEqual(fleetCameraPoints(scene), [[3.1, 101.1]]);
  const navigation = { vehicle: { lat: 3, lng: 101 }, stops: [{ lat: 3.2, lng: 101.2 }, { lat: 3.3, lng: 101.3 }] } as FleetSceneProps["navigation"];
  const route: RoadRoute = { provider: "TomTom", positions: [[3, 101], [3.15, 101.25], [3.3, 101.3]], distanceMeters: 1000, durationSeconds: 120, steps: [] };
  const routed = { ...scene, navigation, roads: { ...scene.roads, results: { navigation: { route } } } };
  assert.deepEqual(fleetCameraPoints(routed), [...route.positions, [3, 101], [3.2, 101.2], [3.3, 101.3]]);
  assert.deepEqual(fleetCameraPoints({ ...scene, selectedLocation: undefined }), [[3, 101], [4, 102]]);
});
