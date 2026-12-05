"use client";
import type { MapProps } from "@/modules/fleet/types";
import type { useFleetRoads } from "./useFleetRoads";
import { distanceLabel, durationLabel } from "./types";
export default function RoadPanel({ roads, navigation, onFit, embedded = false }: { roads: ReturnType<typeof useFleetRoads>; navigation: MapProps["navigation"]; onFit: () => void; embedded?: boolean }) {
  const current = roads.results.navigation, route = current?.route;
  const connection = roads.selectedSeaConnection;
  return <details className={`road-panel${embedded ? " road-panel-embedded" : ""}`} open>
    <summary className="road-panel-toggle">{embedded ? "Directions" : "Road navigation"}</summary>
    <div className="road-panel-title"><b>{navigation ? navigation.vehicle.id : connection ? "Road & sea connection" : "Road network"}</b>{navigation?.stops.length || connection ? <button type="button" onClick={onFit}>Fit route</button> : null}</div>
    <div role="status" aria-live="polite">
      {connection ? <ol className="road-stops"><li>{connection.fromHub.name}</li><li>{connection.originPort.name}</li><li>{connection.destinationPort.name}</li><li>{connection.toHub.name}</li></ol> : navigation ? !navigation.stops.length ? <p>No stops on the current dispatch route.</p> : route ? <>
        <p className="road-summary">{distanceLabel(route.distanceMeters)} <span>·</span> {durationLabel(route.durationSeconds)}</p>
        <p>{navigation.stops.length} stops · {route.provider} driving route</p>
      </> : <p>{current?.error || "Finding roads for this route…"}</p> : <p>{roads.loading ? "Loading hub road connections…" : "Choose a vehicle on the map or in the Vehicles list to see its delivery route."}</p>}
    </div>
    {navigation?.vehicle.broken && <p className="road-warning">Vehicle unavailable · planned route preview</p>}
    {navigation && navigation.stops.length > 0 && <details><summary>Ordered stops ({navigation.stops.length})</summary><ol className="road-stops">{navigation.stops.map((stop, index) => <li key={index}>{stop.label}</li>)}</ol></details>}
    {route && <details><summary>Turn-by-turn directions ({route.steps.length})</summary>{route.steps.length ? <ol className="road-directions">{route.steps.map((step, index) => <li key={index}><span>{step.instruction}</span><small>{distanceLabel(step.distanceFromStart)} from start</small></li>)}</ol> : <p>Directions were not supplied for this route.</p>}</details>}
    {!!roads.errors.length && <details className="road-warning"><summary>Connection details ({roads.errors.length})</summary><ul className="road-errors">{roads.errors.map((request) => <li key={request.id}><b>{request.label || request.id}</b><span>{roads.results[request.id]?.error}</span></li>)}</ul>{!!roads.retryableErrors.length && <button type="button" onClick={roads.retry}>Retry failed connections ({roads.retryableErrors.length})</button>}</details>}
  </details>;
}
