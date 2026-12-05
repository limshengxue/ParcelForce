"use client";
import { Fragment, useEffect } from "react";
import { divIcon } from "leaflet";
import { Circle, CircleMarker, MapContainer, Marker, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import { STATUS_COLOR } from "@/shared/types";
import type { MapProps } from "../types";
import { incidentMarkerLocation, incidentTooltip } from "../incidentMap";

const incidentIcon = divIcon({ className: "incident-map-marker", html: '<span aria-hidden="true">!</span>', iconSize: [24, 24], iconAnchor: [12, 12] });

function FlyTo({ to }: { to?: { lat: number; lng: number } }) {
  const map = useMap();
  useEffect(() => { if (to) map.setView([to.lat, to.lng], map.getZoom(), { animate: false }); }, [map, to?.lat, to?.lng]); // eslint-disable-line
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

export default function LeafletView({ hubs, lanes, vehicles, parcels, incidents, selectedId, selectedLocation, onSelect, showLanes, showVehicles }: MapProps) {
  const byId = Object.fromEntries(hubs.map((x) => [x.id, x]));
  return (
    <MapContainer center={[3.5, 108]} zoom={5} zoomAnimation={false} fadeAnimation={false} markerZoomAnimation={false} style={{ position: "absolute", inset: 0 }}>
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
      <FlyTo to={selectedLocation} />
      <ResizeMap />
      {showLanes && lanes.filter((l) => byId[l.from] && byId[l.to]).map((l) => (
        <Polyline key={l.id} positions={[[byId[l.from].lat, byId[l.from].lng], [byId[l.to].lat, byId[l.to].lng]]}
          pathOptions={{ color: l.rerouted ? "#92400E" : "#1D4ED8", weight: 3, dashArray: l.rerouted ? "8 8" : undefined }} />))}
      {hubs.map((x) => (
        <CircleMarker key={x.id} center={[x.lat, x.lng]} radius={x.id === selectedId ? 13 : 9}
          pathOptions={{ color: "#FFFFFF", weight: 2, fillColor: STATUS_COLOR[x.status], fillOpacity: 1 }} eventHandlers={{ click: () => onSelect(x.id) }}>
          <Tooltip>{x.name}</Tooltip></CircleMarker>))}
      {showVehicles && vehicles.map((v) => (
        <CircleMarker key={v.id} center={[v.lat, v.lng]} radius={v.id === selectedId ? 8 : 5}
          pathOptions={{ color: "#172333", weight: 1, fillColor: STATUS_COLOR[v.status], fillOpacity: 1 }} eventHandlers={{ click: () => onSelect(v.id) }}>
          <Tooltip>{v.plate}</Tooltip></CircleMarker>))}
      {parcels.map((p) => (
        <CircleMarker key={p.id} center={[p.lat, p.lng]} radius={p.id === selectedId ? 7 : 4}
          pathOptions={{ color: "#FFFFFF", weight: 1, fillColor: STATUS_COLOR[p.status], fillOpacity: 1 }} eventHandlers={{ click: () => onSelect(p.id) }}>
          <Tooltip>{p.id}</Tooltip></CircleMarker>))}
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
    </MapContainer>
  );
}
