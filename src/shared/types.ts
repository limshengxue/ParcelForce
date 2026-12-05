export type Status = "normal" | "degraded" | "critical";
export type VehicleStatus = "active" | "idle" | "delayed" | "down";
export type DStatus = "ok" | "delayed" | "critical";

/** capacity = parcels the hub can hold (simulation units); load = share of capacity in use (0..1+). capacityNow = capacity after incidents (e.g. flood). */
export interface Hub { id: string; name: string; type: "hub" | "center"; lat: number; lng: number; capacity: number; capacityNow?: number; load: number; down?: boolean }
export interface Lane { id: string; from: string; to: string }
export interface Vehicle { id: string; plate: string; driver: string; model: string; hubId: string; lat: number; lng: number; speedFactor: number; capacity: number; broken?: boolean; availableMin?: number; recoveryUnavailable?: boolean }

/** Times are minutes since midnight. */
export interface Delivery {
  id: string; label: string; lat: number; lng: number; windowStart: number; promiseEnd: number; serviceMin: number;
  priority: 1 | 2 | 3; units: number; vehicleId: string; hubId: string; atHub: boolean;
  origVehicleId: string; origHubId: string; transferKm?: number; readyMin?: number;
  recovery?: {
    date?: string; excluded?: boolean; hardWindowEnd?: number;
    originalDate?: string; originalWindowStart?: number; originalPromiseEnd?: number; originalReadyMin?: number;
    custody?: { holderType: "hub" | "vehicle"; holderId: string };
    pickup?: { vehicleId: string; lat: number; lng: number };
    returnTo?: { hubId: string; lat: number; lng: number };
    task?: { kind: "collection" | "return"; deliveryId: string; sourceId: string; destinationId?: string };
  };
}
export interface Zone { kind: "flood" | "traffic"; lat: number; lng: number; radiusKm: number; factor: number; delayMin?: number; incidentId?: string }
export type IncidentCategory = "breakdown" | "traffic" | "flood" | "hub_down";
export type IncidentGeometry = { type: "Point"; coordinates: [number, number] } | { type: "LineString"; coordinates: [number, number][] };
export interface TomTomSource {
  id: string; category: number; description: string; geometry: IncidentGeometry; delaySeconds: number;
  from: string; to: string; roadNumbers: string[]; fetchedAt: string; startTime?: string; endTime?: string;
}
export interface Incident {
  id: string; type: IncidentCategory; templateId?: string; logId?: string; label: string; vehicleId?: string; hubId?: string;
  zone?: Zone; loadBoost?: number; capacityFactor?: number; source?: "tomtom"; sourceId?: string; sourceData?: TomTomSource;
}
export type Plan = Record<string, string[]>; // vehicleId -> ordered delivery ids
export interface RouteStop {
  kind: "delivery" | "collection" | "return"; deliveryIds: string[]; lat: number; lng: number; eta: number | null;
  taskId?: string; sourceId?: string; destinationId?: string;
}
export interface FleetState { nowMin: number; hubs: Hub[]; lanes: Lane[]; vehicles: Vehicle[]; deliveries: Delivery[]; plan: Plan; incidents: Incident[]; routeTasks?: Record<string, RouteStop[]> }

/** J = w1*D + w2*C + w3*G + w4*R */
export interface Weights { w1: number; w2: number; w3: number; w4: number }
export interface DeliveryAttribution {
  kind: "incident_delay" | "vehicle_down" | "hub_down" | "planned_route" | "on_schedule" | "unassigned";
  incidentIds: string[]; incidentDelayMin: number | null; etaWithoutIncidents: number | null;
}
export interface Score { peakDriver: number; peakHub: number; raw: number; D: number; C: number; G: number; R: number; total: number; onTime: number; failed: number; n: number; perDelivery: Record<string, { eta: number | null; late: number; attribution?: DeliveryAttribution }> }
export interface Option {
  id: string; title: string; note: string; plan: Plan; deliveries: Delivery[]; score: Score;
  changes: { id: string; text: string }[]; savings: number; solver?: string; solverError?: string; violations?: string[];
  routeTasks?: Record<string, RouteStop[]>;
}
export const STATUS_COLOR = { normal: "#047857", degraded: "#92400E", critical: "#B91C1C", ok: "#047857", active: "#047857", idle: "#64748B", delayed: "#92400E", down: "#B91C1C" } as const;

/** Structured form of a plain-language business rule (compiled by the Policy agent, enforced by the formula-based engine). */
export type PolicyRule =
  | { type: "weight"; term: "D" | "C" | "G" | "R"; multiplier: number }              // scale w1..w4
  | { type: "priority_boost"; priority: 1 | 2 | 3; multiplier: number }              // late/failure cost x multiplier for that priority
  | { type: "forbid_move"; priority?: 1 | 2 | 3; deliveryIds?: string[] }            // keep with original driver (unless that driver is down)
  | { type: "exclude_vehicle"; vehicleIds: string[] }                                // these drivers take no parcels
  | { type: "min_speed_for_priority"; priority: 1 | 2 | 3; minSpeedFactor: number }  // e.g. priority 3 only to fast drivers
  | { type: "max_driver_load"; value: number }                                       // fraction of driver capacity, 0.3..1
  | { type: "forbid_hub_redirect" }
  | { type: "max_moves"; value: number };                                            // max parcels that may change driver/hub
export interface Policy { id: string; text: string; rules: PolicyRule[]; active: boolean; compiledBy: string }
export interface AgentStep { agent: string; role: string; ms: number; ok: boolean; note: string }
