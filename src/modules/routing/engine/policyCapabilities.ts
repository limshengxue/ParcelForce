/** Exact, JSON-serializable policy vocabulary shared by model prompts and dispatcher help. */
export const POLICY_CAPABILITIES = [
  {
    kind: "weight", ruleType: "weight", fields: ["term", "value", "unit"], unit: "multiplier",
    bounds: { minimum: 0, exclusiveMinimum: true, maximum: 10 }, terms: ["D", "C", "G", "R"],
    semantics: "Multiply the existing SLA delay (D), transport cost (C), hub congestion (G), or change cost (R) scoring weight. Global, not parcel-scoped. Repeated weights multiply together.",
  },
  {
    kind: "priority_boost", ruleType: "priority_boost", fields: ["priority", "value", "unit"], unit: "multiplier",
    bounds: { minimum: 1, maximum: 10 }, priorities: [1, 2, 3],
    semantics: "Multiply late and failed parcel penalties for exactly one priority. Repeated boosts multiply together.",
  },
  {
    kind: "preserve_assignment", ruleType: "forbid_move", fields: ["priority", "deliveryIds", "driverReference", "releaseCondition"], unit: null,
    priorities: [1, 2, 3], driverReference: "original", releaseCondition: "original_vehicle_down",
    semantics: "Keep parcels with their original driver while the original vehicle works; release the restriction only when that original vehicle is down, evaluated at planning time. Scope by one priority OR explicit delivery IDs, never their intersection. Current driver, unconditional preservation, and other exceptions are unsupported. An excluded but working original vehicle does not release this restriction.",
  },
  {
    kind: "exclude_vehicles", ruleType: "exclude_vehicle", fields: ["vehicleIds"], unit: null,
    semantics: "Exclude exact vehicle IDs from the eligible solver pool. This does not change the fleet or remove the existing do-nothing baseline. Existing original assignments are not independently forbidden by the final option checker.",
  },
  {
    kind: "minimum_speed", ruleType: "min_speed_for_priority", fields: ["priority", "value", "unit"], unit: "speed_factor",
    bounds: { minimum: 1, maximum: 2 }, priorities: [1, 2, 3],
    semantics: "Assign parcels of exactly one priority only to vehicles whose speed factor is at least the requested factor. Not a physical speed unit or an individual driver scope.",
  },
  {
    kind: "maximum_load", ruleType: "max_driver_load", fields: ["value", "unit"], unit: "fraction",
    bounds: { minimum: 0.3, maximum: 1 },
    semantics: "Cap every vehicle's planned parcel load at this fraction of its capacity. Multiple caps use the minimum. Global, not an individual driver or priority scope.",
  },
  {
    kind: "no_hub_redirect", ruleType: "forbid_hub_redirect", fields: [], unit: null,
    semantics: "Forbid all parcel hub changes relative to the current plan. Global, unconditional, and not scoped to named hubs or parcels.",
  },
  {
    kind: "maximum_changes", ruleType: "max_moves", fields: ["value", "unit", "changeScope"], unit: "parcels",
    bounds: { minimum: 0, maximum: 50, integer: true }, changeScope: "driver_or_hub",
    semantics: "Cap the number of distinct parcels whose driver OR hub changes relative to the current plan. A parcel changing both counts once. Driver-only or hub-only limits are unsupported; no rounding is permitted. Multiple caps use the minimum.",
  },
] as const;
