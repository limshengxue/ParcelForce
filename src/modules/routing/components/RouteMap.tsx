"use client";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { CircleMarker, MapContainer, Polyline, Tooltip, useMap } from "react-leaflet";
import StreetMap from "@/shared/components/StreetMap";
import type { Delivery, FleetState, Plan, RouteStop, Vehicle } from "@/shared/types";
import { fmtTime } from "@/shared/geo";
import { navigationStops } from "@/modules/navigation/planStops";
import { useRoadRoutes } from "@/modules/navigation/useRoadRoutes";
import type { RoadPosition, RoadResult } from "@/modules/navigation/types";
import { effective } from "../engine/model";
import { buildPlaybackTracks } from "../playback";
import type { PlaybackPreferences } from "../playbackTypes";

const RouteScene = dynamic(() => import("./RouteScene"), { ssr: false, loading: () => <p className="route-scene-loading" role="status">Loading 3D renderer…</p> });
export const ROUTE_COLORS = ["#1D4ED8", "#047857", "#B45309", "#0E7490", "#BE123C", "#334155"];

function Fit({ pts, revision }: { pts: RoadPosition[]; revision: number }) {
  const map = useMap(), signature = JSON.stringify(pts);
  useEffect(() => { if (pts.length) map.fitBounds(pts, { padding: [35, 65], maxZoom: 14, animate: false }); }, [map, signature, revision]); // eslint-disable-line
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    observer.observe(map.getContainer()); return () => observer.disconnect();
  }, [map]);
  return null;
}

