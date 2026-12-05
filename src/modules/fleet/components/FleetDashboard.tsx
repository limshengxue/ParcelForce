"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fmtTime } from "@/shared/geo";
import { useCT } from "@/shared/store/ControlTower";
import InfoButton from "@/shared/components/InfoButton";
import { FleetInfo } from "@/modules/routing/components/infoContent";
import { navigationStops } from "@/modules/navigation/planStops";
import { useFleetRoads } from "@/modules/navigation/useFleetRoads";
import RoadPanel from "@/modules/navigation/RoadPanel";
import { googleMapsConfigured } from "../googleMaps";
import { matchesFleetQuery } from "../fleetSearch";
import type { FleetSceneProps, MapHub, MapIncident, MapVehicle } from "../types";
import type { Delivery } from "@/shared/types";
import MapIcon, { type MapIconName } from "./MapIcon";
import FleetLegend from "./FleetLegend";
import DemoTools from "./DemoTools";

const GlobeView = dynamic(() => import("./GlobeView"), { ssr: false });
const LeafletView = dynamic(() => import("./LeafletView"), { ssr: false });
const GoogleFleetView = dynamic(() => import("./GoogleFleetView"), { ssr: false });
const STATUS = { normal: "var(--success)", degraded: "var(--warning)", critical: "var(--danger)", ok: "var(--success)", active: "var(--success)", idle: "var(--text-secondary)", delayed: "var(--warning)", down: "var(--danger)" } as const;
type Panel = "overview" | "hubs" | "vehicles" | "deliveries" | "incidents" | "search" | "details";
type Tower = ReturnType<typeof useCT>;
type ReadyTower = Tower & { base: NonNullable<Tower["base"]>; view: NonNullable<Tower["view"]> };
const capacity = (h: MapHub) => Math.round(h.capacityNow ?? h.capacity);
const percent = (value: number) => Math.round(value * 100);

function Status({ value }: { value: keyof typeof STATUS }) {
  return <span className="fleet-state" style={{ color: STATUS[value] }}><i className="fleet-status-dot" />{value}</span>;
}
function Load({ value, max, color, label }: { value: number; max: number; color: string; label: string }) {
  return <span className="fleet-load-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={Math.max(1, max)} aria-valuenow={Math.min(Math.max(1, max), Math.max(0, value))} aria-valuetext={`${Math.round(value)} of ${max}`}><i style={{ width: `${max > 0 ? Math.min(100, Math.max(0, value / max * 100)) : 0}%`, background: color }} /></span>;
}

export default function FleetDashboard() {
  const tower = useCT();
  if (!tower.base || !tower.view) return <p role={tower.dbWarning ? "alert" : "status"}>{tower.dbWarning ?? "Loading saved fleet…"}</p>;
  return <FleetWorkspace tower={tower as ReadyTower} />;
}

