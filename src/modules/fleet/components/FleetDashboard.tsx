"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useMemo, useState } from "react";
import { fmtTime } from "@/shared/geo";
import { INCIDENT_CATEGORIES } from "@/config/simulation";
import { useCT } from "@/shared/store/ControlTower";
import InfoButton from "@/shared/components/InfoButton";
import { FleetInfo } from "@/modules/routing/components/infoContent";
import DemoTools from "./DemoTools";
import type { MapIncident } from "../types";
import { navigationStops } from "@/modules/navigation/planStops";

const GlobeView = dynamic(() => import("./GlobeView"), { ssr: false });
const LeafletView = dynamic(() => import("./LeafletView"), { ssr: false });

const STATUS_TOKEN = {
  normal: "var(--success)", degraded: "var(--warning)", critical: "var(--danger)",
  ok: "var(--success)", active: "var(--success)", idle: "var(--text-muted)",
  delayed: "var(--warning)", down: "var(--danger)",
} as const;

export default function FleetDashboard() {
  const { base, view, inject, injectRandom, clear, dbWarning, operationError } = useCT();
  // View state lives here so the 3D/2D toggle keeps selection, layers and filters.
  const [mode, setMode] = useState<"3d" | "2d">("2d");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [onlyAffected, setOnlyAffected] = useState(true);
  const [layers, setLayers] = useState({ lanes: true, vehicles: true });
  const [assetTab, setAssetTab] = useState<"hubs" | "vehicles">("hubs");
  const incidents = useMemo<MapIncident[]>(() => base ? base.incidents.flatMap((incident) => {
    const location = incident.zone ?? base.vehicles.find((vehicle) => vehicle.id === incident.vehicleId) ?? base.hubs.find((h) => h.id === incident.hubId);
    return location ? [{ ...incident, lat: location.lat, lng: location.lng }] : [];
  }) : [], [base]);
  if (!base || !view) return <p role={dbWarning ? "alert" : "status"}>{dbWarning ?? "Loading saved fleet…"}</p>;

  const { del, veh, hub, eff, score } = view;
  const hubs = eff.hubs.map((h) => ({ ...h, status: hub[h.id] })); // effective hubs: load reflects incidents (e.g. flood cuts capacity)
  const dmap = Object.fromEntries(base.deliveries.map((d) => [d.id, d])), usedUnits = (vid: string) => (base.plan[vid] ?? []).reduce((a, id) => a + (dmap[id]?.units ?? 1), 0);
  const pct = (x: number) => Math.round(x * 100), cap = (h: { capacity: number; capacityNow?: number }) => Math.round(h.capacityNow ?? h.capacity);
  const lanes = base.lanes.map((l) => ({ ...l, rerouted: !!(eff.hubs.find((h) => h.id === l.from)?.down || eff.hubs.find((h) => h.id === l.to)?.down) }));
  const vehicles = eff.vehicles.map((v) => ({ ...v, status: veh[v.id] }));
  const parcels = base.deliveries.filter((d) => del[d.id] === "delayed" || del[d.id] === "critical").map((d) => ({ id: d.id, lat: d.lat, lng: d.lng, status: del[d.id] as "delayed" | "critical" }));
  const rank = { critical: 0, delayed: 1, ok: 2 };
  const rows = base.deliveries.filter((d) => !onlyAffected || del[d.id] === "delayed" || del[d.id] === "critical").sort((a, b) => (a.recovery?.excluded ? 3 : rank[del[a.id]]) - (b.recovery?.excluded ? 3 : rank[del[b.id]]) || b.priority - a.priority);
  const nV = (s: string) => vehicles.filter((v) => v.status === s).length, nD = (s: string) => Object.values(del).filter((x) => x === s).length;
  const selD = base.deliveries.find((d) => d.id === selectedId), selV = vehicles.find((v) => v.id === selectedId), selH = hubs.find((h) => h.id === selectedId), selI = incidents.find((incident) => incident.id === selectedId);
  const routeVehicle = selV ?? (selD && !selD.recovery?.excluded ? vehicles.find((v) => (base.plan[v.id] ?? []).includes(selD.id)) : undefined);
  const navigation = routeVehicle ? { vehicle: routeVehicle, stops: navigationStops(routeVehicle, base.plan, base.deliveries, base.routeTasks) } : undefined;
  const props = { hubs, lanes, vehicles, parcels, incidents, selectedId, selectedLocation: selD ?? selV ?? selH ?? selI, onSelect: setSelectedId, showLanes: layers.lanes, showVehicles: layers.vehicles, navigation };

  return (<>
    <div className="fleet-heading"><h2>Live fleet</h2><DemoTools /></div>
    {operationError && <div className="panel fleet-operation-error" role="alert">{operationError}</div>}
    {dbWarning && <div className="panel" style={{ color: "var(--warning)" }}>Warning: {dbWarning}{" "}
      <button className="chip on" onClick={async () => { const r = await fetch("/api/admin/seed", { method: "POST" }).then((x) => x.json()).catch((e) => ({ error: String(e) })); if (r.persisted) location.reload(); else alert(r.error ?? "Seeding failed. Open /api/db-status for details."); }}>Seed database now</button></div>}
    <div className="panel"><div className="chips" style={{ alignItems: "center" }}>
      <b style={{ marginRight: 6 }}>Simulate incident</b>
      {INCIDENT_CATEGORIES.map((p) => <button key={p.id} title="Click again to roll a different one" className={`chip ${base.incidents.some((i) => i.id === p.id) ? "on" : ""}`} onClick={() => inject(p.id)}>{p.label}</button>)}
      <button className="chip" onClick={injectRandom}>Random incident</button>
      {base.incidents.length > 0 && <button className="chip" onClick={clear}>Clear all</button>}
    </div>
    {base.incidents.length > 0 && <div className="fleet-incident-banner">{base.incidents.map((incident) => <button key={incident.id} className={`fleet-incident-link ${selectedId === incident.id ? "sel" : ""}`} onClick={() => setSelectedId(incident.id)} aria-pressed={selectedId === incident.id}>
      <span aria-hidden="true">!</span><span>{incident.label}<small>{incident.source === "tomtom" ? `TomTom · ${incident.sourceData?.description || incident.label} · reported ${((incident.sourceData?.delaySeconds ?? (incident.zone?.delayMin ?? 0) * 60) / 60).toLocaleString(undefined, { maximumFractionDigits: 2 })} min delay` : `Manual simulation${incident.templateId ? ` · ${incident.templateId}` : ""}`}</small></span>
    </button>)}</div>}</div>
    <div className="kpis">
      <div className="kpi"><b><i aria-hidden="true" className="dot" style={{ background: STATUS_TOKEN.active }} />{nV("active")}</b><span>Active vehicles</span></div>
      <div className="kpi"><b><i aria-hidden="true" className="dot" style={{ background: STATUS_TOKEN.down }} />{nV("down") + nV("idle")}</b><span>Down / idle vehicles</span></div>
      <div className="kpi"><b><i aria-hidden="true" className="dot" style={{ background: STATUS_TOKEN.delayed }} />{nD("delayed")}</b><span>Delayed deliveries</span></div>
      <div className="kpi"><b><i aria-hidden="true" className="dot" style={{ background: STATUS_TOKEN.critical }} />{nD("critical")}</b><span>Critical deliveries · J RM {score.total.toFixed(0)}</span></div>
    </div>
    <div className="stage">
      <div className="mapbox">
        <div className="toggle">{(["3d", "2d"] as const).map((m) => <button key={m} className={`chip ${mode === m ? "on" : ""}`} onClick={() => setMode(m)}>{m.toUpperCase()}</button>)}</div>
        {mode === "3d" ? <GlobeView {...props} /> : <LeafletView {...props} />}
        <div className="map-overlays">
        {(selD || selV || selH || selI) && <div className="card">
          {selD && <><b>{selD.id}</b><div>{selD.label} · priority {selD.priority}</div><div>{selD.recovery?.excluded ? `Scheduled for ${selD.recovery.date} · delivery time not yet confirmed${selD.recovery.returnTo ? " · return to hub pending" : ""}` : `${del[selD.id]} · Driver ${selD.vehicleId} · promise ${fmtTime(selD.promiseEnd)}`}</div></>}
          {selV && <><b>{selV.plate}</b><div>{selV.model} · {selV.driver}</div><div>{selV.status}{selV.speedFactor > 1 ? " · fast driver" : ""}</div><div>Load {usedUnits(selV.id)}/{selV.capacity} parcels</div><div className="bar"><i style={{ width: `${Math.min(100, (usedUnits(selV.id) / selV.capacity) * 100)}%`, background: usedUnits(selV.id) >= selV.capacity ? STATUS_TOKEN.critical : STATUS_TOKEN.active }} /></div></>}
          {selH && <><b>{selH.name}</b><div>{selH.down ? "Offline" : `Load ${pct(selH.load)}% (${Math.round(selH.load * cap(selH))}/${cap(selH)} parcels)`} · {selH.status}</div><div className="bar"><i style={{ width: `${Math.min(100, selH.load * 100)}%`, background: STATUS_TOKEN[selH.status] }} /></div></>}
          {selI && <><b>{selI.label}</b><div>{selI.source === "tomtom" ? "TomTom road report" : "Manual simulation"}{selI.sourceId ? ` · ${selI.sourceId}` : ""}</div>
            {selI.sourceData && <><div>{selI.sourceData.description}</div><div>{[selI.sourceData.from, selI.sourceData.to, ...selI.sourceData.roadNumbers].filter(Boolean).join(" · ")}</div><div>Reported delay {(selI.sourceData.delaySeconds / 60).toLocaleString(undefined, { maximumFractionDigits: 2 })} min</div></>}
            {selI.zone && <div>Estimated influence radius {selI.zone.radiusKm.toLocaleString(undefined, { maximumFractionDigits: 2 })} km · endpoint approximation, not a verified road match</div>}
          </>}
        </div>}
          <details className="map-legend">
            <summary>Map legend</summary>
            <ul className="map-legend-markers">
              <li><i aria-hidden="true" className="map-key hub" style={{ background: STATUS_TOKEN.normal }} />Hub / centre</li>
              <li><i aria-hidden="true" className="map-key vehicle" style={{ background: STATUS_TOKEN.active }} />Vehicle</li>
              <li><i aria-hidden="true" className="map-key parcel" style={{ background: STATUS_TOKEN.delayed }} />Affected delivery</li>
              <li><i aria-hidden="true" className="map-key incident" />Incident</li>
            </ul>
            <ul className="map-legend-status">
              <li><i aria-hidden="true" className="map-key status" style={{ background: STATUS_TOKEN.normal }} />Normal / active</li>
              <li><i aria-hidden="true" className="map-key status" style={{ background: STATUS_TOKEN.degraded }} />Warning / delayed</li>
              <li><i aria-hidden="true" className="map-key status" style={{ background: STATUS_TOKEN.critical }} />Critical / down</li>
              <li><i aria-hidden="true" className="map-key status" style={{ background: STATUS_TOKEN.idle }} />Idle vehicle</li>
            </ul>
            <ul className="map-legend-links">
              <li><i aria-hidden="true" className="map-key link" />Hub road connection</li>
              <li><i aria-hidden="true" className="map-key link sea" />Sea transfer</li>
              <li><i aria-hidden="true" className="map-key port" />Freight port</li>
              <li><i aria-hidden="true" className="map-key link rerouted" />Disrupted hub connection</li>
              <li><i aria-hidden="true" className="map-key link navigation" />Selected vehicle route</li>
              <li><i aria-hidden="true" className="map-key influence" />Estimated influence</li>
            </ul>
          </details>
        </div>
      </div>
      <aside className="side">
        <section className="fleet-section" aria-label="Map layers">
        <div className="chips">
          <button className={`chip ${layers.lanes ? "on" : ""}`} aria-pressed={layers.lanes} onClick={() => setLayers((l) => ({ ...l, lanes: !l.lanes }))}>Lanes</button>
          <button className={`chip ${layers.vehicles ? "on" : ""}`} aria-pressed={layers.vehicles} onClick={() => setLayers((l) => ({ ...l, vehicles: !l.vehicles }))}>Vehicles</button>
        </div>
        </section>
        <section className="fleet-section" aria-label="Fleet lists">
          <div className="chips" role="tablist" aria-label="Fleet lists">
            {(["hubs", "vehicles"] as const).map((tab) => (
              <button key={tab} id={`fleet-${tab}-tab`} role="tab" aria-selected={assetTab === tab} aria-controls={`fleet-${tab}-panel`} tabIndex={assetTab === tab ? 0 : -1}
                className={`chip ${assetTab === tab ? "on" : ""}`} onClick={() => setAssetTab(tab)}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
                  e.preventDefault();
                  const next = e.key === "Home" ? "hubs" : e.key === "End" ? "vehicles" : assetTab === "hubs" ? "vehicles" : "hubs";
                  setAssetTab(next);
                  e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`#fleet-${next}-tab`)?.focus();
                }}>{tab === "hubs" ? "Hub list" : "Vehicle list"}</button>
            ))}
          </div>
          <div className="fleet-asset-list" id={`fleet-${assetTab}-panel`} role="tabpanel" aria-labelledby={`fleet-${assetTab}-tab`} tabIndex={0}>
            {assetTab === "hubs" ? [...hubs].sort((a, b) => b.load - a.load).map((h) => (
              <button key={h.id} className={`fleet-asset ${selectedId === h.id ? "sel" : ""}`} aria-pressed={selectedId === h.id} onClick={() => setSelectedId(h.id)}>
                <span className="fleet-asset-heading"><span>{h.name.replace("SPX ", "")}</span><span className="fleet-asset-meta">{h.down ? "offline" : `${pct(h.load)}% of ${cap(h)}`} · {h.status}</span></span>
                <span className="bar"><i style={{ width: `${Math.min(100, h.load * 100)}%`, background: STATUS_TOKEN[h.status] }} /></span>
              </button>
            )) : vehicles.map((v) => {
              const used = usedUnits(v.id);
              return (<button key={v.id} className={`fleet-asset ${selectedId === v.id ? "sel" : ""}`} aria-pressed={selectedId === v.id} onClick={() => setSelectedId(v.id)}>
                <span><i aria-hidden="true" className="dot" style={{ background: STATUS_TOKEN[v.status] }} /><b>{v.plate}</b></span>
                <span className="fleet-asset-meta">{v.driver} · {v.status}</span>
                <span className="fleet-asset-meta">Load {used}/{v.capacity} parcels</span>
                <span className="bar"><i style={{ width: `${Math.min(100, used / v.capacity * 100)}%`, background: used >= v.capacity ? STATUS_TOKEN.critical : STATUS_TOKEN[v.status] }} /></span>
              </button>);
            })}
          </div>
        </section>
        <section className="fleet-section" aria-label="Deliveries">
        <b>Deliveries<InfoButton title="Reading the live fleet view"><FleetInfo /></InfoButton></b>
        <div className="chips" role="group" aria-label="Delivery filters">
          <button className={`chip ${onlyAffected ? "on" : ""}`} aria-pressed={onlyAffected} onClick={() => setOnlyAffected(true)}>Affected</button>
          <button className={`chip ${!onlyAffected ? "on" : ""}`} aria-pressed={!onlyAffected} onClick={() => setOnlyAffected(false)}>All ({base.deliveries.length})</button>
        </div>
        <div className="fleet-delivery-list" tabIndex={0} role="region" aria-label="Delivery list">
        {rows.length === 0 && <small style={{ color: "var(--text-muted)" }}>Nothing at risk. Simulate an incident above.</small>}
        {rows.map((d) => {
          const p = score.perDelivery[d.id];
          return (<div key={d.id} className={`row ${d.id === selectedId ? "sel" : ""}`} onClick={() => setSelectedId(d.id)}>
            <i aria-hidden="true" className="dot" style={{ background: d.recovery?.excluded ? STATUS_TOKEN.idle : STATUS_TOKEN[del[d.id]] }} />
            <div style={{ flex: 1 }}><b>{d.id}</b><small>{d.recovery?.excluded ? `Scheduled for ${d.recovery.date} · time not confirmed${d.recovery.returnTo ? " · return to hub pending" : ""}` : `${del[d.id]} · ${d.vehicleId} · promise ${fmtTime(d.promiseEnd)}${p?.eta == null ? " · stranded" : p.late > 0 ? ` · +${Math.round(p.late)}m` : ""}`}</small></div>
            {(del[d.id] === "delayed" || del[d.id] === "critical") && <Link className="chip on" href={`/routes?d=${d.id}`} onClick={(e) => e.stopPropagation()}>Resolve</Link>}
          </div>);
        })}
        </div>
        </section>
      </aside>
    </div>
  </>);
}
