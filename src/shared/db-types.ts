import type { Incident, Plan, PolicyRule, Weights } from "./types";

/** Payloads the browser sends to the server, which turns them into DML (see src/lib/supabase/db.ts). */
export interface IssueInput {
  deliveryId: string; issueType: "stranded" | "late"; severity: "delayed" | "critical";
  cause: "vehicle_down" | "hub_down" | "traffic_slowdown" | "flood_slowdown";
  vehicleId: string | null; etaMin: number | null; lateMin: number; promiseEnd: number;
}
export interface IncidentLogInput { incident: Incident; triggeredBy: "manual" | "random" | "api"; sessionId?: string; replacesLogId?: string; issues: IssueInput[] }

export interface OptionSummary {
  id: string; title: string; note: string; solver?: string; savings: number; changes: { id: string; text: string }[];
  score: { D: number; C: number; G: number; R: number; total: number; raw: number; onTime: number; failed: number; n: number };
}
export type ActionType = "no_action" | "resequenced" | "reassigned_driver" | "redirected_hub" | "rescheduled" | "unassigned";
export interface ActionInput {
  deliveryId: string; actionType: ActionType; fromVehicleId: string | null; toVehicleId: string | null; fromHubId: string | null; toHubId: string | null;
  stopSequence: number | null; statusBefore: string; statusAfter: string; etaBefore: number | null; etaAfter: number | null; sapLine: string | null;
}
export interface SolutionPayload {
  incidentLogIds: string[]; preset: string; weights: Weights; targets: string[]; options: OptionSummary[]; recommendedId: string; explanation: string;
  solver: string; choice: string; jBaseline: number; jChosen: number; actions: ActionInput[]; sapLines: string[]; plan: Plan;
  changedDeliveries: { id: string; vehicleId: string; hubId: string; transferKm: number; readyMin: number | null }[];
  changedHubs: { id: string; load: number }[];
  rules: PolicyRule[]; // policies in force when the decision was made
}
