"use client";
import type { MapProps } from "@/modules/fleet/types";
import { useRoadRoutes, type RouteRequest } from "./useRoadRoutes";
import { isSeaConnection, seaConnections } from "./seaConnections";
export function useFleetRoads({ hubs, lanes, showLanes, navigation, selectedId }: MapProps) {
  const byId = Object.fromEntries(hubs.map((hub) => [hub.id, hub]));
  const requests: RouteRequest[] = [];
  const connections = showLanes ? seaConnections(hubs, lanes) : [];
  if (navigation?.stops.length) requests.push({ id: "navigation", label: `${navigation.vehicle.id} delivery route`, points: [navigation.vehicle, ...navigation.stops].map(({ lat, lng }) => ({ lat, lng })) });
  for (const sea of connections) requests.push(...sea.roadLegs);
  if (showLanes) for (const lane of lanes.filter((lane) => !isSeaConnection(lane))) {
    const from = byId[lane.from], to = byId[lane.to];
    if (from && to) requests.push({ id: lane.id, label: `${from.name} → ${to.name}`, points: [{ lat: from.lat, lng: from.lng }, { lat: to.lat, lng: to.lng }] });
  }
  return { ...useRoadRoutes(requests), seaConnections: connections, selectedSeaConnection: connections.find((sea) => sea.id === selectedId) };
}
