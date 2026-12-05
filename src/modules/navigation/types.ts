export type MapPoint = { lat: number; lng: number };
export type RoadPosition = [number, number]; // latitude, longitude (Leaflet order)
export const MAX_ROAD_SNAP_METERS = 5_000;
export interface RoadStep {
  instruction: string;
  point: RoadPosition;
  distanceFromStart: number;
}
export interface RoadRoute {
  provider: "TomTom" | "OSRM";
  positions: RoadPosition[];
  distanceMeters: number;
  durationSeconds: number;
  steps: RoadStep[];
  waypoints?: { position: RoadPosition; distanceMeters: number }[];
}
export type RoadResult = { route: RoadRoute; error?: never; retryable?: never } | { route?: never; error: string; retryable?: boolean };
export const routeKey = (points: MapPoint[]) => points.map((p) => `${p.lat.toFixed(6)},${p.lng.toFixed(6)}`).join(":");
export const distanceLabel = (meters: number) => meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
export const durationLabel = (seconds: number) => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};
