import { haversineKm } from "@/shared/geo";
import { MAX_ROAD_SNAP_METERS, routeKey, type MapPoint, type RoadPosition, type RoadResult, type RoadRoute, type RoadStep } from "./types";

const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const nonnegative = (value: unknown): value is number => finite(value) && value >= 0;
export const validPoint = (value: unknown): value is MapPoint => {
  const p = record(value);
  return finite(p.lat) && finite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;
};
export function parsePoints(value: unknown): MapPoint[] {
  const points = record(value).points;
  if (!Array.isArray(points) || points.length < 2 || points.length > 64 || !points.every(validPoint)) throw new Error("Provide 2–64 valid route locations.");
  return points.map(({ lat, lng }) => ({ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) }));
}
function position(value: unknown): RoadPosition {
  if (!Array.isArray(value) || value.length < 2 || !validPoint({ lat: value[0], lng: value[1] })) throw new Error("The routing service returned invalid road coordinates.");
  return [value[0], value[1]];
}
function checkedRoute(route: RoadRoute): RoadRoute {
  if (route.positions.length < 2 || route.positions.length > 100_000 || !nonnegative(route.distanceMeters) || !nonnegative(route.durationSeconds)) throw new Error("The routing service returned an incomplete road route.");
  return route;
}
export function tomtomRoute(value: unknown): RoadRoute {
  const raw = record(list(record(value).routes)[0]), summary = record(raw.summary);
  const positions = list(raw.legs).flatMap((leg) => list(record(leg).points).map((p) => {
    const point = record(p); return position([point.latitude, point.longitude]);
  }));
  const steps: RoadStep[] = list(record(raw.guidance).instructions).flatMap((item) => {
    const step = record(item), point = record(step.point);
    return typeof step.message === "string" && validPoint({ lat: point.latitude, lng: point.longitude }) && nonnegative(step.routeOffsetInMeters)
      ? [{ instruction: step.message, point: position([point.latitude, point.longitude]), distanceFromStart: step.routeOffsetInMeters }] : [];
  });
  return checkedRoute({ provider: "TomTom", positions, distanceMeters: summary.lengthInMeters as number, durationSeconds: summary.travelTimeInSeconds as number, steps });
}
function osrmInstruction(step: Record<string, unknown>) {
  const m = record(step.maneuver), road = typeof step.name === "string" && step.name ? ` onto ${step.name}` : "";
  const direction = typeof m.modifier === "string" ? m.modifier.replace("uturn", "back") : "straight";
  switch (m.type) {
    case "depart": return `Depart${road}`;
    case "arrive": return "Arrive at the stop";
    case "roundabout": case "rotary": return `At the roundabout, take ${nonnegative(m.exit) ? `exit ${m.exit}` : "the exit"}${road}`;
    case "merge": return `Merge ${direction}${road}`;
    case "on ramp": return `Take the ramp${road}`;
    case "off ramp": return `Take the exit${road}`;
    case "fork": return `Keep ${direction}${road}`;
    case "turn": case "end of road": return direction === "back" ? `Make a U-turn${road}` : `Turn ${direction}${road}`;
    default: return `Continue ${direction}${road}`;
  }
}
export function osrmRoute(value: unknown): RoadRoute {
  const data = record(value);
  if (data.code !== "Ok") throw new Error("No connected driving route was found between these locations.");
  const raw = record(list(data.routes)[0]);
  const positions = list(record(raw.geometry).coordinates).map((p) => { const c = list(p); return position([c[1], c[0]]); });
  let distance = 0;
  const steps = list(raw.legs).flatMap((leg) => list(record(leg).steps).map((item) => {
    const step = record(item), coords = list(record(step.maneuver).location);
    const result = { instruction: osrmInstruction(step), point: position([coords[1], coords[0]]), distanceFromStart: distance };
    if (!nonnegative(step.distance)) throw new Error("The routing service returned invalid directions.");
    distance += step.distance;
    return result;
  }));
  return checkedRoute({ provider: "OSRM", positions, distanceMeters: raw.distance as number, durationSeconds: raw.duration as number, steps });
}

