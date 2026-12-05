import { INCIDENT_CATALOG, toIncident } from "@/config/simulation";
import { fmtTime } from "@/shared/geo";
import { derive, PRESETS } from "@/modules/routing/engine/model";
import { generateOptions } from "@/modules/routing/engine/options";
import { describeRule, validateRules } from "@/modules/routing/engine/policy";
import type { FleetState, Incident, IncidentCategory, Option, Policy, PolicyRule } from "@/shared/types";
import type { ChatToolName } from "./chatTypes";
import type { ResolvedMention } from "./mentions";

type Solve = Parameters<typeof generateOptions>[3];
export interface ToolCtx { state: FleetState; policies: Policy[]; oneOff: PolicyRule[]; rules: PolicyRule[]; solve: Solve; resolvedMentions?: ResolvedMention[] }

const pct = (x: number) => Math.round(x * 100);
const summ = (o: Option) => ({ id: o.id, title: o.title, solver: o.solver, J: Math.round(o.score.total), realCostRM: Math.round(o.score.raw), onTime: `${o.score.onTime}/${o.score.n}`, failed: o.score.failed, moves: o.changes.length, peakDriverPct: pct(o.score.peakDriver), peakHubPct: pct(o.score.peakHub), violations: o.violations ?? [] });
const incidentRow = (i: Incident) => ({ id: i.logId ?? i.id, label: i.label, type: i.type, source: i.source === "tomtom" ? "tomtom" as const : "simulation" as const, lifecycle: "active" as const });

export function buildIncident(a: { templateId?: unknown; category?: unknown; vehicleId?: unknown; hubId?: unknown }, s: FleetState): Incident | null {
  const t = typeof a.templateId === "string" ? INCIDENT_CATALOG.find((x) => x.id === a.templateId) : undefined;
  if (t) return toIncident(t);
  const cat = a?.category as IncidentCategory, hub = s.hubs.find((h) => h.id === a?.hubId), veh = s.vehicles.find((v) => v.id === a?.vehicleId);
  if (cat === "breakdown" && veh) return { id: "breakdown", type: "breakdown", label: `Truck ${veh.id} broke down`, vehicleId: veh.id };
  if (cat === "hub_down" && hub) return { id: "hub_down", type: "hub_down", label: `${hub.name} offline`, hubId: hub.id };
  if ((cat === "traffic" || cat === "flood") && hub) return { id: cat, type: cat, label: `${cat === "traffic" ? "Heavy traffic" : "Flood"} around ${hub.name}`, hubId: cat === "flood" ? hub.id : undefined,
    capacityFactor: cat === "flood" ? 0.55 : undefined, zone: { kind: cat, lat: hub.lat, lng: hub.lng, radiusKm: cat === "flood" ? 20 : 12, factor: cat === "flood" ? 3.5 : 2.2 } };
  return null;
}

