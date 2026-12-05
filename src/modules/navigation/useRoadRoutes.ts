"use client";
import { useEffect, useState } from "react";
import { routeKey, type MapPoint, type RoadResult } from "./types";

export interface RouteRequest { id: string; points: MapPoint[]; label?: string }
export type RouteState = RoadResult | { route?: never; error?: never; retryable?: never };
const cache = new Map<string, { value: RoadResult; expires: number }>();
const pending = new Map<string, Promise<RoadResult>>();
let active = 0;
const waiting: (() => void)[] = [];
async function load(points: MapPoint[], priority = false): Promise<RoadResult> {
  const key = routeKey(points), saved = cache.get(key);
  if (saved && saved.expires > Date.now()) return saved.value;
  const existing = pending.get(key);
  if (existing) return existing;
  const job = (async () => {
    if (active >= 2) await new Promise<void>((resolve) => priority ? waiting.unshift(resolve) : waiting.push(resolve));
    else active++;
    try {
      const response = await fetch("/api/road-routes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ points }), signal: AbortSignal.timeout(55_000) });
      const data = await response.json() as RoadResult;
      const value: RoadResult = data.error ? data : response.ok && data.route ? data : { error: "The road route could not be loaded." };
      cache.set(key, { value, expires: Date.now() + (value.route ? 6 * 60 * 60_000 : 30_000) });
      if (cache.size > 256) cache.delete(cache.keys().next().value!);
      return value;
    } catch { return { error: "The road route could not be loaded. Retry shortly." }; }
    finally { const next = waiting.shift(); if (next) next(); else active--; }
  })();
  pending.set(key, job);
  try { return await job; } finally { pending.delete(key); }
}
export function useRoadRoutes(requests: RouteRequest[]) {
  const signature = JSON.stringify(requests), [revision, setRevision] = useState(0);
  const [snapshot, setSnapshot] = useState<{ signature: string; results: Record<string, RouteState> }>({ signature: "", results: {} });
  useEffect(() => {
    const current = JSON.parse(signature) as RouteRequest[];
    let cancelled = false;
    setSnapshot({ signature, results: {} });
    for (const request of current) void load(request.points, request.id === "navigation").then((result) => {
      if (!cancelled) setSnapshot((s) => ({ signature, results: { ...s.results, [request.id]: result } }));
    });
    return () => { cancelled = true; };
  }, [signature, revision]);
  const results = snapshot.signature === signature ? snapshot.results : {};
  const loading = requests.some((request) => !results[request.id]);
  const errors = requests.filter((request) => results[request.id]?.error);
  const retryableErrors = errors.filter((request) => results[request.id]?.retryable !== false);
  const retry = () => {
    for (const request of retryableErrors) cache.delete(routeKey(request.points));
    setRevision((r) => r + 1);
  };
  return { results, loading, errors, retryableErrors, retry };
}
