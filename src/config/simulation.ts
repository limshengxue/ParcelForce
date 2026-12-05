/**
 * SIMULATION CONFIG: every tunable "simulated variable" lives in this one file.
 *
 *   1. CLOCK              simulated "now"
 *   2. TRAVEL             driving speed / road detour factor
 *   3. COST_PARAMS        RM rates behind D, C, G, R
 *   4. PRESETS            w1..w4 weights for J = w1·D + w2·C + w3·G + w4·R
 *   5. HUB_RULES          hub congestion curve + alternative-hub rules
 *   6. STATUS_RULES       when a delivery / hub counts as delayed / critical
 *   7. INCIDENT_CATEGORIES  the 4 buttons on the Live fleet page
 *   8. INCIDENT_CATALOG   the incident TABLE: 3 concrete variants per category
 *   9. CAPACITY           hub capacity, driver capacity by vehicle model, bulky parcels
 *
 * Base fleet data (hubs, vehicles, deliveries) is generated in src/lib/mock/seed.ts.
 */
import type { Incident, IncidentCategory, Weights, Zone } from "@/shared/types";

// 1. CLOCK ---------------------------------------------------------------
export const CLOCK = { nowMin: 600 }; // minutes since midnight (600 = 10:00)

// 2. TRAVEL --------------------------------------------------------------
export const TRAVEL = { speedKph: 30, detour: 1.3 }; // road km = straight-line km × detour

// 3. COST_PARAMS (RM) ----------------------------------------------------
export const COST_PARAMS = {
  latePerMin: 2,      // D: RM per minute late, × parcel priority (1-3)
  failureCap: 60,     // D: max penalty per parcel (× priority); also the cost of a stranded/unassigned parcel
  perKm: 0.8,         // C: RM per road km
  gPerParcel: 10,     // G: RM per parcel still at a hub, × congestion factor
  reassign: 8,        // R: RM per parcel moved to another driver (hub change = 2×)
};

// 4. PRESETS -------------------------------------------------------------
export const PRESETS: Record<string, Weights & { label: string }> = {
  balanced: { label: "Balanced", w1: 1, w2: 1, w3: 1, w4: 1 },
  speed: { label: "Speed-first", w1: 2.5, w2: 1, w3: 1, w4: 0.5 },
  cost: { label: "Cost-saver", w1: 0.7, w2: 2, w3: 1, w4: 1.5 },
};

// 5. HUB_RULES -----------------------------------------------------------
export const HUB_RULES = {
  congestionStartLoad: 0.7, // G is 0 below this hub load...
  congestionRange: 0.3,     // ...and reaches factor 1 at start + range (100%)
  congestionCap: 2,         // max factor for an overloaded (not down) hub
  downFactor: 3,            // factor when the hub is down
  hubMaxProjectedLoad: 1.0, // a redirect is only offered if the backup hub would stay at/below this load
  stuckLoad: 0.75,          // a target's hub at/above this load is "stuck": agent looks for an alternative hub
  altMaxLoad: 0.85,         // alternative hub must be below this load...
  altMaxKm: 80,             // ...and within this road distance
  transferKph: 50,          // hub-to-hub transfer speed
  transferKmCostShare: 0.5, // transfer km are charged at this share of the per-km rate
};

// 6. STATUS_RULES --------------------------------------------------------
export const STATUS_RULES = {
  criticalLateMin: 30,    // delivery is critical when more than this many minutes late (or any lateness on priority 3)
  hubDegradedLoad: 0.75,  // hub colour amber from this load
  hubCriticalLoad: 0.9,   // hub colour red from this load (or when down)
  minSavingRM: 1,         // an option is only recommended if it beats "do nothing" by at least this much J
};

// 7. INCIDENT_CATEGORIES -------------------------------------------------
export const INCIDENT_CATEGORIES: { id: IncidentCategory; label: string }[] = [
  { id: "breakdown", label: "Truck breakdown" },
  { id: "traffic", label: "Traffic jam" },
  { id: "flood", label: "Flash flood" },
  { id: "hub_down", label: "Hub breakdown" },
];