/** Read-only plan comparison. The playback clock never changes the shared simulation clock. */
export default function RouteMap({ fleet, proposedVehicles, deliveries, after, afterTasks, focus, previewKey, preferences }: {
  fleet: FleetState; proposedVehicles: Vehicle[]; deliveries: Delivery[]; after: Plan;
  afterTasks?: Record<string, RouteStop[]>; focus: Set<string>; previewKey: string; preferences: MutableRefObject<PlaybackPreferences>;
}) {
  const [revision, setRevision] = useState(0);
  const [mode, setMode] = useState(preferences.current.mode);
  const [plan, setPlan] = useState(preferences.current.plan);
  const [driver, setDriver] = useState(preferences.current.driver);
  const [follow, setFollow] = useState(preferences.current.follow);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(preferences.current.speed);
  const [time, setTime] = useState(fleet.nowMin);
  const [ready, setReady] = useState(false);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const timeRef = useRef(fleet.nowMin);
  const focusKey = [...focus].sort().join("|");
  const before = fleet.plan, beforeTasks = fleet.routeTasks, beforeDeliveries = fleet.deliveries;
  const beforeEff = useMemo(() => effective(fleet), [fleet]);
  const afterFleet = useMemo(() => ({ ...fleet, vehicles: proposedVehicles, deliveries, plan: after, routeTasks: afterTasks }), [fleet, proposedVehicles, deliveries, after, afterTasks]);
  const afterEff = useMemo(() => effective(afterFleet), [afterFleet]);
  const used = useMemo(() => {
    const ids = new Set(focusKey.split("|"));
    return fleet.vehicles.filter((v) => [...(before[v.id] ?? []), ...(after[v.id] ?? []),
      ...(beforeTasks?.[v.id] ?? []).flatMap((s) => s.deliveryIds),
      ...(afterTasks?.[v.id] ?? []).flatMap((s) => s.deliveryIds)].some((id) => ids.has(id)));
  }, [fleet, before, after, beforeTasks, afterTasks, focusKey]);
  const colors = useMemo(() => Object.fromEntries(fleet.vehicles.map((v, i) => [v.id, ROUTE_COLORS[i % ROUTE_COLORS.length]])), [fleet.vehicles]);
  const requests = useMemo(() => used.flatMap((v) => [
    { id: `before:${v.id}`, points: [v, ...navigationStops(v, before, beforeDeliveries, beforeTasks)].map(({ lat, lng }) => ({ lat, lng })) },
    { id: `after:${v.id}`, points: [v, ...navigationStops(v, after, deliveries, afterTasks)].map(({ lat, lng }) => ({ lat, lng })) },
  ]).filter((r) => r.points.length > 1), [used, before, after, beforeDeliveries, deliveries, beforeTasks, afterTasks]);
  const roads = useRoadRoutes(requests);
  const timelines = useMemo(() => {
    const forPlan = (prefix: string): Record<string, RoadResult | undefined> => Object.fromEntries(used.map((v) => {
      const result = roads.results[`${prefix}:${v.id}`];
      return [v.id, result?.route || result?.error ? result : undefined];
    }));
    const vehicleIds = new Set(used.map((v) => v.id));
    return {
      before: buildPlaybackTracks({ fleet, eff: { ...beforeEff, vehicles: beforeEff.vehicles.filter((v) => vehicleIds.has(v.id)) }, plan: before, routes: forPlan("before"), colors }),
      after: buildPlaybackTracks({ fleet: afterFleet, eff: { ...afterEff, vehicles: afterEff.vehicles.filter((v) => vehicleIds.has(v.id)) }, plan: after, routes: forPlan("after"), colors }),
    };
  }, [fleet, beforeEff, afterFleet, afterEff, before, after, roads.results, used, colors]);
  const endMin = Math.max(fleet.nowMin, timelines.before.endMin, timelines.after.endMin);
  const tracks = useMemo(() => timelines[plan].tracks.filter((t) => driver === "all" || t.id === driver), [timelines, plan, driver]);
  const hasMovingTracks = tracks.some((t) => t.spans.some((s) => s.toMeters > s.fromMeters));
  const canPlay = endMin > fleet.nowMin && (timelines.before.tracks.some((t) => t.spans.length) || timelines.after.tracks.some((t) => t.spans.length));
  const onReady = useCallback(() => setReady(true), []);
  const onUnavailable = useCallback((message: string) => {
    setSceneError(message); setPlaying(false); setReady(false); setMode("2d");
  }, []);
  useEffect(() => { preferences.current = { mode, plan, driver, follow, speed }; }, [preferences, mode, plan, driver, follow, speed]);

  useEffect(() => {
    setPlaying(false); timeRef.current = fleet.nowMin; setTime(fleet.nowMin);
    setDriver((id) => id === "all" || used.some((v) => v.id === id) ? id : "all");
  }, [previewKey, fleet]); // used is derived from this preview, not from playback state
  useEffect(() => {
    const pauseWhenHidden = () => { if (document.hidden) setPlaying(false); };
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () => document.removeEventListener("visibilitychange", pauseWhenHidden);
  }, []);
  useEffect(() => {
    if (!playing || mode !== "3d" || !ready || !canPlay) return;
    let frame = 0, last = performance.now(), painted = last;
    const advance = (now: number) => {
      timeRef.current = Math.min(endMin, timeRef.current + (now - last) * speed / 60_000);
      last = now;
      if (now - painted >= 100 || timeRef.current >= endMin) { setTime(timeRef.current); painted = now; }
      if (timeRef.current >= endMin) setPlaying(false);
      else frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [playing, mode, ready, canPlay, speed, endMin]);

  const seek = (minute: number) => {
    setPlaying(false); timeRef.current = minute; setTime(minute);
  };
  const switchMode = (next: "2d" | "3d") => {
    if (next === mode) return;
    setPlaying(false); setTime(timeRef.current); setMode(next); setReady(false); setSceneError(null);
  };
  const switchPlan = (next: "before" | "after") => {
    if (next === plan) return;
    setPlaying(false); setTime(timeRef.current); setPlan(next);
  };
  const dl = useMemo(() => Object.fromEntries(deliveries.map((d) => [d.id, d])), [deliveries]);
  const owner = useMemo(() => {
    const result = new Map<string, string>();
    used.forEach((v) => (after[v.id] ?? []).forEach((id) => result.set(id, v.id)));
    return result;
  }, [used, after]);
  const pts = useMemo(() => [
    ...requests.flatMap((r) => [...(roads.results[r.id]?.route?.positions ?? []), ...r.points.map((p): RoadPosition => [p.lat, p.lng])]),
    ...focusKey.split("|").flatMap((id): RoadPosition[] => dl[id] ? [[dl[id].lat, dl[id].lng]] : []),
  ], [requests, roads.results, focusKey, dl]);
  const visibleErrors = roads.errors.filter((r) => mode === "2d" || r.id.startsWith(`${plan}:`) && (driver === "all" || r.id === `${plan}:${driver}`));

  return <section className="route-preview-shell" aria-label="Route plan preview">
    <div className="route-preview-toolbar">
      <div className="route-view-switch" role="group" aria-label="Map mode">
        <button type="button" aria-pressed={mode === "2d"} onClick={() => switchMode("2d")}>2D map</button>
        <button type="button" aria-pressed={mode === "3d"} onClick={() => switchMode("3d")}>3D playback</button>
      </div>
      {mode === "3d" && <>
        <div className="route-view-switch" role="group" aria-label="Animated plan">
          <button type="button" aria-pressed={plan === "before"} onClick={() => switchPlan("before")}>Current</button>
          <button type="button" aria-pressed={plan === "after"} onClick={() => switchPlan("after")}>Selected</button>
        </div>
        <label className="route-driver-select">Driver
          <select aria-label="Playback driver" value={driver} onChange={(e) => setDriver(e.target.value)}>
            <option value="all">All affected drivers ({used.length})</option>
            {used.map((v) => <option value={v.id} key={v.id}>{v.id} · {v.driver}</option>)}
          </select>
        </label>
        <button type="button" className="route-fit" onClick={() => { setFollow(false); setRevision((n) => n + 1); }}>Fit routes</button>
      </>}
      {mode === "3d" && driver !== "all" && <button type="button" aria-pressed={follow} onClick={() => setFollow((v) => !v)}>Follow truck {follow ? "on" : "off"}</button>}
    </div>
    {sceneError && <p className="route-preview-message road-warning" role="alert">{sceneError} The 2D map remains available. Select 3D playback to try again.</p>}
    <div className="route-preview-viewport">
      {mode === "3d" ? <>
        <RouteScene tracks={tracks} timeRef={timeRef} followId={follow && driver !== "all" ? driver : null} fitRevision={revision} onUnavailable={onUnavailable} onReady={onReady} />
        <a className="route-scene-attribution" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>
      </> : <>
        <MapContainer className="street-map" center={[3.07, 101.5]} zoom={10} zoomControl={false} zoomAnimation={false} fadeAnimation={false} markerZoomAnimation={false} style={{ position: "absolute", inset: 0 }}>
          <StreetMap onFit={() => setRevision((n) => n + 1)} />
          <Fit pts={pts} revision={revision} />
          {used.map((v) => roads.results[`before:${v.id}`]?.route ? <Polyline key={`b${v.id}`} positions={roads.results[`before:${v.id}`].route!.positions} pathOptions={{ color: "#64748B", weight: 3, dashArray: "6 8" }}><Tooltip>{v.id} · current route</Tooltip></Polyline> : null)}
          {used.map((v) => roads.results[`after:${v.id}`]?.route ? <Polyline key={`a${v.id}`} positions={roads.results[`after:${v.id}`].route!.positions} pathOptions={{ color: colors[v.id], weight: 5, opacity: 0.85 }}><Tooltip>{v.id} · selected route</Tooltip></Polyline> : null)}
          {used.map((v) => {
            const broken = beforeEff.vehicles.find((x) => x.id === v.id)?.broken;
            return <CircleMarker key={`v${v.id}`} center={[v.lat, v.lng]} radius={9} pathOptions={{ color: "#FFFFFF", weight: 2, fillColor: broken ? "#B91C1C" : colors[v.id], fillOpacity: 1 }}><Tooltip>{v.id} · {v.driver}{broken ? " (down)" : ""}</Tooltip></CircleMarker>;
          })}
          {[...focus].filter((id) => dl[id]).map((id) => <CircleMarker key={id} center={[dl[id].lat, dl[id].lng]} radius={5} pathOptions={{ color: "#FFFFFF", weight: 1, fillColor: owner.has(id) ? colors[owner.get(id)!] : "#B91C1C", fillOpacity: 1 }}><Tooltip>{id}{owner.has(id) ? "" : " (unassigned)"}</Tooltip></CircleMarker>)}
        </MapContainer>
        <div className="route-map-legend"><span>Solid line: selected plan</span><span>Dashed line: current plan</span></div>
      </>}
    </div>
    <div className="route-preview-status" role="status">
      <span>{roads.loading ? "Finding road routes…" : "Road routes · all stops"}</span>
      {visibleErrors.map((r) => <span className="road-warning" key={r.id}>{r.id.replace("before:", "Current · ").replace("after:", "Selected · ")} unavailable: {roads.results[r.id]?.error}</span>)}
      {!!visibleErrors.some((r) => roads.results[r.id]?.retryable !== false) && <button type="button" onClick={roads.retry}>Reload routes</button>}
    </div>
    {mode === "3d" && <div className="route-playback-controls">
      <div className="route-playback-actions">
        <button type="button" className="route-play-button" disabled={!ready || !canPlay} onClick={() => {
          if (timeRef.current >= endMin) { timeRef.current = fleet.nowMin; setTime(fleet.nowMin); }
          setTime(timeRef.current);
          setPlaying((v) => !v);
        }}>{playing ? "Pause" : "Play"}</button>
        <button type="button" onClick={() => seek(fleet.nowMin)}>Restart</button>
        <label>Speed <select aria-label="Playback speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>{[1, 10, 30, 60, 120].map((n) => <option value={n} key={n}>{n}×</option>)}</select></label>
        <output className="route-playback-clock" aria-label="Simulation playback time">{fmtTime(time)}</output>
        <span className="route-playback-caption">{playing ? "Playing" : time >= endMin && endMin > fleet.nowMin ? "Finished" : "Paused"} · simulation preview</span>
      </div>
      <label className="route-timeline-label">Simulation timeline
        <input type="range" aria-label="Simulation timeline" min={fleet.nowMin} max={endMin > fleet.nowMin ? endMin : fleet.nowMin + 1} step="0.01" disabled={endMin <= fleet.nowMin} value={Math.min(time, endMin)} aria-valuetext={fmtTime(time)} onChange={(e) => seek(Number(e.target.value))} />
      </label>
      <div className="route-timeline-ends"><span>{fmtTime(fleet.nowMin)}</span><span>{fmtTime(endMin)}</span></div>
      {!used.length && <p>No affected drivers in this plan.</p>}
      {!!used.length && !roads.loading && !hasMovingTracks && <p>No drivable work for the selected drivers in this plan.</p>}
    </div>}
  </section>;
}
