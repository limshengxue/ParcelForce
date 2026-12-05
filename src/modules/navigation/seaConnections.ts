import type { Hub, Lane } from "@/shared/types";
import type { MapPoint, RoadPosition, RoadRoute } from "./types";
import { haversineKm } from "@/shared/geo";
import corridorData from "./data/sea-corridors.json";

// Explicit display modes for the demo network. A failed road request alone never implies a sea link.
const SEA_LINKS = [["H-KLG", "H-KCH"]] as const;
export const SEA_COLOR = "#0E7490";
export const SHIP_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 9V4h8v5M10 4V2h4v2M12 8l9 4-3 6H6l-3-6 9-4Z"/><path d="M12 8v10M2 21c2 0 2-2 4-2s2 2 4 2 2-2 4-2 2 2 4 2 2-2 4-2"/></svg>';
export const PORT_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="2"/><path d="M12 7v14M8 11h8M3 13v3c0 4 5 5 9 5s9-1 9-5v-3M1 15l2-2 2 2M19 15l2-2 2 2"/></svg>';
export interface FreightPort {
  id: string;
  name: string;
  region: string;
  access: RoadPosition;
  berth: RoadPosition;
}
export interface PortRoadLeg { id: string; label: string; points: MapPoint[] }
export const FREIGHT_PORTS: FreightPort[] = corridorData.ports.map((p) => ({ ...p, access: [p.access[0], p.access[1]], berth: [p.berth[0], p.berth[1]] }));
export interface SeaConnection {
  id: string;
  label: string;
  fromHub: Hub;
  toHub: Hub;
  originPort: FreightPort;
  destinationPort: FreightPort;
  roadLegs: [PortRoadLeg, PortRoadLeg];
  terminalTransfers: { label: string; positions: RoadPosition[] }[];
  positions: RoadPosition[];
  midpoint: MapPoint;
}
export function isSeaConnection(lane: Lane): boolean {
  return SEA_LINKS.some(([a, b]) => lane.from === a && lane.to === b || lane.from === b && lane.to === a);
}
const point = ([lat, lng]: RoadPosition): MapPoint => ({ lat, lng });
/** Nearest eligible port in the configured freight-port catalog on the same landmass. */
export function nearestFreightPort(location: MapPoint, region: string, ports = FREIGHT_PORTS): FreightPort | undefined {
  return ports.filter((port) => port.region === region).sort((a, b) => haversineKm(location, point(a.access)) - haversineKm(location, point(b.access)))[0];
}
export function portTransfers(connection: SeaConnection, results: Record<string, { route?: RoadRoute }>) {
  return connection.terminalTransfers.map((transfer, index) => {
    const route = results[connection.roadLegs[index].id]?.route;
    const snapped = index === 0 ? route?.positions.at(-1) : route?.positions[0];
    const [access, berth] = transfer.positions;
    return { ...transfer, positions: index === 0 ? [snapped ?? access, access, berth] : [berth, access, snapped ?? access] };
  });
}
export function connectionBounds(connection: SeaConnection, results: Record<string, { route?: RoadRoute }>): RoadPosition[] {
  return [...connection.positions, ...connection.roadLegs.flatMap((leg) => results[leg.id]?.route?.positions ?? leg.points.map((p): RoadPosition => [p.lat, p.lng])), ...connection.terminalTransfers.flatMap((t) => t.positions)];
}
function routeMidpoint(positions: RoadPosition[]): MapPoint {
  const lengths = positions.slice(1).map((p, i) => haversineKm(point(positions[i]), point(p)));
  const half = lengths.reduce((sum, length) => sum + length, 0) / 2;
  let travelled = 0;
  for (let i = 0; i < lengths.length; i++) {
    if (travelled + lengths[i] >= half) {
      const t = lengths[i] ? (half - travelled) / lengths[i] : 0;
      return { lat: positions[i][0] + t * (positions[i + 1][0] - positions[i][0]), lng: positions[i][1] + t * (positions[i + 1][1] - positions[i][1]) };
    }
    travelled += lengths[i];
  }
  return point(positions[0]);
}
/** Road to a nearby freight port, coast-aware sea corridor, then road to the destination hub. */
export function seaConnections(hubs: Hub[], lanes: Lane[]): SeaConnection[] {
  const byId = new Map(hubs.map((hub) => [hub.id, hub]));
  return lanes.filter(isSeaConnection).flatMap((lane) => {
    const from = byId.get(lane.from), to = byId.get(lane.to);
    if (!from || !to) return [];
    const originPort = nearestFreightPort(from, lane.from === "H-KLG" ? "peninsula" : "sarawak");
    const destinationPort = nearestFreightPort(to, lane.to === "H-KLG" ? "peninsula" : "sarawak");
    if (!originPort || !destinationPort) return [];
    const corridor = corridorData.corridors.find((c) => c.from === originPort.id && c.to === destinationPort.id || c.to === originPort.id && c.from === destinationPort.id);
    if (!corridor) return [];
    const positions: RoadPosition[] = corridor.positions.map((p) => [p[0], p[1]]);
    if (corridor.from !== originPort.id) positions.reverse();
    const roadLegs: [PortRoadLeg, PortRoadLeg] = [
      { id: `${lane.id}:origin-road`, label: `${from.name} → ${originPort.name}`, points: [{ lat: from.lat, lng: from.lng }, point(originPort.access)] },
      { id: `${lane.id}:destination-road`, label: `${destinationPort.name} → ${to.name}`, points: [point(destinationPort.access), { lat: to.lat, lng: to.lng }] },
    ];
    const terminalTransfers = [originPort, destinationPort].map((port) => ({ label: `${port.name} · Port transfer`, positions: [port.access, port.berth] }));
    return [{ id: lane.id, label: `${originPort.name} → ${destinationPort.name} · Sea transfer`, fromHub: from, toHub: to, originPort, destinationPort, roadLegs, terminalTransfers, positions, midpoint: routeMidpoint(positions) }];
  });
}
