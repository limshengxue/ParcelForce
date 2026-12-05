import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePoints, tomtomRoute, osrmRoute, roadRoute } from "../src/modules/navigation/server";
import { navigationStops } from "../src/modules/navigation/planStops";
import { mockDeliveries, mockHubs, mockLanes, mockPlan, mockVehicles } from "../src/lib/mock/seed";
import { connectionBounds, FREIGHT_PORTS, isSeaConnection, nearestFreightPort, portTransfers, seaConnections } from "../src/modules/navigation/seaConnections";
import type { RouteStop } from "../src/shared/types";

test("route inputs reject invalid locations and oversized stop lists", () => {
  for (const value of [null, {}, { points: [] }, { points: [{ lat: 3, lng: 101 }] }, { points: [{ lat: 91, lng: 101 }, { lat: 3, lng: 101 }] }, { points: Array(65).fill({ lat: 3, lng: 101 }) }, { points: [{ lat: "3", lng: 101 }, { lat: 3, lng: 101 }] }]) assert.throws(() => parsePoints(value));
  assert.deepEqual(parsePoints({ points: [{ lat: 3.12345678, lng: 101.25 }, { lat: 4, lng: 102 }] }), [{ lat: 3.123457, lng: 101.25 }, { lat: 4, lng: 102 }]);
});

test("only the configured cross-sea hub link uses a ship; land links keep road routing", () => {
  const links = seaConnections(mockHubs, mockLanes);
  assert.equal(links.length, 1);
  const lane = mockLanes.find((l) => l.id === links[0].id)!;
  assert.equal(lane.from, "H-KLG");
  assert.equal(lane.to, "H-KCH");
  assert.ok(isSeaConnection({ ...lane, from: lane.to, to: lane.from }));
  assert.equal(isSeaConnection({ id: "unknown", from: "H-PNG", to: "H-KTN" }), false);
  assert.equal(isSeaConnection(mockLanes.find((l) => l.from === "H-KCH" && l.to === "H-BKI")!), false);
  assert.equal(mockLanes.filter((l) => !isSeaConnection(l)).length, 8);
});

test("intermodal route reaches port access roads and sails between waterfront berths", () => {
  const link = seaConnections(mockHubs, mockLanes)[0];
  const from = mockHubs.find((h) => h.id === "H-KLG")!, to = mockHubs.find((h) => h.id === "H-KCH")!;
  assert.equal(link.originPort.id, "northport");
  assert.equal(link.destinationPort.id, "pending");
  assert.deepEqual(link.positions[0], link.originPort.berth);
  assert.deepEqual(link.positions.at(-1), link.destinationPort.berth);
  assert.deepEqual(link.roadLegs[0].points[0], { lat: from.lat, lng: from.lng });
  assert.deepEqual(link.roadLegs[0].points[1], { lat: link.originPort.access[0], lng: link.originPort.access[1] });
  assert.deepEqual(link.roadLegs[1].points[0], { lat: link.destinationPort.access[0], lng: link.destinationPort.access[1] });
  assert.deepEqual(link.roadLegs[1].points[1], { lat: to.lat, lng: to.lng });
  // A direct eastward curve would cross the peninsula. The water path travels south through the strait.
  assert.ok(link.positions.some(([lat, lng]) => lat < 1.5 && lng > 103 && lng < 105));
  assert.match(link.label, /Sea transfer/);
  assert.deepEqual(seaConnections(mockHubs.filter((h) => h.id !== "H-KCH"), mockLanes), []);
});

test("nearest freight-port selection respects landmass and changes with hub location", () => {
  const west = FREIGHT_PORTS.find((p) => p.id === "westports")!, senari = FREIGHT_PORTS.find((p) => p.id === "senari")!;
  assert.equal(nearestFreightPort({ lat: west.access[0], lng: west.access[1] }, "peninsula")?.id, "westports");
  assert.equal(nearestFreightPort({ lat: senari.access[0], lng: senari.access[1] }, "sarawak")?.id, "senari");
  assert.equal(nearestFreightPort(mockHubs[0], "unknown"), undefined);
});

