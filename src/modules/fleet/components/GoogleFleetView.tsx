"use client";
import { useEffect, useRef, useState } from "react";
import { STATUS_COLOR } from "@/shared/types";
import type { FleetSceneProps } from "../types";
import { incidentMarkerLocation, incidentTooltip } from "../incidentMap";
import { fleetCameraPadding, fleetCameraPoints } from "../fleetCamera";
import { googleMapId, loadGoogleMaps } from "../googleMaps";
import { portTransfers, PORT_SVG, SEA_COLOR, SHIP_SVG } from "@/modules/navigation/seaConnections";
import type { RoadPosition } from "@/modules/navigation/types";

const HUB_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m3 10 9-6 9 6v10H3Z"/><path d="M9 20v-7h6v7"/></svg>';
const latLng = ([lat, lng]: RoadPosition) => ({ lat, lng });

/** Official Google renderer; application data and driving routes remain shared with Leaflet. */
export default function GoogleFleetView(props: FleetSceneProps & { onError: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<google.maps.Map | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const camera = useRef<{ center?: google.maps.LatLngLiteral; zoom?: number }>({});

  useEffect(() => {
    let disposed = false, current: google.maps.Map | undefined;
    const onFailure = () => latest.current.onError();
    const global = window as Window & { gm_authFailure?: () => void };
    const previousAuthFailure = global.gm_authFailure;
    global.gm_authFailure = onFailure;
    void loadGoogleMaps().then(() => {
      if (disposed || !host.current) return;
      current = new google.maps.Map(host.current, {
        center: camera.current.center ?? { lat: 4, lng: 108 }, zoom: camera.current.zoom ?? 5,
        mapId: googleMapId, colorScheme: props.theme === "dark" ? google.maps.ColorScheme.DARK : google.maps.ColorScheme.LIGHT,
        disableDefaultUI: true, zoomControl: false, streetViewControl: true,
        fullscreenControl: true, scaleControl: true, clickableIcons: false,
        gestureHandling: "greedy", keyboardShortcuts: true,
        zoomControlOptions: { position: google.maps.ControlPosition.RIGHT_BOTTOM },
        streetViewControlOptions: { position: google.maps.ControlPosition.RIGHT_BOTTOM },
      });
      setMap(current);
    }).catch(() => { if (!disposed) onFailure(); });
    return () => {
      disposed = true;
      global.gm_authFailure = previousAuthFailure;
      if (current) {
        camera.current = { center: current.getCenter()?.toJSON(), zoom: current.getZoom() };
        google.maps.event.clearInstanceListeners(current);
      }
      setMap(null);
    };
  }, [props.theme]);

  const points = fleetCameraPoints(props), signature = JSON.stringify(points);
  useEffect(() => {
    if (!map) return;
    props.onMapReady({ zoomIn: () => map.setZoom((map.getZoom() ?? 5) + 1), zoomOut: () => map.setZoom((map.getZoom() ?? 5) - 1) });
    return () => props.onMapReady(null);
  }, [map, props.onMapReady]);
  useEffect(() => {
    if (!map || !points.length || !host.current) return;
    const fit = () => {
      const element = host.current;
      if (!element || !element.clientWidth || !element.clientHeight) return;
      const bounds = new google.maps.LatLngBounds();
      const desktop = element.clientWidth > 700 && element.clientHeight > 560;
      map.setOptions({ fullscreenControl: desktop, streetViewControl: desktop });
      points.forEach((point) => bounds.extend(latLng(point)));
      const docked = props.panelOpen && window.matchMedia("(min-width: 701px) and (min-height: 561px)").matches;
      map.fitBounds(bounds, fleetCameraPadding(element.clientWidth, element.clientHeight, props.panelOpen, docked));
      google.maps.event.addListenerOnce(map, "idle", () => {
        const maxZoom = points.length === 1 ? 13 : 14;
        if ((map.getZoom() ?? 0) > maxZoom) map.setZoom(maxZoom);
      });
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(host.current);
    return () => observer.disconnect();
  }, [map, signature, props.fitRevision, props.panelOpen]); // eslint-disable-line

  useEffect(() => {
    if (!map) return;
    const { hubs, lanes, vehicles, parcels, incidents, selectedId, showVehicles, showLanes, roads, navigation } = props;
    const shapes: (google.maps.Polyline | google.maps.Circle)[] = [];
    const markers: google.maps.marker.AdvancedMarkerElement[] = [];
    const listeners: google.maps.MapsEventListener[] = [];
    const select = (id: string) => latest.current.onSelect(id);
    const line = (path: RoadPosition[], color: string, weight: number, opacity = 1, dashed = false, id?: string) => {
      const shape = new google.maps.Polyline({ map, path: path.map(latLng), strokeColor: color, strokeWeight: weight,
        strokeOpacity: dashed ? 0 : opacity, zIndex: weight >= 6 ? 20 : 1,
        ...(dashed ? { icons: [{ icon: { path: "M 0,-1 0,1", strokeColor: color, strokeOpacity: opacity, scale: 2 }, offset: "0", repeat: "12px" }] } : {}),
      });
      if (id) listeners.push(shape.addListener("click", () => select(id)));
      shapes.push(shape);
    };
    const marker = (position: google.maps.LatLngLiteral, title: string, color: string, kind: string, id?: string, content?: string) => {
      const node = document.createElement("span");
      node.className = `google-fleet-marker ${kind}${id === selectedId ? " selected" : ""}`;
      node.style.setProperty("--pin-color", color);
      if (content) node.innerHTML = content; // Only local constant SVGs or numeric stop labels.
      const item = new google.maps.marker.AdvancedMarkerElement({ map, position, title, content: node, anchorLeft: "-50%", anchorTop: kind === "hub" ? "-120%" : "-50%", gmpClickable: Boolean(id), zIndex: id === selectedId ? 100 : kind === "hub" ? 20 : 10 });
      if (id) listeners.push(item.addListener("click", () => select(id)));
      markers.push(item);
    };

    if (showLanes) lanes.forEach((lane) => {
      const road = roads.results[lane.id]?.route;
      if (road) line(road.positions, lane.rerouted ? "#B06000" : "#669DF6", 3, navigation ? 0.25 : 0.7, lane.rerouted);
    });
    roads.seaConnections.forEach((sea) => {
      sea.roadLegs.forEach((leg) => { const route = roads.results[leg.id]?.route; if (route) line(route.positions, "#669DF6", 3, navigation ? 0.25 : 0.8, false, sea.id); });
      portTransfers(sea, roads.results).forEach((transfer) => line(transfer.positions, "#64748B", 3, 0.8, true, sea.id));
      line(sea.positions, SEA_COLOR, selectedId === sea.id ? 4 : 3, navigation ? 0.3 : 0.9, true, sea.id);
      [sea.originPort, sea.destinationPort].forEach((port) => marker(latLng(port.access), port.name, SEA_COLOR, "port", sea.id, PORT_SVG));
      marker(sea.midpoint, sea.label, SEA_COLOR, "ship", sea.id, SHIP_SVG);
    });
    const route = roads.results.navigation?.route;
    if (route) { line(route.positions, "#FFFFFF", 10); line(route.positions, "#1A73E8", 6); }
    hubs.forEach((hub) => marker(hub, `${hub.name} · ${hub.status}`, STATUS_COLOR[hub.status], "hub", hub.id, HUB_SVG));
    if (showVehicles) vehicles.forEach((vehicle) => marker(vehicle, `${vehicle.plate} · ${vehicle.driver} · ${vehicle.status}`, STATUS_COLOR[vehicle.status], "vehicle", vehicle.id));
    parcels.forEach((parcel) => marker(parcel, parcel.id, STATUS_COLOR[parcel.status], "parcel", parcel.id));
    navigation?.stops.forEach((stop, index) => {
      const access = route?.waypoints?.[index + 1];
      marker(access ? latLng(access.position) : stop, `Stop ${index + 1}: ${stop.label}${access && access.distanceMeters > 100 ? " · Road access" : ""}`, "#1A73E8", "stop", undefined, String(index + 1));
    });
    incidents.forEach((incident) => {
      if (incident.zone) {
        const circle = new google.maps.Circle({ map, center: incident.zone, radius: incident.zone.radiusKm * 1000,
          strokeColor: "#B06000", strokeWeight: incident.id === selectedId ? 3 : 1.5, fillColor: "#F9AB00", fillOpacity: 0.13,
        });
        listeners.push(circle.addListener("click", () => select(incident.id)));
        shapes.push(circle);
      }
      if (incident.sourceData?.geometry.type === "LineString") line(incident.sourceData.geometry.coordinates.map(([lng, lat]): RoadPosition => [lat, lng]), "#B06000", 3, 1, false, incident.id);
      marker(incidentMarkerLocation(incident), incidentTooltip(incident), "#B06000", "incident", incident.id, "!");
    });
    return () => { listeners.forEach((listener) => listener.remove()); shapes.forEach((shape) => shape.setMap(null)); markers.forEach((item) => { item.map = null; }); };
  }, [map, props.hubs, props.lanes, props.vehicles, props.parcels, props.incidents, props.selectedId, props.showVehicles, props.showLanes, props.roads, props.navigation]);

  return <div ref={host} className="google-fleet-canvas" aria-label="Google Maps fleet view" />;
}
