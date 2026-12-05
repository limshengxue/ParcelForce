"use client";
import { useEffect, useMemo, useRef } from "react";
import Globe, { type GlobeMethods } from "react-globe.gl";
import { STATUS_COLOR } from "@/shared/types";
import { useSize } from "@/shared/hooks/useSize";
import type { MapProps } from "../types";
import { incidentCircle, incidentMarkerLocation, incidentTooltip } from "../incidentMap";
import { useFleetRoads } from "@/modules/navigation/useFleetRoads";
import RoadPanel from "@/modules/navigation/RoadPanel";
import { connectionBounds, portTransfers, PORT_SVG, SHIP_SVG } from "@/modules/navigation/seaConnections";

export default function GlobeView(props: MapProps) {
  const { hubs, lanes, vehicles, parcels, incidents, selectedId, selectedLocation, onSelect, showLanes, showVehicles, navigation } = props;
  const roads = useFleetRoads(props);
  const g = useRef<GlobeMethods>();
  const [box, { w, h }] = useSize<HTMLDivElement>();
  const points = useMemo(() => [
    ...hubs.map((x) => ({ id: x.id, lat: x.lat, lng: x.lng, r: 0.55, color: STATUS_COLOR[x.status] })),
    ...(showVehicles ? vehicles.map((v) => ({ id: v.id, lat: v.lat, lng: v.lng, r: 0.22, color: STATUS_COLOR[v.status] })) : []),
    ...parcels.map((p) => ({ id: p.id, lat: p.lat, lng: p.lng, r: 0.3, color: STATUS_COLOR[p.status] })),
  ], [hubs, vehicles, parcels, showVehicles]);
  const influenceAreas = useMemo(() => incidents.filter((incident) => incident.zone).map((incident) => ({
    type: "Feature" as const, properties: { id: incident.id, label: incidentTooltip(incident) }, geometry: incidentCircle(incident.zone!),
  })), [incidents]);
  const incidentMarkers = useMemo(() => incidents.map((incident) => ({ ...incident, ...incidentMarkerLocation(incident) })), [incidents]);
  const sourcePaths = incidents.flatMap((incident) => incident.sourceData?.geometry.type === "LineString"
    ? [{ points: incident.sourceData.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })), color: "#FCD596", stroke: 2 }] : []);
  const roadPaths = showLanes ? lanes.flatMap((lane) => {
    const route = roads.results[lane.id]?.route;
    return route ? [{ points: route.positions.map(([lat, lng]) => ({ lat, lng })), color: lane.rerouted ? "#FCD596" : "#93C5FD", stroke: 2 }] : [];
  }) : [];
  const selectedRoute = roads.results.navigation?.route;
  const paths = [...roadPaths, ...sourcePaths, ...(selectedRoute ? [{ points: selectedRoute.positions.map(([lat, lng]) => ({ lat, lng })), color: "#34D399", stroke: 4 }] : [])].map((path) => ({ ...path, dashLength: 1, dashGap: 0 }));
  paths.push(...roads.seaConnections.map((sea) => ({ points: sea.positions.map(([lat, lng]) => ({ lat, lng })), color: "#67E8F9", stroke: 2.5, dashLength: 0.04, dashGap: 0.025 })));
  for (const sea of roads.seaConnections) {
    paths.push(...sea.roadLegs.flatMap((leg) => {
      const route = roads.results[leg.id]?.route;
      return route ? [{ points: route.positions.map(([lat, lng]) => ({ lat, lng })), color: "#93C5FD", stroke: 2.5, dashLength: 1, dashGap: 0 }] : [];
    }));
    paths.push(...portTransfers(sea, roads.results).map((transfer) => ({ points: transfer.positions.map(([lat, lng]) => ({ lat, lng })), color: "#94A3B8", stroke: 2, dashLength: 0.1, dashGap: 0.1 })));
  }
  const mapMarkers = [
    ...incidentMarkers.map((incident) => ({ kind: "incident" as const, incident, lat: incident.lat, lng: incident.lng })),
    ...roads.seaConnections.map((sea) => ({ kind: "sea" as const, sea, lat: sea.midpoint.lat, lng: sea.midpoint.lng })),
    ...roads.seaConnections.flatMap((sea) => [sea.originPort, sea.destinationPort].map((port) => ({ kind: "port" as const, port, connectionId: sea.id, lat: port.access[0], lng: port.access[1] }))),
  ];
  const seaFitPoints = roads.selectedSeaConnection ? connectionBounds(roads.selectedSeaConnection, roads.results) : [];
  const seaFitKey = JSON.stringify(seaFitPoints);
  const fitRoute = () => {
    const points = seaFitPoints.length ? seaFitPoints.map(([lat, lng]) => ({ lat, lng })) : [...(selectedRoute?.positions.map(([lat, lng]) => ({ lat, lng })) ?? []), ...(navigation?.stops.length ? [navigation.vehicle, ...navigation.stops] : [])];
    if (!points.length) return;
    const south = Math.min(...points.map((p) => p.lat)), north = Math.max(...points.map((p) => p.lat));
    const west = Math.min(...points.map((p) => p.lng)), east = Math.max(...points.map((p) => p.lng));
    g.current?.pointOfView({ lat: (south + north) / 2, lng: (west + east) / 2, altitude: Math.max(0.06, Math.max(north - south, east - west) / 20) }, 0);
  };

  useEffect(() => { g.current?.pointOfView({ lat: 3.5, lng: 108, altitude: 1.5 }, 0); }, []);
  useEffect(() => {
    if (selectedLocation) g.current?.pointOfView({ lat: selectedLocation.lat, lng: selectedLocation.lng }, 800);
  }, [selectedLocation?.lat, selectedLocation?.lng]); // eslint-disable-line
  useEffect(() => { if (navigation) fitRoute(); }, [navigation?.vehicle.id, selectedRoute]); // eslint-disable-line
  useEffect(() => { if (roads.selectedSeaConnection) fitRoute(); }, [seaFitKey]); // eslint-disable-line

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
        pathsData={paths} pathPoints="points" pathPointLat="lat" pathPointLng="lng"
        pathPointAlt={0.005} pathColor="color" pathStroke="stroke" pathDashLength="dashLength" pathDashGap="dashGap" pathTransitionDuration={0}
        htmlElementsData={mapMarkers} htmlLat="lat" htmlLng="lng" htmlAltitude={0.008} htmlTransitionDuration={0}
        htmlElement={(value) => {
          const data = value as (typeof mapMarkers)[number];
          if (data.kind === "sea" || data.kind === "port") {
            const marker = document.createElement("button");
            marker.type = "button";
            marker.className = `sea-map-marker globe-sea-marker${data.kind === "port" ? " port-map-marker" : ""}`;
            marker.innerHTML = data.kind === "port" ? PORT_SVG : SHIP_SVG;
            const label = data.kind === "port" ? data.port.name : data.sea.label;
            const connectionId = data.kind === "port" ? data.connectionId : data.sea.id;
            marker.title = label;
            marker.setAttribute("aria-label", label);
            marker.onclick = (event) => { event.stopPropagation(); onSelect(connectionId); };
            return marker;
          }
          const incident = data.incident;
          const marker = document.createElement("button");
          marker.className = `globe-incident-marker${incident.id === selectedId ? " selected" : ""}`;
          marker.type = "button"; marker.textContent = "!"; marker.title = incidentTooltip(incident);
          marker.setAttribute("aria-label", incidentTooltip(incident)); marker.setAttribute("aria-pressed", String(incident.id === selectedId));
          marker.onclick = (event) => { event.stopPropagation(); onSelect(incident.id); };
          return marker;
        }}
        ringsData={hubs.filter((x) => x.status === "critical")} ringColor={() => STATUS_COLOR.critical} ringMaxRadius={3} ringPropagationSpeed={2} ringRepeatPeriod={900} />
      <RoadPanel roads={roads} navigation={navigation} onFit={fitRoute} />
    </div>
  );
}
