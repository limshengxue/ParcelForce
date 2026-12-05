"use client";
import { useEffect } from "react";
import { CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import type { Delivery, Plan, Vehicle } from "@/shared/types";
export const ROUTE_COLORS = ["#1D4ED8", "#047857", "#B45309", "#0E7490", "#BE123C", "#334155"];

function Fit({ pts }: { pts: [number, number][] }) {
  const map = useMap();
  useEffect(() => { if (pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 12, animate: false }); }, [JSON.stringify(pts)]); // eslint-disable-line
  return null;
}

/** Before (grey dashed) vs after (coloured) for the vehicles and deliveries in scope. */
export default function RouteMap({ vehicles, deliveries, before, after, focus }: { vehicles: Vehicle[]; deliveries: Delivery[]; before: Plan; after: Plan; focus: Set<string> }) {
  const dl = Object.fromEntries(deliveries.map((d) => [d.id, d]));
  const line = (v: Vehicle, plan: Plan): [number, number][] => [[v.lat, v.lng], ...(plan[v.id] ?? []).filter((id) => focus.has(id) && dl[id]).map((id) => [dl[id].lat, dl[id].lng] as [number, number])];
  const used = vehicles.filter((v) => line(v, before).length > 1 || line(v, after).length > 1);
  const owner: Record<string, number> = {}; used.forEach((v, i) => (after[v.id] ?? []).forEach((id) => (owner[id] = i)));
  const pts = [...used.flatMap((v) => line(v, before)), ...used.flatMap((v) => line(v, after))];
  return (
    <MapContainer center={[3.07, 101.5]} zoom={10} zoomAnimation={false} fadeAnimation={false} markerZoomAnimation={false} style={{ position: "absolute", inset: 0 }}>
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap" />
      <Fit pts={pts} />
      {used.map((v) => <Polyline key={`b${v.id}`} positions={line(v, before)} pathOptions={{ color: "#64748B", weight: 2, dashArray: "6 8" }} />)}
      {used.map((v, i) => <Polyline key={`a${v.id}`} positions={line(v, after)} pathOptions={{ color: ROUTE_COLORS[i % 6], weight: 4 }} />)}
      {used.map((v, i) => <CircleMarker key={`v${v.id}`} center={[v.lat, v.lng]} radius={9} pathOptions={{ color: "#FFFFFF", weight: 2, fillColor: v.broken ? "#B91C1C" : ROUTE_COLORS[i % 6], fillOpacity: 1 }}><Tooltip permanent={false}>{v.id}{v.broken ? " (down)" : ""}</Tooltip></CircleMarker>)}
      {[...focus].filter((id) => dl[id]).map((id) => (
        <CircleMarker key={id} center={[dl[id].lat, dl[id].lng]} radius={5} pathOptions={{ color: "#FFFFFF", weight: 1, fillColor: owner[id] === undefined ? "#B91C1C" : ROUTE_COLORS[owner[id] % 6], fillOpacity: 1 }}>
          <Tooltip>{id}{owner[id] === undefined ? " (unassigned)" : ""}</Tooltip></CircleMarker>))}
    </MapContainer>
  );
}
