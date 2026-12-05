import assert from "node:assert/strict";
import { test } from "node:test";
import { buildPlaybackTracks, sampleTrack } from "../src/modules/routing/playback";
import { effective, evaluate, PRESETS } from "../src/modules/routing/engine/model";
import type { RoadPosition, RoadResult } from "../src/modules/navigation/types";
import type { Delivery, FleetState, RouteStop } from "../src/shared/types";
import { legMin } from "../src/shared/geo";

function delivery(id: string, lat: number, lng: number, changes: Partial<Delivery> = {}): Delivery {
  return {
    id, label: id, lat, lng, windowStart: 0, promiseEnd: 1400, serviceMin: 3,
    priority: 1, units: 1, vehicleId: "V1", hubId: "H1", origVehicleId: "V1", origHubId: "H1", atHub: false,
    ...changes,
  };
}

function fleet(deliveries = [delivery("D1", 0, 0.01)]): FleetState {
  return {
    nowMin: 600,
    hubs: [{ id: "H1", name: "Hub", type: "hub", lat: 0, lng: 0, capacity: 20, load: 0.1 }],
    lanes: [], incidents: [], deliveries,
    vehicles: [{ id: "V1", driver: "Alice", plate: "ABC123", model: "Truck", hubId: "H1", lat: 0, lng: 0, speedFactor: 1, capacity: 20 }],
    plan: { V1: deliveries.map((d) => d.id) },
  };
}

function road(positions: RoadPosition[]): RoadResult {
  // Deliberately unrelated provider metrics: playback must follow model minutes and measured geometry.
  return { route: { provider: "OSRM", positions, distanceMeters: 999999, durationSeconds: 999999, steps: [] } };
}

function playback(s: FleetState, route?: RoadResult) {
  return buildPlaybackTracks({ fleet: s, eff: effective(s), plan: s.plan, routes: { V1: route }, colors: { V1: "#123456" } });
}

function close(actual: number, expected: number, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
}

function position(actual: RoadPosition, expected: RoadPosition) {
  close(actual[0], expected[0]); close(actual[1], expected[1]);
}

function stop(kind: RouteStop["kind"], id: string, lat: number, lng: number, changes: Partial<RouteStop> = {}): RouteStop {
  return { kind, deliveryIds: [id], lat, lng, eta: 600, ...changes };
}

test("model ETAs include incident encounters, readiness, window waits, and every service", () => {
  const s = fleet([
    delivery("D1", 0, 0.01, { windowStart: 610, readyMin: 615, serviceMin: 4 }),
    delivery("D2", 0, 0.02, { windowStart: 625, serviceMin: 7 }),
  ]);
  s.incidents = [{ id: "traffic", type: "traffic", label: "Delay", zone: { kind: "traffic", lat: 0, lng: 0.01, radiusKm: 10, factor: 1.5, delayMin: 2 } }];
  const eff = effective(s), score = evaluate(s, eff, s.plan, PRESETS.balanced);
  const { tracks: [track], endMin } = playback(s, road([[0, 0], [0, 0.01], [0, 0.02]]));
  const firstLeg = legMin(s.vehicles[0], s.deliveries[0], 1, eff.zones, new Set()).min;
  const secondLeg = legMin(s.deliveries[0], s.deliveries[1], 1, eff.zones, new Set(["traffic"])).min;
  close(track.spans[0].endMin, 600 + firstLeg);
  close(track.spans[1].endMin, score.perDelivery.D1.eta!);
  close(track.spans[2].endMin, score.perDelivery.D1.eta! + 4);
  close(track.spans[3].startMin, score.perDelivery.D1.eta! + 4);
  close(track.spans[3].endMin, score.perDelivery.D1.eta! + 4 + secondLeg);
  close(track.spans[4].endMin, score.perDelivery.D2.eta!);
  close(endMin, score.perDelivery.D2.eta! + 7);
  position(sampleTrack(track, 612).position, [0, 0.01]);
  position(sampleTrack(track, 617).position, [0, 0.01]);
  position(sampleTrack(track, endMin + 100).position, [0, 0.02]);
});

