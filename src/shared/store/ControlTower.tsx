"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { repo } from "@/lib/supabase/repo";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { mockDeliveries, mockHubs, mockLanes, mockPlan, mockVehicles, NOW_MIN } from "@/lib/mock/seed";
import { INCIDENT_CATALOG, INCIDENT_CATEGORIES, pickTemplate, toIncident, type IncidentTemplate } from "@/config/simulation";
import { derive, type Derived } from "@/modules/routing/engine/model";
import { detectIssues } from "@/modules/routing/engine/issues";
import { sapLine, type DecisionCtx } from "@/modules/routing/engine/solutionPayload";
import type { RecoveryPage, RecoverySnapshot } from "@/modules/recovery/types";
import type { FleetState, IncidentCategory, Option, Policy, PolicyRule } from "@/shared/types";

interface CT {
  base: FleetState | null; view: Derived | null; log: string[]; dbWarning: string | null; operationError: string | null;
  lastSolution: { id: string | null; persisted: boolean; context: { optionId: string; optionTitle: string; targets: string[]; preset: string } } | null;
  policies: Policy[]; oneOff: PolicyRule[]; rules: PolicyRule[]; // rules = active policies + one-off request
  setOneOff: (r: PolicyRule[]) => void;
  refreshPolicies: () => Promise<void>; togglePolicy: (id: string) => Promise<boolean>; removePolicy: (id: string) => Promise<boolean>;
  recovery: RecoverySnapshot | null;
  replaceFleet: (fleet: FleetState) => void; refreshFleet: () => Promise<void>;
  inject: (category: IncidentCategory) => Promise<void>; injectRandom: () => Promise<void>; clear: () => Promise<void>;
  apply: (o: Option, ctx: DecisionCtx & { approvalToken: string }) => Promise<boolean>;
}
const Ctx = createContext<CT>(null!);
export const useCT = () => useContext(Ctx);

const send = (url: string, method: "POST" | "PATCH" | "DELETE", body: unknown) =>
  fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({ persisted: false }));

