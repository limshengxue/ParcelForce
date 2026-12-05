import type { FleetState, Incident } from "./types";

export interface ScanArea {
  id: string;
  label: string;
  bbox: [number, number, number, number];
  status: "success" | "failed";
  error?: string;
}
export interface TomTomScan {
  token: string;
  fetchedAt: string;
  fleetVersion: string;
  incidents: Incident[];
  areas: ScanArea[];
  status: "complete" | "partial" | "error";
  error?: string;
}
export interface ImpactDelivery {
  deliveryId: string;
  vehicleId: string;
  beforeEta: number;
  afterEta: number;
  addedMin: number;
  lateMin: number;
}
export interface IncidentImpact {
  deliveries: ImpactDelivery[];
  vehicleIds: string[];
  addedMin: number;
}
export interface IncidentCandidate { incident: Incident; impact: IncidentImpact }
export interface RefreshPlan { updates: Incident[]; removals: Incident[] }
export type DemoRequest =
  | { action: "scan" }
  | { action: "inject"; scanToken: string; sourceIds: string[]; expectedVersion: string }
  | { action: "refresh"; scanToken: string; expectedVersion: string }
  | { action: "clear"; ids: string[] }
  | { action: "clear"; all: true };
export interface DemoResponse { fleet: FleetState; scan?: TomTomScan; persisted?: boolean; message?: string }

/** Order-independent change detector shared by browser previews and server mutations. Not an authorization token. */
export function fleetVersion(fleet: FleetState): string {
  const canonical = (value: unknown): string => {
    if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
    if (value && typeof value === "object") return `{${Object.entries(value).filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
    return JSON.stringify(value) ?? "null";
  };
  const ordered = <T extends { id: string }>(rows: T[]) => [...rows].sort((a, b) => a.id.localeCompare(b.id));
  const text = canonical({ ...fleet, hubs: ordered(fleet.hubs), lanes: ordered(fleet.lanes), vehicles: ordered(fleet.vehicles), deliveries: ordered(fleet.deliveries), incidents: ordered(fleet.incidents) });
  let a = 2166136261, b = 5381;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b, 33) ^ c; }
  return `${(a >>> 0).toString(16)}-${(b >>> 0).toString(16)}`;
}
