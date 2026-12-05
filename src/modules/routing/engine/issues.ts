import type { IssueInput } from "@/shared/db-types";
import type { FleetState, Incident } from "@/shared/types";
import { derive, vehicleOf } from "./model";

const RANK = { ok: 0, delayed: 1, critical: 2 } as const;
const CAUSE = { breakdown: "vehicle_down", hub_down: "hub_down", traffic: "traffic_slowdown", flood: "flood_slowdown" } as const;

/** Deliveries that got worse because of this incident = status after the incident vs. before it. */
export function detectIssues(before: FleetState, after: FleetState, incident: Incident): IssueInput[] {
  const b = derive(before), a = derive(after);
  return after.deliveries.filter((d) => !d.recovery?.excluded && RANK[a.del[d.id]] > RANK[b.del[d.id]]).map((d) => {
    const p = a.score.perDelivery[d.id];
    return { deliveryId: d.id, issueType: p?.eta == null ? "stranded" : "late", severity: a.del[d.id] as "delayed" | "critical", cause: CAUSE[incident.type],
      vehicleId: vehicleOf(after.plan, d.id) ?? d.vehicleId, etaMin: p?.eta ?? null, lateMin: p?.late ?? 0, promiseEnd: d.promiseEnd };
  });
}
