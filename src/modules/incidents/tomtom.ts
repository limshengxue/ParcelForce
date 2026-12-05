import { haversineKm } from "@/shared/geo";
import { effective } from "@/modules/routing/engine/model";
import { fleetVersion, type ScanArea, type TomTomScan } from "@/shared/tomtom";
import type { FleetState, Incident, IncidentGeometry } from "@/shared/types";

const MAX_AREAS = 32, CONCURRENCY = 4, TIMEOUT_MS = 6000, MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
type Bbox = ScanArea["bbox"];
const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const validPoint = (p: unknown): p is [number, number] => Array.isArray(p) && p.length === 2 &&
  typeof p[0] === "number" && typeof p[1] === "number" && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const wrap = (lng: number) => ((lng + 540) % 360) - 180;

/** Bounding-circle approximation, covering every reported coordinate plus the agreed 1 km buffer. */
export function incidentFromReport(report: unknown, fetchedAt: string): Incident | null {
  const raw = record(report), p = record(raw.properties);
  if (!p || typeof p.delay !== "number" || !Number.isFinite(p.delay) || p.delay <= 0 || p.magnitudeOfDelay === 4 || p.timeValidity === "future") return null;
  if (typeof p.id !== "string" || !p.id || typeof p.iconCategory !== "number" || !Number.isInteger(p.iconCategory)) throw new Error("TomTom returned an incomplete incident. Retry the scan.");
  const g = record(raw.geometry);
  if (!g || (g.type !== "Point" && g.type !== "LineString")) throw new Error("TomTom returned unsupported incident geometry. Retry the scan.");
  const points = g.type === "Point" ? [g.coordinates] : g.coordinates;
  if (!Array.isArray(points) || !points.length || !points.every(validPoint)) throw new Error("TomTom returned invalid incident coordinates. Retry the scan.");
  const geometry: IncidentGeometry = g.type === "Point" ? { type: "Point", coordinates: points[0] } : { type: "LineString", coordinates: points };
  const anchor = points[0][0];
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const [lng, lat] of points) {
    const x = anchor + wrap(lng - anchor);
    west = Math.min(west, x); east = Math.max(east, x); south = Math.min(south, lat); north = Math.max(north, lat);
  }
  const center = { lng: wrap((west + east) / 2), lat: (south + north) / 2 };
  let radiusKm = 0;
  for (const lng of [west, east]) for (const lat of [south, north]) radiusKm = Math.max(radiusKm, haversineKm(center, { lat, lng: wrap(lng) }));
  const description = Array.isArray(p.events) ? p.events.map((e: unknown) => record(e).description).filter((d): d is string => typeof d === "string" && !!d).join("; ") : "";
  const id = `tomtom:${p.id}`, type = p.iconCategory === 11 ? "flood" : "traffic";
  return {
    id, type, source: "tomtom", sourceId: p.id, label: description || `TomTom road disruption (category ${p.iconCategory})`,
    zone: { kind: type, ...center, radiusKm: radiusKm + 1, factor: 1, delayMin: p.delay / 60, incidentId: id },
    sourceData: { id: p.id, category: p.iconCategory, description, geometry, delaySeconds: p.delay,
      from: typeof p.from === "string" ? p.from : "", to: typeof p.to === "string" ? p.to : "",
      roadNumbers: Array.isArray(p.roadNumbers) ? p.roadNumbers.filter((r: unknown): r is string => typeof r === "string") : [], fetchedAt,
      ...(typeof p.startTime === "string" ? { startTime: p.startTime } : {}), ...(typeof p.endTime === "string" ? { endTime: p.endTime } : {}) },
  };
}

function areaKm2(b: Bbox) {
  // Spherical rectangle area (also safe at high latitudes).
  const r = Math.PI / 180;
  return 6371 ** 2 * (b[2] - b[0]) * r * (Math.sin(b[3] * r) - Math.sin(b[1] * r));
}
function overlaps(a: Bbox, b: Bbox) { return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]; }