export function FleetWorkspace({ tower }: { tower: ReadyTower }) {
  const { base, view, dbWarning, operationError } = tower;
  const [mode, setMode] = useState<"3d" | "2d">("2d");
  const [provider, setProvider] = useState<"google" | "tomtom">(googleMapsConfigured ? "google" : "tomtom");
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [previousPanel, setPreviousPanel] = useState<Panel>("overview");
  const [query, setQuery] = useState("");
  const [onlyAffected, setOnlyAffected] = useState(true);
  const [layers, setLayers] = useState({ lanes: true, vehicles: true });
  const [layersOpen, setLayersOpen] = useState(false);
  const [fitRevision, setFitRevision] = useState(0);
  const [mapReady, setMapReady] = useState(false);
  const [notice, setNotice] = useState("");
  const actions = useRef<Parameters<FleetSceneProps["onMapReady"]>[0]>(null);
  const search = useRef<HTMLInputElement>(null), heading = useRef<HTMLHeadingElement>(null);
  const layerButton = useRef<HTMLButtonElement>(null), layerMenu = useRef<HTMLDivElement>(null);
  useEffect(() => { if (panel && panel !== "search") heading.current?.focus({ preventScroll: true }); }, [panel, selectedId]);
  const panelBody = useRef<HTMLDivElement>(null);
  const pendingRestore = useRef<{ id: string; scrollTop: number } | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("resume") ?? history.state?.fleetReview;
    if (!id) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem("fleet-review-position") ?? "null");
      if (!saved || saved.id !== id) return;
      pendingRestore.current = { id, scrollTop: saved.scrollTop };
      setSelectedId(id);
      setPanel(saved.panel);
      setPreviousPanel(saved.previousPanel);
      setOnlyAffected(saved.onlyAffected);
      setQuery(saved.query);
      setMode(saved.mode);
      setLayers(saved.layers);
    } catch { /* A discarded browser session starts with the default panel. */ }
  }, []);
  useEffect(() => {
    const saved = pendingRestore.current;
    if (!saved || saved.id !== selectedId || !panelBody.current) return;
    pendingRestore.current = null;
    panelBody.current.scrollTop = saved.scrollTop;
    (document.getElementById("resolve-" + saved.id) ?? heading.current)?.focus({ preventScroll: true });
  }, [panel, selectedId]);
  const resolveHref = (id: string) => "/routes?d=" + encodeURIComponent(id) + "&from=fleet";
  const rememberQueue = (id: string) => {
    try {
      history.replaceState({ ...history.state, fleetReview: id }, "");
      sessionStorage.setItem("fleet-review-position", JSON.stringify({
        id, panel, previousPanel, onlyAffected, query, mode, layers,
        scrollTop: panelBody.current?.scrollTop ?? 0,
      }));
    } catch { /* Navigation still works when storage is unavailable. */ }
  };
  const lastTrigger = useRef<HTMLElement | null>(null);
  const onMapReady = useCallback<FleetSceneProps["onMapReady"]>((next) => { actions.current = next; setMapReady(Boolean(next)); }, []);
  const googleError = useCallback(() => { setProvider("tomtom"); setNotice("Google Maps could not load. Showing the street map instead."); }, []);
  const rememberTrigger = () => { if (document.activeElement instanceof HTMLElement) lastTrigger.current = document.activeElement; };
  const closePanel = (clearSelection = true) => {
    setPanel(null);
    if (clearSelection) setSelectedId(null);
    const target = lastTrigger.current;
    (target?.isConnected && !target.closest(".fleet-map-panel") ? target : search.current)?.focus();
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open], [role="dialog"]')) return;
      if (event.key === "Escape") {
        if (layersOpen) { setLayersOpen(false); layerButton.current?.focus(); }
        else if (panel) closePanel();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [panel, layersOpen]); // eslint-disable-line
  useEffect(() => {
    if (!layersOpen) return;
    layerMenu.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !layerMenu.current?.contains(event.target) && !layerButton.current?.contains(event.target)) setLayersOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [layersOpen]);

  const { del, veh, hub, eff, score } = view;
  const hubs = eff.hubs.map((h) => ({ ...h, status: hub[h.id] })).sort((a, b) => b.load - a.load);
  const vehicles = eff.vehicles.map((v) => ({ ...v, status: veh[v.id] }));
  const incidents = useMemo<MapIncident[]>(() => base.incidents.flatMap((incident) => {
    const location = incident.zone ?? base.vehicles.find((v) => v.id === incident.vehicleId) ?? base.hubs.find((h) => h.id === incident.hubId);
    return location ? [{ ...incident, lat: location.lat, lng: location.lng }] : [];
  }), [base]);
  const dmap = Object.fromEntries(base.deliveries.map((d) => [d.id, d]));
  const usedUnits = (id: string) => (base.plan[id] ?? []).reduce((n, key) => n + (dmap[key]?.units ?? 1), 0);
  const selD = base.deliveries.find((d) => d.id === selectedId), selV = vehicles.find((v) => v.id === selectedId), selH = hubs.find((h) => h.id === selectedId), selI = incidents.find((i) => i.id === selectedId);
  const routeVehicle = selV ?? (selD && !selD.recovery?.excluded ? vehicles.find((v) => (base.plan[v.id] ?? []).includes(selD.id)) : undefined);
  const navigation = routeVehicle ? { vehicle: routeVehicle, stops: navigationStops(routeVehicle, base.plan, base.deliveries, base.routeTasks) } : undefined;
  const select = (id: string | null) => {
    rememberTrigger();
    if (id === null) { setSelectedId(null); if (panel === "details") setPanel(null); return; }
    setPreviousPanel(panel && panel !== "details" ? panel : hubs.some((h) => h.id === id) ? "hubs" : vehicles.some((v) => v.id === id) ? "vehicles" : dmap[id] ? "deliveries" : incidents.some((i) => i.id === id) ? "incidents" : "overview");
    setSelectedId(id); setPanel("details"); setLayersOpen(false);
  };
  const props = {
    hubs, vehicles, incidents, selectedId, navigation, onSelect: select,
    lanes: base.lanes.map((lane) => ({ ...lane, rerouted: !!(eff.hubs.find((h) => h.id === lane.from)?.down || eff.hubs.find((h) => h.id === lane.to)?.down) })),
    parcels: base.deliveries.filter((d) => d.id === selectedId || del[d.id] === "delayed" || del[d.id] === "critical").map((d) => ({ id: d.id, lat: d.lat, lng: d.lng, status: del[d.id] })),
    selectedLocation: selD ?? selV ?? selH ?? selI, showLanes: layers.lanes, showVehicles: layers.vehicles,
  };
  const roads = useFleetRoads(props);
  const scene: FleetSceneProps = { ...props, roads, fitRevision, panelOpen: Boolean(panel), theme, onMapReady };
  const fit = () => setFitRevision((n) => n + 1);
  const openPanel = (next: Panel) => { rememberTrigger(); setPanel(panel === next ? null : next); setLayersOpen(false); };
  const affected = base.deliveries.filter((d) => del[d.id] === "delayed" || del[d.id] === "critical");
  const rank = { critical: 0, delayed: 1, ok: 2 };
  const deliveries = (onlyAffected ? affected : base.deliveries).slice().sort((a, b) => (a.recovery?.excluded ? 3 : rank[del[a.id]]) - (b.recovery?.excluded ? 3 : rank[del[b.id]]) || b.priority - a.priority);
  const foundHubs = hubs.filter((h) => matchesFleetQuery(query, h.id, h.name, h.status));
  const foundVehicles = vehicles.filter((v) => matchesFleetQuery(query, v.id, v.plate, v.driver, v.model, v.status));
  const foundDeliveries = base.deliveries.filter((d) => matchesFleetQuery(query, d.id, d.label, d.vehicleId, del[d.id]));
  const foundIncidents = incidents.filter((i) => matchesFleetQuery(query, i.id, i.label, i.sourceData?.description));
  const resultCount = foundHubs.length + foundVehicles.length + foundDeliveries.length + foundIncidents.length;
  const title = panel === "details" ? selH?.name.replace("SPX ", "") ?? selV?.plate ?? selD?.id ?? selI?.label ?? roads.selectedSeaConnection?.label ?? "Connection" : ({ overview: "Live fleet", hubs: "Hubs & centres", vehicles: "Vehicles", deliveries: "Deliveries", incidents: "Incidents", search: "Search results" } as const)[panel ?? "overview"];
  const chips: { panel: Panel; label: string; icon: MapIconName; count: number }[] = [
    { panel: "hubs", label: "Hubs", icon: "hub", count: hubs.length }, { panel: "vehicles", label: "Vehicles", icon: "vehicle", count: vehicles.length },
    { panel: "deliveries", label: "Deliveries", icon: "parcel", count: base.deliveries.length }, { panel: "incidents", label: "Incidents", icon: "incident", count: base.incidents.length },
  ];
  const hubRow = (h: MapHub) => <button key={h.id} type="button" className={`fleet-result${selectedId === h.id ? " selected" : ""}`} onClick={() => select(h.id)} aria-pressed={selectedId === h.id}>
    <span className="fleet-result-icon"><MapIcon name="hub" /></span><span className="fleet-result-content"><b>{h.name.replace("SPX ", "")}</b><span><Status value={h.status} /> · {h.down ? "Offline" : `${percent(h.load)}% capacity`}</span><small>{Math.round(h.load * capacity(h))} / {capacity(h)} parcels</small><Load value={h.load * capacity(h)} max={capacity(h)} color={STATUS[h.status]} label={`${h.name} load`} /></span><MapIcon name="chevron" />
  </button>;
  const vehicleRow = (v: MapVehicle) => <button key={v.id} type="button" className={`fleet-result${selectedId === v.id ? " selected" : ""}`} onClick={() => select(v.id)} aria-pressed={selectedId === v.id}>
    <span className="fleet-result-icon"><MapIcon name="vehicle" /></span><span className="fleet-result-content"><b>{v.plate}</b><span>{v.driver} · <Status value={v.status} /></span><small>{usedUnits(v.id)} / {v.capacity} parcels · {v.model}</small><Load value={usedUnits(v.id)} max={v.capacity} color={STATUS[v.status]} label={`${v.plate} load`} /></span><MapIcon name="chevron" />
  </button>;
  const deliveryRow = (d: Delivery) => <div key={d.id} className={`fleet-delivery-result${selectedId === d.id ? " selected" : ""}`}><button type="button" className="fleet-result" onClick={() => select(d.id)} aria-pressed={selectedId === d.id}>
    <span className="fleet-result-icon"><MapIcon name="parcel" /></span><span className="fleet-result-content"><b>{d.id}</b><span>{d.label}</span><small>{d.recovery?.excluded ? `Scheduled ${d.recovery.date} · time not confirmed${d.recovery.returnTo ? " · return to hub pending" : ""}` : <><Status value={del[d.id]} /> · {d.vehicleId}<br />Due {fmtTime(d.promiseEnd)}{score.perDelivery[d.id]?.eta == null ? " · no arrival time" : score.perDelivery[d.id].late > 0 ? ` · +${Math.round(score.perDelivery[d.id].late)} min` : ""}</>}</small></span><MapIcon name="chevron" />
  </button>{(del[d.id] === "delayed" || del[d.id] === "critical") && <Link id={"resolve-" + d.id} className="fleet-resolve-link" href={resolveHref(d.id)} onClick={() => rememberQueue(d.id)}>Resolve delivery<MapIcon name="chevron" /></Link>}</div>;
  const incidentRow = (i: MapIncident) => <button key={i.id} type="button" className={`fleet-result${selectedId === i.id ? " selected" : ""}`} onClick={() => select(i.id)} aria-pressed={selectedId === i.id}>
    <span className="fleet-result-icon warning"><MapIcon name="incident" /></span><span className="fleet-result-content"><b>{i.label}</b><span>{i.source === "tomtom" ? "TomTom traffic report" : "Simulated incident"}</span><small>{i.sourceData?.description ?? i.id}</small></span><MapIcon name="chevron" />
  </button>;

  return <>
    <div className="fleet-heading"><h2>Live fleet</h2><DemoTools /></div>
    {operationError && <div className="panel fleet-operation-error" role="alert">{operationError}</div>}
    {dbWarning && <div className="panel" style={{ color: "var(--warning)" }}>Warning: {dbWarning}{" "}
      <button className="chip on" onClick={async () => { const r = await fetch("/api/admin/seed", { method: "POST" }).then((x) => x.json()).catch((e) => ({ error: String(e) })); if (r.persisted) location.reload(); else alert(r.error ?? "Seeding failed. Open /api/db-status for details."); }}>Seed database now</button></div>}
    <section className="fleet-workspace mapbox" aria-label="Live fleet map" data-panel-open={Boolean(panel)} data-map-theme={theme}>
    <div className="fleet-map-surface">{mode === "3d" ? <GlobeView {...props} /> : provider === "google" ? <GoogleFleetView {...scene} onError={googleError} /> : <LeafletView {...scene} />}</div>
    <form className="fleet-search" role="search" onSubmit={(e) => { e.preventDefault(); rememberTrigger(); setPanel("search"); }}>
      <button type="button" className="fleet-icon-button" aria-label="Open fleet overview" aria-expanded={panel === "overview"} aria-controls="fleet-map-panel" onClick={() => openPanel("overview")}><MapIcon name="menu" /></button>
      <label className="demo-sr-only" htmlFor="fleet-map-search">Search hubs, vehicles, deliveries and incidents</label>
      <input id="fleet-map-search" ref={search} value={query} placeholder="Search your fleet" autoComplete="off" aria-controls={panel === "search" ? "fleet-map-panel" : undefined} onChange={(e) => { setQuery(e.target.value); setLayersOpen(false); setPanel(e.target.value.trim() ? "search" : null); }} onClick={() => { setLayersOpen(false); if (query.trim()) setPanel("search"); }} />
      {query ? <button type="button" className="fleet-icon-button" aria-label="Clear search" onClick={() => { setQuery(""); if (panel === "search") setPanel(null); search.current?.focus(); }}><MapIcon name="close" /></button> : <button type="submit" className="fleet-icon-button" aria-label="Search fleet"><MapIcon name="search" /></button>}
    </form>
    <div className="fleet-category-chips" role="group" aria-label="Explore fleet">{chips.map((chip) => <button type="button" key={chip.panel} aria-expanded={panel === chip.panel} aria-controls="fleet-map-panel" className={panel === chip.panel ? "active" : ""} onClick={() => openPanel(chip.panel)}><MapIcon name={chip.icon} />{chip.label}<span>{chip.count}</span></button>)}</div>

    {panel && <aside id="fleet-map-panel" className="fleet-map-panel" aria-labelledby="fleet-panel-title">
      <div className="fleet-panel-header">{panel === "details" && <button type="button" className="fleet-icon-button" aria-label="Back to results" onClick={() => setPanel(previousPanel)}><MapIcon name="back" /></button>}<div><h2 id="fleet-panel-title" ref={heading} tabIndex={-1}>{title}</h2><p role={panel === "search" ? "status" : undefined}>{panel === "search" ? query.trim() ? `${resultCount} matching results` : "Search by place, plate, driver or delivery ID" : panel === "details" ? selH ? "Hub & distribution centre" : selV ? `${selV.model} · ${selV.id}` : selD ? "Delivery details" : selI ? "Disruption details" : "Road & sea connection" : "Parcel-Force · Malaysia"}</p></div><button type="button" className="fleet-icon-button" aria-label="Close panel" onClick={() => closePanel()}><MapIcon name="close" /></button></div>
      <div ref={panelBody} className="fleet-panel-body" key={panel === "details" ? selectedId ?? panel : panel}>
        {panel === "overview" && <>
          <div className="fleet-overview-title"><span className="fleet-live-dot" />Live fleet overview<InfoButton title="Reading the live fleet view"><FleetInfo /></InfoButton></div>
          <div className="fleet-overview-stats"><button type="button" onClick={() => setPanel("vehicles")}><b>{vehicles.filter((v) => v.status === "active").length}</b><span>Active vehicles</span></button><button type="button" onClick={() => setPanel("vehicles")}><b>{vehicles.filter((v) => v.status === "down" || v.status === "idle").length}</b><span>Down / idle</span></button><button type="button" onClick={() => { setOnlyAffected(true); setPanel("deliveries"); }}><b>{affected.filter((d) => del[d.id] === "delayed").length}</b><span>Delayed deliveries</span></button><button type="button" onClick={() => { setOnlyAffected(true); setPanel("deliveries"); }}><b>{affected.filter((d) => del[d.id] === "critical").length}</b><span>Critical deliveries</span></button></div>
          <p className="fleet-cost">Estimated disruption cost <b>RM {score.total.toFixed(0)}</b></p><div className="fleet-overview-links">{chips.map((chip) => <button type="button" key={chip.panel} onClick={() => setPanel(chip.panel)}><MapIcon name={chip.icon} /><span>{chip.label}</span><b>{chip.count}</b><MapIcon name="chevron" /></button>)}</div><p className="fleet-panel-hint">Choose an asset to see its location and details. Vehicle directions open here.</p><DemoTools /><RoadPanel embedded roads={roads} navigation={undefined} onFit={fit} />
        </>}
        {panel === "hubs" && <><p className="fleet-list-caption">{hubs.length} locations · highest load first</p>{hubs.map(hubRow)}</>}
        {panel === "vehicles" && <><p className="fleet-list-caption">{vehicles.length} vehicles · choose one for directions</p>{vehicles.map(vehicleRow)}</>}
        {panel === "deliveries" && <><div className="fleet-filter-pills" role="group" aria-label="Delivery filters"><button type="button" aria-pressed={onlyAffected} onClick={() => setOnlyAffected(true)}>Affected ({affected.length})</button><button type="button" aria-pressed={!onlyAffected} onClick={() => setOnlyAffected(false)}>All ({base.deliveries.length})</button></div>{!deliveries.length && <p className="fleet-empty">No deliveries at risk. Your fleet is on track.</p>}{deliveries.map(deliveryRow)}</>}
        {panel === "incidents" && <><div className="fleet-panel-section"><DemoTools /></div>{!incidents.length && <p className="fleet-empty">No active incidents. Scan traffic reports or use Demo Tools in the sidebar to simulate an incident.</p>}{incidents.map(incidentRow)}</>}
        {panel === "search" && <>{!query.trim() ? <p className="fleet-empty">Find a hub, a vehicle plate, a driver or a delivery.</p> : resultCount === 0 ? <p className="fleet-empty">No matches for “{query}”. Try a name, plate or ID.</p> : <>{foundHubs.length > 0 && <><h3 className="fleet-result-group">Hubs ({foundHubs.length})</h3>{foundHubs.map(hubRow)}</>}{foundVehicles.length > 0 && <><h3 className="fleet-result-group">Vehicles ({foundVehicles.length})</h3>{foundVehicles.map(vehicleRow)}</>}{foundDeliveries.length > 0 && <><h3 className="fleet-result-group">Deliveries ({foundDeliveries.length})</h3>{foundDeliveries.map(deliveryRow)}</>}{foundIncidents.length > 0 && <><h3 className="fleet-result-group">Incidents ({foundIncidents.length})</h3>{foundIncidents.map(incidentRow)}</>}</>}</>}
        {panel === "details" && <>
          <div className="fleet-place-summary"><span className="fleet-place-icon"><MapIcon name={selH ? "hub" : selV ? "vehicle" : selD ? "parcel" : selI ? "incident" : "route"} /></span><div>{selH ? <Status value={selH.status} /> : selV ? <Status value={selV.status} /> : selD ? selD.recovery?.excluded ? <span>Future dispatch</span> : <Status value={del[selD.id]} /> : selI ? <span>Active incident</span> : <span>Intermodal freight</span>}<p>{selD?.label ?? (selV ? `${selV.driver} · ${selV.model}` : selH ? selH.id : selI?.source === "tomtom" ? "TomTom traffic report" : selI ? "Manual simulation" : roads.selectedSeaConnection?.label)}</p></div></div>
          <div className="fleet-place-actions"><button type="button" onClick={fit}><MapIcon name="fit" />Fit on map</button>{selD && (del[selD.id] === "delayed" || del[selD.id] === "critical") && <Link id={"resolve-" + selD.id} href={resolveHref(selD.id)} onClick={() => rememberQueue(selD.id)}><MapIcon name="route" />Resolve delivery</Link>}</div>
          {selH && <div className="fleet-place-facts"><dl><div><dt>Capacity</dt><dd>{capacity(selH)} parcels</dd></div><div><dt>Current load</dt><dd>{percent(selH.load)}% · {Math.round(selH.load * capacity(selH))} parcels</dd></div><div><dt>Operations</dt><dd>{selH.down ? "Offline" : "Operational"}</dd></div></dl><Load value={selH.load * capacity(selH)} max={capacity(selH)} color={STATUS[selH.status]} label="Hub capacity" /></div>}
          {selV && <div className="fleet-place-facts"><dl><div><dt>Driver</dt><dd>{selV.driver}</dd></div><div><dt>Vehicle</dt><dd>{selV.model}</dd></div><div><dt>Load</dt><dd>{usedUnits(selV.id)} / {selV.capacity} parcels</dd></div>{selV.speedFactor > 1 && <div><dt>Driving profile</dt><dd>Fast driver</dd></div>}</dl><Load value={usedUnits(selV.id)} max={selV.capacity} color={STATUS[selV.status]} label="Vehicle capacity" /></div>}
          {selD && <div className="fleet-place-facts"><dl><div><dt>Assigned vehicle</dt><dd>{selD.vehicleId ?? "Unassigned"}</dd></div><div><dt>Priority</dt><dd>{selD.priority}</dd></div><div><dt>Due</dt><dd>{fmtTime(selD.promiseEnd)}</dd></div><div><dt>Delivery</dt><dd>{selD.recovery?.excluded ? `Scheduled ${selD.recovery.date} · time not yet confirmed${selD.recovery.returnTo ? " · return to hub pending" : ""}` : score.perDelivery[selD.id]?.eta == null ? "No arrival time" : `ETA ${fmtTime(score.perDelivery[selD.id].eta!)}`}</dd></div></dl></div>}
          {selI && <div className="fleet-place-facts"><p>{selI.sourceData?.description ?? selI.label}</p>{selI.sourceData && <p>{[selI.sourceData.from, selI.sourceData.to, ...selI.sourceData.roadNumbers].filter(Boolean).join(" · ")}<br />Reported delay {(selI.sourceData.delaySeconds / 60).toLocaleString(undefined, { maximumFractionDigits: 2 })} min</p>}{selI.zone && <p>Estimated affected area: {selI.zone.radiusKm.toLocaleString(undefined, { maximumFractionDigits: 2 })} km radius. This estimate uses the endpoints. The road match is not confirmed.</p>}</div>}
          {(navigation || roads.selectedSeaConnection) && <RoadPanel embedded roads={roads} navigation={navigation} onFit={fit} />}
        </>}
      </div><button type="button" className="fleet-panel-collapse" aria-label="Hide side panel" onClick={() => closePanel(false)}><MapIcon name="back" /></button>
    </aside>}

    <button ref={layerButton} type="button" className={`fleet-layers-button${layersOpen ? " active" : ""}`} aria-label="Layers" aria-expanded={layersOpen} aria-controls="fleet-layer-menu" onClick={() => { setLayersOpen((open) => !open); setPanel(null); }}><span className="fleet-layers-thumbnail" aria-hidden="true"><svg viewBox="0 0 64 44"><path fill="#E9E6DD" d="M0 0h64v44H0z" /><path fill="#B9DDB0" d="M0 0h26L8 44H0zM43 0h21v23z" /><path fill="#AAD3E8" d="m38 0 8 0-14 44h-8z" /><path fill="none" stroke="#FFF" strokeWidth="5" d="m-5 8 74 25M20-5l-4 54" /><path fill="none" stroke="#E9BD60" strokeWidth="3" d="m-5 8 74 25" /></svg></span><span><MapIcon name="layers" />Layers</span></button>
    {layersOpen && <div ref={layerMenu} id="fleet-layer-menu" className="fleet-layer-menu" role="region" aria-label="Map layers and display">
      <header><h3>Map details</h3><button type="button" className="fleet-icon-button" aria-label="Close layers" onClick={() => { setLayersOpen(false); layerButton.current?.focus(); }}><MapIcon name="close" /></button></header>
      <fieldset><legend>Map source</legend><div className="fleet-filter-pills"><button type="button" disabled={!googleMapsConfigured} aria-pressed={provider === "google"} onClick={() => { setProvider("google"); setNotice(""); }}>Google Maps</button><button type="button" aria-pressed={provider === "tomtom"} onClick={() => setProvider("tomtom")}>Street map</button></div>{!googleMapsConfigured && <p className="fleet-panel-hint">Google Maps is available after setup.</p>}</fieldset>
      <fieldset><legend>Appearance</legend><div className="fleet-filter-pills">{(["light", "dark"] as const).map((value) => <button type="button" key={value} aria-pressed={theme === value} onClick={() => setTheme(value)}>{value === "light" ? "Light" : "Dark"}</button>)}</div></fieldset>
      <fieldset><legend>View</legend><div className="fleet-filter-pills">{(["2d", "3d"] as const).map((value) => <button type="button" key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>{value === "2d" ? "2D map" : "3D globe"}</button>)}</div></fieldset>
      <fieldset><legend>Show on map</legend><label className="fleet-layer-switch"><MapIcon name="route" />Hub connections<input type="checkbox" checked={layers.lanes} onChange={(e) => setLayers((value) => ({ ...value, lanes: e.target.checked }))} /></label><label className="fleet-layer-switch"><MapIcon name="vehicle" />Vehicles<input type="checkbox" checked={layers.vehicles} onChange={(e) => setLayers((value) => ({ ...value, vehicles: e.target.checked }))} /></label></fieldset><FleetLegend />
    </div>}
    {mode === "2d" && <div className="fleet-camera-buttons" role="group" aria-label="Map camera"><button type="button" className="fleet-recenter" onClick={fit} aria-label={selectedId ? "Fit selection on map" : "Fit entire fleet"} title={selectedId ? "Fit selection on map" : "Fit entire fleet"}><MapIcon name="fit" /></button><div><button type="button" disabled={!mapReady} onClick={() => actions.current?.zoomIn()} aria-label="Zoom in">+</button><button type="button" disabled={!mapReady} onClick={() => actions.current?.zoomOut()} aria-label="Zoom out">−</button></div></div>}
    <button type="button" className="fleet-map-summary" onClick={() => openPanel("overview")}><span className="fleet-live-dot" /><b>Live fleet</b><span>{vehicles.filter((v) => v.status === "active").length} active</span><span className={affected.length ? "at-risk" : ""}>{affected.length} at risk</span><MapIcon name="chevron" /></button>
    {notice && <div className="fleet-map-alert" role="status"><span>{notice}</span><button type="button" className="fleet-icon-button" aria-label="Dismiss map notice" onClick={() => setNotice("")}><MapIcon name="close" /></button></div>}
    </section>
  </>;
}
