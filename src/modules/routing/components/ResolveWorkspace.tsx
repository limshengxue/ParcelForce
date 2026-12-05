"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { fmtTime } from "@/shared/geo";
import { useCT } from "@/shared/store/ControlTower";
import type { AgentStep, Option } from "@/shared/types";
import type { RecoveryPreview } from "@/modules/recovery/types";
import RequestReview from "@/modules/recovery/components/RequestReview";
import { PRESETS } from "../engine/model";
import InfoButton from "@/shared/components/InfoButton";
import AgentTrace from "@/modules/agents/components/AgentTrace";
import RuleChips from "@/modules/agents/components/RuleChips";
import { BaselineInfo, ColorsInfo, CriticInfo, FormulaInfo, OptionInfo, PolicyInfo, PresetsInfo, RecommendInfo, SolverInfo, WriteBackInfo } from "./infoContent";

const RouteMap = dynamic(() => import("./RouteMap"), { ssr: false });
interface Resp extends RecoveryPreview { trace?: AgentStep[] }
const PARTS = [["D", "SLA delay", "var(--warning)"], ["C", "Transport", "var(--info)"], ["G", "Hub congestion", "var(--danger)"], ["R", "Change", "var(--text-muted)"]] as const;
const ICON = { block: "⛔", warn: "⚠", info: "ℹ" } as const;

function SolverBadge({ options }: { options: Option[] }) {
  const ran = options.filter((o) => o.solver), fb = ran.find((o) => o.solver === "fallback");
  return (<div style={{ float: "right", fontSize: 13, lineHeight: "20px", padding: "3px 10px", borderRadius: 999, color: fb ? "var(--warning)" : "var(--success)", background: fb ? "var(--warning-soft)" : "var(--success-soft)" }}>
    {fb ? `Fallback solver · ${fb.solverError ?? "service unreachable"}` : `OR-Tools · ${ran.length} solves`}<InfoButton title="Which solver ran?"><SolverInfo /></InfoButton></div>);
}

