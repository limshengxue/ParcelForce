"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Hub, Vehicle } from "@/shared/types";
import { searchDrivers } from "../driverSelection";

export default function DriverPicker({ hubs, vehicles, selected, onSelect, disabled }: {
  hubs: Hub[]; vehicles: Vehicle[]; selected: string; onSelect: (id: string) => void; disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hubId, setHubId] = useState("");
  const [driver, setDriver] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const restoreSelectionFocus = useRef(false);
  const panelId = useId();
  const current = vehicles.find(vehicle => vehicle.id === selected);
  const hubName = (id: string) => hubs.find(hub => hub.id === id)?.name ?? `Unknown hub · ${id || "Not recorded"}`;
  const hubIds = [...new Set(vehicles.map(vehicle => vehicle.hubId))].sort((a, b) => hubName(a).localeCompare(hubName(b)));
  const hubVehicles = vehicles.filter(vehicle => vehicle.hubId === hubId);
  const drivers = [...new Set(hubVehicles.map(vehicle => vehicle.driver))].sort((a, b) => a.localeCompare(b));
  const driverVehicles = hubVehicles.filter(vehicle => vehicle.driver === driver);
  const matches = searchDrivers(vehicles, hubs, query);

  useEffect(() => {
    if (!disabled && restoreSelectionFocus.current) {
      trigger.current?.focus();
      restoreSelectionFocus.current = false;
    }
  }, [disabled]);

  useEffect(() => {
    if (!open) return;
    search.current?.focus();
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  const close = () => { setOpen(false); trigger.current?.focus(); };
  const choose = (vehicle: Vehicle) => { restoreSelectionFocus.current = vehicle.id !== selected; onSelect(vehicle.id); close(); };
  return <div ref={root} className="driver-picker" onKeyDown={event => {
    if (event.key === "Escape" && open) { event.preventDefault(); event.stopPropagation(); close(); }
  }} onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false); }}>
    <label id={`${panelId}-label`}>Driver / vehicle identity</label>
    <button ref={trigger} type="button" className="driver-picker-trigger" aria-labelledby={`${panelId}-label ${panelId}-value`}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? panelId : undefined} disabled={disabled || !vehicles.length}
      onClick={() => {
        if (open) { setOpen(false); return; }
        setHubId(current?.hubId ?? ""); setDriver(current?.driver ?? null); setQuery(""); setOpen(true);
      }}>
      <span id={`${panelId}-value`}>{current ? <><strong>{current.driver || "Driver not recorded"}</strong><span>{hubName(current.hubId)} · {current.plate} · {current.id}</span></> : selected || "Select a driver and vehicle"}</span>
      <span aria-hidden="true">⌄</span>
    </button>
    {open && <div id={panelId} className="driver-picker-panel" role="dialog" aria-label="Select a driver and vehicle">
      <div className="driver-picker-search">
        <input ref={search} type="search" aria-label="Search drivers and vehicles" placeholder="Search name, plate, vehicle ID or hub" value={query} onChange={event => setQuery(event.target.value)} />
        <button type="button" onClick={close} aria-label="Close driver selection">Close</button>
      </div>
      {query.trim() ? <>
        <p role="status">{matches.length} matching vehicle{matches.length === 1 ? "" : "s"}</p>
        <div className="driver-search-results">
          {matches.map(vehicle => <button type="button" key={vehicle.id} aria-pressed={selected === vehicle.id} onClick={() => choose(vehicle)}>
            <strong>{vehicle.driver || "Driver not recorded"}</strong><span>{vehicle.plate} · {vehicle.id}</span><small>{hubName(vehicle.hubId)}</small>
          </button>)}
          {!matches.length && <p>No matches. Try a name, plate, vehicle ID or hub.</p>}
        </div>
      </> : <div className="driver-picker-levels">
        <section aria-label="Choose hub"><h4>1. Hub</h4><div className="driver-picker-options">
          {hubIds.map(id => <button type="button" key={id} aria-pressed={hubId === id} onClick={() => { setHubId(id); setDriver(null); }}>
            {hubName(id)}<small>Vehicles: {vehicles.filter(vehicle => vehicle.hubId === id).length}</small>
          </button>)}
        </div></section>
        <section aria-label="Choose driver"><h4>2. Driver</h4><div className="driver-picker-options">
          {drivers.map(name => <button type="button" key={name} aria-pressed={driver === name} onClick={() => setDriver(name)}>{name || "Driver not recorded"}</button>)}
          {!drivers.length && <p>Select a hub.</p>}
        </div></section>
        <section aria-label="Choose vehicle"><h4>3. Vehicle</h4><div className="driver-picker-options">
          {driver !== null && driverVehicles.map(vehicle => <button type="button" key={vehicle.id} aria-pressed={selected === vehicle.id} onClick={() => choose(vehicle)}>
            {vehicle.plate}<small>{vehicle.id}</small>{selected === vehicle.id && <small>Current selection</small>}
          </button>)}
          {driver === null && <p>Select a driver.</p>}
          {driver !== null && !driverVehicles.length && <p>No vehicles for this selection. Select another driver.</p>}
        </div></section>
      </div>}
      <p className="driver-picker-hint">Select a vehicle to open its route and messages.</p>
    </div>}
  </div>;
}
