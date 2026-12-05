"use client";
import { Fragment, useEffect, useState } from "react";
import { divIcon } from "leaflet";
import { Circle, CircleMarker, MapContainer, Marker, Polyline, Tooltip, useMap } from "react-leaflet";
import StreetMap from "@/shared/components/StreetMap";
import { STATUS_COLOR } from "@/shared/types";
import type { MapProps } from "../types";
import { incidentMarkerLocation, incidentTooltip } from "../incidentMap";
import { useFleetRoads } from "@/modules/navigation/useFleetRoads";
import RoadPanel from "@/modules/navigation/RoadPanel";
import type { RoadPosition } from "@/modules/navigation/types";
import { connectionBounds, portTransfers, PORT_SVG, SEA_COLOR, SHIP_SVG } from "@/modules/navigation/seaConnections";

const incidentIcon = divIcon({ className: "incident-map-marker", html: '<span aria-hidden="true">!</span>', iconSize: [24, 24], iconAnchor: [12, 12] });
const shipIcon = divIcon({ className: "sea-map-marker", html: SHIP_SVG, iconSize: [36, 36], iconAnchor: [18, 18] });
const portIcon = divIcon({ className: "sea-map-marker port-map-marker", html: PORT_SVG, iconSize: [30, 30], iconAnchor: [15, 15] });
const hubIcons = Object.fromEntries(Object.entries(STATUS_COLOR).map(([status, color]) => [status, divIcon({
  className: "fleet-hub-marker",
  html: `<span style="--pin-color:${color}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m3 10 9-6 9 6v10H3Z"/><path d="M9 20v-7h6v7M7 10h.01M17 10h.01"/></svg></span>`,
  iconSize: [36, 44], iconAnchor: [18, 42], tooltipAnchor: [0, -38],
})]));

function FlyTo({ to, route, fitRevision }: { to?: { lat: number; lng: number }; route: RoadPosition[]; fitRevision: number }) {
  const map = useMap();
  const key = JSON.stringify(route);
  useEffect(() => {
    if (route.length > 1) {
      const wide = map.getSize().x > 600;
      map.fitBounds(route, { paddingTopLeft: [35, 65], paddingBottomRight: wide ? [290, 140] : [35, 140], maxZoom: 14, animate: false });
    } else if (to) map.setView([to.lat, to.lng], Math.max(10, map.getZoom()), { animate: false });
  }, [map, to?.lat, to?.lng, key, fitRevision]); // eslint-disable-line
  return null;
}

function ResizeMap() {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}

function FleetOverview({ points, revision }: { points: RoadPosition[]; revision: number }) {
  const map = useMap(), signature = JSON.stringify(points);
  useEffect(() => {
    if (revision && points.length) map.fitBounds(points, { padding: [50, 65], maxZoom: 12, animate: false });
  }, [map, signature, revision]); // eslint-disable-line
  return null;
}