test("curved roads preserve bends, interpolate smoothly, and support deterministic backward seeks", () => {
  const s = fleet([delivery("D1", 0.01, 0.01)]);
  const geometry: RoadPosition[] = [[0, 0], [0, 0.01], [0, 0.01], [0.01, 0.01]];
  const { tracks: [track] } = playback(s, road(geometry));
  assert.equal(track.road, geometry, "Retain provider geometry without a full copy");
  const start = track.spans[0].startMin, duration = track.spans[0].endMin - start;
  const early = sampleTrack(track, start + duration * 0.25);
  position(early.position, [0, 0.005]); close(early.bearing, Math.PI / 2);
  const late = sampleTrack(track, start + duration * 0.75);
  position(late.position, [0.005, 0.01]); close(late.bearing, 0);
  assert.deepEqual(sampleTrack(track, start + duration * 0.25), early);
  assert.deepEqual(track.road, geometry);
});

test("road snapping starts at departure, not during availability waiting; pins retain delivery locations", () => {
  const s = fleet(); s.vehicles[0].availableMin = 630;
  const route = road([[0.001, 0], [0.001, 0.012]]);
  assert.ok(route.route);
  route.route.waypoints = [
    { position: [0.001, 0], distanceMeters: 111 },
    { position: [0.001, 0.012], distanceMeters: 250 },
  ];
  const { tracks: [track], endMin } = playback(s, route);
  position(sampleTrack(track, 629.999).position, [0, 0]);
  position(sampleTrack(track, 630).position, [0.001, 0]);
  position(sampleTrack(track, endMin).position, [0.001, 0.012]);
  position(track.stops[0].position, [0, 0.01]);
  const eta = evaluate(s, effective(s), s.plan, PRESETS.balanced).perDelivery.D1.eta!;
  close(endMin, eta + s.deliveries[0].serviceMin);
});

test("missing and failed road requests keep trucks stationary without fabricating a route", () => {
  const s = fleet();
  for (const missing of [undefined, { error: "No connected road", retryable: false } satisfies RoadResult]) {
    const { tracks: [track], endMin } = playback(s, missing);
    assert.deepEqual(track.road, []); assert.deepEqual(track.spans, []); assert.deepEqual(track.distances, []);
    position(track.stops[0].position, [0, 0.01]);
    position(sampleTrack(track, 600).position, [0, 0]);
    position(sampleTrack(track, 10000).position, [0, 0]);
    close(endMin, evaluate(s, effective(s), s.plan, PRESETS.balanced).perDelivery.D1.eta! + 3);
  }
});

test("permanently broken trucks do not move, but trucks with effective availability resume then", () => {
  const s = fleet(); s.vehicles[0].broken = true;
  const route = road([[0, 0], [0, 0.01]]);
  const broken = playback(s, route);
  assert.equal(broken.endMin, 600); assert.deepEqual(broken.tracks[0].spans, []);
  assert.deepEqual(broken.tracks[0].road, []);
  position(broken.tracks[0].stops[0].position, [0, 0.01]);
  position(sampleTrack(broken.tracks[0], 10000).position, [0, 0]);

  // Recovery projection can mark a truck broken with a finite effective release time.
  const eff = effective(s); eff.vehicles[0].availableMin = 630;
  const resumed = buildPlaybackTracks({ fleet: s, eff, plan: s.plan, routes: { V1: route }, colors: {} });
  assert.equal(resumed.tracks[0].spans[0].startMin, 630);
  position(sampleTrack(resumed.tracks[0], 629).position, [0, 0]);
  assert.ok(sampleTrack(resumed.tracks[0], 631).position[1] > 0);
  close(resumed.endMin, evaluate(s, eff, s.plan, PRESETS.balanced).perDelivery.D1.eta! + 3);
});

test("availability alone does not extend playback for empty, future, or failed work", () => {
  for (const kind of ["empty", "future", "hub-down", "custody"] as const) {
    const s = fleet(); s.vehicles[0].availableMin = 1000;
    if (kind === "empty") s.plan.V1 = [];
    if (kind === "future") s.deliveries[0].recovery = { excluded: true };
    if (kind === "hub-down") { s.hubs[0].down = true; s.deliveries[0].atHub = true; }
    if (kind === "custody") s.deliveries[0].recovery = { custody: { holderType: "vehicle", holderId: "V2" } };
    const { tracks: [track], endMin } = playback(s, road([[0, 0], [0, 0.01]]));
    assert.equal(endMin, 600, kind); assert.deepEqual(track.spans, [], kind); assert.deepEqual(track.road, [], kind);
    position(sampleTrack(track, 2000).position, [0, 0]);
  }
});

