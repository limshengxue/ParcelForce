import type { SimulationTime } from "./types";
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
