const paths = {
  menu: "M4 6h16M4 12h16M4 18h16",
  search: "m20 20-5-5M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0",
  hub: "m3 10 9-6 9 6v10H3ZM9 20v-7h6v7",
  vehicle: "M3 6h11v11H3ZM14 10h4l3 4v3h-7M8 17a2 2 0 1 1-4 0m16 0a2 2 0 1 1-4 0",
  parcel: "m3 7 9-4 9 4v10l-9 4-9-4ZM3 7l9 5 9-5M12 12v9M7 5l10 5",
  incident: "m12 3 10 18H2ZM12 9v5M12 17h.01",
  close: "m6 6 12 12M6 18 18 6",
  back: "m12 5-7 7 7 7M5 12h15",
  chevron: "m9 5 7 7-7 7",
  fit: "M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8",
  layers: "m12 3 10 6-10 6L2 9ZM2 14l10 6 10-6",
  route: "M7 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6M17 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6M7 9v5a4 4 0 0 0 4 4h3",
  overview: "M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z",
  clear: "M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7",
} as const;

export type MapIconName = keyof typeof paths;
export default function MapIcon({ name }: { name: MapIconName }) {
  return <svg className="fleet-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}
