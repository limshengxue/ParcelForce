"use client";
import { Fragment } from "react";
import type { Option } from "@/shared/types";
import InfoButton from "@/shared/components/InfoButton";
import { BaselineInfo, ColorsInfo, OptionInfo } from "./infoContent";

const PARTS = [["D", "SLA delay", "var(--warning)"], ["C", "Transport", "var(--info)"], ["G", "Hub congestion", "var(--danger)"], ["R", "Change", "var(--text-muted)"]] as const;

export default function OptionComparison({ options, recommendedId, selectedId, onSelect, disabled }: {
  options: Option[];
  recommendedId: string;
  selectedId: string;
  onSelect: (id: string) => void;
  disabled: boolean;
}) {
  return <section className="panel resolve-comparison" aria-label="Compare plans">
    <div className="resolve-comparison-heading"><h3>Compare plans</h3><small>{options[0]?.score.n ?? 0} deliveries compared</small></div>
    <div className="resolve-table-scroll" role="region" aria-label="Plan comparison table" tabIndex={0}>
      <table className="resolve-table">
        <thead><tr><th scope="col">Plan</th><th scope="col">On time</th><th scope="col">Not served</th><th scope="col">Cost estimate · RM</th><th scope="col">Changes</th></tr></thead>
        <tbody>{options.map((option) => <Fragment key={option.id}>
          <tr className={selectedId === option.id ? "selected" : ""}>
            <th scope="row"><label><input type="radio" name="recovery-option" aria-label={`Choose ${option.title}`} checked={selectedId === option.id}
              disabled={disabled || !!option.violations?.length} onChange={() => onSelect(option.id)} />
              <span>{option.title}{option.id === recommendedId && <small className="resolve-recommended">Recommended plan</small>}</span></label></th>
            <td>{option.score.onTime}/{option.score.n}</td><td className={option.score.failed ? "late" : ""}>{option.score.failed}</td>
            <td>{option.score.raw.toFixed(0)}</td><td>{option.changes.length}</td>
          </tr>
          <tr className="resolve-plan-detail"><td colSpan={5}>
            {!!option.violations?.length && <p className="late">Blocked by policy · {option.violations.join(" · ")}</p>}
            <details><summary>Details · {option.title}</summary>
              <p>{option.note}<InfoButton title={option.title}>{option.id === "none" ? <BaselineInfo /> : <OptionInfo id={option.id} />}</InfoButton></p>
              <p>Priority score J: {option.score.total.toFixed(0)} · {option.savings >= 1 ? `${option.savings.toFixed(0)} lower than the current plan` : `${(-option.savings).toFixed(0)} higher than the current plan`}
                <InfoButton title="Score and cost details"><ColorsInfo /></InfoButton></p>
              <div className="costbar">{PARTS.map(([key, label, color]) => <div key={key} title={label} style={{ width: `${option.score[key] / (option.score.total || 1) * 100}%`, background: color }} />)}</div>
              <p>{PARTS.map(([key, label]) => <span className="resolve-cost-part" key={key}>{label} {option.score[key].toFixed(0)}</span>)} (weighted)</p>
              <p>Peak driver load {Math.round(option.score.peakDriver * 100)}% · peak hub load {Math.round(option.score.peakHub * 100)}%
                {option.solver && ` · ${option.solver === "ortools" ? "OR-Tools" : "Fallback solver"}`}</p>
              <small>This cost estimate includes transport, delay penalties, hub congestion and plan changes. Priority settings do not multiply this cost. J is a priority score.</small>
            </details>
          </td></tr>
        </Fragment>)}</tbody>
      </table>
    </div>
  </section>;
}
