import type { Hub, Vehicle } from "@/shared/types";

const searchText = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Search assignments, not person identities. The vehicle ID remains the selected key. */
export function searchDrivers(vehicles: Vehicle[], hubs: Hub[], query: string): Vehicle[] {
  const words = searchText(query).split(/\s+/).filter(Boolean);
  const names = new Map(hubs.map(hub => [hub.id, hub.name]));
  return vehicles.filter(vehicle => {
    const text = searchText(`${vehicle.driver} ${vehicle.plate} ${vehicle.id} ${vehicle.hubId} ${names.get(vehicle.hubId) ?? ""}`);
    const compact = text.replaceAll(" ", "");
    return words.every(word => text.includes(word) || compact.includes(word));
  });
}
