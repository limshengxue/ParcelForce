import { INCIDENT_CATALOG, type IncidentTemplate } from "@/config/simulation";
import type { Delivery, Hub, Incident, Lane, Plan, Policy, Vehicle } from "@/shared/types";
import { supabase } from "./client";
import { mockDeliveries, mockHubs, mockLanes, mockPlan, mockVehicles } from "@/lib/mock/seed";
import { activeIncidentFromRow, deliveryFromRow, hubFromRow, laneFromRow, policyFromRow, templateFromRow, vehicleFromRow } from "./mappers";

/** Read-only data-access seam (browser). All WRITES go through the server: see src/lib/supabase/db.ts and /api routes. */
export interface Repo {
  listHubs(): Promise<Hub[]>;
  listLanes(): Promise<Lane[]>;
  listVehicles(): Promise<Vehicle[]>;
  listDeliveries(): Promise<Delivery[]>;
  listPlan(): Promise<Plan>;
  listIncidentTypes(): Promise<IncidentTemplate[]>;
  listActiveIncidents(): Promise<Incident[]>;
  listPolicies(): Promise<Policy[]>;
}

const mockRepo: Repo = {
  listHubs: async () => mockHubs, listLanes: async () => mockLanes, listVehicles: async () => mockVehicles, listDeliveries: async () => mockDeliveries,
  listPlan: async () => mockPlan, listIncidentTypes: async () => INCIDENT_CATALOG, listActiveIncidents: async () => [], listPolicies: async () => [],
};

function supabaseRepo(): Repo {
  const sb = supabase!;
  const rows = async <T,>(table: string, map: (r: any) => T, order = "id") => {
    const { data, error } = await sb.from(table).select("*").order(order);
    if (error) { console.error(`[supabase] ${table}:`, error.message); return [] as T[]; }
    return (data ?? []).map(map);
  };
  return {
    listHubs: () => rows("hubs", hubFromRow), listLanes: () => rows("lanes", laneFromRow), listVehicles: () => rows("vehicles", vehicleFromRow),
    listDeliveries: () => rows("deliveries", deliveryFromRow), listIncidentTypes: () => rows("incident_types", templateFromRow),
    async listPlan() {
      const { data } = await sb.from("route_plans").select("plan").order("created_at", { ascending: false }).limit(1);
      return (data?.[0]?.plan as Plan) ?? {};
    },
    async listPolicies() {
      const { data } = await sb.from("policies").select("*").order("created_at", { ascending: false });
      return (data ?? []).map(policyFromRow);
    },
    async listActiveIncidents() {
      const { data } = await sb.from("incident_log").select("*").eq("status", "active").order("triggered_at");
      return (data ?? []).map(activeIncidentFromRow);
    },
  };
}
export const repo: Repo = supabase ? supabaseRepo() : mockRepo;
