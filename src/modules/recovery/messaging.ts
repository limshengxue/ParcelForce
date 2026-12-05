import { randomUUID } from "node:crypto";
import { derive } from "@/modules/routing/engine/model";
import { fmtTime } from "@/shared/geo";
import type { Delivery, FleetState, Score } from "@/shared/types";
import type { DriverStop, Language, Participant, RecoveryMessage, RecoveryRequest, RecoveryState } from "./types";
import { localized } from "./interpreter";
import { readOutbox, recoveryRpc } from "./persistence";

export function message(participant: Participant, state: RecoveryState, kind: RecoveryMessage["kind"], text: string, language: Language, extra: Partial<RecoveryMessage> = {}): RecoveryMessage {
  return { id: randomUUID(), participant, direction: "outbound", kind, text, language, createdAt: new Date().toISOString(), simulationAt: { date: state.clock.date, minute: state.clock.minute }, ...extra };
}
function arrival(date: string, minute: number): string {
  const rounded = Math.round(minute), days = Math.floor(rounded / 1440);
  const calendar = new Date(`${date}T00:00:00Z`); calendar.setUTCDate(calendar.getUTCDate() + days);
  return `${calendar.toISOString().slice(0, 10)} ${fmtTime(rounded - days * 1440)}`;
}
const stopKey = (stop: Pick<DriverStop, "kind" | "deliveryIds">) => `${stop.kind}:${stop.deliveryIds.join(",")}`;
function driverStops(fleet: FleetState, vehicleId: string, before: FleetState, previous: RecoveryMessage | undefined, deliveries: Map<string, Delivery>, etas: Score["perDelivery"]): DriverStop[] {
  const old = previous?.stops?.map(stopKey) ?? (before.plan[vehicleId] ?? []).map(id => `delivery:${id}`);
  const tasks = fleet.routeTasks?.[vehicleId];
  if (tasks) return tasks.map((stop, index) => ({
    kind: stop.kind, deliveryIds: stop.deliveryIds,
    label: stop.kind === "delivery" ? stop.deliveryIds.map(id => deliveries.get(id)?.label ?? id).join(", ") : `${stop.sourceId ?? ""} → ${stop.destinationId ?? ""}`,
    lat: stop.lat, lng: stop.lng, eta: stop.eta, taskId: stop.taskId,
    change: !old.includes(stopKey(stop)) ? "added" : old.indexOf(stopKey(stop)) === index ? "unchanged" : "reordered",
  }));
  return (fleet.plan[vehicleId] ?? []).map((id, index) => {
    const d = deliveries.get(id)!;
    return { kind: "delivery", deliveryIds: [id], label: d.label, lat: d.lat, lng: d.lng, eta: etas[id]?.eta ?? null,
      change: !old.includes(`delivery:${id}`) ? "added" : old.indexOf(`delivery:${id}`) === index ? "unchanged" : "reordered" };
  });
}
export function approvalMessages(before: FleetState, after: FleetState, state: RecoveryState, requests: RecoveryRequest[], revision: string, languages: Map<string, Language>, instructions: Map<string, RecoveryMessage>): RecoveryMessage[] {
  const out: RecoveryMessage[] = [], prior = derive(before).score, next = derive(after).score;
  const deliveries = new Map(after.deliveries.map(d => [d.id, d]));
  const lang = (role: string, id: string) => languages.get(`${role}:${id}`) ?? "en";
  for (const vehicle of after.vehicles) {
    const old = before.plan[vehicle.id] ?? [], current = after.plan[vehicle.id] ?? [];
    const tasks = state.tasks.filter(t => t.vehicleId === vehicle.id && t.status === "pending");
    const previous = instructions.get(vehicle.id), stops = driverStops(after, vehicle.id, before, previous, deliveries, next.perDelivery);
    const instructionChanged = previous?.stops && (previous.stops.length !== stops.length || previous.stops.some((s, i) => {
      const n = stops[i]; return !n || stopKey(s) !== stopKey(n) || s.eta !== n.eta || s.taskId !== n.taskId || s.lat !== n.lat || s.lng !== n.lng;
    }));
    const touched = instructionChanged || JSON.stringify(old) !== JSON.stringify(current) || tasks.length > 0 || requests.some(r => r.participant.role === "driver" && r.participant.id === vehicle.id)
      || current.some(id => prior.perDelivery[id]?.eta !== next.perDelivery[id]?.eta);
    if (!touched) continue;
    const language = lang("driver", vehicle.id);
    const removedDeliveryIds = (previous?.stops?.filter(s => s.kind === "delivery").flatMap(s => s.deliveryIds) ?? old).filter(id => !current.includes(id));
    const removedTasks = previous?.stops?.filter(s => s.kind !== "delivery" && !stops.some(n => stopKey(n) === stopKey(s))).map(s => `${s.kind}: ${s.deliveryIds.join(", ")}`) ?? [];
    const heading = localized(language, `Saved route revision ${revision}. This replaces your previous instructions.`, `Versi laluan tersimpan ${revision}. Ini menggantikan arahan terdahulu.`, `已保存路线版本 ${revision}。本指令取代之前的路线指令。`);
    const empty = localized(language, "No remaining stops. Do not follow the previous route.", "Tiada hentian berbaki. Jangan ikut laluan terdahulu.", "没有剩余站点。请勿继续执行旧路线。");
    const lines = stops.map((stop, index) => {
      const kind = stop.kind === "delivery" ? localized(language, "DELIVER", "HANTAR", "配送") : stop.kind === "collection" ? localized(language, "COLLECT (handover not confirmed)", "AMBIL (serahan belum disahkan)", "取件（交接尚未确认）") : localized(language, "RETURN TO HUB (not confirmed)", "PULANG KE HAB (belum disahkan)", "退回枢纽（尚未确认）");
      return `${index + 1}. [${stop.change}] ${kind}: ${stop.deliveryIds.join(", ")} · ${stop.label} · (${stop.lat}, ${stop.lng}) · ${stop.eta === null ? localized(language, "ETA unavailable", "ETA belum tersedia", "暂无预计到达时间") : arrival(state.clock.date, stop.eta)}${stop.taskId ? ` · task ${stop.taskId}` : ""}`;
    });
    out.push(message({ role: "driver", id: vehicle.id }, state, "instruction", [heading, ...(stops.length ? lines : [empty]), ...(removedDeliveryIds.length ? [localized(language, "Removed delivery stops: ", "Hentian penghantaran dibuang: ", "已移除配送站点：") + removedDeliveryIds.join(", ")] : []), ...(removedTasks.length ? [localized(language, "Removed tasks: ", "Tugas dibuang: ", "已移除任务：") + removedTasks.join("; ")] : [])].join("\n"), language,
      { planRevision: revision, active: true, acknowledgedAt: null, stops, removedDeliveryIds }));
  }
  for (const d of after.deliveries) {
    const prev = before.deliveries.find(x => x.id === d.id)!;
    const request = requests.find(r => r.participant.role === "customer" && r.participant.id === d.id);
    const schedule = state.schedules.find(s => s.deliveryId === d.id);
    const changed = !!request || prev.vehicleId !== d.vehicleId || prev.hubId !== d.hubId || prior.perDelivery[d.id]?.eta !== next.perDelivery[d.id]?.eta;
    if (!changed) continue;
    const language = lang("customer", d.id), eta = next.perDelivery[d.id]?.eta;
    let text: string;
    if (schedule && (schedule.date > state.clock.date || eta == null)) {
      const window = schedule.windowStart === undefined ? "" : ` ${fmtTime(schedule.windowStart)}–${fmtTime(schedule.windowEnd!)}`;
      text = localized(language, `Parcel ${d.id}: your approved delivery date is ${schedule.date}${window}. Delivery time will be confirmed after route planning.`, `Bungkusan ${d.id}: tarikh penghantaran diluluskan ialah ${schedule.date}${window}. Waktu penghantaran akan disahkan selepas perancangan laluan.`, `包裹 ${d.id}：已批准配送日期为 ${schedule.date}${window}。具体配送时间将在路线规划后确认。`);
    } else if (eta != null) {
      text = localized(language, `Parcel ${d.id}: the saved plan now estimates arrival at ${arrival(state.clock.date, eta)}. This is an estimate, not a guarantee.`, `Bungkusan ${d.id}: pelan tersimpan kini menganggarkan ketibaan pada ${arrival(state.clock.date, eta)}. Ini anggaran, bukan jaminan.`, `包裹 ${d.id}：已保存方案预计于 ${arrival(state.clock.date, eta)} 到达。此时间为估计，并非保证。`);
    } else {
      text = localized(language, `Parcel ${d.id}: the approved recovery changed its plan. No delivery ETA is currently available; dispatcher review is required.`, `Bungkusan ${d.id}: pemulihan diluluskan telah mengubah pelan. ETA penghantaran belum tersedia; semakan penghantar diperlukan.`, `包裹 ${d.id}：已批准的恢复方案更改了配送安排。目前暂无预计配送时间，需要调度员进一步审核。`);
    }
    out.push(message({ role: "customer", id: d.id }, state, "notice", text, language, { planRevision: revision, ...(request ? { requestId: request.id } : {}) }));
  }
  return out;
}
export async function deliverOperation(operationId: string): Promise<void> {
  // Each page contains only unfinished work. A retry never calls routing or re-applies a plan.
  let cursor: number | null = null;
  for (;;) {
    const work = await readOutbox(operationId, cursor);
    if (!work.length) return;
    for (const item of work) await recoveryRpc("recovery_deliver", { p_id: item.id });
    cursor = work[work.length - 1].sequence;
  }
}