test("collection, intermediate deliveries and excluded-stock returns preserve the evaluator's complete itinerary", () => {
  const s = fleet([
    delivery("D1", 0, 0.02, { readyMin: 620, serviceMin: 4, recovery: { custody: { holderType: "vehicle", holderId: "V2" } } }),
    delivery("D2", 0.01, 0.02, { serviceMin: 6 }),
    delivery("D3", 1, 1, { recovery: { excluded: true, custody: { holderType: "vehicle", holderId: "V1" } } }),
  ]);
  s.routeTasks = { V1: [
    stop("collection", "D1", 0, 0.01, { sourceId: "V2" }),
    stop("delivery", "D1", 0, 0.02),
    stop("delivery", "D2", 0.01, 0.02),
    stop("return", "D3", 0.01, 0.03, { destinationId: "H1" }),
  ] };
  const { tracks: [track], endMin } = playback(s, road([[0, 0], [0, 0.01], [0, 0.02], [0.01, 0.02], [0.01, 0.03]]));
  const score = evaluate(s, effective(s), s.plan, PRESETS.balanced);
  assert.deepEqual(track.stops.map((pin) => pin.label), ["Collect D1", "Deliver D1", "Deliver D2", "Return D3"]);
  const collectionArrival = 600 + legMin(s.vehicles[0], s.routeTasks.V1[0], 1, []).min;
  close(track.spans[0].endMin, collectionArrival);
  position(sampleTrack(track, collectionArrival).position, [0, 0.01]);
  position(sampleTrack(track, score.perDelivery.D1.eta! + 1).position, [0, 0.02]);
  position(sampleTrack(track, score.perDelivery.D2.eta! + 1).position, [0.01, 0.02]);
  const returnTravel = legMin(s.deliveries[1], s.routeTasks.V1[3], 1, []).min;
  close(endMin, score.perDelivery.D2.eta! + 6 + returnTravel);
  position(sampleTrack(track, endMin).position, [0.01, 0.03]);
});

test("invalid custody and undated tasks cannot create movement or authorize delivery", () => {
  const s = fleet([delivery("D1", 0, 0.02, { recovery: { custody: { holderType: "vehicle", holderId: "V2" } } })]);
  s.routeTasks = { V1: [
    stop("collection", "D1", 0, 0.01, { sourceId: "V3" }),
    stop("collection", "D1", 0, 0.01, { sourceId: "V2", eta: null }),
    stop("return", "D1", 0, 0.03),
    stop("delivery", "D1", 0, 0.02),
  ] };
  const { tracks: [track], endMin } = playback(s, road([[0, 0], [0, 0.01], [0, 0.03], [0, 0.02]]));
  assert.equal(evaluate(s, effective(s), s.plan, PRESETS.balanced).perDelivery.D1.eta, null);
  assert.deepEqual(track.spans, []); assert.equal(endMin, 600);
  assert.deepEqual(track.stops.map((pin) => pin.label), ["Collect D1", "Return D1", "Deliver D1"]);
});

test("hard-window failures do not advance time or position but consume fixed report encounters like evaluate", () => {
  const s = fleet([
    delivery("D1", 0, 0.01, { recovery: { hardWindowEnd: 600 } }),
    delivery("D2", 0, 0.02, { serviceMin: 5 }),
  ]);
  s.incidents = [{ id: "report", type: "traffic", label: "Fixed report", zone: { kind: "traffic", lat: 0, lng: 0, radiusKm: 10, factor: 1, delayMin: 20 } }];
  const { tracks: [track], endMin } = playback(s, road([[0, 0], [0, 0.01], [0, 0.02]]));
  const score = evaluate(s, effective(s), s.plan, PRESETS.balanced);
  assert.equal(score.perDelivery.D1.eta, null);
  assert.equal(track.spans[0].startMin, 600);
  close(track.spans[0].endMin, score.perDelivery.D2.eta!);
  close(endMin, score.perDelivery.D2.eta! + 5);
  position(sampleTrack(track, endMin).position, [0, 0.02]);
});