test("reversing a sea lane reverses ports, road legs and the same coastal corridor", () => {
  const lane = mockLanes.find(isSeaConnection)!;
  const forward = seaConnections(mockHubs, [lane])[0];
  const reverse = seaConnections(mockHubs, [{ ...lane, from: lane.to, to: lane.from }])[0];
  assert.equal(reverse.originPort.id, forward.destinationPort.id);
  assert.deepEqual(reverse.positions, [...forward.positions].reverse());
  assert.deepEqual(reverse.roadLegs[0].points, [...forward.roadLegs[1].points].reverse());
});

test("terminal transfers join snapped road ends to berths; fitting includes every mode", () => {
  const connection = seaConnections(mockHubs, mockLanes)[0];
  const originRoad = [[3.0733, 101.5185], [3.0182, 101.3647]] as [number, number][];
  const destinationRoad = [[1.5501, 110.3968], [1.5535, 110.3593]] as [number, number][];
  const route = (positions: [number, number][]) => ({ route: { positions, provider: "OSRM" as const, distanceMeters: 100, durationSeconds: 60, steps: [] } });
  const results = { [connection.roadLegs[0].id]: route(originRoad), [connection.roadLegs[1].id]: route(destinationRoad) };
  const transfers = portTransfers(connection, results);
  assert.deepEqual(transfers[0].positions[0], originRoad.at(-1));
  assert.deepEqual(transfers[0].positions.at(-1), connection.positions[0]);
  assert.deepEqual(transfers[1].positions[0], connection.positions.at(-1));
  assert.deepEqual(transfers[1].positions.at(-1), destinationRoad[0]);
  const bounds = connectionBounds(connection, results);
  assert.ok(bounds.some(([lat, lng]) => lat === originRoad[0][0] && lng === originRoad[0][1]));
  assert.ok(bounds.some(([lat, lng]) => lat === destinationRoad[1][0] && lng === destinationRoad[1][1]));
  assert.ok(bounds.some(([lat, lng]) => lat < 1.5 && lng > 103));
});

test("TomTom geometry retains bends, all legs, and provider guidance", () => {
  const route = tomtomRoute({ routes: [{ summary: { lengthInMeters: 1200, travelTimeInSeconds: 180 }, legs: [
    { points: [{ latitude: 3, longitude: 101 }, { latitude: 3.01, longitude: 101.02 }] },
    { points: [{ latitude: 3.01, longitude: 101.02 }, { latitude: 3.02, longitude: 101 }] },
  ], guidance: { instructions: [{ message: "Turn left onto Jalan Klang", routeOffsetInMeters: 500, point: { latitude: 3.01, longitude: 101.02 } }] } }] });
  assert.equal(route.positions.length, 4);
  assert.deepEqual(route.positions[1], [3.01, 101.02]);
  assert.equal(route.steps[0].instruction, "Turn left onto Jalan Klang");
  assert.equal(route.steps[0].distanceFromStart, 500);
});

test("TomTom preview loads with live traffic disabled and compatible departure settings", async (t) => {
  const previous = process.env.ROAD_ROUTING_PROVIDER, previousKey = process.env.TOMTOM_ROUTING_API_KEY;
  process.env.ROAD_ROUTING_PROVIDER = "tomtom";
  process.env.TOMTOM_ROUTING_API_KEY = "test-routing-key";
  const points = [{ lat: 3.041, lng: 101.44 }, { lat: 3.05, lng: 101.45 }];
  const upstream = t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const url = new URL(String(input));
    assert.equal(url.searchParams.get("traffic"), "false");
    if (url.searchParams.get("departAt") === "any") return Response.json({
      error: { code: "BAD_INPUT", message: "Invalid request: traffic=false not allowed in combination with departAt=any" },
    }, { status: 400 });
    return Response.json({ routes: [{
      summary: { lengthInMeters: 1600, travelTimeInSeconds: 240 },
      legs: [{ points: points.map(({ lat, lng }) => ({ latitude: lat, longitude: lng })) }],
      guidance: { instructions: [{ message: "Arrive at destination", routeOffsetInMeters: 1600, point: { latitude: points[1].lat, longitude: points[1].lng } }] },
    }] });
  });
  try {
    const result = await roadRoute(points);
    assert.ok(result.route, result.error);
    assert.deepEqual(result.route.positions, points.map(({ lat, lng }) => [lat, lng]));
    assert.equal(result.route.steps[0].instruction, "Arrive at destination");
    assert.equal(upstream.mock.callCount(), 1);
  } finally {
    if (previous === undefined) delete process.env.ROAD_ROUTING_PROVIDER;
    else process.env.ROAD_ROUTING_PROVIDER = previous;
    if (previousKey === undefined) delete process.env.TOMTOM_ROUTING_API_KEY;
    else process.env.TOMTOM_ROUTING_API_KEY = previousKey;
    upstream.mock.restore();
  }
});

