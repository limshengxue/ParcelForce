import type { DStatus, Hub, Incident, Lane, Status, Vehicle, VehicleStatus } from "@/shared/types";
import type { NavigationStop } from "@/modules/navigation/planStops";
import type { useFleetRoads } from "@/modules/navigation/useFleetRoads";
export type MapHub = Hub & { status: Status };
export type MapLane = Lane & { rerouted: boolean };
export type MapVehicle = Vehicle & { status: VehicleStatus };
export type MapParcel = { id: string; lat: number; lng: number; status: DStatus };
export type MapIncident = Incident & { lat: number; lng: number };
export interface MapProps {
  hubs: MapHub[]; lanes: MapLane[]; vehicles: MapVehicle[]; parcels: MapParcel[]; incidents: MapIncident[];
  selectedId: string | null; onSelect: (id: string | null) => void; showLanes: boolean; showVehicles: boolean;
  selectedLocation?: { lat: number; lng: number };
  navigation?: { vehicle: Vehicle; stops: NavigationStop[] };
}
export interface FleetSceneProps extends MapProps {
  roads: ReturnType<typeof useFleetRoads>;
  fitRevision: number;
  panelOpen: boolean;
  theme: "light" | "dark";
  onMapReady: (actions: { zoomIn: () => void; zoomOut: () => void } | null) => void;
}
