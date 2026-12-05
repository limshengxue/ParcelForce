import type { Delivery, FleetState } from "@/shared/types";
import type { RecoveryTask } from "./types";
import { fmtTime } from "@/shared/geo";
import { formatDate } from "./format";

export function deliveryWindow(delivery: Delivery): string {
  if (delivery.recovery?.date && delivery.recovery.hardWindowEnd == null) {
    return `${formatDate(delivery.recovery.date)} · Time not agreed`;
  }
  const date = delivery.recovery?.date ? `${formatDate(delivery.recovery.date)} · ` : "";
  return `${date}Receiving window ${fmtTime(delivery.windowStart)}–${fmtTime(delivery.recovery?.hardWindowEnd ?? delivery.promiseEnd)} MYT`;
}

export function taskNeedsRoute(task: RecoveryTask, fleet: FleetState): boolean {
  return task.status === "pending" && !fleet.routeTasks?.[task.vehicleId]?.some(stop => stop.taskId === task.id && stop.eta != null);
}
