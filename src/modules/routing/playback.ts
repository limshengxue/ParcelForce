import type { RoadPosition, RoadResult, RoadRoute } from "@/modules/navigation/types";
import type { Eff } from "@/modules/routing/engine/model";
import { haversineKm, legMin } from "@/shared/geo";
import type { FleetState, Plan, RouteStop } from "@/shared/types";
import type { PlaybackPose, PlaybackSpan, PlaybackTrack } from "./playbackTypes";

interface TimedStop {
  pinIndex: number;
  startMin: number;
  arrivalMin: number;
  eta: number;
  endMin: number;
}

/** Project onto actual road segments, never moving backwards through the saved stop order. */
function stopDistance(road: RoadPosition[], distances: number[], position: RoadPosition, minimum: number): number {
  const longitudeScale = Math.cos(position[0] * Math.PI / 180);
  let bestError = Infinity, bestDistance = minimum;
  for (let i = upperBound(distances, minimum); i < road.length; i++) {
    const from = road[i - 1], to = road[i], length = distances[i] - distances[i - 1];
    if (length === 0) continue;
    const x = (to[1] - from[1]) * longitudeScale, y = to[0] - from[0];
    const px = (position[1] - from[1]) * longitudeScale, py = position[0] - from[0];
    const fraction = Math.max((minimum - distances[i - 1]) / length, Math.min(1, (px * x + py * y) / (x * x + y * y)));
    const error = (px - fraction * x) ** 2 + (py - fraction * y) ** 2;
    if (error < bestError) {
      bestError = error;
      bestDistance = distances[i - 1] + fraction * length;
    }
  }
  return bestDistance;
}

/** First item strictly greater than the target; shared by road and time lookups. */
function upperBound(values: number[], target: number): number {
  let low = 0, high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle] <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

function roadDistances(road: RoadPosition[]): number[] {
  const distances = new Array<number>(road.length);
  if (!road.length) return distances;
  distances[0] = 0;
  for (let i = 1; i < road.length; i++) {
    distances[i] = distances[i - 1] + haversineKm(
      { lat: road[i - 1][0], lng: road[i - 1][1] },
      { lat: road[i][0], lng: road[i][1] },
    ) * 1000;
  }
  return distances;
}

function appendSpans(spans: PlaybackSpan[], stop: TimedStop, fromMeters: number, toMeters: number) {
  // Keep even an instantaneous leg: departure still establishes the road snap for co-located work.
  spans.push({ startMin: stop.startMin, endMin: stop.arrivalMin, fromMeters, toMeters });
  if (stop.eta > stop.arrivalMin) spans.push({ startMin: stop.arrivalMin, endMin: stop.eta, fromMeters: toMeters, toMeters });
  if (stop.endMin > stop.eta) spans.push({ startMin: stop.eta, endMin: stop.endMin, fromMeters: toMeters, toMeters });
}