test("OSRM coordinates use Leaflet order and directions span consecutive legs", () => {
  const step = (type: string, lat: number, distance: number, modifier?: string) => ({ name: "Jalan Klang", distance, maneuver: { type, modifier, location: [101, lat] } });
  const route = osrmRoute({ code: "Ok", routes: [{ distance: 900, duration: 150, geometry: { coordinates: [[101, 3], [101.01, 3.02], [101, 3.03]] }, legs: [
    { steps: [step("depart", 3, 400), step("arrive", 3.02, 0)] },
    { steps: [step("turn", 3.02, 500, "right"), step("arrive", 3.03, 0)] },
  ] }] });
  assert.deepEqual(route.positions[1], [3.02, 101.01]);
  assert.equal(route.steps[2].instruction, "Turn right onto Jalan Klang");
  assert.equal(route.steps[2].distanceFromStart, 400);
  assert.equal(route.steps[3].distanceFromStart, 900);
});

test("missing routes and malformed geometry never produce a direct-line substitute", () => {
  assert.throws(() => osrmRoute({ code: "NoRoute" }));
  assert.throws(() => tomtomRoute({ routes: [] }));
  assert.throws(() => osrmRoute({ code: "Ok", routes: [{ distance: 20, duration: 10, geometry: { coordinates: [[101, 3], [101, 95]] }, legs: [] }] }));
});

test("auto-selected TomTom accepts the traffic-free road preview request", async (t) => {
  const previous = { provider: process.env.ROAD_ROUTING_PROVIDER, key: process.env.TOMTOM_ROUTING_API_KEY };
  delete process.env.ROAD_ROUTING_PROVIDER;
  process.env.TOMTOM_ROUTING_API_KEY = "routing-contract-test-key";
  const points = [{ lat: 3.0733, lng: 101.5185 }, { lat: 3.0449, lng: 101.4455 }];
  const upstream = t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0]) => {
    const url = new URL(String(input));
    if (url.searchParams.get("traffic") === "false" && url.searchParams.get("departAt") === "any") {
      return Response.json({ detailedError: { code: "BAD_INPUT", message: "Invalid request: traffic=false not allowed in combination with departAt=any" } }, { status: 400 });
    }
    return Response.json({ routes: [{ summary: { lengthInMeters: 12539, travelTimeInSeconds: 900 }, legs: [{ points: points.map((p) => ({ latitude: p.lat, longitude: p.lng })) }] }] });
  });
  try {
    const result = await roadRoute(points);
    assert.ok(result.route, result.error);
    assert.equal(result.route.provider, "TomTom");
    assert.equal(upstream.mock.callCount(), 1);
  } finally {
    if (previous.provider === undefined) delete process.env.ROAD_ROUTING_PROVIDER;
    else process.env.ROAD_ROUTING_PROVIDER = previous.provider;
    if (previous.key === undefined) delete process.env.TOMTOM_ROUTING_API_KEY;
    else process.env.TOMTOM_ROUTING_API_KEY = previous.key;
    upstream.mock.restore();
  }
});

test("navigation keeps intermediate deliveries and omits future dispatch", () => {
  const vehicle = mockVehicles[0], ids = mockPlan[vehicle.id];
  const deliveries = mockDeliveries.map((d) => d.id === ids[1] ? { ...d, recovery: { date: "2026-12-06", excluded: true } } : d);
  const stops = navigationStops(vehicle, mockPlan, deliveries);
  assert.deepEqual(stops.map((s) => s.label), ids.filter((id) => id !== ids[1]));
  assert.equal(stops.length, 3);
});

