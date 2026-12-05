import type { ChatToolResult } from "../chatTypes";
import { MENTION_LABELS } from "../mentions";
import type { ResolvedMention } from "../mentions";

type DeliveryRow = { id: string; priority?: number; status?: string; vehicle?: string; hub?: string; promise?: string; eta?: string; lateMin?: number };
type OptionRow = { id: string; title: string; J: number; realCostRM: number; onTime: string; failed: number; moves: number; peakDriverPct: number; peakHubPct: number; violations?: string[] };
interface ToolOutput extends DeliveryRow {
  error?: string; note?: string; why?: string; atHub?: boolean; units?: number;
  deliveries?: number | DeliveryRow[]; ok?: number; delayed?: number; critical?: number; systemJ?: number;
  totalHubs?: number; totalVehicles?: number; scheduledDeliveries?: number;
  vehiclesDown?: string[]; incidents?: { id: string; label: string; source: "tomtom" | "simulation"; lifecycle: "active" }[];
  activePolicies?: { id: string; text: string; rules: string[] }[]; oneOffConstraints?: string[];
  busiestHubs?: { id: string; name: string; loadPct: number; down: boolean }[];
  matching?: number; shown?: number; incident?: string; affected?: number;
  affectedByPriority?: { p1: number; p2: number; p3: number };
  sample?: { id: string; status: string }[]; recommended?: OptionRow | null;
  options?: OptionRow[]; targets?: number; preset?: string; rulesApplied?: string[];
  recommendedId?: string | null; topChanges?: { id: string; text: string }[];
  entities?: ResolvedMention[];
}
const TITLES = { state_summary: "Fleet overview", entity_summary: "Selected entities · verified at request time", list_deliveries: "Delivery list", explain_delivery: "Delivery explanation", what_if: "What-if preview · no fleet changes", resolve: "Resolve preview · not applied" };

function DeliveryTable({ rows }: { rows: DeliveryRow[] }) {
  return <div className="tower-table-scroll" tabIndex={0} role="region" aria-label="Delivery results"><table><caption className="tower-sr-only">Verified delivery results</caption><thead><tr><th>Delivery</th><th>Priority</th><th>Status</th><th>Vehicle / hub</th><th>ETA / promise</th><th>Late</th></tr></thead><tbody>{rows.slice(0, 30).map((row) => <tr key={row.id}><th scope="row">{row.id}</th><td>{row.priority ?? "—"}</td><td>{row.status ?? "—"}</td><td>{row.vehicle ?? "—"}<br />{row.hub}</td><td>{row.eta ?? "—"}<br />{row.promise}</td><td>{row.lateMin === undefined ? "—" : `${row.lateMin} min`}</td></tr>)}</tbody></table></div>;
}

function OptionTable({ rows, recommendedId, showScoreAndCapacity }: { rows: OptionRow[]; recommendedId?: string; showScoreAndCapacity: boolean }) {
  return <div className="tower-table-scroll" tabIndex={0} role="region" aria-label="Route option results"><table>
    <caption className="tower-sr-only">Verified route option comparison</caption>
    <thead><tr>
      <th>Option</th>{showScoreAndCapacity && <th>Score J</th>}<th>Cost estimate · RM</th><th>On time</th><th>Not served</th><th>Changes</th>{showScoreAndCapacity && <th>Peak driver / hub</th>}
    </tr></thead>
    <tbody>{rows.slice(0, 8).map((row) => <tr key={row.id}>
      <th scope="row">{row.title}{row.id === recommendedId && <small>Recommended plan</small>}{!!row.violations?.length && <small>{row.violations.slice(0, 8).join("; ")}</small>}</th>
      {showScoreAndCapacity && <td>{row.J}</td>}<td>{row.realCostRM}</td><td>{row.onTime}</td><td>{row.failed}</td><td>{row.moves}</td>{showScoreAndCapacity && <td>{row.peakDriverPct}% / {row.peakHubPct}%</td>}
    </tr>)}</tbody>
  </table></div>;
}

