"use client";
import { useEffect, useState } from "react";

/** Small "i" button that opens an explanation dialog. Safe to place inside clickable cards. */
export default function InfoButton({ title, tooltip, children }: { title: string; tooltip?: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [open]);
  return (<>
    <button type="button" className="info-btn" aria-label={`About: ${title}`} aria-description={tooltip} title={tooltip ?? "What does this mean?"} onClick={(e) => { e.stopPropagation(); setOpen(true); }}>i</button>
    {open && (
      <div className="overlay" onClick={(e) => { e.stopPropagation(); setOpen(false); }}>
        <div className="dialog" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
          <button type="button" className="chip" style={{ float: "right" }} onClick={() => setOpen(false)}>Close ✕</button>
          <h3>{title}</h3>{children}
        </div>
      </div>)}
  </>);
}