export async function runTool(name: ChatToolName, a: Record<string, unknown>, c: ToolCtx): Promise<unknown> {
  // Selected records are the server's validated snapshot, not a derived browser fleet row.
  if (name === "entity_summary") {
    if (!c.resolvedMentions?.length) return { error: "No current selected entity context is available." };
    return { scope: "selected", entities: c.resolvedMentions };
  }
  const { state: s, rules, solve } = c, v = derive(s, name === "explain_delivery" && typeof a.id === "string" ? a.id : undefined), vm = Object.fromEntries(s.vehicles.map((x) => [x.id, x]));
  const row = (d: (typeof s.deliveries)[number]) => {
    const p = v.score.perDelivery[d.id], scheduled = d.recovery?.excluded === true;
    return { id: d.id, priority: d.priority, status: scheduled ? "scheduled" : v.del[d.id], vehicle: d.vehicleId, hub: d.hubId,
      promise: fmtTime(d.promiseEnd), eta: scheduled ? `scheduled for ${d.recovery?.date}; time not yet confirmed` : p?.eta == null ? "stranded" : fmtTime(p.eta), lateMin: Math.round(p?.late ?? 0) };
  };
  switch (name) {
    case "state_summary": {
      const cnt: Record<string, number> = { ok: 0, delayed: 0, critical: 0 }; Object.values(v.del).forEach((x) => cnt[x]++);
      return { scope: "shared", totalHubs: s.hubs.length, totalVehicles: s.vehicles.length, deliveries: s.deliveries.length, scheduledDeliveries: s.deliveries.filter((d) => d.recovery?.excluded).length, ...cnt, vehiclesDown: v.eff.vehicles.filter((x) => x.broken).map((x) => x.id), incidents: s.incidents.map(incidentRow),
        busiestHubs: [...v.eff.hubs].sort((p, q) => q.load - p.load).slice(0, 4).map((h) => ({ id: h.id, name: h.name, loadPct: pct(h.load), down: !!h.down })),
        activePolicies: c.policies.filter(p => p.active).map(p => ({ id: p.id, text: p.text, rules: p.rules.map(describeRule) })), oneOffConstraints: c.oneOff.map(describeRule), activeConstraints: rules.map(describeRule), systemJ: Math.round(v.score.total) };
    }
    case "list_deliveries": {
      const f = a?.status, lim = Math.min(30, Number(a?.limit) || 15);
      const targets = Array.isArray(a.targets) ? new Set(a.targets) : undefined;
      const rows = s.deliveries.filter((d) => (!targets || targets.has(d.id)) && (f === "affected" ? !d.recovery?.excluded && v.del[d.id] !== "ok" : f ? v.del[d.id] === f : true) && (!a?.priority || d.priority === Number(a.priority)) && (!a?.vehicleId || d.vehicleId === a.vehicleId) && (!a?.hubId || d.hubId === a.hubId));
      return { matching: rows.length, shown: Math.min(rows.length, lim), deliveries: rows.sort((p, q) => q.priority - p.priority).slice(0, lim).map(row) };
    }
    case "explain_delivery": {
      const d = s.deliveries.find((x) => x.id === a?.id); if (!d) return { error: `unknown delivery ${a?.id}` };
      if (d.recovery?.excluded) return { ...row(d), atHub: d.atHub, units: d.units, custody: d.recovery.custody,
        why: d.recovery.returnTo ? `Scheduled for ${d.recovery.date}; dispatch from the hub is blocked until the driver's return is confirmed.` : `Scheduled for ${d.recovery.date}; no current-day delivery attempt or ETA is confirmed.` };
      const r = row(d), veh = vm[d.vehicleId], hub = v.eff.hubs.find((h) => h.id === d.hubId), cause = v.score.perDelivery[d.id].attribution!;
      const incidents = s.incidents.filter(i => cause.incidentIds.includes(i.id)).map(incidentRow);
      const incidentDelayMin = cause.incidentDelayMin === null ? null : Math.round(cause.incidentDelayMin * 100) / 100;
      const why = cause.kind === "vehicle_down" ? `its truck ${veh?.id ?? d.vehicleId} is down${incidents.length ? `: ${incidents.map(i => i.label).join("; ")}` : "; no incident record identifies the cause"}`
        : cause.kind === "hub_down" ? `it is stuck at ${hub?.name ?? d.hubId}, which is offline${incidents.length ? `: ${incidents.map(i => i.label).join("; ")}` : "; no incident record identifies the cause"}`
        : cause.kind === "unassigned" ? "it is not assigned to a route; no finite arrival time is available"
        : cause.kind === "incident_delay" ? `${incidents.map(i => i.label).join("; ")} adds a combined ${incidentDelayMin} min to its modeled arrival${r.lateMin > 0 ? `; it is about ${r.lateMin} min late` : "; it is still on schedule"}`
        : cause.kind === "planned_route" ? `its planned route arrives after the promise (about ${r.lateMin} min late); no active incident adds modeled delay at this stop`
        : "it is on schedule; no active incident adds modeled delay at this stop";
      return { ...r, atHub: d.atHub, units: d.units, why, attribution: { kind: cause.kind, incidentDelayMin, incidents, method: "current route model" } };
    }
    case "what_if": {
      const inc = buildIncident(a, s); if (!inc) return { error: "Specify a known incident template or a category with the required vehicle or hub." };
      const next: FleetState = { ...s, incidents: [...s.incidents.filter((i) => i.id !== inc.id), inc] }, vv = derive(next);
      const targets = Object.keys(vv.del).filter((id) => vv.del[id] !== "ok").slice(0, 30);
      if (!targets.length) return { scope: "preview", lifecycle: "preview", incident: inc.label, templateId: inc.templateId, affected: 0, note: "No deliveries become late or stranded." };
      const by = { p1: 0, p2: 0, p3: 0 }; targets.forEach((id) => { by[`p${next.deliveries.find((d) => d.id === id)!.priority}` as "p1"]++; });
      const r = await generateOptions(next, targets, PRESETS.balanced, solve, rules), rec = r.options.find((o) => o.id === r.recommendedId);
      return { scope: "preview", lifecycle: "preview", incident: inc.label, templateId: inc.templateId, affected: targets.length, affectedByPriority: by, sample: targets.slice(0, 6).map((id) => ({ id, status: vv.del[id] })), baselineJ: Math.round(r.options[0].score.total), feasible: !!rec, recommended: rec ? summ(rec) : null, options: r.options.map(summ) };
    }
    case "resolve": {
      const ids = a?.targets === "all_affected" || !Array.isArray(a?.targets) ? Object.keys(v.del).filter((id) => v.del[id] !== "ok") : a.targets.filter((id: string) => s.deliveries.some((d) => d.id === id && !d.recovery?.excluded));
      if (!ids.length) return { note: "No matching affected deliveries." };
      const extra = validateRules(a.extraRules).rules, all = [...rules, ...extra], pre = PRESETS[typeof a.preset === "string" ? a.preset : "balanced"] ?? PRESETS.balanced;
      const r = await generateOptions(s, ids.slice(0, 40), pre, solve, all), rec = r.options.find((o) => o.id === r.recommendedId);
      return { targets: ids.length, preset: pre.label, rulesApplied: all.map(describeRule), feasible: !!rec, recommendedId: rec?.id ?? null, options: r.options.map(summ), topChanges: rec?.changes.slice(0, 6) ?? [] };
    }
  }
}
