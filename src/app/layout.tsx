import "./globals.css";
import "leaflet/dist/leaflet.css";
import "@/modules/fleet/fleet-map.css";
import Nav from "@/shared/components/Nav";
import { ControlTowerProvider } from "@/shared/store/ControlTower";
import parcelForceIcon from "@/assets/icon.png";
export const metadata = {
  title: "Parcel-Force Control Tower",
  icons: { icon: parcelForceIcon.src, apple: parcelForceIcon.src },
};
export default function Root({ children }: { children: React.ReactNode }) {
  return (<html lang="en" data-theme="dark" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: 'try{document.documentElement.dataset.theme=localStorage.getItem("rforce-theme")==="light"?"light":"dark"}catch{}' }} /></head><body><ControlTowerProvider><div className="shell"><Nav /><main className="main">{children}</main></div></ControlTowerProvider></body></html>);
}
