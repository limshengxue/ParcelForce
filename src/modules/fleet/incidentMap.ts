import type { Zone } from "@/shared/types";
import type { MapIncident } from "./types";

/** Keep the source marker on the reported geometry, separate from its estimated influence circle. */
export function incidentMarkerLocation(incident: MapIncident): { lat: number; lng: number } {
  const geometry = incident.sourceData?.geometry;
  const coordinate = geometry?.type === "Point" ? geometry.coordinates : geometry?.coordinates[0];
  return coordinate ? { lat: coordinate[1], lng: coordinate[0] } : { lat: incident.lat, lng: incident.lng };
}

/** Plain text only: map libraries must not interpret provider descriptions as HTML. */
export function incidentTooltip(incident: MapIncident): string {
  const source = incident.sourceData;
  const details = [incident.source === "tomtom" ? "TomTom" : "Manual simulation", incident.label];
  if (source) {
    if (source.description !== incident.label) details.push(source.description);
    details.push(`Reported delay ${(source.delaySeconds / 60).toLocaleString(undefined, { maximumFractionDigits: 2 })} min`);
  }
  if (incident.zone) details.push(`Estimated influence ${incident.zone.radiusKm.toLocaleString(undefined, { maximumFractionDigits: 2 })} km radius; endpoint approximation, not a verified road match`);
  return details.join(" · ");
}

/** A geographic circle on the earth, not a screen-space radius or an animated ring. */
export function incidentCircle(zone: Zone): { type: "Polygon"; coordinates: [number, number][][] } {
  const radians = Math.PI / 180;
  const latitude = zone.lat * radians, longitude = zone.lng * radians, angularRadius = zone.radiusKm / 6371;
  const coordinates: [number, number][] = [];
  const sinLat = Math.sin(latitude), cosLat = Math.cos(latitude), sinRadius = Math.sin(angularRadius), cosRadius = Math.cos(angularRadius);
  for (let index = 0; index < 64; index++) {
    const bearing = index / 64 * Math.PI * 2;
    const lat = Math.asin(sinLat * cosRadius + cosLat * sinRadius * Math.cos(bearing));
    const lng = longitude + Math.atan2(Math.sin(bearing) * sinRadius * cosLat, cosRadius - sinLat * Math.sin(lat));
    coordinates.push([lng / radians, lat / radians]);
  }
  coordinates.push(coordinates[0]);
  return { type: "Polygon", coordinates: [coordinates] };
}