// 8. INCIDENT_CATALOG (the incident table) -------------------------------
// One row per concrete incident. Clicking a category rolls one of its 3 rows at random.
//   breakdown : vehicleId          -> that truck is out of action
//   traffic   : zone               -> legs touching the zone take `factor`× longer
//   flood     : zone + hubId/capacityFactor -> slow zone and the hub keeps only `capacityFactor` of its capacity (load rises)
//   hub_down  : hubId              -> hub offline, parcels still there are stranded
export interface IncidentTemplate {
  id: string; category: IncidentCategory; label: string;
  vehicleId?: string; hubId?: string; loadBoost?: number; capacityFactor?: number; zone?: Zone;
}
export const INCIDENT_CATALOG: IncidentTemplate[] = [
  // --- Truck breakdown: 3 different trucks ---
  { id: "BRK-1", category: "breakdown", vehicleId: "V-KLG-1", label: "Truck V-KLG-1 broke down on the Federal Highway (Shah Alam)" },
  { id: "BRK-2", category: "breakdown", vehicleId: "V-PNG-1", label: "Truck V-PNG-1 engine failure near the Penang Bridge" },
  { id: "BRK-3", category: "breakdown", vehicleId: "V-JHB-1", label: "Truck V-JHB-1 broke down on the Skudai Highway (Johor Bahru)" },
  // --- Traffic jam: 3 different areas ---
  { id: "TRF-1", category: "traffic", label: "Heavy traffic on the Federal Highway around Shah Alam", zone: { kind: "traffic", lat: 3.0733, lng: 101.5185, radiusKm: 12, factor: 2.2 } },
  { id: "TRF-2", category: "traffic", label: "Rush-hour jam around the Penang Bridge", zone: { kind: "traffic", lat: 5.3117, lng: 100.4, radiusKm: 12, factor: 2.0 } },
  { id: "TRF-3", category: "traffic", label: "Causeway and Tebrau Highway congestion in Johor Bahru", zone: { kind: "traffic", lat: 1.4927, lng: 103.7414, radiusKm: 10, factor: 2.5 } },
  // --- Flash flood: 3 different areas ---
  { id: "FLD-1", category: "flood", hubId: "H-KLG2", capacityFactor: 0.5, label: "Flash flood in Klang, hub access road under water", zone: { kind: "flood", lat: 3.0449, lng: 101.4455, radiusKm: 15, factor: 3.5 } },
  { id: "FLD-2", category: "flood", hubId: "H-PNG", capacityFactor: 0.55, label: "Flash flood around Bayan Lepas (Penang)", zone: { kind: "flood", lat: 5.3117, lng: 100.4, radiusKm: 15, factor: 3.0 } },
  { id: "FLD-3", category: "flood", hubId: "H-KTN", capacityFactor: 0.58, label: "Flash flood around Kuantan, hub backing up", zone: { kind: "flood", lat: 3.8077, lng: 103.326, radiusKm: 25, factor: 3.5 } },
  // --- Hub breakdown: 3 different hubs ---
  { id: "HUB-1", category: "hub_down", hubId: "H-KLG", label: "SPX Shah Alam Mega Hub offline (power failure)" },
  { id: "HUB-2", category: "hub_down", hubId: "H-KLG2", label: "SPX Klang Hub offline (sorting system outage)" },
  { id: "HUB-3", category: "hub_down", hubId: "H-SBN", label: "SPX Seremban Hub offline (evacuation)" },
];

/** Random row of a category, avoiding `excludeId` (so clicking again rolls a different one). */
export function pickTemplate(catalog: IncidentTemplate[], category: IncidentCategory, excludeId?: string): IncidentTemplate | undefined {
  const pool = catalog.filter((t) => t.category === category), fresh = pool.filter((t) => t.id !== excludeId);
  const from = fresh.length ? fresh : pool;
  return from[Math.floor(Math.random() * from.length)];
}
export const toIncident = (t: IncidentTemplate): Incident =>
  ({ id: t.category, type: t.category, templateId: t.id, label: t.label, vehicleId: t.vehicleId, hubId: t.hubId, loadBoost: t.loadBoost, capacityFactor: t.capacityFactor, zone: t.zone });

// 9. CAPACITY -------------------------------------------------------------
// Simulation units: 1 unit = one parcel (shipment). Hub load = parcels on hand ÷ capacity.
export const HUB_CAPACITY: Record<string, number> = {
  "H-KLG": 30, "H-KLG2": 20, "H-PNG": 24, "H-IPH": 20, "H-JHB": 24, "H-KTN": 16, "C-KTE": 12, "H-KCH": 14, "H-BKI": 14, "H-SBN": 12,
};
export const VEHICLE_CAPACITY: Record<string, number> = { "2019 Ford Transit": 6, "Isuzu NPR": 8 }; // max parcel units per route
export const BULKY = { every: 7, units: 2 }; // every 7th parcel is bulky and takes 2 capacity units
