import assert from "node:assert/strict";
import { test } from "node:test";
import { mockHubs, mockLanes, mockVehicles, mockPlan, mockDeliveries } from "../src/lib/mock/seed";
import { seaConnections } from "../src/modules/navigation/seaConnections";
import { navigationStops } from "../src/modules/navigation/planStops";
import { MAX_ROAD_SNAP_METERS, type RoadResult } from "../src/modules/navigation/types";
const base = process.env.ROAD_ROUTE_TEST_URL;
// Provider requests can retry within a 45-second server budget.
const routeTimeout = 50_000;
const post = (body: unknown) => fetch(`${base}/api/road-routes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("live provider returns road bends and real instructions for the seeded hub pair", { skip: !base, timeout: routeTimeout }, async () => {
  const response = await post({ points: mockHubs.slice(0, 2).map(({ lat, lng }) => ({ lat, lng })) });
  assert.equal(response.status, 200);
  const result = await response.json() as RoadResult;
  assert.ok(result.route, result.error);
  assert.ok(result.route.positions.length > 20);
  assert.ok(result.route.distanceMeters > 8000);
  assert.ok(result.route.steps.length > 2);
  console.log(`Live ${result.route.provider}: ${result.route.positions.length} points, ${result.route.steps.length} instructions, ${result.route.distanceMeters} m`);
});

test("live provider navigates all four seeded vehicle stops in order", { skip: !base, timeout: routeTimeout }, async () => {
  const vehicle = mockVehicles[0], stops = navigationStops(vehicle, mockPlan, mockDeliveries);
  const response = await post({ points: [vehicle, ...stops].map(({ lat, lng }) => ({ lat, lng })) });
  const result = await response.json() as RoadResult;
  assert.ok(result.route, result.error);
  assert.ok(result.route.positions.length > 20);
  assert.ok(result.route.steps.length > 4);
  console.log(`Live four-stop ${result.route.provider}: ${(result.route.distanceMeters / 1000).toFixed(2)} km, ${result.route.positions.length} points`);
});

test("live disconnected peninsula-to-Borneo road link is unavailable", { skip: !base, timeout: routeTimeout }, async () => {
  const response = await post({ points: [mockHubs[0], mockHubs.find((h) => h.id === "H-KCH")!].map(({ lat, lng }) => ({ lat, lng })) });
  const result = await response.json() as RoadResult;
  assert.equal(result.route, undefined);
  assert.ok(result.error);
  assert.equal(result.retryable, false);
});

test("live API rejects invalid locations without requesting a route", { skip: !base }, async () => {
  const response = await post({ points: [{ lat: 300, lng: 101 }, { lat: 3, lng: 101 }] });
  assert.equal(response.status, 400);
});

test("live provider follows the Kuching to Kota Kinabalu road connection", { skip: !base, timeout: routeTimeout }, async () => {
  const points = ["H-KCH", "H-BKI"].map((id) => {
    const hub = mockHubs.find((hub) => hub.id === id)!;
    return { lat: hub.lat, lng: hub.lng };
  });
  const response = await post({ points });
  assert.equal(response.status, 200);
  const result = await response.json() as RoadResult;
  assert.ok(result.route, result.error);
  assert.ok(result.route.positions.length > 100);
  assert.ok(result.route.distanceMeters > 800_000);
  assert.equal(result.route.waypoints?.length, points.length);
  console.log(`Live Kuching–Kota Kinabalu ${result.route.provider}: ${(result.route.distanceMeters / 1000).toFixed(2)} km, ${result.route.positions.length} road points`);
});

test("live road routing reaches departure port and resumes from arrival port", { skip: !base, timeout: 2 * routeTimeout }, async () => {
  const connection = seaConnections(mockHubs, mockLanes)[0];
  for (const leg of connection.roadLegs) {
    const response = await post({ points: leg.points });
    const result = await response.json() as RoadResult;
    assert.ok(result.route, `${leg.label}: ${result.error}`);
    assert.ok(result.route.positions.length > 10);
    assert.ok(result.route.distanceMeters > 1000);
    console.log(`Live port road ${leg.label}: ${(result.route.distanceMeters / 1000).toFixed(2)} km, ${result.route.positions.length} road points`);
  }
});

test("Ipoh route finds bounded road access for its off-road demo parcel", { skip: !base, timeout: routeTimeout }, async () => {
  const vehicle = mockVehicles.find((v) => v.id === "V-IPH-1")!;
  const points = [vehicle, ...navigationStops(vehicle, mockPlan, mockDeliveries)].map(({ lat, lng }) => ({ lat, lng }));
  const response = await post({ points });
  const result = await response.json() as RoadResult;
  assert.ok(result.route, result.error);
  assert.equal(result.route.waypoints?.length, points.length);
  assert.ok(result.route.waypoints!.every((point) => point.distanceMeters <= MAX_ROAD_SNAP_METERS));
  assert.ok(result.route.waypoints!.some((point) => point.distanceMeters > 2000));
  assert.ok(result.route.positions.length > 20);
  console.log(`Live Ipoh road route: ${result.route.positions.length} road points; furthest access ${(Math.max(...result.route.waypoints!.map((p) => p.distanceMeters)) / 1000).toFixed(2)} km`);
});
