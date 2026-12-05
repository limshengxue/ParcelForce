"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { fmtTime } from "@/shared/geo";
import { useCT } from "@/shared/store/ControlTower";
import type { AgentStep, Option } from "@/shared/types";
import type { RecoveryPreview } from "@/modules/recovery/types";
import type { PlaybackPreferences } from "../playbackTypes";
import { describeRequestIntent } from "@/modules/recovery/format";
import RequestReview from "@/modules/recovery/components/RequestReview";
import MapIcon from "@/modules/fleet/components/MapIcon";
import { PRESETS } from "../engine/model";
import InfoButton from "@/shared/components/InfoButton";
import { useDismissDetails } from "@/shared/components/useDismissDetails";
import AgentTrace from "@/modules/agents/components/AgentTrace";
import RuleChips from "@/modules/agents/components/RuleChips";
import OptionComparison from "./OptionComparison";
import SubmissionHistory from "./SubmissionHistory";
import { CriticInfo, FormulaInfo, PolicyInfo, PresetsInfo, RecommendInfo, SolverInfo, WriteBackInfo } from "./infoContent";

const RouteMap = dynamic(() => import("./RouteMap"), { ssr: false });
interface Resp extends RecoveryPreview { trace?: AgentStep[] }
const ICON = { block: "⛔", warn: "⚠", info: "ℹ" } as const;
const PRIORITY_HINTS: Record<string, string> = {
  balanced: "Uses the standard weights for delay, transport, hub load, and route changes.",
  speed: "Favors fewer delays, even if the plan needs more route changes.",
  cost: "Gives transport costs and route changes more weight.",
};

function SolverBadge({ options }: { options: Option[] }) {
  const ran = options.filter((o) => o.solver), fb = ran.find((o) => o.solver === "fallback");
  return (<div style={{ float: "right", fontSize: 13, lineHeight: "20px", padding: "3px 10px", borderRadius: 999, color: fb ? "var(--warning)" : "var(--success)", background: fb ? "var(--warning-soft)" : "var(--success-soft)" }}>
    {fb ? `Fallback solver · ${fb.solverError ?? "service unreachable"}` : `OR-Tools · ${ran.length} solves`}<InfoButton title="Which solver ran?"><SolverInfo /></InfoButton></div>);
}