export default function LeafletView(props: MapProps) {
  const { hubs, lanes, vehicles, parcels, incidents, selectedId, selectedLocation, onSelect, showLanes, showVehicles, navigation } = props;
  const roads = useFleetRoads(props), [fitRevision, setFitRevision] = useState(0);
  const [overviewRevision, setOverviewRevision] = useState(0);
  const route = roads.results.navigation?.route;
  const stopPoints: RoadPosition[] = navigation?.stops.length ? [navigation.vehicle, ...navigation.stops].map((p) => [p.lat, p.lng]) : [];
  const fitPoints = roads.selectedSeaConnection ? connectionBounds(roads.selectedSeaConnection, roads.results) : route ? [...route.positions, ...stopPoints] : stopPoints;
  return (
    <><MapContainer className="street-map" center={[3.5, 108]} zoom={5} zoomControl={false} zoomAnimation={false} fadeAnimation={false} markerZoomAnimation={false} style={{ position: "absolute", inset: 0 }}>
      <StreetMap fitLabel={fitPoints.length ? "Fit selected route" : selectedLocation ? "Recenter selection" : "Fit fleet"} onFit={() => {
        if (fitPoints.length || selectedLocation) setFitRevision((r) => r + 1);
        else if (hubs.length) setOverviewRevision((r) => r + 1);
      }} />
      <FleetOverview points={hubs.map((h): RoadPosition => [h.lat, h.lng])} revision={overviewRevision} />
      <FlyTo to={selectedLocation} route={fitPoints} fitRevision={fitRevision} />
      <ResizeMap />
      {showLanes && lanes.map((l) => roads.results[l.id]?.route ? (
        <Polyline key={l.id} positions={roads.results[l.id].route!.positions}
          pathOptions={{ color: l.rerouted ? "#92400E" : "#4285F4", weight: 3, opacity: navigation ? 0.3 : 0.7, lineCap: "round", lineJoin: "round", dashArray: l.rerouted ? "8 8" : undefined }} />) : null)}
      {roads.seaConnections.map((sea) => <Fragment key={`sea:${sea.id}`}>
        {sea.roadLegs.map((leg) => roads.results[leg.id]?.route ? <Polyline key={leg.id} positions={roads.results[leg.id].route!.positions} pathOptions={{ color: "#1D4ED8", weight: 4, opacity: navigation ? 0.35 : 0.9 }} eventHandlers={{ click: () => onSelect(sea.id) }}><Tooltip>{leg.label} · Road</Tooltip></Polyline> : null)}
        {portTransfers(sea, roads.results).map((transfer, index) => <Polyline key={`transfer:${index}`} positions={transfer.positions} pathOptions={{ color: "#64748B", weight: 3, dashArray: "3 5" }}><Tooltip>{transfer.label}</Tooltip></Polyline>)}
        <Polyline positions={sea.positions} pathOptions={{ color: SEA_COLOR, weight: selectedId === sea.id ? 4 : 3, dashArray: "8 8", opacity: navigation ? 0.4 : 0.9 }} eventHandlers={{ click: () => onSelect(sea.id) }}><Tooltip>{sea.label}</Tooltip></Polyline>
        {[sea.originPort, sea.destinationPort].map((port) => <Marker key={port.id} position={port.access} icon={portIcon} title={port.name} alt={`${port.name} freight port`} eventHandlers={{ click: () => onSelect(sea.id) }}><Tooltip>{port.name}</Tooltip></Marker>)}
        <Marker position={[sea.midpoint.lat, sea.midpoint.lng]} icon={shipIcon} title={sea.label} alt={sea.label} zIndexOffset={300} eventHandlers={{ click: () => onSelect(sea.id) }}><Tooltip>{sea.label}</Tooltip></Marker>
      </Fragment>)}
      {route && <><Polyline positions={route.positions} pathOptions={{ color: "#FFFFFF", weight: 9, opacity: 0.9 }} /><Polyline positions={route.positions} pathOptions={{ color: "#047857", weight: 5 }}><Tooltip>Selected vehicle · road route</Tooltip></Polyline></>}
      {hubs.map((x) => (
        <Marker key={x.id} position={[x.lat, x.lng]} icon={hubIcons[x.status]} title={x.name} alt={`${x.name} hub · ${x.status}`} zIndexOffset={x.id === selectedId ? 600 : 100}
          opacity={selectedId && x.id !== selectedId && !navigation ? 0.8 : 1} eventHandlers={{ click: () => onSelect(x.id) }}>
          <Tooltip direction="top">{x.name} · {x.status}</Tooltip></Marker>))}
      {showVehicles && vehicles.map((v) => (
        <CircleMarker key={v.id} center={[v.lat, v.lng]} radius={v.id === selectedId ? 8 : 5}
          pathOptions={{ className: "fleet-vehicle-marker", color: "#FFFFFF", weight: 2, fillColor: STATUS_COLOR[v.status], fillOpacity: 1 }} eventHandlers={{ click: () => onSelect(v.id) }}>
          <Tooltip>{v.plate}</Tooltip></CircleMarker>))}
      {parcels.map((p) => (
        <CircleMarker key={p.id} center={[p.lat, p.lng]} radius={p.id === selectedId ? 7 : 4}
          pathOptions={{ color: "#FFFFFF", weight: 1, fillColor: STATUS_COLOR[p.status], fillOpacity: 1 }} eventHandlers={{ click: () => onSelect(p.id) }}>
          <Tooltip>{p.id}</Tooltip></CircleMarker>))}
      {navigation?.stops.map((stop, index) => {
        const access = route?.waypoints?.[index + 1], label = `${stop.label}${access && access.distanceMeters > 100 ? " · Road access" : ""}`;
        return <Marker key={`stop:${index}`} position={access?.position ?? [stop.lat, stop.lng]} icon={divIcon({ className: "road-stop-marker", html: `<span>${index + 1}</span>`, iconSize: [26, 26], iconAnchor: [13, 13] })} title={`Stop ${index + 1}: ${label}`}><Tooltip>Stop {index + 1} · {label}</Tooltip></Marker>;
      })}
      {incidents.map((incident) => {
        const marker = incidentMarkerLocation(incident);
        return <Fragment key={incident.id}>
          {incident.zone && <Circle center={[incident.zone.lat, incident.zone.lng]} radius={incident.zone.radiusKm * 1000}
            pathOptions={{ color: "#92400E", weight: incident.id === selectedId ? 3 : 1.5, dashArray: "6 5", fillColor: "#92400E", fillOpacity: 0.13 }}
            eventHandlers={{ click: () => onSelect(incident.id) }}><Tooltip>{incidentTooltip(incident)}</Tooltip></Circle>}
          {incident.sourceData?.geometry.type === "LineString" && <Polyline positions={incident.sourceData.geometry.coordinates.map(([lng, lat]): [number, number] => [lat, lng])}
            pathOptions={{ color: "#92400E", weight: 3 }} eventHandlers={{ click: () => onSelect(incident.id) }}><Tooltip>TomTom reported geometry · {incident.sourceData.description}</Tooltip></Polyline>}
          <Marker position={[marker.lat, marker.lng]} icon={incidentIcon} title={incidentTooltip(incident)} alt={`${incident.label} incident`} zIndexOffset={incident.id === selectedId ? 1000 : 500}
            eventHandlers={{ click: () => onSelect(incident.id) }}><Tooltip>{incidentTooltip(incident)}</Tooltip></Marker>
        </Fragment>;
      })}
    </MapContainer><RoadPanel roads={roads} navigation={navigation} onFit={() => setFitRevision((r) => r + 1)} /></>
  );
}