test("zero-length geometry and repeated stops remain finite, ordered, and service-complete", () => {
  const s = fleet([delivery("D1", 0, 0, { serviceMin: 2 }), delivery("D2", 0, 0, { readyMin: 610, serviceMin: 3 })]);
  const { tracks: [track], endMin } = playback(s, road([[0, 0], [0, 0], [0, 0]]));
  assert.equal(endMin, 613);
  for (const minute of [599, 600, 601, 602, 607, 610, 613, 1000, 600]) {
    const pose = sampleTrack(track, minute);
    position(pose.position, [0, 0]); assert.ok(Number.isFinite(pose.bearing));
  }
  for (let i = 1; i < track.spans.length; i++) assert.ok(track.spans[i].startMin >= track.spans[i - 1].endMin);

  const repeated = fleet([delivery("D1", 0, 0.01, { serviceMin: 2 })]);
  repeated.plan.V1 = ["D1", "D1"];
  const preview = playback(repeated, road([[0, 0], [0, 0.01], [0, 0.01]]));
  const score = evaluate(repeated, effective(repeated), repeated.plan, PRESETS.balanced);
  close(preview.endMin, score.perDelivery.D1.eta! + 2);
  assert.equal(preview.tracks[0].stops.length, 2);
  close(preview.tracks[0].spans[2].fromMeters, preview.tracks[0].spans[2].toMeters);
});

test("return-only work counts availability without inventing delivery service or a midnight ETA", () => {
  const s = fleet([delivery("D1", 1, 1, { recovery: { excluded: true, custody: { holderType: "vehicle", holderId: "V1" } } })]);
  s.vehicles[0].availableMin = 630;
  s.routeTasks = { V1: [stop("return", "D1", 0, 0.01)] };
  const { tracks: [track], endMin } = playback(s, road([[0, 0], [0, 0.01]]));
  assert.equal(track.spans.length, 1); assert.equal(track.spans[0].startMin, 630);
  close(endMin, 630 + legMin(s.vehicles[0], s.routeTasks.V1[0], 1, []).min);
  position(sampleTrack(track, 620).position, [0, 0]);
  position(sampleTrack(track, endMin).position, [0, 0.01]);
});

test("only effective affected vehicles become tracks, while full hubs and zones still govern timing", () => {
  const s = fleet();
  s.vehicles.push({ ...s.vehicles[0], id: "V2", driver: "Bob", lat: 0.01 });
  s.plan.V2 = [];
  const eff = effective(s); eff.vehicles = [eff.vehicles[1]];
  const preview = buildPlaybackTracks({ fleet: s, eff, plan: s.plan, routes: {}, colors: {} });
  assert.deepEqual(preview.tracks.map((track) => track.id), ["V2"]);
  assert.equal(preview.endMin, s.nowMin);
});

test("a road revisiting an earlier stop associates each ordered visit with forward road distance", () => {
  const s = fleet([
    delivery("D1", 0, 0.01, { serviceMin: 1 }),
    delivery("D2", 0.01, 0.01, { serviceMin: 1 }),
    delivery("D3", 0, 0.01, { serviceMin: 1 }),
  ]);
  const { tracks: [track], endMin } = playback(s, road([[0, 0], [0, 0.01], [0.01, 0.01], [0, 0.01]]));
  const score = evaluate(s, effective(s), s.plan, PRESETS.balanced);
  for (const d of s.deliveries) position(sampleTrack(track, score.perDelivery[d.id].eta! + 0.5).position, [d.lat, d.lng]);
  const driving = track.spans.filter((span) => span.toMeters > span.fromMeters);
  assert.equal(driving.length, 3);
  for (let i = 1; i < driving.length; i++) close(driving[i].fromMeters, driving[i - 1].toMeters);
  close(driving[2].toMeters, track.distances[track.distances.length - 1]);
  close(endMin, score.perDelivery.D3.eta! + 1);
  close(sampleTrack(track, (driving[2].startMin + driving[2].endMin) / 2).bearing, Math.PI);
});

test("recovery work reaching midnight fails without an invented movement or availability-only extension", () => {
  const s = fleet([delivery("D1", 0, 0.01, { readyMin: 1440, recovery: {} })]);
  s.vehicles[0].availableMin = 1430;
  const { tracks: [track], endMin } = playback(s, road([[0, 0], [0, 0.01]]));
  assert.equal(evaluate(s, effective(s), s.plan, PRESETS.balanced).perDelivery.D1.eta, null);
  assert.equal(endMin, s.nowMin); assert.deepEqual(track.spans, []);
  position(sampleTrack(track, 1440).position, [0, 0]);
});