/*  */export default function ResolveWorkspace() {
  const { base, view, apply, log, lastSolution, rules, policies, oneOff, setOneOff, dbWarning, refreshFleet } = useCT();
  const sp = useSearchParams();
  const [sel, setSel] = useState<string[]>([]);
  const [preset, setPreset] = useState("balanced");
  const [res, setRes] = useState<Resp | null>(null);
  const [pick, setPick] = useState("none");
  const [busy, setBusy] = useState(false);
  const [approvedOption, setApprovedOption] = useState<Option | null>(null);
  const [applying, setApplying] = useState(false), [applyError, setApplyError] = useState<string | null>(null);
  const [special, setSpecial] = useState(""), [specialInfo, setSpecialInfo] = useState<any>(null), [compiling, setCompiling] = useState(false);
  const [requestIds, setRequestIds] = useState<string[]>([]);
  const [requestVersion, setRequestVersion] = useState("");
  const [authorityRevision, setAuthorityRevision] = useState(0);
  const [solveRequest, setSolveRequest] = useState(0);
  const policyPanel = useDismissDetails();
  const appliedFor = useRef<string | null>(null);
  const approvalPending = useRef(false);
  const previewContext = useRef<{ fleet: typeof base; key: string; revision: number } | null>(null);
  const routePreferences = useRef<PlaybackPreferences>({ mode: "2d", plan: "after", driver: "all", follow: false, speed: 60 });

  const affected = base && view ? base.deliveries.filter((d) => view.del[d.id] === "critical" || view.del[d.id] === "delayed").sort((a, b) => (view.del[a.id] === "critical" ? 0 : 1) - (view.del[b.id] === "critical" ? 0 : 1)) : [];
  useEffect(() => { // ?d=DLV-1,DLV-2 or ?d=all (from the Fleet page or an "Ask the tower" suggestion)
    const d = sp.get("d"); if (!d || appliedFor.current === d) return;
    if (d === "all") { if (!affected.length) return; setSel(affected.map((x) => x.id)); } else setSel(d.split(","));
    appliedFor.current = d;
  }, [sp, affected.length]); // eslint-disable-line
  const targets = sel.filter((id) => affected.some((d) => d.id === id));
  const selectedVehicleCount = new Set(affected.filter((delivery) => targets.includes(delivery.id)).map((delivery) => delivery.vehicleId)).size;
  const key = targets.join(","), rk = JSON.stringify(rules), requestKey = requestIds.join(",");
  const inputKey = `${key}:${preset}:${rk}:${requestKey}:${requestVersion}:${solveRequest}`;

  useEffect(() => {
    setRes(null); setApprovedOption(null);
    if (!base || (!targets.length && !requestIds.length)) { setBusy(false); return; }
    const ctl = new AbortController(); setBusy(true); setApplyError(null);
    fetch("/api/options", { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ targets, weights: PRESETS[preset], preset, rules, requestIds }) })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "The system could not calculate plans. Try again.");
        return result as Resp;
      }).then((result) => {
        if (ctl.signal.aborted) return;
        previewContext.current = { fleet: base, key: inputKey, revision: authorityRevision };
        setRes(result); setPick(result.recommendedId); setBusy(false);
      }).catch((error: unknown) => {
        if (ctl.signal.aborted) return;
        setApplyError(error instanceof Error ? error.message : "The system could not calculate plans. Try again.");
        setBusy(false);
      });
    return () => ctl.abort();
  }, [key, preset, base, rk, requestKey, requestVersion, solveRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!base || !view) return <p role={dbWarning ? "alert" : "status"}>{dbWarning ?? "Loading saved fleet…"}</p>;
  const chosen = res?.options.find((o) => o.id === pick);
  const previewIsCurrent = previewContext.current?.fleet === base && previewContext.current?.key === inputKey && previewContext.current?.revision === authorityRevision;
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const affectedVehicles = [...new Set(affected.map((delivery) => delivery.vehicleId))];
  const toggleVehicle = (vehicleId: string) => {
    const ids = affected.filter((delivery) => delivery.vehicleId === vehicleId).map((delivery) => delivery.id);
    setSel((current) => ids.every((id) => current.includes(id))
      ? current.filter((id) => !ids.includes(id))
      : [...new Set([...current, ...ids])]);
  };

  const compileSpecial = async () => {
    setCompiling(true);
    const r = await fetch("/api/agents/policy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: special, state: { fleet: base, policies, oneOff } }) }).then((x) => x.json()).catch(() => ({ status: "failed", summary: "The policy service is unavailable. Your temporary rules have not changed." }));
    setSpecialInfo(r); setCompiling(false); if (r.status === "ready") setOneOff(r.rules);
  };

  return (<div className="resolve-workspace">
    <div className="resolve-heading"><h2>Route optimizer</h2>
    {sp.get("from") === "fleet" && <Link className="resolve-back" href={{ pathname: "/fleet", query: { resume: sp.get("d")?.split(",")[0] ?? "" } }} scroll={false}>← Back to fleet</Link>}
    </div>
    {dbWarning && <p role="alert">{dbWarning}</p>}
    <div className="resolve-context-grid">
    <RequestReview selected={requestIds} onSelect={setRequestIds} onVersion={setRequestVersion} onRevision={setAuthorityRevision} openForReview={sp.get("requests") === "review"} />
    <details ref={policyPanel} className="panel resolve-policies">
      <summary>Active policies · {rules.length} rule{rules.length === 1 ? "" : "s"}</summary>
      <div className="resolve-policy-content" role="region" aria-label="Active policies and temporary rules" tabIndex={0}>
      <InfoButton title="Policies and special requests"><PolicyInfo /></InfoButton>
      {rules.length ? <RuleChips rules={rules} /> : <small style={{ display: "block", color: "var(--text-muted)", fontSize: 13, lineHeight: "20px", marginTop: 4 }}>No active rules. Add a policy in Flow Bot, or enter a temporary rule below.</small>}
      <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <input className="tarea" style={{ flex: "1 1 260px", minWidth: 0 }} value={special} onChange={(e) => setSpecial(e.target.value)} onKeyDown={(e) => e.key === "Enter" && special.trim() && !compiling && compileSpecial()} placeholder="Enter a temporary rule, for example: Do not use V-KLG-3" />
        <button className="btn" disabled={compiling || !special.trim()} onClick={compileSpecial}>{compiling ? "Reading the rule…" : "Use this rule"}</button>
        {oneOff.length > 0 && <button className="chip" onClick={() => { setOneOff([]); setSpecialInfo(null); }}>Clear temporary rules</button>}
      </div>
      {specialInfo && specialInfo.status !== "ready" && <small style={{ display: "block", color: "var(--warning)", marginTop: 6 }}>{specialInfo.question || specialInfo.summary} Use Flow Bot if you need help with the rule.</small>}
      {specialInfo?.status === "ready" && <div style={{ marginTop: 6 }}>
        <small style={{ color: "var(--ai)" }}>Rule read by {specialInfo.model}: {specialInfo.rules.length} rule(s) apply until cleared.</small>
        <RuleChips rules={specialInfo.rules} /></div>}
      </div>
    </details>
    </div>
    <div className="panel weights resolve-priority">
      <div className="resolve-priority-title"><b id="resolve-priority-label">Plan priority</b><InfoButton title="Priority presets"><PresetsInfo /></InfoButton></div>
      <div className="resolve-priority-options" role="group" aria-labelledby="resolve-priority-label" aria-describedby="resolve-priority-hint">
        {Object.entries(PRESETS).map(([key, { label }]) => <button key={key} type="button" aria-pressed={preset === key} className={`chip ${preset === key ? "on" : ""}`} onClick={() => setPreset(key)}>{label}</button>)}
      </div>
      <small id="resolve-priority-hint" className="resolve-priority-hint" role="status">{PRIORITY_HINTS[preset]}</small>
      <button type="button" className="chip resolve-update-plans" disabled={busy || applying || (!targets.length && !requestIds.length)} onClick={() => setSolveRequest((count) => count + 1)}>Update plans</button>
    </div>
    {res && !busy && !previewIsCurrent && <p role="status">The shared data changed. Select Update plans before approval. New unrelated messages do not update plans.</p>}



    <div className="grid2">
      <div className="panel resolve-queue" role="region" aria-label="Affected deliveries" tabIndex={0}>
        <b style={{ fontSize: 16, lineHeight: "24px" }}>Affected deliveries</b>
        {base.incidents.length > 0 && <div className="resolve-incident-summary" aria-label="Active incidents">{base.incidents.map((incident) => <p key={incident.id}>{incident.label}</p>)}</div>}
        <p className="resolve-selection-count">{targets.length} deliveries selected · {selectedVehicleCount} vehicle{selectedVehicleCount === 1 ? "" : "s"}</p>
        <button className="chip" onClick={() => setSel(affected.map((d) => d.id))} disabled={!affected.length || applying}>Select all affected ({affected.length})</button>
        <div className="resolve-vehicles" role="group" aria-label="Select affected deliveries by vehicle">
          {affectedVehicles.map((vehicleId) => {
            const deliveries = affected.filter((delivery) => delivery.vehicleId === vehicleId);
            const selected = deliveries.filter((delivery) => sel.includes(delivery.id)).length;
            return <label key={vehicleId}><input type="checkbox"
              aria-label={`Select affected deliveries for ${vehicleId}`}
              checked={selected === deliveries.length}
              ref={(input) => { if (input) input.indeterminate = selected > 0 && selected < deliveries.length; }}
              onChange={() => toggleVehicle(vehicleId)} /><MapIcon name="vehicle" />{vehicleId}<small>{selected}/{deliveries.length}</small></label>;
          })}
        </div>
        {affected.length === 0 && <p style={{ color: "var(--text-muted)" }}>No delayed deliveries. Select a ready request above, or simulate an incident on Live fleet.</p>}
        {affected.map((d) => { const p = view.score.perDelivery[d.id]; return (
          <label key={d.id} className="row"><input type="checkbox" checked={sel.includes(d.id)} onChange={() => toggle(d.id)} />
            <i className="dot" style={{ background: view.del[d.id] === "critical" ? "var(--danger)" : "var(--warning)" }} />
            <div style={{ flex: 1 }}><b>{d.id}</b><span style={{ marginLeft: 8, color: view.del[d.id] === "critical" ? "var(--danger)" : "var(--warning)", background: view.del[d.id] === "critical" ? "var(--danger-soft)" : "var(--warning-soft)", borderRadius: 999, padding: "2px 8px", fontSize: 13, lineHeight: "20px" }}>{view.del[d.id] === "critical" ? "Critical" : "Delayed"}</span><small>{d.vehicleId} · due {fmtTime(d.promiseEnd)}{p?.eta == null ? " · no arrival time" : ` · ETA ${fmtTime(p.eta)}`}</small></div></label>); })}
      </div>
      <div className="resolve-results" role="region" aria-label="Plans and route details" tabIndex={0}>
        {applying && <div className="panel" role="status">Saving the plan…</div>}
        {lastSolution && <div className="panel" role="status" aria-live="polite" style={{ color: lastSolution.persisted ? "var(--success)" : "var(--warning)" }}>
          <b>{lastSolution.persisted ? `Plan saved · receipt ${lastSolution.id}` : "Plan save not confirmed"}</b>
          <small style={{ display: "block", fontSize: 13, lineHeight: "20px", marginTop: 6 }}>Submitted “{lastSolution.context.optionTitle}” ({lastSolution.context.optionId}) · {lastSolution.context.preset} · targets: {lastSolution.context.targets.join(", ")}</small>
          {!lastSolution.persisted && <small style={{ display: "block", fontSize: 13, lineHeight: "20px", marginTop: 6 }}>The server has not confirmed the save. Reload the saved fleet before you retry. Some changes may already be saved.</small>}
        </div>}
        {applyError && <div className="panel" role="alert" style={{ color: "var(--danger)" }}>{applyError} <button className="chip" disabled={busy || applying} onClick={() => { void refreshFleet().catch((cause: unknown) => setApplyError(cause instanceof Error ? cause.message : "The system could not load the saved data. Try again.")); }}>Reload saved data</button></div>}
        {!res && <div className="panel" role="status">{busy ? "Calculating plans for your selection…" : "Select affected deliveries or a ready request to calculate plans."}</div>}
        {res && <>
          {res.scope && (res.scope.targets.length > 0 || res.scope.requests.length > 0) && <section className="panel resolve-scope" aria-labelledby="resolve-scope-heading">
            <div className="resolve-heading"><h3 id="resolve-scope-heading">Plan scope</h3>{!previewIsCurrent && <small>Previous preview</small>}</div>
            <ul aria-label="Inputs for these plans" tabIndex={res.scope.requests.length > 3 || res.scope.targets.length > 12 ? 0 : undefined}>
              {res.scope.targets.length > 0 && <li><strong>Selected {res.scope.targets.length === 1 ? "delivery" : "deliveries"}</strong> · {res.scope.targets.join(", ")}</li>}
              {res.scope.requests.map(({ id, participant, intent, summary }) => <li key={id}>
                <strong title={summary || undefined}>{participant.role === "customer" ? "Customer request" : "Driver request"} · {participant.id}</strong>
                {summary && <InfoButton title={`Request summary for ${participant.id}`} tooltip={summary}><p>{summary}</p></InfoButton>}
                <span>{describeRequestIntent(intent)}</span>
              </li>)}
            </ul>
          </section>}
          <OptionComparison options={res.options} recommendedId={res.recommendedId} selectedId={pick} onSelect={setPick} disabled={applying || busy} />
          {chosen && <>
          <div className="panel resolve-approval">
            <div className="resolve-approval-main">
            <div>
            <p className="resolve-decision"><b>{approvedOption === chosen ? "Submitted plan" : "Selected plan"} · {chosen.title}</b><small>{chosen.changes.length} changes · {chosen.score.failed} not served · {chosen.score.onTime}/{chosen.score.n} on time</small></p>
            {chosen.score.failed > 0 && <p className="resolve-risk">{chosen.score.failed} deliveries have no service. Arrange another plan for these deliveries.</p>}
            {chosen.score.peakDriver >= 0.95 && <p className="resolve-risk">Driver capacity is {Math.round(chosen.score.peakDriver * 100)}% used. Check the spare capacity before approval.</p>}
            {chosen.score.peakHub >= 0.95 && <p className="resolve-risk">Hub capacity is {Math.round(chosen.score.peakHub * 100)}% used. Check the remaining space before approval.</p>}
            </div>
            <div className="resolve-approval-actions"><button className="btn" disabled={applying || busy || !previewIsCurrent || (!targets.length && !requestIds.length) || !res.approvalToken || approvedOption === chosen || !!chosen.violations?.length} onClick={async () => {
              if (approvalPending.current || busy || !previewIsCurrent || (!targets.length && !requestIds.length) || !res.approvalToken || approvedOption === chosen || chosen.violations?.length) return;
              const submittedOption = chosen;
              const submittedContext = { targets: [...targets], preset, weights: PRESETS[preset], recommendedId: res.recommendedId, explanation: res.explanation, options: res.options, rules, approvalToken: res.approvalToken };
              approvalPending.current = true;
              setApplying(true); setApplyError(null);
              try {
                const saved = await apply(submittedOption, submittedContext);
                if (saved) { setApprovedOption(submittedOption); setRequestIds([]); } else setApplyError("The server has not confirmed the plan save. Reload the saved fleet before you retry.");
              } catch (cause) { setApplyError(cause instanceof Error ? cause.message : "The server has not confirmed the plan save. Reload the saved fleet before you retry."); }
              finally { approvalPending.current = false; setApplying(false); }
            }}>
              {applying ? "Submitting…" : chosen.id === "none" ? "Confirm “Do nothing” (monitor only)" : `Approve and save “${chosen.title}”`}</button><InfoButton title="What approval saves"><WriteBackInfo changes={chosen.changes} /></InfoButton></div>
            </div>
            {chosen.violations?.length ? <small style={{ display: "block", color: "var(--danger)", fontSize: 13, lineHeight: "20px", marginTop: 6 }}>This plan breaks an active policy. Select another plan, or review the policy before approval.</small> : null}
          </div>
            <details className="panel resolve-impact-details"><summary>Review delivery changes ({chosen.changes.length})</summary>
              {chosen.changes.map((c) => <small key={c.id} style={{ display: "block", color: "var(--text-muted)", fontSize: 13, lineHeight: "20px", marginTop: 4 }}>{c.id}: {c.text}</small>)}
              <p style={{ color: "var(--text-muted)", fontSize: 13 }}>The system sends updates after it saves the approved plan. Open <Link href="/customer">Customer simulator</Link> or <Link href="/driver">Driver simulator</Link>. A saved message does not confirm that the driver read it. Driver confirmation does not confirm parcel handover.</p>
            </details>
          </>}
          <details className="panel resolve-evidence"><summary>Why this plan?</summary>
          <div className="panel"><b style={{ fontSize: 16, lineHeight: "24px" }}>AI recommendation · {res.options.find(option => option.id === res.recommendedId)?.title ?? "No eligible recommendation"}</b><InfoButton title="How the system selects a plan"><RecommendInfo /></InfoButton><p style={{ margin: "6px 0 0" }}>{res.explanation}</p>
          </div>
          {res.critic && <div className="panel"><b>Checks before approval</b>
            {res.critic.flags.map((f, i) => <div key={i} className="flag" style={{ color: f.severity === "block" ? "var(--danger)" : f.severity === "warn" ? "var(--warning)" : "var(--info)", padding: "6px 0", fontSize: 13, lineHeight: "20px" }}><span>{ICON[f.severity]}</span><span>{f.message}</span></div>)}
            <p style={{ margin: "6px 0 0" }}>{res.critic.review}</p>
          </div>}
          </details>
          <div className="mapbox route-preview">
            <RouteMap fleet={res.playback.before} proposedVehicles={res.playback.proposedVehicles} deliveries={(chosen ?? res.options[0]).deliveries} after={(chosen ?? res.options[0]).plan} afterTasks={(chosen ?? res.options[0]).routeTasks} focus={new Set(res.ids)} previewKey={`${inputKey}:${pick}`} preferences={routePreferences} />
          </div>
          <small style={{ color: "var(--text-muted)" }}>The map shows the stop order. Road times exclude stops for service. Delivery arrival times use the simulation model. Preview only: trucks follow road geometry, with simulation arrival times, waiting and service stops, not live tracking. Playback does not approve a plan or confirm deliveries or handovers.</small>
          <details className="panel resolve-evidence"><summary>Calculation details</summary>
          <div className="panel"><SolverBadge options={res.options} />
            <p>Priority score: J = {PRESETS[preset].w1}·D + {PRESETS[preset].w2}·C + {PRESETS[preset].w3}·G + {PRESETS[preset].w4}·R<InfoButton title="The cost formula (J)"><FormulaInfo w={PRESETS[preset]} /></InfoButton></p>
            {res.explanationMeta && <small style={{ color: res.explanationMeta.source === "llm" ? "var(--ai)" : "var(--warning)" }}>{res.explanationMeta.source === "llm" ? `Explanation by ${res.explanationMeta.model} · numbers checked against the data` : `Standard text (AI not used: ${res.explanationMeta.error})`}</small>}</div>
          {res.critic && <div className="panel"><b style={{ fontSize: 16, lineHeight: "24px" }}>Critic agent</b><InfoButton title="The critic agent"><CriticInfo /></InfoButton>
            <small style={{ color: res.critic.source === "llm" ? "var(--ai)" : "var(--text-muted)" }}>{res.critic.source === "llm" ? `Review by ${res.critic.model}` : `Rule-based review${res.critic.error ? ` (LLM not used: ${res.critic.error})` : ""}`}</small></div>}
          <AgentTrace trace={res.trace ?? []} title="Calculation steps" />
          </details>
        </>}
        <SubmissionHistory log={log} />
      </div>
    </div>
  </div>);
}
