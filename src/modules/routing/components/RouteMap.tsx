"use client";
import { useEffect, useState } from "react";
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import type { Delivery, Plan, RouteStop, Vehicle } from "@/shared/types";
import { navigationStops } from "@/modules/navigation/planStops";
import { useRoadRoutes } from "@/modules/navigation/useRoadRoutes";
import type { RoadPosition } from "@/modules/navigation/types";
export const ROUTE_COLORS = ["#1D4ED8", "#047857", "#B45309", "#0E7490", "#BE123C", "#334155"];

function Fit({ pts, revision }: { pts: RoadPosition[]; revision: number }) {
  const map = useMap(), signature = JSON.stringify(pts);
  useEffect(() => { if (pts.length) map.fitBounds(pts, { padding: [35, 65], maxZoom: 14, animate: false }); }, [map, signature, revision]); // eslint-disable-line
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    observer.observe(map.getContainer()); return () => observer.disconnect();
  }, [map]);
  return null;
}

/** Road geometry for the complete affected vehicle routes, retaining intermediate stops. */
export default function RouteMap({ vehicles, deliveries, beforeDeliveries, before, after, beforeTasks, afterTasks, focus }: {
  vehicles: Vehicle[]; deliveries: Delivery[]; beforeDeliveries: Delivery[]; before: Plan; after: Plan;
  beforeTasks?: Record<string, RouteStop[]>; afterTasks?: Record<string, RouteStop[]>; focus: Set<string>;
}) {
  const [revision, setRevision] = useState(0);
  const dl = Object.fromEntries(deliveries.map((d) => [d.id, d]));
  const used = vehicles.filter((v) => [...(before[v.id] ?? []), ...(after[v.id] ?? []), ...(beforeTasks?.[v.id] ?? []).flatMap((s) => s.deliveryIds), ...(afterTasks?.[v.id] ?? []).flatMap((s) => s.deliveryIds)].some((id) => focus.has(id)));
  const requests = used.flatMap((v) => [
    { id: `before:${v.id}`, points: [v, ...navigationStops(v, before, beforeDeliveries, beforeTasks)].map(({ lat, lng }) => ({ lat, lng })) },
    { id: `after:${v.id}`, points: [v, ...navigationStops(v, after, deliveries, afterTasks)].map(({ lat, lng }) => ({ lat, lng })) },
  ]).filter((r) => r.points.length > 1);
  const roads = useRoadRoutes(requests);
  const owner: Record<string, number> = {}; used.forEach((v, i) => (after[v.id] ?? []).forEach((id) => (owner[id] = i)));
  const pts: RoadPosition[] = [...requests.flatMap((r) => [...(roads.results[r.id]?.route?.positions ?? []), ...r.points.map((p): RoadPosition => [p.lat, p.lng])]), ...[...focus].flatMap((id): RoadPosition[] => dl[id] ? [[dl[id].lat, dl[id].lng]] : [])];
  return <>
    <MapContainer center={[3.07, 101.5]} zoom={10} zoomAnimation={false} fadeAnimation={false} markerZoomAnimation={false} style={{ position: "absolute", inset: 0 }}>
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
      <Fit pts={pts} revision={revision} />
      {used.map((v) => roads.results[`before:${v.id}`]?.route ? <Polyline key={`b${v.id}`} positions={roads.results[`before:${v.id}`].route!.positions} pathOptions={{ color: "#64748B", weight: 3, dashArray: "6 8" }}><Tooltip>{v.id} · prior road route</Tooltip></Polyline> : null)}
      {used.map((v, i) => roads.results[`after:${v.id}`]?.route ? <Polyline key={`a${v.id}`} positions={roads.results[`after:${v.id}`].route!.positions} pathOptions={{ color: ROUTE_COLORS[i % 6], weight: 5, opacity: 0.85 }}><Tooltip>{v.id} · proposed road route</Tooltip></Polyline> : null)}
      {used.map((v, i) => <CircleMarker key={`v${v.id}`} center={[v.lat, v.lng]} radius={9} pathOptions={{ color: "#FFFFFF", weight: 2, fillColor: v.broken ? "#B91C1C" : ROUTE_COLORS[i % 6], fillOpacity: 1 }}><Tooltip>{v.id}{v.broken ? " (down)" : ""}</Tooltip></CircleMarker>)}
      {[...focus].filter((id) => dl[id]).map((id) => <CircleMarker key={id} center={[dl[id].lat, dl[id].lng]} radius={5} pathOptions={{ color: "#FFFFFF", weight: 1, fillColor: owner[id] === undefined ? "#B91C1C" : ROUTE_COLORS[owner[id] % 6], fillOpacity: 1 }}><Tooltip>{id}{owner[id] === undefined ? " (unassigned)" : ""}</Tooltip></CircleMarker>)}
    </MapContainer>
    <div className="road-comparison-status"><button type="button" onClick={() => setRevision((n) => n + 1)}>Fit routes</button><span role="status">{roads.loading ? "Finding road routes…" : "Road routes · full stop order"}</span>{!!roads.errors.length && <span className="road-warning">{roads.errors.length} unavailable</span>}{!!roads.retryableErrors.length && <button type="button" onClick={roads.retry}>Retry roads</button>}</div>
  </>;
}
