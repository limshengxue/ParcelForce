import type { RecoveryRequest } from "./types";

export const REVIEW_STATUSES: readonly RecoveryRequest["status"][] = ["ready", "manual_review"];

export function groupRecoveryQueue(requests: readonly RecoveryRequest[]) {
  const newestFirst = [...requests].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const urgent: RecoveryRequest[] = [];
  const review: RecoveryRequest[] = [];
  const waiting: RecoveryRequest[] = [];
  const other: RecoveryRequest[] = [];

  for (const request of newestFirst) {
    if (REVIEW_STATUSES.includes(request.status)) {
      (request.intent?.type === "breakdown" ? urgent : review).push(request);
    } else if (request.status === "clarification") {
      waiting.push(request);
    } else {
      other.push(request);
    }
  }
  return { review: [...urgent, ...review], waiting, other };
}
