import type { ActionInput, ActionType, OptionSummary, SolutionPayload } from "@/shared/db-types";
import type { FleetState, Option, PolicyRule, Weights } from "@/shared/types";
import { derive, vehicleOf } from "./model";

export interface DecisionCtx { targets: string[]; preset: string; weights: Weights; recommendedId: string; explanation: string; options: Option[]; rules: PolicyRule[] }
/** The line "written to SAP" for one changed delivery (mock). */
export const sapLine = (c: { id: string; text: string }) => `PATCH /sap/ewm/outbound-deliveries/${c.id}  { ${c.text} }  → 200 OK (mock)`;
const summarize = (o: Option): OptionSummary => ({ id: o.id, title: o.title, note: o.note, solver: o.solver, savings: o.savings, changes: o.changes,
  score: { D: o.score.D, C: o.score.C, G: o.score.G, R: o.score.R, total: o.score.total, raw: o.score.raw, onTime: o.score.onTime, failed: o.score.failed, n: o.score.n } });

/** Everything the server needs to record one decision: option scores, per-delivery actions, SAP lines, new assignments. */
export function buildSolutionPayload(before: FleetState, after: FleetState, o: Option, ctx: DecisionCtx, incidentLogIds: string[]): SolutionPayload {
  const vb = derive(before), va = derive(after), changes = new Map(o.changes.map((c) => [c.id, c]));
  const d0 = Object.fromEntries(before.deliveries.map((d) => [d.id, d])), d1 = Object.fromEntries(after.deliveries.map((d) => [d.id, d]));
  const ids = [...new Set([...ctx.targets, ...o.changes.map((c) => c.id)])];
  const actions: ActionInput[] = ids.map((id) => {
    const from = vehicleOf(before.plan, id) ?? d0[id].vehicleId, to = vehicleOf(after.plan, id) ?? null, ch = changes.get(id);
    const rescheduled = d1[id].recovery?.date !== d0[id].recovery?.date || d1[id].windowStart !== d0[id].windowStart || d1[id].recovery?.hardWindowEnd !== d0[id].recovery?.hardWindowEnd;
    const actionType: ActionType = rescheduled ? "rescheduled" : o.id === "none" ? "no_action" : to === null ? "unassigned" : d1[id].hubId !== d0[id].hubId ? "redirected_hub" : to !== from ? "reassigned_driver" : "resequenced";
    return { deliveryId: id, actionType, fromVehicleId: from, toVehicleId: to, fromHubId: d0[id].hubId, toHubId: d1[id].hubId,
      stopSequence: to ? after.plan[to].indexOf(id) + 1 : null, statusBefore: d0[id].recovery?.excluded ? "scheduled" : vb.del[id], statusAfter: d1[id].recovery?.excluded ? "scheduled" : va.del[id],
      etaBefore: vb.score.perDelivery[id]?.eta ?? null, etaAfter: va.score.perDelivery[id]?.eta ?? null, sapLine: ch ? sapLine(ch) : null };
  });
  const solvers = new Set(ctx.options.map((x) => x.solver).filter(Boolean) as string[]);
  return {
    incidentLogIds, preset: ctx.preset, weights: ctx.weights, targets: ctx.targets, options: ctx.options.map(summarize), recommendedId: ctx.recommendedId,
    explanation: ctx.explanation, solver: solvers.size > 1 ? "mixed" : [...solvers][0] ?? "none", choice: o.id, jBaseline: ctx.options[0].score.total, jChosen: o.score.total,
    rules: ctx.rules, actions, sapLines: actions.flatMap((a) => (a.sapLine ? [a.sapLine] : [])), plan: after.plan,
    changedDeliveries: after.deliveries.filter((d) => d.vehicleId !== d0[d.id].vehicleId || d.hubId !== d0[d.id].hubId || (d.readyMin ?? null) !== (d0[d.id].readyMin ?? null))
      .map((d) => ({ id: d.id, vehicleId: d.vehicleId, hubId: d.hubId, transferKm: d.transferKm ?? 0, readyMin: d.readyMin ?? null })),
    changedHubs: after.hubs.filter((h) => h.load !== before.hubs.find((x) => x.id === h.id)?.load).map((h) => ({ id: h.id, load: h.load })),
  };
}
