import type { AgentStep } from "@/shared/types";

/** Which agent did what, in what order, and how long it took. */
export default function AgentTrace({ trace, title = "Agent trace" }: { trace: AgentStep[]; title?: string }) {
  if (!trace?.length) return null;
  return (
    <details className="trace">
      <summary><b>{title}</b> <small style={{ color: "var(--text-muted)" }}>{trace.length} steps · {trace.reduce((a, t) => a + t.ms, 0)} ms</small></summary>
      {trace.map((t, i) => (
        <div key={i} className="trow">
          <i className="dot" aria-hidden="true" style={{ background: t.ok ? "var(--success)" : "var(--danger)" }} />
          <div style={{ flex: 1 }}><b>{t.agent}</b> <small style={{ color: "var(--text-muted)" }}>{t.role} · {t.ok ? "Completed" : "Failed"}</small><small style={{ display: "block", color: t.ok ? "var(--text-secondary)" : "var(--danger)" }}>{t.note}</small></div>
          <small style={{ color: "var(--text-muted)" }}>{t.ms} ms</small>
        </div>))}
    </details>
  );
}
