import type { Incident } from "./types";
/** One-click incident simulators for the demo. */
export const INCIDENT_PRESETS: { id: string; label: string; make: () => Incident }[] = [
  { id: "breakdown", label: "Truck breakdown", make: () => ({ id: "breakdown", type: "breakdown", vehicleId: "V-KLG-1", label: "Truck V-KLG-1 broke down on the Federal Highway" }) },
  { id: "traffic", label: "Traffic jam", make: () => ({ id: "traffic", type: "traffic", label: "Heavy traffic around Shah Alam", zone: { kind: "traffic", lat: 3.0733, lng: 101.5185, radiusKm: 12, factor: 2.2 } }) },
  { id: "flood", label: "Flash flood", make: () => ({ id: "flood", type: "flood", hubId: "H-KTN", loadBoost: 0.95, label: "Flash flood around Kuantan, hub backing up", zone: { kind: "flood", lat: 3.8077, lng: 103.326, radiusKm: 25, factor: 3.5 } }) },
  { id: "hub_down", label: "Hub breakdown", make: () => ({ id: "hub_down", type: "hub_down", hubId: "H-KLG", label: "SPX Shah Alam Mega Hub offline (power failure)" }) },
];
