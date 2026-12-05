import { importLibrary, setOptions } from "@googlemaps/js-api-loader";

export const googleMapsConfigured = Boolean(process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY?.trim());
export const googleMapId = process.env.NEXT_PUBLIC_GOOGLE_MAP_ID?.trim() || "DEMO_MAP_ID";
let libraries: Promise<void> | undefined;

export function loadGoogleMaps(): Promise<void> {
  if (!googleMapsConfigured) return Promise.reject(new Error("Google Maps is not configured."));
  if (!libraries) {
    setOptions({ key: process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY!.trim(), v: "weekly", language: "en", region: "MY", authReferrerPolicy: "origin" });
    libraries = Promise.all([importLibrary("maps"), importLibrary("marker")]).then(() => undefined);
  }
  return libraries;
}
