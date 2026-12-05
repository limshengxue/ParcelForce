"use client";
import Link from "next/link";
import Image from "next/image";
import parcelForceIcon from "@/assets/icon.png";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import ThemeToggle from "./ThemeToggle";
import DemoTools from "@/modules/recovery/components/DemoTools";
import { useReviewCount } from "@/modules/recovery/useReviewCount";
import { isSupabaseConfigured } from "@/lib/supabase/client";
const items = [
  { href: "/fleet", label: "Live fleet", icon: "M3 6h11v11H3z M14 10h4l3 4v3h-7 M5 17v3h3v-3 M16 17v3h3v-3" },
  { href: "/routes", label: "Route optimizer", icon: "M5 4v4h4V4z M15 16v4h4v-4z M7 8v5a3 3 0 0 0 3 3h7 M17 16v-5a3 3 0 0 0-3-3h-1" },
  { href: "/tower", label: "Flow Bot", icon: "M12 3v18 M7 21h10 M8 11l4-8 4 8 M6 8a8 8 0 0 0 0 8 M18 8a8 8 0 0 1 0 8" },
  { href: "/policies", label: "Manage Policy", icon: "M9 4H5v17h14V4h-4 M9 3h6v4H9z M8 11h8 M8 15h5" },
  { href: "/driver", label: "Driver simulator", icon: "M3 7h12v10H3z M15 10h3l3 4v3h-6 M5 17v3h3v-3 M16 17v3h3v-3 M7 7V4h4v3" },
  { href: "/customer", label: "Customer simulator", icon: "M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10 M7 5l10 4" },
];
export default function Nav() {
  const p = usePathname();
  const reviewCount = useReviewCount();
  const [collapsed, setCollapsed] = useState(false);
  const [on, setOn] = useState<boolean | null>(null);
  const [llm, setLlm] = useState<{ configured: boolean; model: string } | null>(null);
  const [db, setDb] = useState<{ ok: boolean; problem?: string | null; hubs?: number } | null>(null);
  useEffect(() => {
    const ping = () => fetch("/api/solver-status").then((r) => r.json()).then((j) => setOn(!!j.online)).catch(() => setOn(false));
    const pingDb = () => fetch("/api/db-status").then((r) => r.json()).then((j) => setDb({ ok: !!j.ok, problem: j.problem, hubs: j.tables?.hubs })).catch(() => setDb({ ok: false, problem: "status check failed" }));
    fetch("/api/llm-status").then((r) => r.json()).then((j) => setLlm({ configured: !!j.configured, model: j.model })).catch(() => {});
    ping(); pingDb(); const t = setInterval(() => { ping(); pingDb(); }, 10000); return () => clearInterval(t);
  }, []);
  const solverStatus = `OR-Tools ${on === null ? "checking…" : on ? "online" : "offline (fallback)"}`;
  const llmStatus = `LLM: ${llm?.configured ? llm.model : "off (template)"}`;
  const dbReady = db?.ok && isSupabaseConfigured;
  const dataStatus = `Data: ${!db ? "checking…" : dbReady ? "Supabase" : "mock"}`;
  const dbProblem = db && !dbReady ? db.ok && !isSupabaseConfigured ? "Server connects, but the browser has no NEXT_PUBLIC_ keys. Check .env.local and restart." : db.problem : null;
  return (<nav className={`nav${collapsed ? " collapsed" : ""}`} aria-label="Main navigation">
    <div className="nav-header">
      <h1 className="nav-brand" aria-label="Parcel-Force">
        <Image className="nav-brand-icon" src={parcelForceIcon} alt="" width={32} height={32} />
        <span className="nav-label">Parcel-Force</span>
      </h1>
      <button className="nav-toggle" type="button" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"} aria-expanded={!collapsed} aria-controls="sidebar-content" onClick={() => setCollapsed((value) => !value)}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d={collapsed ? "m9 5 7 7-7 7" : "m15 5-7 7 7 7"} /></svg>
      </button>
    </div>
    <div className="nav-content" id="sidebar-content">
      <div className="nav-links">{items.map((i) => {
        const active = p.startsWith(i.href);
        const link = <Link key={i.href} href={i.href} aria-label={i.label} aria-current={active ? "page" : undefined} title={collapsed ? i.label : undefined} className={active ? "on" : ""}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d={i.icon} /></svg><span className="nav-label">{i.label}</span>
        </Link>;
        if (i.href !== "/routes") return link;
        const reviewLabel = reviewCount === 1 ? "1 request needs operator review" : `${reviewCount} requests need operator review`;
        return <div key={i.href} className="nav-route-item">
          {link}
          {reviewCount !== null && reviewCount > 0 && <Link href="/routes?requests=review" scroll={false} className="nav-review-badge" aria-label={reviewLabel} title={reviewLabel}>
            {reviewCount > 99 ? "99+" : reviewCount}
          </Link>}
        </div>;
      })}</div>
      <div className="nav-footer">
        <div className="nav-utilities" role="group" aria-label="Display and demo tools">
          <DemoTools />
          <ThemeToggle />
        </div>
      <div className="nav-status">
        <div className="nav-status-item" role="img" aria-label={solverStatus} title={solverStatus}>
          <i className="dot" style={{ background: on ? "var(--success)" : on === false ? "var(--warning)" : "var(--text-muted)" }} /><span className="nav-label">{solverStatus}</span>
        </div>
        <div className="nav-status-item" role="img" aria-label={llmStatus} title={`${llmStatus}. ${llm?.configured ? "Open /api/llm-status?test=1 to verify" : "Set LLM_API_KEY (see README)"}`}>
          <i className="dot" style={{ background: llm?.configured ? "var(--ai)" : "var(--text-muted)" }} /><span className="nav-label">{llmStatus}</span>
        </div>
        <div className="nav-status-item" role="img" aria-label={dataStatus} title={dbProblem ? `${dataStatus}. ${dbProblem}` : dataStatus}>
          <i className="dot" style={{ background: dbReady ? "var(--success)" : db ? "var(--warning)" : "var(--text-muted)" }} /><span className="nav-label">{dataStatus}</span>
        </div>
        {dbProblem && <div className="nav-label" style={{ marginTop: 4, color: "var(--warning)" }}>{dbProblem}</div>}
      </div>
      </div>
    </div>
  </nav>);
}