/** Only planned trip endpoints are scanned; distant clusters never form a country-sized rectangle. */
export function scanAreas(fleet: FleetState): ScanArea[] {
  const boxes: Bbox[] = [], deliveries = new Map(fleet.deliveries.map((d) => [d.id, d]));
  const add = ({ lat, lng }: { lat: number; lng: number }) => {
    if (!validPoint([lng, lat])) throw new Error("The fleet has invalid planned coordinates. Correct them before scanning.");
    const dy = 2 / 111.195, dx = Math.min(180, 2 / (111.195 * Math.max(0.000001, Math.cos(lat * Math.PI / 180))));
    const south = Math.max(-90, lat - dy), north = Math.min(90, lat + dy), west = lng - dx, east = lng + dx;
    if (west < -180) boxes.push([-180, south, east, north], [west + 360, south, 180, north]);
    else if (east > 180) boxes.push([west, south, 180, north], [-180, south, east - 360, north]);
    else boxes.push([west, south, east, north]);
  };
  for (const v of effective(fleet).vehicles) {
    if (v.broken) continue;
    const stops = (fleet.plan[v.id] ?? []).map((id) => deliveries.get(id)).filter((d) => d !== undefined);
    if (!stops.length) continue;
    add(v); for (const d of stops) add(d);
  }
  const merged: Bbox[] = [];
  for (let box of boxes) {
    for (let i = 0; i < merged.length;) {
      const other = merged[i], union: Bbox = [Math.min(box[0], other[0]), Math.min(box[1], other[1]), Math.max(box[2], other[2]), Math.max(box[3], other[3])];
      if (overlaps(box, other) && areaKm2(union) <= 10000) { box = union; merged.splice(i, 1); i = 0; } else i++;
    }
    if (areaKm2(box) > 10000) throw new Error("A planned endpoint cannot be scanned within TomTom's area limit.");
    merged.push(box);
  }
  return merged.map((bbox, i) => ({ id: `area-${i + 1}`, label: `Planned endpoint area ${i + 1}`, bbox, status: "failed" as const,
    ...(i >= MAX_AREAS ? { error: "Scan request limit reached. This area was not scanned; reduce the planned coverage and retry." } : {}) }));
}

function upstreamError(status: number): string {
  if (status === 401 || status === 403) return "TomTom access was denied. Check TOMTOMAPI_KEY and Traffic API entitlement on the server.";
  if (status === 429) return "TomTom rate limit reached. Wait before retrying the scan.";
  if (status === 400) return "TomTom rejected this query area. Check the planned coordinates and API configuration.";
  return "TomTom is unavailable. Retry the scan shortly.";
}
async function responseJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("TomTom returned an empty response. Retry the scan.");
  const decoder = new TextDecoder(); let text = "", size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) throw new Error("TomTom returned too much data for this area. Reduce planned coverage and retry.");
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    try { return JSON.parse(text); } catch { throw new Error("TomTom returned an invalid response. Retry the scan."); }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export async function scanTomTom(fleet: FleetState): Promise<TomTomScan> {
  const fetchedAt = new Date().toISOString(), areas = scanAreas(fleet), incidents = new Map<string, Incident>();
  const key = process.env.TOMTOMAPI_KEY;
  if (areas.length && !key) throw new Error("TomTom is not configured. Set TOMTOMAPI_KEY on the server and retry.");
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, areas.length, MAX_AREAS) }, async () => {
    while (cursor < Math.min(areas.length, MAX_AREAS)) {
      const area = areas[cursor++], controller = new AbortController(), timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      try {
        const url = new URL(process.env.TOMTOM_API_URL ?? "https://api.tomtom.com/traffic/services/5/incidentDetails");
        if (process.env.TOMTOM_API_URL && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) throw new Error("TomTom test endpoint must use a loopback host.");
        url.search = new URLSearchParams({ key: key!, bbox: area.bbox.join(","), language: "en-GB", timeValidityFilter: "present",
          fields: "{incidents{geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description},startTime,endTime,from,to,delay,roadNumbers,timeValidity}}}" }).toString();
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error(upstreamError(response.status));
        const body = record(await responseJson(response));
        if (!Array.isArray(body?.incidents)) throw new Error("TomTom returned incomplete coverage. Retry the scan.");
        const reports: Incident[] = [];
        for (const raw of body.incidents) { const incident = incidentFromReport(raw, fetchedAt); if (incident) reports.push(incident); }
        for (const incident of reports) if (!incidents.has(incident.sourceId!)) incidents.set(incident.sourceId!, incident);
        area.status = "success";
      } catch (error) {
        area.error = controller.signal.aborted ? "TomTom timed out for this area. Retry the scan." : error instanceof Error && /^(TomTom|The fleet)/.test(error.message)
          ? error.message : "Could not reach TomTom. Check server connectivity and retry the scan.";
      } finally { clearTimeout(timer); }
    }
  }));
  const successful = areas.filter((a) => a.status === "success").length;
  const status = !areas.length || successful === areas.length ? "complete" : successful ? "partial" : "error";
  return { token: "", fetchedAt, fleetVersion: fleetVersion(fleet), incidents: [...incidents.values()], areas, status,
    ...(status === "error" ? { error: "No query area completed. Check the area errors and retry; active incidents were not changed." } : {}) };
}