export default function ChatResults({ results }: { results: ChatToolResult[] }) {
  return <div className="tower-results">{results.slice(0, 8).map((tool) => {
    // Only server-issued, allowlisted deterministic tool outputs reach this boundary.
    const result = (tool.result && typeof tool.result === "object" ? tool.result : {}) as ToolOutput;
    return <section className="tower-result" key={tool.id} aria-label={TITLES[tool.tool]}>
      <h4>{TITLES[tool.tool]}</h4>
      {tool.error || result.error ? <p className="tower-error">{tool.error || result.error}</p> : <>
        {result.note && <p>{result.note}</p>}
        {tool.tool === "entity_summary" && result.entities?.map(({ ref, record, relatedDeliveryCount, relatedDeliveryIds }) => <div key={`${ref.kind}:${ref.id}`}>
          <h5>{MENTION_LABELS[ref.kind]} · {ref.label}</h5>
          <p><b>ID:</b> {ref.id}{ref.kind === "driver" ? ` · Driver–vehicle assignment: ${ref.assignment}` : ""}</p>
          <dl className="tower-metrics">{Object.entries(record).map(([key, value]) => <div key={key}><dt>{key.replace(/([a-z])([A-Z])/g, "$1 $2")}</dt><dd>{value === null ? "Not recorded" : typeof value === "boolean" ? value ? "Yes" : "No" : String(value)}</dd></div>)}</dl>
          <p><b>Related deliveries:</b> {relatedDeliveryCount}{relatedDeliveryIds.length ? ` · ${relatedDeliveryIds.join(", ")}` : ""}{relatedDeliveryCount > relatedDeliveryIds.length ? " · Some related IDs are shown" : ""}</p>
        </div>)}
        {tool.tool === "state_summary" && <>
          <dl className="tower-metrics">{[["Hubs / centres", result.totalHubs], ["Vehicles", result.totalVehicles], ["Deliveries", result.deliveries], ["Scheduled / held", result.scheduledDeliveries], ["On time", result.ok], ["Delayed", result.delayed], ["Critical", result.critical], ["System score J", result.systemJ]].map(([label, value]) => <div key={String(label)}><dt>{String(label)}</dt><dd>{typeof value === "number" ? value : "—"}</dd></div>)}</dl>
          <p><b>Vehicles down:</b> {result.vehiclesDown?.join(", ") || "None"}</p>
          {!!result.incidents?.length && <div><b>Active incidents</b><ul>{result.incidents.slice(0, 20).map((incident) => <li key={incident.id}>{incident.label} · {incident.source === "tomtom" ? "TomTom report" : "Confirmed simulation"}</li>)}</ul></div>}
          {!!result.busiestHubs?.length && <div><b>Busiest hubs</b><ul>{result.busiestHubs.slice(0, 4).map((hub) => <li key={hub.id}>{hub.name} ({hub.id}): {hub.loadPct}% load{hub.down ? " · offline" : ""}</li>)}</ul></div>}
          <b>Active saved policies</b>{result.activePolicies?.length ? <ul>{result.activePolicies.slice(0, 24).map((policy) => <li key={policy.id}>{policy.text}</li>)}</ul> : <p>None</p>}
          {!!result.oneOffConstraints?.length && <div><b>Temporary rules</b><ul>{result.oneOffConstraints.slice(0, 24).map((rule, i) => <li key={i}>{rule}</li>)}</ul></div>}
        </>}
        {tool.tool === "list_deliveries" && <><p>Showing {result.shown ?? 0} of {result.matching ?? 0} matching deliveries.</p>{Array.isArray(result.deliveries) && <DeliveryTable rows={result.deliveries} />}</>}
        {tool.tool === "explain_delivery" && <><p>{result.why}</p><DeliveryTable rows={[result]} /><p>{result.atHub ? "At hub" : "On route"}{result.units !== undefined ? ` · ${result.units} units` : ""}</p></>}
        {tool.tool === "what_if" && <>
          <p><b>{result.incident}</b></p><p>{result.affected ?? 0} affected deliveries</p>
          {!!result.affected && result.affectedByPriority && <p>{([1, 2, 3] as const).flatMap((priority) => {
            const count = result.affectedByPriority?.[`p${priority}`];
            return count ? [`Priority ${priority}: ${count}`] : [];
          }).join(" · ")}</p>}
          {!!result.sample?.length && <p>Sample: {result.sample.slice(0, 6).map((d) => `${d.id} (${d.status})`).join(", ")}</p>}
        </>}
        {tool.tool === "resolve" && <>
          {result.targets !== undefined && <p>{result.targets} selected deliveries · {result.preset}</p>}
          {!!result.rulesApplied?.length && <><b>Active rules</b><ul>{result.rulesApplied.slice(0, 24).map((rule, i) => <li key={i}>{rule}</li>)}</ul></>}
          {!!result.topChanges?.length && <><b>Proposed changes</b><ul>{result.topChanges.slice(0, 6).map((change, i) => <li key={`${change.id}-${i}`}><b>{change.id}:</b> {change.text}</li>)}</ul></>}
        </>}
        {!!result.options?.length && <OptionTable rows={result.options} recommendedId={result.recommendedId ?? result.recommended?.id} showScoreAndCapacity={tool.tool !== "what_if"} />}
      </>}
    </section>;
  })}</div>;
}
