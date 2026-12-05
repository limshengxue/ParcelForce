import type { PolicyRule } from "@/shared/types";
import { describeRule, validateRules } from "@/modules/routing/engine/policy";
import { POLICY_CAPABILITIES } from "@/modules/routing/engine/policyCapabilities";
import type { PolicyClause, PolicyCompilation, PolicyEntities, PolicyInterpretation } from "./chatTypes";

const CLAUSE_FIELDS = ["kind", "source", "priority", "deliveryIds", "vehicleIds", "term", "value", "unit", "driverReference", "releaseCondition", "changeScope", "conditions"] as const;
const OPTIONAL_FIELDS = ["priority", "deliveryIds", "vehicleIds", "term", "value", "unit", "driverReference", "releaseCondition", "changeScope"] as const;
const isText = (x: unknown): x is string => typeof x === "string" && x.trim().length > 0;
const isNumber = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const priority = (x: unknown) => x === 1 || x === 2 || x === 3;
function strings(x: unknown): x is string[] {
  if (!Array.isArray(x)) return false;
  for (const item of x) if (!isText(item)) return false;
  return true;
}
const nullableEnum = (x: unknown, values: readonly string[]) => x === null || typeof x === "string" && values.includes(x);
function exactFields(x: object, fields: readonly string[]): boolean {
  return Object.keys(x).length === fields.length && fields.every((key) => Object.hasOwn(x, key));
}
function parseIntent(raw: unknown): PolicyInterpretation {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw) || !exactFields(raw, ["clauses", "clarifications", "unresolved"])) {
    throw new Error("The policy interpretation has an invalid structure.");
  }
  const candidate = raw as Partial<PolicyInterpretation>;
  if (!Array.isArray(candidate.clauses) || !strings(candidate.clarifications) || !strings(candidate.unresolved)) {
    throw new Error("The policy interpretation has invalid clauses, clarifications, or unresolved fields.");
  }
  for (const [index, c] of candidate.clauses.entries()) {
    if (c === null || typeof c !== "object" || Array.isArray(c) || !exactFields(c, CLAUSE_FIELDS) || !isText(c.source)
      || !(c.kind === "unresolved" || POLICY_CAPABILITIES.some((cap) => cap.kind === c.kind))
      || !(c.priority === null || priority(c.priority)) || !strings(c.deliveryIds) || !strings(c.vehicleIds)
      || !nullableEnum(c.term, ["D", "C", "G", "R"]) || !(c.value === null || isNumber(c.value))
      || !nullableEnum(c.unit, ["multiplier", "fraction", "speed_factor", "parcels"])
      || !nullableEnum(c.driverReference, ["original", "current", "unspecified"])
      || !nullableEnum(c.releaseCondition, ["original_vehicle_down", "none", "unspecified"])
      || !nullableEnum(c.changeScope, ["driver_or_hub", "driver_only", "hub_only"]) || !strings(c.conditions)) {
      throw new Error(`Clause ${index + 1} has invalid or missing fields. No policy was compiled.`);
    }
    if (new Set(c.deliveryIds).size !== c.deliveryIds.length || new Set(c.vehicleIds).size !== c.vehicleIds.length) {
      throw new Error(`Clause ${index + 1} repeats an identifier; use each exact identifier once.`);
    }
  }
  return raw as unknown as PolicyInterpretation;
}
function validateEntities(entities: PolicyEntities): void {
  if (entities === null || typeof entities !== "object" || !Array.isArray(entities.vehicles) || !Array.isArray(entities.hubs) || !Array.isArray(entities.deliveries)) {
    throw new Error("The fleet reference catalog is invalid.");
  }
  for (const [name, rows] of [["vehicle", entities.vehicles], ["hub", entities.hubs], ["delivery", entities.deliveries]] as const) {
    if (rows.some((row) => row === null || typeof row !== "object" || !isText(row.id)) || new Set(rows.map((row) => row.id)).size !== rows.length) {
      throw new Error(`The ${name} catalog has missing or ambiguous identifiers.`);
    }
  }
  const vehicles = new Set(entities.vehicles.map((v) => v.id));
  if (entities.vehicles.some((v) => !isText(v.driver) || !isNumber(v.speedFactor) || v.speedFactor <= 0)
    || entities.hubs.some((h) => !isText(h.name))
    || entities.deliveries.some((d) => !priority(d.priority) || !vehicles.has(d.vehicleId) || !vehicles.has(d.origVehicleId))) {
    throw new Error("The fleet reference catalog contains invalid vehicle, hub, or delivery references.");
  }
}
function blocked(status: Exclude<PolicyCompilation["status"], "ready">, detail: string, intent?: PolicyInterpretation, question?: string): PolicyCompilation {
  return {
    status, summary: status === "needs_clarification" ? "One detail needs clarification. No policy was created." : "No policy was created. Existing policies are unchanged.",
    rules: [], descriptions: [], details: [detail], ...(intent ? { intent } : {}), ...(question ? { question } : {}),
  };
}