const cache = new Map<string, { result: RoadResult; expires: number }>();
const pending = new Map<string, Promise<RoadResult>>();
// Serialize and pace upstream requests, including requests from different map components.
let tail: Promise<unknown> = Promise.resolve();
let nextRequest = 0;
// Include queue time in the budget so retries finish before the browser's 55-second timeout.
const REQUEST_BUDGET_MS = 45_000;
async function fetchRoadResponse(url: URL, provider: "tomtom" | "osrm", deadline: number): Promise<Response> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const delay = Math.max(0, nextRequest - Date.now());
    if (Date.now() + delay >= deadline) throw new DOMException("Road request deadline exceeded", "TimeoutError");
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    nextRequest = Date.now() + (provider === "osrm" ? 1100 : 100);
    try {
      const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(Math.max(1, Math.min(30_000, deadline - Date.now()))) });
      // Retry temporary upstream failures once. Authentication and invalid routes need a different fix.
      if (attempt === 0 && (response.status === 429 || response.status >= 500) && deadline - Date.now() > 1100) {
        await response.body?.cancel();
        continue;
      }
      return response;
    } catch (error) {
      if (attempt > 0 || deadline - Date.now() <= 1100 || !(error instanceof Error) || !["TimeoutError", "AbortError", "TypeError"].includes(error.name)) throw error;
    }
  }
  throw new DOMException("Road request deadline exceeded", "TimeoutError");
}
async function fetchRoute(points: MapPoint[], provider: "tomtom" | "osrm", deadline: number): Promise<RoadResult> {
  if (Date.now() >= deadline) return { error: "The road routing service is busy. Retry shortly." };
  const key = process.env.TOMTOM_ROUTING_API_KEY || process.env.TOMTOMAPI_KEY;
  const url = provider === "tomtom"
    ? new URL(`https://api.tomtom.com/routing/1/calculateRoute/${points.map((p) => `${p.lat},${p.lng}`).join(":")}/json`)
    : new URL(`/route/v1/driving/${points.map((p) => `${p.lng},${p.lat}`).join(";")}`, process.env.OSRM_URL || "https://router.project-osrm.org");
  if (provider === "tomtom") {
    if (!key) return { error: "TomTom road routing needs a server-side API key." };
    // TomTom rejects departAt=any together with traffic=false; use its default departure time.
    for (const [name, value] of Object.entries({ key, routeRepresentation: "polyline", instructionsType: "text", language: "en-GB", traffic: "false", travelMode: "car", avoid: "ferries", computeBestOrder: "false" })) url.searchParams.set(name, value);
  } else {
    for (const [name, value] of Object.entries({ geometries: "geojson", overview: "full", steps: "true", alternatives: "false", radiuses: points.map(() => String(MAX_ROAD_SNAP_METERS)).join(";") })) url.searchParams.set(name, value);
  }
  try {
    const response = await fetchRoadResponse(url, provider, deadline);
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) return { error: provider === "tomtom" ? "The TomTom key cannot access Routing API. Enable routing access or configure OSRM." : "The configured OSRM service denied access." };
      if (response.status === 429) return { error: "The road routing service is busy. Retry shortly." };
      if (response.status === 400) {
        const data = record(await response.json().catch(() => ({})));
        if (data.code === "NoRoute" || record(data.error).code === "NO_ROUTE_FOUND") return { error: "No connected driving route was found between these locations.", retryable: false };
        if (data.code === "NoSegment") return { error: "A location could not be matched to a reachable road. Check its coordinates.", retryable: false };
        return { error: "The road provider could not route these locations. Check the locations and provider configuration.", retryable: false };
      }
      return { error: "The road routing service is unavailable. Retry shortly." };
    }
    const body = await response.text();
    if (body.length > 8 * 1024 * 1024) return { error: "This road route is too large to display." };
    const data = JSON.parse(body) as unknown;
    if (provider === "osrm" && record(data).code !== "Ok") return { error: "No connected driving route was found between these locations.", retryable: false };
    const raw = record(list(record(data).routes)[0]);
    if (list(raw.legs).length !== points.length - 1) return { error: "The road route did not include every requested stop." };
    const route = provider === "tomtom" ? tomtomRoute(data) : osrmRoute(data);
    const snappedPoints = provider === "osrm" ? list(record(data).waypoints).map((waypoint) => {
      const location = list(record(waypoint).location); return position([location[1], location[0]]);
    }) : [route.positions[0], ...list(raw.legs).map((leg) => {
      const legPoints = list(record(leg).points), end = record(legPoints[legPoints.length - 1]); return position([end.latitude, end.longitude]);
    })];
    if (snappedPoints.length !== points.length) return { error: "The road route did not include every requested stop." };
    // Check every waypoint, including intermediate stops, against distant road snaps.
    route.waypoints = [];
    for (let index = 0; index < points.length; index++) {
      const point = points[index], snapped = snappedPoints[index];
      const distanceMeters = haversineKm(point, { lat: snapped[0], lng: snapped[1] }) * 1000;
      if (distanceMeters > MAX_ROAD_SNAP_METERS) return { error: "No road access was found within 5 km of a route location. Check its coordinates.", retryable: false };
      route.waypoints.push({ position: snapped, distanceMeters });
    }
    return { route };
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) return { error: "The road provider took too long to respond. Retry this connection." };
    return { error: "A road route could not be loaded. Check connectivity and retry." };
  }
}
export async function roadRoute(points: MapPoint[]): Promise<RoadResult> {
  const setting = process.env.ROAD_ROUTING_PROVIDER;
  if (setting && setting !== "tomtom" && setting !== "osrm") return { error: "ROAD_ROUTING_PROVIDER must be tomtom or osrm." };
  const provider: "tomtom" | "osrm" = setting === "tomtom" || setting === "osrm" ? setting : process.env.TOMTOM_ROUTING_API_KEY || process.env.TOMTOMAPI_KEY ? "tomtom" : "osrm";
  const id = `${provider}:${provider === "osrm" ? process.env.OSRM_URL || "default" : "default"}:${routeKey(points)}`, saved = cache.get(id);
  if (saved && saved.expires > Date.now()) return saved.result;
  const running = pending.get(id);
  if (running) return running;
  if (pending.size >= 32) return { error: "The road routing service is busy. Retry shortly." };
  const deadline = Date.now() + REQUEST_BUDGET_MS;
  const task = tail.then(() => fetchRoute(points, provider, deadline));
  tail = task.catch(() => undefined);
  pending.set(id, task);
  try {
    const result = await task;
    cache.delete(id);
    // Successful routes are reusable; temporary failures must remain immediately retryable.
    if (result.route || result.retryable === false) cache.set(id, { result, expires: Date.now() + 6 * 60 * 60_000 });
    if (cache.size > 256) cache.delete(cache.keys().next().value!);
    return result;
  } finally { pending.delete(id); }
}