export function ControlTowerProvider({ children }: { children: React.ReactNode }) {
  const [base, setBase] = useState<FleetState | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<IncidentTemplate[]>([]);
  const [dbWarning, setDbWarning] = useState<string | null>(null);
  const [operationError, setOperationError] = useState<string | null>(null);
  const [lastSolution, setLast] = useState<CT["lastSolution"]>(null);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [oneOff, setOneOff] = useState<PolicyRule[]>([]);
  const [recovery, setRecovery] = useState<RecoverySnapshot | null>(null);
  const fleetSignature = useRef("");
  const loadSequence = useRef(0);
  const resetRevision = useRef<number | undefined>(undefined);
  const approvalOperation = useRef<{ key: string; id: string } | null>(null);
  const canPersist = useRef(true); // false while Supabase is empty/unseeded, so we don't fire writes that would fail on foreign keys
  const session = useRef(typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Date.now()));
  const source = useRef({});
  const notifyRecovery = () => window.dispatchEvent(new CustomEvent("recovery-updated", { detail: { source: source.current } }));

  const acceptSnapshot = useCallback((snapshot: RecoverySnapshot) => {
    const reset = snapshot.state.resetRevision ?? 0;
    if (resetRevision.current !== undefined && resetRevision.current !== reset) {
      setLog([]); setLast(null); setOneOff([]); approvalOperation.current = null;
    }
    resetRevision.current = reset;
    const signature = JSON.stringify(snapshot.fleet);
    if (signature !== fleetSignature.current) {
      fleetSignature.current = signature;
      setBase(snapshot.fleet);
    }
    setRecovery(snapshot);
    canPersist.current = true;
    setDbWarning(null);
  }, []);
  const reloadFleet = useCallback(async () => {
    const sequence = ++loadSequence.current;
    const response = await fetch("/api/recovery", { cache: "no-store" });
    const result = await response.json() as RecoveryPage & { error?: string };
    if (!response.ok || !result.snapshot) throw new Error(result.error ?? "Could not load the shared recovery state.");
    if (sequence === loadSequence.current) acceptSnapshot(result.snapshot);
  }, [acceptSnapshot]);
  useEffect(() => {
    if (!isSupabaseConfigured) {
      canPersist.current = false;
      setCatalog(INCIDENT_CATALOG);
      setDbWarning("View-only mock fleet. Configure Supabase and apply the recovery migration to save plans or messages.");
      setBase({ nowMin: NOW_MIN, hubs: mockHubs, lanes: mockLanes, vehicles: mockVehicles, deliveries: mockDeliveries, plan: mockPlan, incidents: [] });
      return;
    }
    void Promise.all([reloadFleet(), repo.listIncidentTypes(), repo.listPolicies()])
      .then(([, types, pols]) => { setCatalog(types.length ? types : INCIDENT_CATALOG); setPolicies(pols); })
      .catch((error: unknown) => setDbWarning(error instanceof Error ? error.message : "The saved fleet could not be loaded."));
    const refresh = (event: Event) => {
      if ((event as CustomEvent<{ source?: object }>).detail?.source === source.current) return;
      void reloadFleet().catch((error: unknown) => setOperationError(error instanceof Error ? error.message : "Shared state could not be refreshed."));
    };
    window.addEventListener("recovery-updated", refresh);
    window.addEventListener("focus", refresh);
    return () => { ++loadSequence.current; window.removeEventListener("recovery-updated", refresh); window.removeEventListener("focus", refresh); };
  }, [reloadFleet]);

  const view = useMemo(() => (base ? derive(base) : null), [base]);
  const rules = useMemo(() => [...policies.filter((p) => p.active).flatMap((p) => p.rules), ...oneOff], [policies, oneOff]);
  const persist = (url: string, method: "POST" | "PATCH" | "DELETE", body: unknown) => (canPersist.current ? send(url, method, body) : Promise.resolve({ persisted: false } as any));
  const replaceFleet = (fleet: FleetState) => {
    ++loadSequence.current;
    const signature = JSON.stringify(fleet), changed = signature !== fleetSignature.current;
    fleetSignature.current = signature;
    setBase(fleet); canPersist.current = true; setDbWarning(null); setOperationError(null);
    if (changed) window.dispatchEvent(new Event("recovery-updated"));
  };

  // ---- policies (standing rules compiled from text) ----
  const refreshPolicies = async () => {
    const response = await fetch("/api/policies", { cache: "no-store" });
    const result = await response.json();
    if (!response.ok || !Array.isArray(result.policies)) throw new Error(result.error ?? "Saved policies could not be refreshed. Reload before making another change.");
    setPolicies(result.policies);
  };
  const togglePolicy = async (id: string) => {
    const p = policies.find((x) => x.id === id);
    if (!p) return false;
    const result = await persist("/api/policies", "PATCH", { id, active: !p.active });
    if (!result.persisted) { setOperationError(result.error ?? "Policy status could not be saved. Existing policies are unchanged."); return false; }
    setPolicies((rows) => rows.map((x) => x.id === id ? { ...x, active: !p.active } : x));
    setOperationError(null); return true;
  };
  const removePolicy = async (id: string) => {
    const result = await persist("/api/policies", "DELETE", { id });
    if (!result.persisted) { setOperationError(result.error ?? "Policy deletion could not be confirmed. Reload saved policies."); return false; }
    setPolicies((rows) => rows.filter((p) => p.id !== id));
    setOperationError(null); return true;
  };

  // ---- incidents: a click rolls one of the category's table rows; logs it + the deliveries it broke ----
  const injectFrom = async (t: IncidentTemplate, by: "manual" | "random") => {
    if (!base) return;
    const prev = base.incidents.find((i) => i.source !== "tomtom" && i.id === t.category);
    const inc = toIncident(t), without = { ...base, incidents: base.incidents.filter((i) => i.source === "tomtom" || i.id !== t.category) }, next = { ...without, incidents: [...without.incidents, inc] };
    const result = await persist("/api/incidents", "POST", { incident: inc, triggeredBy: by, sessionId: session.current, replacesLogId: prev?.logId, issues: detectIssues(without, next, inc) });
    if (!result.persisted) { setOperationError(result.error ?? "The incident save was not confirmed. No local-only change was applied."); return; }
    notifyRecovery();
    try { await reloadFleet(); setOperationError(null); } catch { setOperationError("The incident was saved, but the fleet could not reload. Refresh this page."); }
  };
  const inject = async (category: IncidentCategory, by: "manual" | "random" = "manual") => {
    const t = pickTemplate(catalog, category, base?.incidents.find((i) => i.source !== "tomtom" && i.id === category)?.templateId); if (t) await injectFrom(t, by);
  };
  const injectRandom = () => inject(INCIDENT_CATEGORIES[Math.floor(Math.random() * INCIDENT_CATEGORIES.length)].id, "random");
  const clear = async () => {
    const ids = (base?.incidents ?? []).flatMap((i) => i.logId ? [i.logId] : []);
    const result = await persist("/api/incidents", "PATCH", { ids });
    if (!result.persisted) { setOperationError(result.error ?? "The incident clear was not confirmed."); return; }
    notifyRecovery();
    try { await reloadFleet(); setOperationError(null); } catch { setOperationError("Incidents were cleared, but the fleet could not reload. Refresh this page."); }
  };
  const applying = useRef(false);
  const apply = async (o: Option, ctx: DecisionCtx & { approvalToken: string }): Promise<boolean> => {
    if (!base || applying.current) return false;
    applying.current = true;
    const context = { optionId: o.id, optionTitle: o.title, targets: [...ctx.targets], preset: ctx.preset };
    const key = `${ctx.approvalToken}:${o.id}`;
    if (approvalOperation.current?.key !== key) approvalOperation.current = { key, id: crypto.randomUUID() };
    try {
      const result = await persist("/api/solutions", "POST", { approvalToken: ctx.approvalToken, optionId: o.id, operationId: approvalOperation.current.id });
      const confirmed = result.persisted === true && typeof result.solutionId === "string" && !!result.snapshot;
      setLast({ id: result.solutionId ?? null, persisted: confirmed, context });
      if (!confirmed) {
        const message = result.error ?? "The solution save was not confirmed. Refresh shared state before retrying.";
        setOperationError(message);
        throw new Error(message);
      }
      ++loadSequence.current;
      acceptSnapshot(result.snapshot);
      setOperationError(null);
      if (o.changes.length) setLog((lines) => [...o.changes.map(sapLine), ...lines]);
      notifyRecovery();
      return true;
    } finally { applying.current = false; }
  };
  return <Ctx.Provider value={{ base, view, log, dbWarning, operationError, lastSolution, recovery, policies, oneOff, rules, setOneOff, refreshPolicies, togglePolicy, removePolicy, replaceFleet, refreshFleet: reloadFleet, inject, injectRandom, clear, apply }}>{children}</Ctx.Provider>;
}
