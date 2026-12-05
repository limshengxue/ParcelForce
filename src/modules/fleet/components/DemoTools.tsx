"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { candidateImpacts, previewImpact } from "@/modules/incidents/impact";
import { planRefresh } from "@/modules/incidents/refresh";
import { fmtTime } from "@/shared/geo";
import { useCT } from "@/shared/store/ControlTower";
import { fleetVersion, type DemoRequest, type DemoResponse, type IncidentImpact, type TomTomScan } from "@/shared/tomtom";
import type { FleetState, Incident } from "@/shared/types";

const minutes = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });

async function request(body?: DemoRequest, signal?: AbortSignal): Promise<DemoResponse> {
  const response = await fetch("/api/demo-tools", body ? {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal, cache: "no-store",
  } : { signal, cache: "no-store" });
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.error) throw new Error(data?.error || `Request failed (${response.status}). Please retry.`);
  if (!data?.fleet) throw new Error("The server did not return a fleet snapshot. Please retry.");
  if (body && body.action !== "scan" && data.persisted !== true) throw new Error("The change was not confirmed saved. Reload the saved fleet before retrying; no local change has been applied.");
  return data;
}

function SourceDetails({ incident }: { incident: Incident }) {
  const source = incident.sourceData;
  const roadLocation = source && [source.from, source.to && source.to !== source.from ? source.to : "", source.roadNumbers.join(", ")].filter(Boolean).join(" · ");
  return <>
    <p>{incident.sourceData?.description || incident.label}</p>
    <p className="demo-muted">{roadLocation || "Road location not supplied"}</p>
    <p className="demo-meta">TomTom · category {incident.sourceData?.category ?? "not supplied"} · source {incident.sourceId ?? incident.sourceData?.id}
      {incident.sourceData && <> · reported {minutes(incident.sourceData.delaySeconds / 60)} min</>}
      {incident.zone && <> · estimated radius {minutes(incident.zone.radiusKm)} km</>}
    </p>
    {source && <p className="demo-meta">Report fetched: <time dateTime={source.fetchedAt}>{new Date(source.fetchedAt).toLocaleString()}</time></p>}
  </>;
}

function ImpactReview({ impact, base, heading }: { impact: IncidentImpact; base: FleetState; heading: string }) {
  const deliveries = new Map(base.deliveries.map((delivery) => [delivery.id, delivery]));
  return <div className="demo-impact">
    <h4>{heading}</h4>
    <p>{impact.vehicleIds.length} affected vehicle{impact.vehicleIds.length === 1 ? "" : "s"} · {impact.deliveries.length} affected deliver{impact.deliveries.length === 1 ? "y" : "ies"}
      {impact.deliveries.length > 0 && <> · net delivery-minute change {impact.addedMin > 0 ? "+" : ""}{minutes(impact.addedMin)} (summed across deliveries)</>}</p>
    {impact.vehicleIds.length > 0 && <p className="demo-meta">Vehicles: {impact.vehicleIds.join(", ")}</p>}
    {impact.deliveries.length === 0 ? <p className="demo-muted">No changed delivery arrivals in the current plan.</p> : <div className="demo-table-wrap" tabIndex={0} role="region" aria-label={`${heading} delivery estimates`}>
      <table><caption className="demo-sr-only">Estimated arrival and deadline effects</caption><thead><tr><th scope="col">Delivery / vehicle</th><th scope="col">Estimated arrival</th><th scope="col">Change</th><th scope="col">Deadline effect</th></tr></thead>
        <tbody>{impact.deliveries.map((delivery) => {
          const promise = deliveries.get(delivery.deliveryId)?.promiseEnd;
          return <tr key={delivery.deliveryId}><th scope="row">{delivery.deliveryId}<small>{delivery.vehicleId}</small></th>
            <td>{fmtTime(delivery.beforeEta)} → {fmtTime(delivery.afterEta)}</td><td>{delivery.addedMin > 0 ? "+" : ""}{minutes(delivery.addedMin)} min</td>
            <td>{promise !== undefined && <>Due {fmtTime(promise)} · </>}{delivery.lateMin > 0 ? `${minutes(delivery.lateMin)} min late` : "On time"}</td></tr>;
        })}</tbody>
      </table>
    </div>}
  </div>;
}

