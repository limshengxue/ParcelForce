"use client";
import { useEffect, useMemo, useRef } from "react";
import Globe, { type GlobeMethods } from "react-globe.gl";
import { STATUS_COLOR } from "@/shared/types";
import { useSize } from "@/shared/hooks/useSize";
import type { MapIncident, MapProps } from "../types";
import { incidentCircle, incidentMarkerLocation, incidentTooltip } from "../incidentMap";

export default function GlobeView({ hubs, lanes, vehicles, parcels, incidents, selectedId, selectedLocation, onSelect, showLanes, showVehicles }: MapProps) {
  const g = useRef<GlobeMethods>();
  const [box, { w, h }] = useSize<HTMLDivElement>();
  const byId = useMemo(() => Object.fromEntries(hubs.map((x) => [x.id, x])), [hubs]);
  const points = useMemo(() => [
    ...hubs.map((x) => ({ id: x.id, lat: x.lat, lng: x.lng, r: 0.55, color: STATUS_COLOR[x.status] })),
    ...(showVehicles ? vehicles.map((v) => ({ id: v.id, lat: v.lat, lng: v.lng, r: 0.22, color: STATUS_COLOR[v.status] })) : []),
    ...parcels.map((p) => ({ id: p.id, lat: p.lat, lng: p.lng, r: 0.3, color: STATUS_COLOR[p.status] })),
  ], [hubs, vehicles, parcels, showVehicles]);
  const arcs = useMemo(() => showLanes ? lanes.filter((lane) => byId[lane.from] && byId[lane.to]).map((lane) => ({
    sLat: byId[lane.from].lat, sLng: byId[lane.from].lng, eLat: byId[lane.to].lat, eLng: byId[lane.to].lng,
    color: lane.rerouted ? "#FCD596" : "#93C5FD",
    dashLength: lane.rerouted ? 0.3 : 1, dashGap: lane.rerouted ? 0.2 : 0, dashAnimateTime: lane.rerouted ? 2000 : 0,
  })) : [], [lanes, byId, showLanes]);
  const influenceAreas = useMemo(() => incidents.filter((incident) => incident.zone).map((incident) => ({
    type: "Feature" as const, properties: { id: incident.id, label: incidentTooltip(incident) }, geometry: incidentCircle(incident.zone!),
  })), [incidents]);
  const incidentMarkers = useMemo(() => incidents.map((incident) => ({ ...incident, ...incidentMarkerLocation(incident) })), [incidents]);
  const sourcePaths = useMemo(() => incidents.flatMap((incident) => incident.sourceData?.geometry.type === "LineString"
    ? [{ points: incident.sourceData.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })) }] : []), [incidents]);

  useEffect(() => { g.current?.pointOfView({ lat: 3.5, lng: 108, altitude: 1.5 }, 0); }, []);
  useEffect(() => {
    if (selectedLocation) g.current?.pointOfView({ lat: selectedLocation.lat, lng: selectedLocation.lng }, 800);
  }, [selectedLocation?.lat, selectedLocation?.lng]); // eslint-disable-line

  return (
    <div ref={box} style={{ position: "absolute", inset: 0 }}>
      <Globe ref={g} width={w} height={h} backgroundColor="rgba(0,0,0,0)"
        globeImageUrl="//unpkg.com/three-globe/example/img/earth-blue-marble.jpg" showAtmosphere={false}
        pointsData={points} pointLat="lat" pointLng="lng" pointColor="color" pointRadius="r"
        pointAltitude={(data) => {
          // Globe erases our locally constructed point type to object at its callback boundary.
          const point = data as (typeof points)[number];
          return point.id === selectedId ? 0.12 : 0.02;
        }} onPointClick={(data) => {
          const point = data as (typeof points)[number];
          onSelect(point.id);
        }}
        polygonsData={influenceAreas} polygonGeoJsonGeometry="geometry"
        polygonCapColor={() => "rgba(146,64,14,0.18)"} polygonSideColor={() => "rgba(0,0,0,0)"}
        polygonStrokeColor={() => "#92400E"} polygonAltitude={0.003} polygonsTransitionDuration={0}
        polygonLabel={(data) => {
          // Layer callback data are exactly the influenceAreas supplied above.
          const polygon = data as (typeof influenceAreas)[number];
          const label = document.createElement("div"); label.textContent = polygon.properties.label;
          return label.outerHTML;
        }}
        onPolygonClick={(data) => {
          const polygon = data as (typeof influenceAreas)[number];
          onSelect(polygon.properties.id);
        }}
        pathsData={sourcePaths} pathPoints="points" pathPointLat="lat" pathPointLng="lng"
        pathPointAlt={0.005} pathColor={() => "#92400E"} pathStroke={2} pathTransitionDuration={0}
        htmlElementsData={incidentMarkers} htmlLat="lat" htmlLng="lng" htmlAltitude={0.008} htmlTransitionDuration={0}
        htmlElement={(value) => {
          // HTML-layer values are the incidentMarkers supplied above, not external input.
          const data = value as MapIncident;
          const marker = document.createElement("button");
          marker.className = `globe-incident-marker${data.id === selectedId ? " selected" : ""}`;
          marker.type = "button"; marker.textContent = "!"; marker.title = incidentTooltip(data);
          marker.setAttribute("aria-label", incidentTooltip(data)); marker.setAttribute("aria-pressed", String(data.id === selectedId));
          marker.onclick = (event) => { event.stopPropagation(); onSelect(data.id); };
          return marker;
        }}
        arcsData={arcs} arcStartLat="sLat" arcStartLng="sLng" arcEndLat="eLat" arcEndLng="eLng"
        arcColor="color" arcDashLength="dashLength" arcDashGap="dashGap"
        arcDashAnimateTime="dashAnimateTime" arcStroke={0.4}
        ringsData={hubs.filter((x) => x.status === "critical")} ringColor={() => STATUS_COLOR.critical} ringMaxRadius={3} ringPropagationSpeed={2} ringRepeatPeriod={900} />
    </div>
  );
}