test("saved collection and return tasks retain order; undated tasks are not navigable", () => {
  const vehicle = mockVehicles[0], id = mockPlan[vehicle.id][0];
  const tasks: Record<string, RouteStop[]> = { [vehicle.id]: [
    { kind: "collection", deliveryIds: [id], lat: 3.05, lng: 101.5, eta: 610 },
    { kind: "delivery", deliveryIds: [id], lat: 3.1, lng: 101.55, eta: 625 },
    { kind: "return", deliveryIds: [id], lat: 3.07, lng: 101.51, eta: 640 },
    { kind: "return", deliveryIds: [id], lat: 4, lng: 102, eta: null },
  ] };
  assert.deepEqual(navigationStops(vehicle, mockPlan, mockDeliveries, tasks).map((s) => s.kind), ["collection", "delivery", "return"]);
  assert.deepEqual(navigationStops(vehicle, mockPlan, mockDeliveries, { [vehicle.id]: [] }), []);
});

test("provider timeouts explain the problem and a retry makes a fresh request", async (t) => {
  const previous = process.env.ROAD_ROUTING_PROVIDER;
  process.env.ROAD_ROUTING_PROVIDER = "osrm";
  const upstream = t.mock.method(globalThis, "fetch", async () => { throw new DOMException("Request timed out", "TimeoutError"); });
  const points = [{ lat: 3.42, lng: 101.6 }, { lat: 3.43, lng: 101.61 }];
  try {
    const first = await roadRoute(points), retry = await roadRoute(points);
    assert.match(first.error ?? "", /too long/);
    assert.match(retry.error ?? "", /Retry/);
    assert.notEqual(retry.retryable, false);
    assert.equal(upstream.mock.callCount(), 4);
  } finally {
    if (previous === undefined) delete process.env.ROAD_ROUTING_PROVIDER;
    else process.env.ROAD_ROUTING_PROVIDER = previous;
    upstream.mock.restore();
  }
});

test("a temporary provider timeout retries automatically and caches the recovered road geometry", async (t) => {
  const previous = process.env.ROAD_ROUTING_PROVIDER;
  process.env.ROAD_ROUTING_PROVIDER = "osrm";
  const points = [{ lat: 1.5535, lng: 110.3593 }, { lat: 5.9804, lng: 116.0735 }];
  const geometry = [[110.3593, 1.5535], [113, 3], [116.0735, 5.9804]];
  let calls = 0;
  const upstream = t.mock.method(globalThis, "fetch", async () => {
    if (++calls === 1) throw new DOMException("Request timed out", "TimeoutError");
    return Response.json({ code: "Ok", routes: [{ distance: 1151835, duration: 60000, geometry: { coordinates: geometry }, legs: [{ steps: [] }] }], waypoints: points.map((point) => ({ location: [point.lng, point.lat] })) });
  });
  try {
    const recovered = await roadRoute(points);
    assert.ok(recovered.route, recovered.error);
    assert.deepEqual(recovered.route.positions, geometry.map(([lng, lat]) => [lat, lng]));
    assert.equal(upstream.mock.callCount(), 2);
    assert.deepEqual(await roadRoute(points), recovered);
    assert.equal(upstream.mock.callCount(), 2);
  } finally {
    if (previous === undefined) delete process.env.ROAD_ROUTING_PROVIDER;
    else process.env.ROAD_ROUTING_PROVIDER = previous;
    upstream.mock.restore();
  }
});

test("a permanent no-route response is not retried and stays cached", async (t) => {
  const previous = process.env.ROAD_ROUTING_PROVIDER;
  process.env.ROAD_ROUTING_PROVIDER = "osrm";
  const upstream = t.mock.method(globalThis, "fetch", async () => Response.json({ code: "NoRoute" }, { status: 400 }));
  const points = [{ lat: 3.5, lng: 101.7 }, { lat: 5.9, lng: 116 }];
  try {
    const result = await roadRoute(points);
    assert.equal(result.route, undefined);
    assert.equal(result.retryable, false);
    assert.deepEqual(await roadRoute(points), result);
    assert.equal(upstream.mock.callCount(), 1);
  } finally {
    if (previous === undefined) delete process.env.ROAD_ROUTING_PROVIDER;
    else process.env.ROAD_ROUTING_PROVIDER = previous;
    upstream.mock.restore();
  }
});
