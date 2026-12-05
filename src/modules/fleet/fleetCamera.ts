import type { FleetSceneProps } from "./types";
import type { RoadPosition } from "@/modules/navigation/types";
import { connectionBounds } from "@/modules/navigation/seaConnections";

export function fleetCameraPoints({ roads, navigation, selectedLocation, hubs }: FleetSceneProps): RoadPosition[] {
  if (roads.selectedSeaConnection) return connectionBounds(roads.selectedSeaConnection, roads.results);
  const stops: RoadPosition[] = navigation?.stops.length ? [navigation.vehicle, ...navigation.stops].map((p) => [p.lat, p.lng]) : [];
  const route = roads.results.navigation?.route;
  if (route) return [...route.positions, ...stops];
  if (stops.length) return stops;
  if (selectedLocation) return [[selectedLocation.lat, selectedLocation.lng]];
  return hubs.map((hub) => [hub.lat, hub.lng]);
}

/** Reserve actual map space for the desktop panel or mobile bottom sheet. */
export function fleetCameraPadding(width: number, height: number, panelOpen: boolean, panelDocked = false) {
  // A docked panel already occupies space outside the map canvas.
  if (panelDocked) return { top: 84, right: 64, bottom: 120, left: 48 };
  const mobile = width <= 700 || height <= 560;
  return {
    top: Math.min(140, Math.round(height * 0.22)),
    right: mobile ? 48 : 80,
    bottom: mobile && panelOpen ? Math.round(height * 0.48) + 24 : 120,
    left: !mobile && panelOpen ? 412 : 48,
  };
}
