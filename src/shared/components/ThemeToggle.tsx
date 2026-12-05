"use client";
import { useEffect, useState } from "react";

export default function ThemeToggle() {
  const [dark, setDark] = useState(true);
  useEffect(() => { setDark(document.documentElement.dataset.theme !== "light"); }, []);
  const label = dark ? "Switch to light mode" : "Switch to dark mode";
  const toggle = () => {
    const next = dark ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    setDark(next === "dark");
    try { localStorage.setItem("rforce-theme", next); } catch { /* Storage can be disabled by browser privacy settings. */ }
  };
  return <button type="button" className="nav-icon-button" aria-label={label} title={label} aria-pressed={dark} onClick={toggle}>
    <svg aria-hidden="true" viewBox="0 0 24 24">{dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5 19 19 M5 19l1.5-1.5 M17.5 6.5 19 5" /></> : <path d="M20.5 13A8.5 8.5 0 0 1 11 3.5 8.5 8.5 0 1 0 20.5 13Z" />}</svg>
  </button>;
}
