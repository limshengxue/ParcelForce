import { readDeliveryChange } from "./readDeliveryChange";

export default function SubmissionHistory({ log }: { log: string[] }) {
  if (!log.length) return null;
  return <details className="panel resolve-evidence resolve-history">
    <summary>Recent delivery changes ({log.length})</summary>
    <p className="resolve-history-note">Changes recorded in this session. SAP updates are simulated.</p>
    <ol aria-label="Recorded delivery changes">
      {log.map((line, index) => {
        const change = readDeliveryChange(line);
        return <li key={index}>
          <div><strong>{change.id}</strong><span className={change.unassigned ? "resolve-history-warning" : ""}>{change.label}</span></div>
          {change.vehicle && <p><span>Vehicle</span> {change.vehicle}</p>}
          {change.hub && <p><span>Hub</span> {change.hub}</p>}
          {change.unassigned && <p className="resolve-history-warning">Check the current plan. This record has no assigned vehicle.</p>}
        </li>;
      })}
    </ol>
    <p className="resolve-history-note">These records do not confirm parcel handover or delivery.</p>
    <details><summary>Technical log</summary>{log.map((line, index) => <code key={index}>{line}</code>)}</details>
  </details>;
}
