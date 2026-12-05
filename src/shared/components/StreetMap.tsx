"use client";

import { useEffect, useRef, useState } from "react";
import { DomEvent } from "leaflet";
import { TileLayer, useMap, ZoomControl } from "react-leaflet";

/** Shared basemap and controls for fleet and route comparison views. */
export default function StreetMap({ onFit, fitLabel = "Fit routes", appearance, controlsVisible = true, zoomVisible = true }: { onFit: () => void; fitLabel?: string; appearance?: "light" | "dark"; controlsVisible?: boolean; zoomVisible?: boolean }) {
  const map = useMap();
  const controls = useRef<HTMLDivElement>(null);
  // The light street map intentionally stays light inside the dark application shell.
  const [localTheme, setTheme] = useState<"light" | "dark">("light");
  const theme = appearance ?? localTheme;
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    const container = map.getContainer();
    container.dataset.mapStyle = theme;
    container.dataset.mapFallback = String(fallback);
  }, [map, theme, fallback]);

  useEffect(() => {
    const element = controls.current;
    if (!element) return;
    DomEvent.disableClickPropagation(element);
    DomEvent.disableScrollPropagation(element);
    return () => { DomEvent.off(element); };
  }, []);

  return <>
    {fallback ? <TileLayer
      key="fallback"
      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      maxZoom={19}
      attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    /> : <TileLayer
      key={theme}
      url={`/api/map-tiles?theme=${theme}&z={z}&x={x}&y={y}`}
      maxZoom={22}
      keepBuffer={2}
      updateWhenIdle
      attribution='&copy; <a href="https://www.tomtom.com/legal/copyrights/">TomTom</a>'
      eventHandlers={{ tileerror: () => setFallback(true) }}
    />}
    <div ref={controls} className={`street-map-controls${controlsVisible ? "" : " street-map-controls-hidden"}`}>
      <div className="street-map-toolbar" role="group" aria-label="Map appearance">
        <button type="button" aria-pressed={theme === "light"} onClick={() => setTheme("light")}>Map</button>
        <button type="button" aria-pressed={theme === "dark"} onClick={() => setTheme("dark")}>Dark</button>
      </div>
      <button type="button" className="street-map-fit" onClick={onFit} aria-label={fitLabel} title={fitLabel}>
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" /><circle cx="12" cy="12" r="4" /></svg>
      </button>
    </div>
    {fallback && <span className="street-map-fallback-notice" role="status">Street map unavailable. Showing OpenStreetMap.</span>}
    {zoomVisible && <ZoomControl position="bottomright" />}
  </>;
}
