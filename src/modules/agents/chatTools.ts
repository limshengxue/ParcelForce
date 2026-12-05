import { INCIDENT_CATALOG } from "@/config/simulation";
import { compileIntent } from "./policyIntent";
import { ChatError, entitiesOf, record } from "./chatValidation";
import { buildIncident } from "./towerTools";
import type { AgentToolArgs, ChatToolName, PolicyCompilation } from "./chatTypes";
import type { FleetState, Incident, PolicyRule } from "@/shared/types";
import type { ResolvedMention } from "./mentions";

export interface PreparedChatTool { name: ChatToolName; args: Record<string, unknown>; extraRules: PolicyRule[]; incident?: Incident; policy?: PolicyCompilation }
export function prepareChatTool(raw: unknown, fleet: FleetState, resolvedMentions: ResolvedMention[] = []): PreparedChatTool {
  const tool = record(raw), a = record(tool.args) as unknown as AgentToolArgs;
  const name = tool.name as ChatToolName;
  if (!["state_summary", "entity_summary", "list_deliveries", "explain_delivery", "what_if", "resolve"].includes(name)) throw new ChatError("The AI requested an unknown fleet tool.", 422);
  const fields = ["deliveryId", "targets", "status", "priority", "vehicleId", "hubId", "limit", "preset", "category", "templateId", "extraPolicy"];
  if (Object.keys(a).some(k => !fields.includes(k)) || fields.some(k => !(k in a))) throw new ChatError("The AI returned incompatible tool arguments.", 422);
  const permitted: Record<ChatToolName, string[]> = { state_summary: [], entity_summary: [], list_deliveries: ["targets", "status", "priority", "vehicleId", "hubId", "limit"], explain_delivery: ["deliveryId"], what_if: ["category", "vehicleId", "hubId", "templateId"], resolve: ["targets", "preset", "extraPolicy"] };
  if (Object.entries(a).some(([key, value]) => value !== null && !permitted[name].includes(key))) throw new ChatError("The requested conditions do not match the selected fleet tool.", 422);
  if (a.vehicleId !== null && !fleet.vehicles.some(v => v.id === a.vehicleId)) throw new ChatError(`Unknown vehicle ${String(a.vehicleId)}. Check the identifier.`, 422);
  if (a.hubId !== null && !fleet.hubs.some(h => h.id === a.hubId)) throw new ChatError(`Unknown hub ${String(a.hubId)}. Check the identifier.`, 422);
  if (a.priority !== null && ![1, 2, 3].includes(a.priority)) throw new ChatError("Delivery priority must be 1, 2, or 3.", 422);
  if (a.status !== null && !["affected", "ok", "delayed", "critical"].includes(a.status)) throw new ChatError("The delivery filter is unsupported.", 422);
  if (a.limit !== null && (!Number.isInteger(a.limit) || a.limit < 1 || a.limit > 30)) throw new ChatError("The delivery list limit must be an integer from 1 to 30.", 422);
  if (a.preset !== null && !["balanced", "speed", "cost"].includes(a.preset)) throw new ChatError("The requested optimizer preset is unknown.", 422);
  const extra = a.extraPolicy === null ? undefined : compileIntent(a.extraPolicy, entitiesOf(fleet));
  if (extra && extra.status !== "ready") return { name, args: {}, extraRules: [], policy: extra };
  const rules = extra?.rules ?? [];
  if (name === "state_summary") return { name, args: {}, extraRules: [] };
  if (name === "entity_summary") {
    if (!resolvedMentions.length) throw new ChatError("Select current entity tags before requesting their overview.", 422);
    return { name, args: {}, extraRules: [] };
  }
  if (name === "list_deliveries") {
    if (a.targets !== null && (!Array.isArray(a.targets) || !a.targets.length || a.targets.length > 200 || a.targets.some(id => !fleet.deliveries.some(d => d.id === id)))) throw new ChatError("Delivery filtering requires known delivery IDs.", 422);
    return { name, args: { targets: a.targets ?? undefined, status: a.status ?? (a.targets ? undefined : "affected"), priority: a.priority ?? undefined, vehicleId: a.vehicleId ?? undefined, hubId: a.hubId ?? undefined, limit: a.limit ?? 15 }, extraRules: [] };
  }
  if (name === "explain_delivery") {
    if (!fleet.deliveries.some(d => d.id === a.deliveryId)) throw new ChatError("The requested delivery is unknown. Check its identifier.", 422);
    return { name, args: { id: a.deliveryId }, extraRules: [] };
  }
  if (name === "resolve") {
    if (a.targets !== "all_affected" && (!Array.isArray(a.targets) || !a.targets.length || a.targets.length > 40 || a.targets.some(id => !fleet.deliveries.some(d => d.id === id)))) throw new ChatError("Resolve requires known delivery IDs or all affected deliveries.", 422);
    return { name, args: { targets: a.targets, preset: a.preset ?? "balanced", extraRules: rules }, extraRules: rules };
  }
  if (a.templateId !== null) {
    const template = INCIDENT_CATALOG.find(t => t.id === a.templateId);
    if (!template || (a.category !== null && a.category !== template.category) || (a.vehicleId !== null && a.vehicleId !== template.vehicleId) || (a.hubId !== null && a.hubId !== template.hubId)) throw new ChatError("The incident template does not match the requested scope.", 422);
    if ((template.vehicleId && !fleet.vehicles.some(v => v.id === template.vehicleId)) || (template.hubId && !fleet.hubs.some(h => h.id === template.hubId))) throw new ChatError("This incident template is not available in the current fleet.", 422);
  } else if (a.category === "breakdown" ? a.hubId !== null : a.vehicleId !== null) {
    throw new ChatError("The incident scope contains an unsupported vehicle or hub condition.", 422);
  }
  const incident = buildIncident(a, fleet);
  if (!incident) throw new ChatError("Specify the vehicle or hub for this hypothetical incident. No incident was selected automatically.", 422);
  return { name, args: { category: a.category, templateId: a.templateId, vehicleId: a.vehicleId, hubId: a.hubId, incident }, extraRules: [], incident };
}
