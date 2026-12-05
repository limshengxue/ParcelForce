import type { FleetState, Incident } from "@/shared/types";
import type { RefreshPlan, TomTomScan } from "@/shared/tomtom";

/** A missing report is evidence only when its entire previous geometry envelope was scanned successfully. */
export function planRefresh(base: FleetState, scan: TomTomScan): RefreshPlan {
  const reports = new Map(scan.incidents.filter((i) => i.source === "tomtom" && i.sourceId).map((i) => [i.sourceId!, i]));
  const updates: Incident[] = [], removals: Incident[] = [];
  for (const old of base.incidents) {
    if (old.source !== "tomtom" || !old.sourceId) continue;
    const next = reports.get(old.sourceId);
    if (next) {
      const previousData = old.sourceData && { ...old.sourceData, fetchedAt: "" };
      const nextData = next.sourceData && { ...next.sourceData, fetchedAt: "" };
      if (JSON.stringify(previousData) !== JSON.stringify(nextData) || JSON.stringify(old.zone) !== JSON.stringify(next.zone) || old.label !== next.label || old.type !== next.type)
        updates.push({ ...next, id: old.id, logId: old.logId });
      continue;
    }
    if (scan.status === "error" || !old.sourceData) continue;
    const geometry = old.sourceData.geometry, points = geometry.type === "Point" ? [geometry.coordinates] : geometry.coordinates;
    if (!points.length) continue;
    let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
    for (const [lng, lat] of points) { west = Math.min(west, lng); east = Math.max(east, lng); south = Math.min(south, lat); north = Math.max(north, lat); }
    // Requiring one successful rectangle to contain the whole envelope is deliberately conservative:
    // partial geometry, unscanned gaps, and dateline-spanning reports never authorize removal.
    if (east - west <= 180 && scan.areas.some((a) => a.status === "success" && a.bbox[0] <= west && a.bbox[1] <= south && a.bbox[2] >= east && a.bbox[3] >= north)) removals.push(old);
  }
  return { updates, removals };
}
