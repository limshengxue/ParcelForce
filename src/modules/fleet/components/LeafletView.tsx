"use client";
import { Fragment, useEffect } from "react";
import { divIcon } from "leaflet";
import { Circle, CircleMarker, MapContainer, Marker, Polyline, Tooltip, useMap } from "react-leaflet";
import StreetMap from "@/shared/components/StreetMap";
import { STATUS_COLOR } from "@/shared/types";
import type { FleetSceneProps } from "../types";
import { incidentMarkerLocation, incidentTooltip } from "../incidentMap";
import { portTransfers, PORT_SVG, SEA_COLOR, SHIP_SVG } from "@/modules/navigation/seaConnections";
import { fleetCameraPadding, fleetCameraPoints } from "../fleetCamera";

const incidentIcon = divIcon({ className: "incident-map-marker", html: '<span aria-hidden="true">!</span>', iconSize: [24, 24], iconAnchor: [12, 12] });
const shipIcon = divIcon({ className: "sea-map-marker", html: SHIP_SVG, iconSize: [36, 36], iconAnchor: [18, 18] });
const portIcon = divIcon({ className: "sea-map-marker port-map-marker", html: PORT_SVG, iconSize: [30, 30], iconAnchor: [15, 15] });
const hubIcons = Object.fromEntries(Object.entries(STATUS_COLOR).map(([status, color]) => [status, divIcon({
  className: "fleet-hub-marker",
  html: `<span style="--pin-color:${color}" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m3 10 9-6 9 6v10H3Z"/><path d="M9 20v-7h6v7M7 10h.01M17 10h.01"/></svg></span>`,
  iconSize: [36, 44], iconAnchor: [18, 42], tooltipAnchor: [0, -38],
})]));

function FleetCamera(props: FleetSceneProps) {
  const map = useMap();
  useEffect(() => {
    props.onMapReady({ zoomIn: () => map.zoomIn(), zoomOut: () => map.zoomOut() });
    return () => props.onMapReady(null);
  }, [map, props.onMapReady]);
  const points = fleetCameraPoints(props), signature = JSON.stringify(points);
  useEffect(() => {
    const fit = () => {
      map.invalidateSize({ pan: false });
      if (!points.length) return;
      const docked = props.panelOpen && window.matchMedia("(min-width: 701px) and (min-height: 561px)").matches;
      const { x, y } = map.getSize(), p = fleetCameraPadding(x, y, props.panelOpen, docked);
      map.fitBounds(points, { paddingTopLeft: [p.left, p.top], paddingBottomRight: [p.right, p.bottom], maxZoom: points.length === 1 ? 13 : 14, animate: false });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map, signature, props.fitRevision, props.panelOpen]); // eslint-disable-line
  return null;
}

export default function LeafletView(props: FleetSceneProps) {
  const { hubs, lanes, vehicles, parcels, incidents, selectedId, selectedLocation, onSelect, showLanes, showVehicles, navigation } = props;
  const { roads, theme } = props;
  const route = roads.results.navigation?.route;
  return (
    <><MapContainer className="street-map" center={[3.5, 108]} zoom={5} zoomControl={false} zoomAnimation={false} fadeAnimation={false} markerZoomAnimation={false} style={{ position: "absolute", inset: 0 }}>
      <StreetMap appearance={theme} controlsVisible={false} zoomVisible={false} onFit={() => {}} />
      <FleetCamera {...props} />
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
      {route && <><Polyline positions={route.positions} pathOptions={{ color: "#FFFFFF", weight: 10, opacity: 0.95 }} /><Polyline positions={route.positions} pathOptions={{ color: "#1A73E8", weight: 6, lineCap: "round", lineJoin: "round" }}><Tooltip>Selected vehicle · road route</Tooltip></Polyline></>}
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
    </MapContainer></>
  );
}