/** Compile only exact, complete interpretations; no field, clause, unit, or restriction is approximated. */
export function compileIntent(raw: unknown, entities: PolicyEntities): PolicyCompilation {
  let intent: PolicyInterpretation;
  try {
    intent = parseIntent(raw);
    validateEntities(entities);
  } catch (error) {
    return blocked("failed", error instanceof Error ? error.message : "Invalid policy interpretation.");
  }
  const vehicles = new Map(entities.vehicles.map((v) => [v.id, v]));
  const deliveries = new Map(entities.deliveries.map((d) => [d.id, d]));
  // Validate every reference before exposing even a clarification as a validated interpretation.
  for (const c of intent.clauses) {
    for (const id of c.vehicleIds) {
      if (!vehicles.has(id)) {
        const matches = entities.vehicles.filter((v) => v.driver === id);
        if (matches.length > 1) return blocked("needs_clarification", `Driver name ${id} is ambiguous.`, intent, `Which vehicle for ${id} do you mean: ${matches.map((v) => v.id).join(", ")}?`);
        return blocked("failed", `Unknown vehicle ID ${id}. Use an exact vehicle ID from the fleet.`, intent);
      }
    }
    for (const id of c.deliveryIds) if (!deliveries.has(id)) return blocked("failed", `Unknown delivery ID ${id}.`, intent);
  }
  if (intent.clarifications.length) return blocked("needs_clarification", intent.clarifications[0], intent, intent.clarifications[0]);
  if (intent.unresolved.length) return blocked("unsupported", `Unresolved request: ${intent.unresolved.join("; ")}`, intent);
  if (!intent.clauses.length) return blocked("failed", "The interpretation contains no policy clauses.", intent);
  const rules: PolicyRule[] = [];
  for (const c of intent.clauses) {
    if (c.kind === "unresolved") return blocked("unsupported", `This clause could not be interpreted exactly: ${c.source}`, intent);
    if (c.conditions.length) return blocked("unsupported", `Additional conditions cannot be enforced: ${c.conditions.join("; ")}`, intent);
    const capability = POLICY_CAPABILITIES.find((cap) => cap.kind === c.kind)!;
    const allowed = new Set<string>(capability.fields);
    const extra = OPTIONAL_FIELDS.filter((field) => !allowed.has(field) && (Array.isArray(c[field]) ? c[field].length > 0 : c[field] !== null));
    if (extra.length) return blocked("unsupported", `${c.kind} cannot enforce restrictions in ${extra.join(", ")}.`, intent);
    if (c.unit !== capability.unit) return blocked("failed", `${c.kind} requires the exact unit ${capability.unit ?? "null"}; received ${c.unit ?? "null"}.`, intent);
    switch (c.kind) {
      case "weight":
        if (c.term === null || c.value === null) return blocked("failed", "A scoring weight requires a term and multiplier.", intent);
        rules.push({ type: "weight", term: c.term, multiplier: c.value });
        break;
      case "priority_boost":
        if (c.priority === null || c.value === null) return blocked("failed", "A priority boost requires a priority and multiplier.", intent);
        rules.push({ type: "priority_boost", priority: c.priority, multiplier: c.value });
        break;
      case "preserve_assignment":
        if (c.priority !== null && c.deliveryIds.length) return blocked("unsupported", "Choose a priority or explicit delivery IDs; combining them would broaden the scope to their union.", intent);
        if (c.priority === null && !c.deliveryIds.length) return blocked("failed", "Assignment preservation requires a priority or explicit delivery IDs.", intent);
        if (c.driverReference === "current") return blocked("unsupported", "Current-driver preservation is not supported; this engine preserves the original driver only.", intent);
        if (c.releaseCondition === "none") return blocked("unsupported", "Unconditional assignment preservation is not supported; the engine releases it when the original vehicle is down.", intent);
        if (c.driverReference === "unspecified" || c.driverReference === null) return blocked("needs_clarification", "The driver reference is unspecified.", intent, "Should these parcels stay with their original driver or their currently assigned driver?");
        if (c.releaseCondition === "unspecified" || c.releaseCondition === null) return blocked("needs_clarification", "The release condition is unspecified.", intent, "May these parcels move to another driver when their original vehicle is down, or must they never move?");
        rules.push({ type: "forbid_move", ...(c.priority !== null ? { priority: c.priority } : { deliveryIds: c.deliveryIds.slice() }) });
        break;
      case "exclude_vehicles":
        if (!c.vehicleIds.length) return blocked("failed", "Vehicle exclusion requires at least one exact vehicle ID.", intent);
        rules.push({ type: "exclude_vehicle", vehicleIds: c.vehicleIds.slice() });
        break;
      case "minimum_speed":
        if (c.priority === null || c.value === null) return blocked("failed", "Minimum speed requires a priority and speed factor.", intent);
        rules.push({ type: "min_speed_for_priority", priority: c.priority, minSpeedFactor: c.value });
        break;
      case "maximum_load":
        if (c.value === null) return blocked("failed", "Maximum load requires a fraction of capacity.", intent);
        rules.push({ type: "max_driver_load", value: c.value });
        break;
      case "no_hub_redirect": rules.push({ type: "forbid_hub_redirect" }); break;
      case "maximum_changes":
        if (c.changeScope !== "driver_or_hub") return blocked("unsupported", "Change limits must count parcels changing driver or hub; driver-only and hub-only limits are not supported.", intent);
        if (c.value === null || !Number.isInteger(c.value)) return blocked("failed", "Maximum changes requires a whole number of parcels; rounding is not allowed.", intent);
        rules.push({ type: "max_moves", value: c.value });
        break;
    }
  }
  const validated = validateRules(rules);
  if (validated.errors.length || validated.rules.length !== rules.length) return blocked("failed", validated.errors.join("; ") || "Not every clause could be compiled.", intent);
  // These are concrete overlapping hard requirements, not a general satisfiability test.
  for (const r of rules) {
    if (r.type !== "forbid_move") continue;
    for (const d of entities.deliveries) {
      if (!(r.priority === d.priority || r.deliveryIds?.includes(d.id))) continue;
      const original = vehicles.get(d.origVehicleId)!;
      if (rules.some((other) => other.type === "exclude_vehicle" && other.vehicleIds.includes(original.id))) {
        return blocked("unsupported", `${d.id} must stay with original ${original.id} while it works, but that vehicle is also excluded. These requirements conflict while the original vehicle is working.`, intent);
      }
      if (rules.some((other) => other.type === "min_speed_for_priority" && other.priority === d.priority && other.minSpeedFactor > original.speedFactor)) {
        return blocked("unsupported", `${d.id} must stay with original ${original.id} while it works, but its speed is below the requested minimum. These requirements conflict while the original vehicle is working.`, intent);
      }
    }
  }
  const descriptions = rules.map(describeRule);
  return { status: "ready", summary: descriptions.join(". "), rules, descriptions, details: [], intent };
}
