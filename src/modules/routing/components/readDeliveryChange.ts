/** Legacy session logs contain mock SAP lines, not external delivery confirmations. */
export function readDeliveryChange(line: string) {
  const match = line.match(/^PATCH \/sap\/ewm\/outbound-deliveries\/(\S+)\s+\{ (.*) \}\s+→ 200 OK \(mock\)$/);
  if (!match) return { id: "Unknown parcel", label: "Details unavailable", vehicle: null, hub: null, unassigned: false };
  const [, id, detail] = match;
  const vehicle = detail.match(/driver ([^\s,]+) → ([^\s,]+)/);
  const hub = detail.match(/hub ([^\s,]+) → ([^\s,]+)/);
  const unassigned = /\bleft unassigned\b/.test(detail);
  return {
    id, unassigned,
    label: unassigned ? "No vehicle assigned" : vehicle && hub ? "Vehicle and hub changed" : vehicle ? "Vehicle changed" : hub ? "Hub changed" : "Other change",
    vehicle: vehicle ? `${vehicle[1]} → ${vehicle[2]}` : null,
    hub: hub ? `${hub[1]} → ${hub[2]}` : null,
  };
}
