export default function FleetLegend() {
  const items = [
    ["hub", "Hub / centre"], ["vehicle", "Vehicle"], ["parcel", "Affected delivery"], ["incident", "Incident"],
    ["link", "Hub connection"], ["link sea", "Sea transfer"], ["port", "Freight port"],
    ["link rerouted", "Disrupted connection"], ["link navigation", "Selected route"], ["influence", "Estimated influence"],
  ];
  return <details className="fleet-layer-legend"><summary>Map key</summary><ul>{items.map(([kind, label]) => <li key={kind}><i className={`map-key ${kind}`} aria-hidden="true" />{label}</li>)}</ul><p>Green: normal / active · Amber: warning / delayed · Red: critical / down · Grey: idle</p></details>;
}