function ImpactDetails({ impact, base }: { impact: IncidentImpact; base: FleetState }) {
  const [expanded, setExpanded] = useState(false);
  return <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
    <summary>Estimated impact · {impact.vehicleIds.length} vehicles · {impact.deliveries.length} deliveries</summary>
    {expanded && <ImpactReview impact={impact} base={base} heading="Individual estimated impact" />}
  </details>;
}

type Busy = "load" | "scan" | "inject" | "refresh" | "clear" | null;

export default function DemoTools() {
  const { base, replaceFleet } = useCT();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const epoch = useRef(0);
  const reader = useRef<AbortController | null>(null);
  const mutation = useRef(false);
  const baseRef = useRef(base);
  baseRef.current = base;
  const [busy, setBusy] = useState<Busy>(null);
  const [scan, setScan] = useState<TomTomScan | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [activeSelected, setActiveSelected] = useState<string[]>([]);
  const [refreshReview, setRefreshReview] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; epoch.current++; reader.current?.abort(); };
  }, []);

  const version = useMemo(() => base ? fleetVersion(base) : "", [base]);
  const active = useMemo(() => base?.incidents.filter((incident) => incident.source === "tomtom") ?? [], [base]);
  const activeIds = useMemo(() => new Set(active.map((incident) => incident.sourceId)), [active]);
  const candidates = useMemo(() => base && scan && scan.status !== "error"
    ? candidateImpacts(base, scan).filter(({ incident }) => !activeIds.has(incident.sourceId)) : [], [base, scan, activeIds]);
  const chosen = useMemo(() => candidates.filter(({ incident }) => selected.includes(incident.sourceId!)), [candidates, selected]);
  const combined = useMemo(() => base && chosen.length ? previewImpact(base, [...base.incidents, ...chosen.map(({ incident }) => incident)]) : null, [base, chosen]);
  const refresh = useMemo(() => base && scan && refreshReview && scan.status !== "error" ? planRefresh(base, scan) : null, [base, scan, refreshReview]);
  const refreshImpact = useMemo(() => {
    if (!base || !refresh || (!refresh.updates.length && !refresh.removals.length)) return null;
    const changed = new Set([...refresh.updates, ...refresh.removals].map((incident) => incident.id));
    const next = { ...base, incidents: [...base.incidents.filter((incident) => !changed.has(incident.id)), ...refresh.updates] };
    const increases = previewImpact(base, next.incidents);
    // Reversing the same evaluator exposes finite arrival improvements without another delay model.
    const reverse = previewImpact(next, base.incidents);
    const deadlines = new Map(base.deliveries.map((delivery) => [delivery.id, delivery.promiseEnd]));
    const decreases = reverse.deliveries.map((delivery) => ({
      ...delivery, beforeEta: delivery.afterEta, afterEta: delivery.beforeEta, addedMin: -delivery.addedMin,
      lateMin: Math.max(0, delivery.beforeEta - deadlines.get(delivery.deliveryId)!),
    }));
    return { deliveries: [...increases.deliveries, ...decreases], vehicleIds: [...new Set([...increases.vehicleIds, ...reverse.vehicleIds])], addedMin: increases.addedMin - reverse.addedMin };
  }, [base, refresh]);
  const stale = !!scan && scan.fleetVersion !== version;
  const canInject = loaded && !busy && !stale && chosen.length > 0 && !!combined?.deliveries.length;
  const refreshChanges = (refresh?.updates.length ?? 0) + (refresh?.removals.length ?? 0);
  const selectedActiveIds = active.filter((incident) => activeSelected.includes(incident.id)).map((incident) => incident.id);

  const isCurrent = (id: number) => mounted.current && epoch.current === id && !!dialog.current?.open;
  const onClose = () => {
    epoch.current++;
    reader.current?.abort();
    reader.current = null;
    setOpen(false);
    if (!mutation.current) setBusy(null);
    setScan(null); setSelected([]); setRefreshReview(false);
    trigger.current?.focus();
  };

  const load = async () => {
    if (mutation.current || reader.current || !baseRef.current) return;
    const abort = new AbortController(); reader.current = abort;
    const id = ++epoch.current, before = fleetVersion(baseRef.current);
    setBusy("load"); setError(""); setMessage(""); setLoaded(false);
    try {
      const data = await request(undefined, abort.signal);
      if (!isCurrent(id)) return;
      if (!baseRef.current || fleetVersion(baseRef.current) !== before) throw new Error("The fleet changed while loading. Reload saved fleet before scanning.");
      if (fleetVersion(data.fleet) !== before) { baseRef.current = data.fleet; replaceFleet(data.fleet); }
      setLoaded(true);
    } catch (cause) {
      if (isCurrent(id) && !abort.signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to load saved fleet. Please retry.");
    } finally { if (isCurrent(id)) { reader.current = null; setBusy(null); } }
  };

  const show = () => {
    if (!dialog.current || mutation.current) return;
    setScan(null); setSelected([]); setActiveSelected([]); setRefreshReview(false); setError(""); setMessage("");
    dialog.current.showModal(); setOpen(true); void load();
  };

  const runScan = async (forRefresh: boolean) => {
    if (busy || reader.current || mutation.current || !baseRef.current || !loaded) return;
    const abort = new AbortController(); reader.current = abort;
    const id = ++epoch.current, before = fleetVersion(baseRef.current);
    setBusy("scan"); setError(""); setMessage(""); setScan(null); setSelected([]); setRefreshReview(false);
    try {
      const data = await request({ action: "scan" }, abort.signal);
      if (!isCurrent(id)) return;
      if (!baseRef.current || fleetVersion(baseRef.current) !== before) throw new Error("The fleet changed during the scan. Scan again to review the current plan.");
      if (!data.scan) throw new Error("The server did not return scan results. Please retry Scan now.");
      const freshVersion = fleetVersion(data.fleet);
      if (data.scan.fleetVersion !== freshVersion) throw new Error("The scan and fleet snapshots differ. Scan again before confirming changes.");
      if (freshVersion !== before) { baseRef.current = data.fleet; replaceFleet(data.fleet); }
      setScan(data.scan); setRefreshReview(forRefresh);
      if (data.scan.status === "error") setError(data.scan.error || "No scan areas succeeded. Retry the scan; active incidents are unchanged.");
    } catch (cause) {
      if (isCurrent(id) && !abort.signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to scan TomTom. Please retry.");
    } finally { if (isCurrent(id)) { reader.current = null; setBusy(null); } }
  };

  const save = async (body: DemoRequest, kind: "inject" | "refresh" | "clear") => {
    if (busy || mutation.current || !loaded) return;
    if ((kind === "inject" || kind === "refresh") && (!baseRef.current || !scan || scan.fleetVersion !== fleetVersion(baseRef.current))) {
      setError("The fleet changed. Scan again and review the new preview before confirming."); return;
    }
    mutation.current = true;
    const id = ++epoch.current;
    setBusy(kind); setError(""); setMessage("");
    try {
      // Do not abort a confirmed write: the server may already have committed it.
      const data = await request(body);
      // A confirmed save still belongs to the shared fleet when its dialog has since closed.
      baseRef.current = data.fleet; replaceFleet(data.fleet);
      if (!isCurrent(id)) return;
      setScan(null); setSelected([]); setActiveSelected([]); setRefreshReview(false);
      setMessage(data.message || (kind === "inject" ? "Selected incidents saved to the shared fleet." : kind === "refresh" ? "Active incident refresh saved." : "TomTom incidents cleared. History and applied plans are retained."));
    } catch (cause) {
      if (isCurrent(id)) setError(`${cause instanceof Error ? cause.message : "Unable to confirm the save."} Reload saved fleet before retrying; a lost response may hide a completed save.`);
    } finally {
      mutation.current = false;
      if (mounted.current) setBusy(null);
    }
  };


  return <>
    <button ref={trigger} className="btn demo-tools-trigger" onClick={show} disabled={!base || !!busy} aria-haspopup="dialog">Scan live incidents{mutation.current ? " · saving…" : ""}</button>
    <dialog ref={dialog} className="demo-tools-dialog" aria-labelledby="demo-tools-title" aria-describedby="demo-tools-description" onClose={onClose} onKeyDown={(event) => {
      if (event.key !== "Tab") return;
      const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled), summary, [tabindex='0']")).filter((control) => control.getClientRects().length > 0);
      const first = controls[0], last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
    }}>
      <header className="demo-dialog-header"><div><h3 id="demo-tools-title">Live traffic incident scanning</h3><p className="demo-muted">Live TomTom incidents · shared fleet demonstration</p></div>
        <button type="button" className="demo-close" onClick={() => dialog.current?.close()} aria-label="Close live traffic incident scanning" autoFocus>Close</button></header>
      {open && base && <div className="demo-dialog-body">
        <p id="demo-tools-description">Review live road disruptions, then explicitly confirm any shared-fleet change. Scanning alone does not inject, refresh, or clear incidents.</p>
        <div className="demo-notice"><b>Estimated impact, not road-accurate routing</b><p>Live conditions are applied to the fixed demo clock: <strong>{fmtTime(base.nowMin)}</strong>. Coverage follows active vehicles and planned stops, not the map viewport.</p>
          <p>The influence circle covers reported geometry plus a 1 km buffer. Matching uses trip endpoints, not actual roads: it can include roads a vehicle avoids and miss crossings with both endpoints outside. TomTom delay is relative to free-flow travel; these are modeled arrival estimates, not verified live ETAs.</p>
          <p>Each report applies once per vehicle. Reports first encountered on the same trip use the largest delay, not their sum; later distinct encounters can add delay. Normal delivery deadlines and status rules remain unchanged.</p></div>
        <div className="demo-status" aria-live="polite" role="status">{busy === "load" ? "Loading saved fleet…" : busy === "scan" ? "Scanning current fleet coverage…" : busy ? "Saving confirmed changes… Closing this dialog does not cancel an already submitted save." : message}</div>
        {error && <div className="demo-error" role="alert"><b>Action not confirmed</b><p>{error}</p><p>No local incident changes have been applied for this failed action.</p></div>}
        <div className="demo-actions"><button className={!scan ? "btn" : "chip"} onClick={() => void runScan(false)} disabled={!loaded || !!busy}>Scan now</button>
          <button onClick={() => void runScan(true)} disabled={!loaded || !!busy || !active.length}>Refresh active incidents</button>
          <button onClick={() => { setScan(null); setSelected([]); setRefreshReview(false); void load(); }} disabled={!!busy}>Reload saved fleet</button>
        </div>

        <section className="demo-section" aria-labelledby="demo-active-title"><h4 id="demo-active-title">Active TomTom incidents ({active.length})</h4>
          <p className="demo-muted">Clear removes active effects only. Manual simulations, history, solution links, and applied plans are preserved.</p>
          {active.length === 0 ? <p>No active TomTom incidents.</p> : <>
            <div className="demo-result-list">{active.map((incident) => <article className="demo-result" key={incident.id}>
              <label className="demo-checkbox"><input type="checkbox" checked={activeSelected.includes(incident.id)} disabled={!!busy} onChange={() => setActiveSelected((values) => values.includes(incident.id) ? values.filter((value) => value !== incident.id) : [...values, incident.id])} />
                <span><strong>{incident.label}</strong><span className="demo-state-label">Already active · select to clear</span></span></label>
              <SourceDetails incident={incident} />
            </article>)}</div>
            <div className="demo-actions"><button disabled={!loaded || !!busy || !selectedActiveIds.length} onClick={() => void save({ action: "clear", ids: selectedActiveIds }, "clear")}>Clear selected ({selectedActiveIds.length})</button>
              <button disabled={!loaded || !!busy} onClick={() => void save({ action: "clear", all: true }, "clear")}>Clear all TomTom incidents</button></div>
          </>}
        </section>

        {scan && <section className="demo-section" aria-labelledby="demo-scan-title"><h4 id="demo-scan-title">{refreshReview ? "Refresh scan" : "New incident scan"}</h4>
          <p>Real fetch time: <time dateTime={scan.fetchedAt}>{new Date(scan.fetchedAt).toLocaleString()}</time> · demo clock {fmtTime(base.nowMin)}</p>
          <p className={scan.status === "complete" ? "demo-muted" : "demo-warning"}>{scan.status === "partial" ? "Partial scan — results from successful areas remain usable. Failed or uncovered areas cannot support removals." : scan.status === "error" ? "Scan failed — no source changes can be confirmed." : "Complete scan"}</p>
          {scan.areas.length === 0 && <p className="demo-muted">No scannable planned work; no wider fallback area was requested.</p>}
          {scan.areas.length > 0 && <details className="demo-coverage" open={scan.status !== "complete"}><summary>Coverage: {scan.areas.filter((area) => area.status === "success").length}/{scan.areas.length} successful areas</summary><ul>{scan.areas.map((area) => <li key={area.id}><b>{area.label}</b> — {area.status === "success" ? "scanned successfully" : `failed: ${area.error || "upstream request failed"}`}</li>)}</ul></details>}
          {stale && <p className="demo-warning" role="status">The fleet changed since this scan. Previews below use the current plan; scan again before confirming.</p>}
          {scan.status !== "error" && <>
            {scan.incidents.some((incident) => activeIds.has(incident.sourceId)) && <p className="demo-muted">{scan.incidents.filter((incident) => activeIds.has(incident.sourceId)).length} scanned report(s) already active — not selectable for new injection. Manage them above or review a refresh.</p>}
            <h4>New impactful candidates ({candidates.length})</h4>
            <p className="demo-muted">Only incidents that make a delivery delayed or critical, or worsen an existing late delivery, are shown. ETA increases that still meet delivery promises are excluded.</p>
            {candidates.length === 0 ? <p className="demo-empty">No impactful incidents found</p> : <><p className="demo-muted">Nothing is selected automatically. Individual estimates include current manual and TomTom incidents; overlapping estimates must not be added together.</p>
              <div className="demo-result-list">{candidates.map(({ incident, impact }) => <article key={incident.id} className="demo-result">
                <label className="demo-checkbox"><input type="checkbox" checked={selected.includes(incident.sourceId!)} disabled={!!busy} onChange={() => setSelected((values) => values.includes(incident.sourceId!) ? values.filter((value) => value !== incident.sourceId) : [...values, incident.sourceId!])} /><strong>{incident.label}</strong></label>
                <SourceDetails incident={incident} /><ImpactDetails impact={impact} base={base} />
              </article>)}</div>
            </>}
            <section className="demo-confirm" aria-labelledby="demo-combined-title"><h4 id="demo-combined-title">Combined selection preview ({chosen.length} selected)</h4>
              {combined ? <ImpactReview impact={combined} base={base} heading="Combined estimated impact against current fleet" /> : <p className="demo-muted">Select new incidents to calculate their combined effect.</p>}
              <button className={refreshReview ? "chip" : "btn"} disabled={!canInject} onClick={() => scan && void save({ action: "inject", scanToken: scan.token, sourceIds: chosen.map(({ incident }) => incident.sourceId!), expectedVersion: version }, "inject")}>Confirm injection</button>
            </section>
          </>}
          {refreshReview && refresh && <section className="demo-confirm" aria-labelledby="demo-refresh-title"><h4 id="demo-refresh-title">Refresh preview</h4>
            <p>{refresh.updates.length} updates · {refresh.removals.length} removals. Only successfully covered reports can be removed.</p>
            {refresh.updates.map((incident) => {
              const previous = active.find((item) => item.id === incident.id);
              return <article className="demo-result" key={incident.id}><strong>Update: {incident.label}</strong><p>Reported delay: {previous?.sourceData ? minutes(previous.sourceData.delaySeconds / 60) : "unknown"} → {incident.sourceData ? minutes(incident.sourceData.delaySeconds / 60) : "unknown"} min</p><SourceDetails incident={incident} /></article>;
            })}
            {refresh.removals.map((incident) => <p key={incident.id}><b>Remove active effect:</b> {incident.label} · {incident.sourceId} — no longer present or eligible in successfully covered source results.</p>)}
            {!refreshChanges && <p>No supported updates or removals. Active incidents remain unchanged.</p>}
            {refreshImpact && <ImpactReview impact={refreshImpact} base={base} heading="Estimated arrival and deadline changes after refresh" />}
            <button className="btn" disabled={!loaded || !!busy || stale || !refreshChanges} onClick={() => scan && void save({ action: "refresh", scanToken: scan.token, expectedVersion: version }, "refresh")}>Confirm refresh</button>
          </section>}
        </section>}
        {!scan && !busy && <p className="demo-muted">Use Scan now to review current source reports, or Refresh active incidents to preview supported updates and removals. No fabricated fallback incidents are used.</p>}
      </div>}
    </dialog>
  </>;
}