export function buildPlaybackTracks(input: {
  fleet: FleetState;
  eff: Eff;
  plan: Plan;
  routes: Record<string, RoadResult | undefined>;
  colors: Record<string, string>;
}): { tracks: PlaybackTrack[]; endMin: number } {
  const { fleet, eff, plan, routes, colors } = input;
  const deliveries = new Map(fleet.deliveries.map((delivery) => [delivery.id, delivery]));
  const hubs = new Map(eff.hubs.map((hub) => [hub.id, hub]));
  let endMin = fleet.nowMin;
  const tracks = eff.vehicles.map((vehicle): PlaybackTrack => {
    const track: PlaybackTrack = {
      id: vehicle.id, label: `${vehicle.id} · ${vehicle.driver}`, color: colors[vehicle.id] ?? "#64748b",
      startPosition: [vehicle.lat, vehicle.lng], road: [], distances: [], spans: [], stops: [],
    };
    const stops: RouteStop[] = fleet.routeTasks?.[vehicle.id] ?? (plan[vehicle.id] ?? []).map((id) => {
      const delivery = deliveries.get(id);
      return { kind: "delivery", deliveryIds: [id], lat: delivery?.lat ?? vehicle.lat, lng: delivery?.lng ?? vehicle.lng, eta: null };
    });
    const timedStops: TimedStop[] = [], roadTargets: RoadPosition[] = [];
    const route: RoadRoute | undefined = routes[vehicle.id]?.route;
    const encountered = new Set<string>(), collected = new Set<string>();
    let position: { lat: number; lng: number } = vehicle;
    let time = Math.max(fleet.nowMin, vehicle.availableMin ?? 0), waypointIndex = 0;
    for (const stop of stops) {
      const delivery = deliveries.get(stop.deliveryIds[0]);
      // Match navigationStops' waypoint order, even when a selected subset has no work at that pin.
      const pinDeliveryId = stop.deliveryIds.find((id) => {
        const candidate = deliveries.get(id);
        return candidate && !candidate.recovery?.excluded;
      });
      const pinDelivery = pinDeliveryId ? deliveries.get(pinDeliveryId) : undefined;
      const navigable = stop.kind === "delivery" ? !!pinDelivery : stop.eta !== null;
      let pinIndex = -1;
      if (navigable) {
        waypointIndex++;
        const pin: RoadPosition = stop.kind === "delivery" && pinDelivery ? [pinDelivery.lat, pinDelivery.lng] : [stop.lat, stop.lng];
        pinIndex = track.stops.length;
        track.stops.push({ position: pin, label: stop.kind === "delivery" && !fleet.routeTasks?.[vehicle.id]
          ? stop.deliveryIds[0] : `${stop.kind === "collection" ? "Collect" : stop.kind === "return" ? "Return" : "Deliver"} ${stop.deliveryIds.join(", ")}` });
        roadTargets.push(route?.waypoints?.[waypointIndex]?.position ?? pin);
      }
      if (!delivery) continue;
      if (stop.kind !== "delivery") {
        if (stop.eta == null) continue;
        const custody = delivery.recovery?.custody;
        if (custody && (stop.kind === "collection"
          ? custody.holderType !== "vehicle" || custody.holderId !== stop.sourceId || stop.sourceId === vehicle.id
          : custody.holderType !== "vehicle" || custody.holderId !== vehicle.id)) continue;
        if (vehicle.broken && vehicle.availableMin === undefined) continue;
        const arrivalMin = time + legMin(position, stop, vehicle.speedFactor, eff.zones, encountered).min;
        timedStops.push({ pinIndex, startMin: time, arrivalMin, eta: arrivalMin, endMin: arrivalMin });
        position = stop; time = arrivalMin;
        if (stop.kind === "collection") for (const id of stop.deliveryIds) {
          const holder = deliveries.get(id)?.recovery?.custody;
          if (holder?.holderType === "vehicle" && holder.holderId === stop.sourceId) collected.add(id);
        }
        continue;
      }
      if (delivery.recovery?.excluded) continue;
      const custody = delivery.recovery?.custody;
      if (custody?.holderType === "vehicle" && custody.holderId !== vehicle.id && !collected.has(delivery.id)) continue;
      if ((vehicle.broken && vehicle.availableMin === undefined) || (delivery.atHub && hubs.get(delivery.hubId)?.down)) continue;
      // A hard-window failure still encounters incident reports, exactly as evaluate does, but does not move.
      const arrivalMin = time + legMin(position, delivery, vehicle.speedFactor, eff.zones, encountered).min;
      const eta = Math.max(arrivalMin, delivery.windowStart, delivery.readyMin ?? 0);
      if (delivery.recovery && (eta >= 1440 || delivery.recovery.hardWindowEnd !== undefined && eta > delivery.recovery.hardWindowEnd + 1e-9)) continue;
      const finish = eta + delivery.serviceMin;
      timedStops.push({ pinIndex, startMin: time, arrivalMin, eta, endMin: finish });
      position = delivery; time = finish;
    }
    if (!timedStops.length) return track;
    endMin = Math.max(endMin, time);
    // Timing remains meaningful without routing, but missing geometry must never become a direct line.
    if (!route?.positions.length) return track;
    track.road = route.positions;
    track.distances = roadDistances(track.road);
    const stopDistances = new Array<number>(roadTargets.length);
    let minimum = 0;
    for (let i = 0; i < roadTargets.length; i++) {
      minimum = i === roadTargets.length - 1 ? track.distances[track.distances.length - 1]
        : stopDistance(track.road, track.distances, roadTargets[i], minimum);
      stopDistances[i] = minimum;
    }
    let distance = 0;
    for (const stop of timedStops) {
      const nextDistance = stopDistances[stop.pinIndex];
      appendSpans(track.spans, stop, distance, nextDistance);
      distance = nextDistance;
    }
    return track;
  });
  return { tracks, endMin };
}

function roadPose(track: PlaybackTrack, distance: number): PlaybackPose {
  const { road, distances } = track;
  const total = distances[distances.length - 1];
  if (!total) return { position: road[0], bearing: 0 };
  let end: number;
  if (distance >= total) {
    // The first final-distance vertex avoids any trailing duplicate segments.
    let low = 0, high = distances.length - 1;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (distances[middle] < total) low = middle + 1;
      else high = middle;
    }
    end = low;
  } else end = upperBound(distances, Math.max(0, distance));
  const from = road[end - 1], to = road[end];
  const fraction = Math.max(0, Math.min(1, (distance - distances[end - 1]) / (distances[end] - distances[end - 1])));
  const radians = Math.PI / 180, longitude = (to[1] - from[1]) * radians;
  const y = Math.sin(longitude) * Math.cos(to[0] * radians);
  const x = Math.cos(from[0] * radians) * Math.sin(to[0] * radians) - Math.sin(from[0] * radians) * Math.cos(to[0] * radians) * Math.cos(longitude);
  return {
    position: [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction],
    bearing: (Math.atan2(y, x) + 2 * Math.PI) % (2 * Math.PI),
  };
}

/** Stateless binary searches allow backward seeks without rebuilding or copying road geometry. */
export function sampleTrack(track: PlaybackTrack, timeMin: number): PlaybackPose {
  const { spans } = track;
  if (!track.road.length || !spans.length || timeMin < spans[0].startMin) return { position: track.startPosition, bearing: 0 };
  let low = 0, high = spans.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (spans[middle].endMin <= timeMin) low = middle + 1;
    else high = middle;
  }
  if (low === spans.length) return roadPose(track, spans[spans.length - 1].toMeters);
  const span = spans[low];
  const fraction = span.endMin === span.startMin ? 1 : Math.max(0, Math.min(1, (timeMin - span.startMin) / (span.endMin - span.startMin)));
  return roadPose(track, span.fromMeters + (span.toMeters - span.fromMeters) * fraction);
}
