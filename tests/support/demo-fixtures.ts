import type { FleetState, Incident } from "../../src/shared/types";
import type { TomTomScan } from "../../src/shared/tomtom";
import { fleetVersion } from "../../src/shared/tomtom";

export function fleet(): FleetState {
  const vehicle = (id: string) => ({ id, plate: id, driver: id, model: "Van", hubId: "H", lat: 0, lng: 0, speedFactor: 1, capacity: 10 });
  const delivery = (id: string, lng: number, vehicleId = "V1") => ({ id, label: id, lat: 0, lng, windowStart: 600, promiseEnd: 660, serviceMin: 2, priority: 1 as const, units: 1, vehicleId, hubId: "H", atHub: false, origVehicleId: vehicleId, origHubId: "H" });
  return {
    nowMin: 600,
    hubs: [{ id: "H", name: "Test hub", type: "hub", lat: 0, lng: 0, capacity: 30, load: 0.2 }],
    lanes: [], vehicles: [vehicle("V1"), vehicle("V2")],
    deliveries: [delivery("D1", 0.02), delivery("D2", 0.04), delivery("D3", 0.06), delivery("D4", 0.02, "V2")],
    plan: { V1: ["D1", "D2", "D3"], V2: ["D4"] }, incidents: [],
  };
}
export function atRiskFleet(): FleetState {
  const state = fleet(), promises = [607, 615, 623, 607];
  state.deliveries.forEach((delivery, index) => { delivery.promiseEnd = promises[index]; });
  return state;
}
export function incident(id: string, delayMin = 10, lng = 0, radiusKm = 0.2): Incident {
  return {
    id: `tomtom:${id}`, type: "traffic", source: "tomtom", sourceId: id, label: `Jam ${id}`,
    zone: { kind: "traffic", lat: 0, lng, radiusKm, factor: 1, delayMin },
    sourceData: { id, category: 6, description: `Jam ${id}`, geometry: { type: "Point", coordinates: [lng, 0] }, delaySeconds: delayMin * 60, from: "Test road", to: "Next road", roadNumbers: ["T1"], fetchedAt: new Date().toISOString() },
  };
}
export function scan(base: FleetState, reports: Incident[]): TomTomScan {
  return { token: "fixture", fetchedAt: new Date().toISOString(), fleetVersion: fleetVersion(base), incidents: reports, status: "complete", areas: [{ id: "test", label: "Test area", bbox: [-0.1, -0.1, 0.1, 0.1], status: "success" }] };
}
