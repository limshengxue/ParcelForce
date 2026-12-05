import type { RequestIntent, SimulationTime } from "./types";
import { fmtTime } from "@/shared/geo";

export function formatDate(date: string): string {
  return new Intl.DateTimeFormat("en-MY", { dateStyle: "medium", timeZone: "Asia/Kuala_Lumpur" }).format(new Date(`${date}T12:00:00+08:00`));
}
export function formatSimulation(time: SimulationTime): string {
  return `${formatDate(time.date)}, ${fmtTime(time.minute)} MYT`;
}
export function formatAudit(timestamp: string): string {
  return new Intl.DateTimeFormat("en-MY", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kuala_Lumpur" }).format(new Date(timestamp));
}

export function describeRequestIntent(intent?: RequestIntent): string {
  if (!intent) return "The request has no confirmed rule yet.";
  if (intent.type === "reschedule") return `Receiving date ${intent.date}${intent.windowStart != null && intent.windowEnd != null ? `, ${fmtTime(intent.windowStart)}–${fmtTime(intent.windowEnd)} (hard window)` : "; delivery time not yet confirmed"}.`;
  if (intent.type === "recovery") return "The driver reports that the vehicle is available. The dispatcher must approve this change.";
  return `${intent.type === "breakdown" ? "Vehicle unavailable" : "Driver delayed"} until ${intent.until.date} ${fmtTime(intent.until.minute)} Malaysia time.`;
}