export default function ResolveWorkspace() {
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
  const appliedFor = useRef<string | null>(null);
  const approvalPending = useRef(false);
  const previewContext = useRef<{ fleet: typeof base; key: string; revision: number } | null>(null);

  const affected = base && view ? base.deliveries.filter((d) => view.del[d.id] === "critical" || view.del[d.id] === "delayed").sort((a, b) => (view.del[a.id] === "critical" ? 0 : 1) - (view.del[b.id] === "critical" ? 0 : 1)) : [];
  useEffect(() => { // ?d=DLV-1,DLV-2 or ?d=all (from the Fleet page or an "Ask the tower" suggestion)
    const d = sp.get("d"); if (!d || appliedFor.current === d) return;
    if (d === "all") { if (!affected.length) return; setSel(affected.map((x) => x.id)); } else setSel(d.split(","));
    appliedFor.current = d;
  }, [sp, affected.length]); // eslint-disable-line
  const targets = sel.filter((id) => affected.some((d) => d.id === id));
  const key = targets.join(","), rk = JSON.stringify(rules), requestKey = requestIds.join(",");
  const inputKey = `${key}:${preset}:${rk}:${requestKey}:${requestVersion}:${solveRequest}`;

  useEffect(() => {
    setRes(null); setApprovedOption(null);
    if (!base || (!targets.length && !requestIds.length)) { setBusy(false); return; }
    const ctl = new AbortController(); setBusy(true); setApplyError(null);
    fetch("/api/options", { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ targets, weights: PRESETS[preset], preset, rules, requestIds }) })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? "Recovery options could not be calculated.");
        return result as Resp;
      }).then((result) => {
        if (ctl.signal.aborted) return;
        previewContext.current = { fleet: base, key: inputKey, revision: authorityRevision };
        setRes(result); setPick(result.recommendedId); setBusy(false);
      }).catch((error: unknown) => {
        if (ctl.signal.aborted) return;
        setApplyError(error instanceof Error ? error.message : "Recovery options could not be calculated.");
        setBusy(false);
      });
    return () => ctl.abort();
  }, [key, preset, base, rk, requestKey, requestVersion, solveRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!base || !view) return <p role={dbWarning ? "alert" : "status"}>{dbWarning ?? "Loading saved fleet…"}</p>;
  const chosen = res?.options.find((o) => o.id === pick);
  const previewIsCurrent = previewContext.current?.fleet === base && previewContext.current?.key === inputKey && previewContext.current?.revision === authorityRevision;
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const compileSpecial = async () => {
    setCompiling(true);
    const r = await fetch("/api/agents/policy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: special, state: { fleet: base, policies, oneOff } }) }).then((x) => x.json()).catch(() => ({ status: "failed", summary: "The policy service could not be reached. Existing one-off rules are unchanged." }));
    setSpecialInfo(r); setCompiling(false); if (r.status === "ready") setOneOff(r.rules);
  };

  return (<>
    <h2>Route optimizer</h2>
    {dbWarning && <p role="alert">{dbWarning}</p>}
    <RequestReview selected={requestIds} onSelect={setRequestIds} onVersion={setRequestVersion} onRevision={setAuthorityRevision} />
    <div className="panel weights">
      <b style={{ fontSize: 16, lineHeight: "24px" }}>Priority</b><InfoButton title="Priority presets"><PresetsInfo /></InfoButton>
      {Object.entries(PRESETS).map(([k, p]) => <button key={k} className={`chip ${preset === k ? "on" : ""}`} onClick={() => setPreset(k)}>{p.label}</button>)}
      <small style={{ color: "var(--text-muted)" }}>J = {PRESETS[preset].w1}·D + {PRESETS[preset].w2}·C + {PRESETS[preset].w3}·G + {PRESETS[preset].w4}·R</small><InfoButton title="The cost formula (J)"><FormulaInfo w={PRESETS[preset]} /></InfoButton>
      <button className="btn" onClick={() => setSel(affected.map((d) => d.id))} disabled={!affected.length}>Resolve all affected ({affected.length})</button>
      <button className="chip" disabled={busy || applying || (!targets.length && !requestIds.length)} onClick={() => setSolveRequest((count) => count + 1)}>Recalculate recovery</button>
    </div>
    {res && !busy && !previewIsCurrent && <p role="status">Shared context changed. Recalculate recovery before approving. New unrelated messages do not automatically run the solver.</p>}

    <div className="panel">
      <b style={{ fontSize: 16, lineHeight: "24px" }}>Policies in force</b><InfoButton title="Policies and special requests"><PolicyInfo /></InfoButton>
      {rules.length ? <RuleChips rules={rules} /> : <small style={{ display: "block", color: "var(--text-muted)", fontSize: 13, lineHeight: "20px", marginTop: 4 }}>None. Add standing rules on the AI tower page, or a one-off request below.</small>}
      <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <input className="tarea" style={{ flex: 1, minWidth: 260 }} value={special} onChange={(e) => setSpecial(e.target.value)} onKeyDown={(e) => e.key === "Enter" && special.trim() && !compiling && compileSpecial()} placeholder="Special request for this resolve, e.g. don't use V-KLG-3 and keep priority-3 parcels with their drivers" />
        <button className="btn" disabled={compiling || !special.trim()} onClick={compileSpecial}>{compiling ? "Compiling…" : "Apply request"}</button>
        {oneOff.length > 0 && <button className="chip" onClick={() => { setOneOff([]); setSpecialInfo(null); }}>Clear one-off</button>}
      </div>
      {specialInfo && specialInfo.status !== "ready" && <small style={{ display: "block", color: "var(--warning)", marginTop: 6 }}>{specialInfo.question || specialInfo.summary} For a conversational clarification, use the AI tower.</small>}
      {specialInfo?.status === "ready" && <div style={{ marginTop: 6 }}>
        <small style={{ color: "var(--ai)" }}>One-off request compiled by {specialInfo.model}: {specialInfo.rules.length} rule(s) apply until cleared.</small>
        <RuleChips rules={specialInfo.rules} /></div>}
    </div>

    <div className="grid2">
      <div className="panel" style={{ maxHeight: 640, overflow: "auto" }}>
        <b style={{ fontSize: 16, lineHeight: "24px" }}>Affected deliveries</b>
        {affected.length === 0 && <p style={{ color: "var(--text-muted)" }}>No delayed deliveries. Select ready requests above, or simulate an incident on Live fleet.</p>}
        {affected.map((d) => { const p = view.score.perDelivery[d.id]; return (
          <label key={d.id} className="row"><input type="checkbox" checked={sel.includes(d.id)} onChange={() => toggle(d.id)} />
            <i className="dot" style={{ background: view.del[d.id] === "critical" ? "var(--danger)" : "var(--warning)" }} />
            <div style={{ flex: 1 }}><b>{d.id}</b><span style={{ marginLeft: 8, color: view.del[d.id] === "critical" ? "var(--danger)" : "var(--warning)", background: view.del[d.id] === "critical" ? "var(--danger-soft)" : "var(--warning-soft)", borderRadius: 999, padding: "2px 8px", fontSize: 13, lineHeight: "20px" }}>{view.del[d.id] === "critical" ? "Critical" : "Delayed"}</span><small>{d.vehicleId} · promise {fmtTime(d.promiseEnd)}{p?.eta == null ? " · stranded" : ` · ETA ${fmtTime(p.eta)}`}</small></div></label>); })}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 14, minWidth: 0 }}>
        {applying && <div className="panel" role="status">Saving the submitted solution…</div>}
        {lastSolution && <div className="panel" role="status" aria-live="polite" style={{ color: lastSolution.persisted ? "var(--success)" : "var(--warning)" }}>
          <b>{lastSolution.persisted ? `Saved to Supabase · solution ${lastSolution.id}` : "Solution save not confirmed"}</b>
          <small style={{ display: "block", fontSize: 13, lineHeight: "20px", marginTop: 6 }}>Submitted “{lastSolution.context.optionTitle}” ({lastSolution.context.optionId}) · {lastSolution.context.preset} · targets: {lastSolution.context.targets.join(", ")}</small>
          {!lastSolution.persisted && <small style={{ display: "block", fontSize: 13, lineHeight: "20px", marginTop: 6 }}>A local plan is not proof of persistence. Reload the saved fleet before retrying; some changes may have been saved.</small>}
        </div>}
        {applyError && <div className="panel" role="alert" style={{ color: "var(--danger)" }}>{applyError} <button className="chip" disabled={busy || applying} onClick={() => { void refreshFleet().catch((cause: unknown) => setApplyError(cause instanceof Error ? cause.message : "Saved state could not be loaded.")); }}>Reload saved state</button></div>}
        {!res && <div className="panel" role="status">{busy ? "Agents are evaluating the selected inputs…" : "Select affected deliveries or ready customer and driver requests to resolve."}</div>}
        {res && <>
          <div className="panel"><SolverBadge options={res.options} /><b style={{ fontSize: 16, lineHeight: "24px" }}>Agent recommendation{busy ? " (updating…)" : ""}</b><InfoButton title="How the recommendation is made"><RecommendInfo /></InfoButton><p style={{ margin: "6px 0 0" }}>{res.explanation}</p>
            {res.explanationMeta && <small style={{ color: res.explanationMeta.source === "llm" ? "var(--ai)" : "var(--warning)" }}>{res.explanationMeta.source === "llm" ? `Written by ${res.explanationMeta.model} · numbers verified against the data` : `Template text (LLM not used: ${res.explanationMeta.error})`}</small>}</div>
          {res.critic && <div className="panel"><b style={{ fontSize: 16, lineHeight: "24px" }}>Critic agent</b><InfoButton title="The critic agent"><CriticInfo /></InfoButton>
            {res.critic.flags.map((f, i) => <div key={i} className="flag" style={{ color: f.severity === "block" ? "var(--danger)" : f.severity === "warn" ? "var(--warning)" : "var(--info)", background: f.severity === "block" ? "var(--danger-soft)" : f.severity === "warn" ? "var(--warning-soft)" : "var(--info-soft)", padding: "6px 8px", borderRadius: 6, fontSize: 13, lineHeight: "20px" }}><span>{ICON[f.severity]}</span><span>{f.message}</span></div>)}
            <p style={{ margin: "6px 0 0" }}>{res.critic.review}</p>
            <small style={{ color: res.critic.source === "llm" ? "var(--ai)" : "var(--text-muted)" }}>{res.critic.source === "llm" ? `Review by ${res.critic.model}` : `Rule-based review${res.critic.error ? ` (LLM not used: ${res.critic.error})` : ""}`}</small></div>}
          <div className="optgrid">
            {res.options.map((o) => (
              <div key={o.id} className={`opt ${pick === o.id ? "sel" : ""}`} onClick={() => setPick(o.id)}>
                <b style={{ fontSize: 16, lineHeight: "24px" }}>{o.title}</b>{o.id === res.recommendedId && <span className="badge">Recommended</span>}<InfoButton title={o.title}>{o.id === "none" ? <BaselineInfo /> : <OptionInfo id={o.id} />}</InfoButton>
                {o.violations?.length ? <small style={{ color: "var(--danger)", fontSize: 13, lineHeight: "20px" }}>⛔ Rejected by policy: {o.violations.slice(0, 2).join("; ")}</small> : null}
                <small style={{ fontSize: 13, lineHeight: "20px" }}>{o.note}</small>
                <div className="j">J = RM {o.score.total.toFixed(0)} {o.savings >= 1 && <span className="okc">saves RM {o.savings.toFixed(0)}</span>}<InfoButton title="Reading J and the colour bar"><ColorsInfo /></InfoButton></div>
                <div className="costbar">{PARTS.map(([k, , c]) => <div key={k} style={{ width: `${(o.score[k] / (o.score.total || 1)) * 100}%`, background: c }} />)}</div>
                <small style={{ fontSize: 13, lineHeight: "20px" }}>{PARTS.map(([k, , c]) => <span key={k} style={{ marginRight: 8 }}><i className="dot" style={{ background: c, width: 8, height: 8, marginRight: 4 }} />{k} {o.score[k].toFixed(0)}</span>)} (weighted)</small>
                <small style={{ fontSize: 13, lineHeight: "20px" }}>Real cost RM {o.score.raw.toFixed(0)} (unweighted, comparable across presets)</small>
                <small style={{ fontSize: 13, lineHeight: "20px" }}>Peak driver load {Math.round(o.score.peakDriver * 100)}% · peak hub load {Math.round(o.score.peakHub * 100)}%</small>
                <small style={{ fontSize: 13, lineHeight: "20px" }}>{o.score.onTime}/{o.score.n} on time · {o.score.failed} failed · {o.changes.length} changes{o.solver ? ` · ${o.solver === "ortools" ? "OR-Tools" : "fallback solver"}` : ""}</small>
              </div>))}
          </div>
          {chosen && <div className="panel">
            <button className="btn" disabled={applying || busy || !previewIsCurrent || (!targets.length && !requestIds.length) || !res.approvalToken || approvedOption === chosen || !!chosen.violations?.length} onClick={async () => {
              if (approvalPending.current || busy || !previewIsCurrent || (!targets.length && !requestIds.length) || !res.approvalToken || approvedOption === chosen || chosen.violations?.length) return;
              const submittedOption = chosen;
              const submittedContext = { targets: [...targets], preset, weights: PRESETS[preset], recommendedId: res.recommendedId, explanation: res.explanation, options: res.options, rules, approvalToken: res.approvalToken };
              approvalPending.current = true;
              setApplying(true); setApplyError(null);
              try {
                const saved = await apply(submittedOption, submittedContext);
                if (saved) { setApprovedOption(submittedOption); setRequestIds([]); } else setApplyError("The solution save was not confirmed. Reload the saved fleet before retrying.");
              } catch (cause) { setApplyError(cause instanceof Error ? cause.message : "The solution save was not confirmed. Reload the saved fleet before retrying."); }
              finally { approvalPending.current = false; setApplying(false); }
            }}>
              {applying ? "Saving solution…" : chosen.id === "none" ? "Confirm “Do nothing” (monitor only)" : `Approve “${chosen.title}” and write back to SAP`}</button><InfoButton title="What “write back to SAP” does"><WriteBackInfo changes={chosen.changes} /></InfoButton>
            {chosen.violations?.length ? <small style={{ display: "block", color: "var(--danger)", fontSize: 13, lineHeight: "20px", marginTop: 6 }}>This option breaks an active policy and cannot be approved. Disable the policy or pick another option.</small> : null}
            {chosen.changes.slice(0, 6).map((c) => <small key={c.id} style={{ display: "block", color: "var(--text-muted)", fontSize: 13, lineHeight: "20px", marginTop: 4 }}>{c.id}: {c.text}</small>)}
            <p style={{ color: "var(--text-muted)", fontSize: 13 }}>After the approved plan is saved, affected customers and drivers receive updates automatically. View <Link href="/customer">Customer simulator</Link> or <Link href="/driver">Driver simulator</Link>. Inbox delivery, driver acknowledgement, and parcel handover are separate outcomes.</p>
          </div>}
          <AgentTrace trace={res.trace ?? []} title="Agent trace for this decision" />
          <div className="mapbox" style={{ minHeight: 380 }}>
            <div style={{ position: "absolute", bottom: 12, left: 12, zIndex: 500, display: "flex", gap: 12, flexWrap: "wrap", padding: "6px 10px", borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text-secondary)", fontSize: 13, lineHeight: "20px", pointerEvents: "none" }}><span>Solid: proposed routes</span><span>Dashed: prior plan</span></div>
            <RouteMap vehicles={view.eff.vehicles} deliveries={(chosen ?? res.options[0]).deliveries} beforeDeliveries={base.deliveries} before={base.plan} after={(chosen ?? res.options[0]).plan} beforeTasks={base.routeTasks} afterTasks={(chosen ?? res.options[0]).routeTasks} focus={new Set(res.ids)} />
          </div>
          <small style={{ color: "var(--text-muted)" }}>Road routes follow the displayed stop order. Road driving times exclude service stops; scores and delivery ETAs use the simulation model.</small>
        </>}
        {log.length > 0 && <div className="panel"><b style={{ fontSize: 16, lineHeight: "24px" }}>SAP write-back log</b><InfoButton title="Reading the write-back log"><WriteBackInfo changes={base.deliveries.length ? log.slice(0, 1).map((l) => { const m = l.match(/(DLV-\d+)\s+\{ (.*) \}/); return m ? { id: m[1], text: m[2] } : { id: "", text: l }; }) : []} /></InfoButton>{log.slice(0, 8).map((l, i) => <code key={i} style={{ display: "block", fontSize: 13, lineHeight: "20px", color: "var(--text-muted)", marginTop: 4 }}>{l}</code>)}</div>}
      </div>
    </div>
  </>);
}
