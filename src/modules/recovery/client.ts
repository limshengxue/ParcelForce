"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { Participant, RecoveryAction, RecoveryMessage, RecoveryPage, RecoverySnapshot } from "./types";

interface View {
  key: string;
  snapshot: RecoverySnapshot | null;
  messages: RecoveryMessage[];
  nextCursor: string | null;
  error: string | null;
  loading: boolean;
}
const emptyView = (key: string): View => ({ key, snapshot: null, messages: [], nextCursor: null, error: null, loading: true });
const errorText = (error: unknown) => error instanceof Error ? error.message : "Recovery could not be loaded or saved.";
class RecoveryClientError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}


async function requestPage(url: string, init?: RequestInit): Promise<RecoveryPage> {
  const response = await fetch(url, { cache: "no-store", ...init });
  let body: unknown;
  try { body = await response.json(); }
  catch { throw new Error("Recovery returned no confirmed response. Retain your draft and retry the same operation."); }
  if (!response.ok) throw new RecoveryClientError(body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : `Recovery request failed (${response.status}).`, response.status);
  if (!body || typeof body !== "object" || !("snapshot" in body) || !body.snapshot || typeof body.snapshot !== "object" || !("state" in body.snapshot) || !("fleet" in body.snapshot) || !("requests" in body.snapshot) || !Array.isArray(body.snapshot.requests) || !("messages" in body) || !Array.isArray(body.messages) || !("nextCursor" in body) || !(body.nextCursor === null || typeof body.nextCursor === "string")) {
    throw new Error("Recovery returned an incompatible response. No save has been confirmed in this view.");
  }
  return body as RecoveryPage;
}
function mergeMessages(previous: RecoveryMessage[], incoming: RecoveryMessage[]): RecoveryMessage[] {
  const messages = new Map(previous.map((message) => [message.id, message]));
  for (const message of incoming) messages.set(message.id, message);
  return [...messages.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** The server owns all operational state; realtime rows are invalidation metadata only. */
export function useRecovery(participant?: Participant): {
  snapshot: RecoverySnapshot | null;
  messages: RecoveryMessage[];
  nextCursor: string | null;
  error: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  loadMore: () => Promise<void>;
  mutate: (action: RecoveryAction) => Promise<RecoveryPage>;
} {
  const role = participant?.role;
  const id = participant?.id;
  const key = role && id ? `${role}:${id}` : "dispatcher";
  const [view, setView] = useState<View>(() => emptyView(key));
  const [liveError, setLiveError] = useState<{ key: string; text: string } | null>(null);
  const active = useRef({ key, generation: 0 });
  if (active.current.key !== key) active.current = { key, generation: active.current.generation + 1 };
  const requests = useRef(0);
  const latestRead = useRef(0);
  const pageRead = useRef(false);
  const cursor = useRef<string | null>(null);
  const loadedHistory = useRef(false);
  const source = useRef({});
  const query = useCallback((before?: string) => {
    const params = new URLSearchParams();
    if (role && id) { params.set("role", role); params.set("id", id); }
    if (before) params.set(role && id ? "before" : "requestBefore", before);
    return `/api/recovery${params.size ? `?${params}` : ""}`;
  }, [role, id]);

  const accept = useCallback((page: RecoveryPage, session: typeof active.current, older = false) => {
    if (active.current !== session) return;
    const messages = role && id ? page.messages.filter((message) => message.participant.role === role && message.participant.id === id) : [];
    const nextCursor = role && id ? page.nextCursor : page.snapshot.requestCursor ?? null;
    if (!older && (!loadedHistory.current || !role)) cursor.current = nextCursor;
    setView((previous) => {
      const current = previous.key === key ? previous : emptyView(key);
      const differentReset = !!current.snapshot && (page.snapshot.state.resetRevision ?? 0) !== (current.snapshot.state.resetRevision ?? 0);
      if (differentReset && (older || page.snapshot.state.revision < current.snapshot!.state.revision)) return current;
      if (older) cursor.current = nextCursor;
      const reset = differentReset;
      if (reset) { loadedHistory.current = false; cursor.current = nextCursor; }
      const newerSnapshot = !current.snapshot || page.snapshot.state.revision >= current.snapshot.state.revision;
      let snapshot = older && current.snapshot ? current.snapshot : newerSnapshot ? page.snapshot : current.snapshot;
      if (older && snapshot && current.snapshot) {
        const combined = new Map(current.snapshot.requests.map((request) => [request.id, request]));
        for (const request of page.snapshot.requests) {
          const retained = combined.get(request.id);
          if (!retained || request.version >= retained.version) combined.set(request.id, request);
        }
        snapshot = { ...snapshot, requests: [...combined.values()], ...(!role ? { requestCursor: nextCursor } : {}) };
      }
      // A disjoint newest page implies a history gap. Restart paging rather than skip it.
      const retainedIds = new Set(current.messages.map((message) => message.id));
      const disjoint = !older && !!messages.length && !!current.messages.length && !messages.some((message) => retainedIds.has(message.id));
      if (disjoint) { loadedHistory.current = false; cursor.current = nextCursor; }
      return {
        key,
        snapshot,
        messages: mergeMessages(disjoint || reset ? [] : current.messages, messages),
        nextCursor: cursor.current,
        error: null,
        loading: false,
      };
    });
  }, [key, role, id]);

  const refresh = useCallback(async () => {
    const session = active.current;
    const order = ++requests.current;
    latestRead.current = order;
    setView((previous) => ({ ...(previous.key === key ? previous : emptyView(key)), loading: true }));
    try {
      const page = await requestPage(query());
      if (active.current === session && latestRead.current === order) accept(page, session);
    } catch (error) {
      if (active.current === session && latestRead.current === order) setView((previous) => ({ ...(previous.key === key ? previous : emptyView(key)), error: errorText(error), loading: false }));
    }
  }, [accept, key, query]);

  const loadMore = useCallback(async () => {
    if (pageRead.current || !cursor.current) return;
    const session = active.current;
    const before = cursor.current;
    pageRead.current = true;
    setView((previous) => previous.key === key ? { ...previous, loading: true } : previous);
    try {
      const page = await requestPage(query(before));
      if (active.current === session) { loadedHistory.current = true; accept(page, session, true); }
    } catch (error) {
      if (active.current === session) setView((previous) => ({ ...previous, error: errorText(error), loading: false }));
    } finally { if (active.current === session) pageRead.current = false; }
  }, [accept, key, query]);

  const mutate = useCallback(async (action: RecoveryAction) => {
    const session = active.current;
    // Invalidate reads started before this mutation so they cannot overwrite its receipt.
    latestRead.current = ++requests.current;
    try {
      const page = await requestPage("/api/recovery", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(action) });
      if (active.current === session) {
        latestRead.current = ++requests.current;
        accept(page, session);
      }
      window.dispatchEvent(new CustomEvent("recovery-updated", { detail: { source: source.current } }));
      return page;
    } catch (error) {
      if (error instanceof RecoveryClientError && error.status === 409 && active.current === session) await refresh();
      if (active.current === session) setView((previous) => ({ ...(previous.key === key ? previous : emptyView(key)), error: errorText(error), loading: false }));
      throw error;
    }
  }, [accept, key, refresh]);

  useEffect(() => {
    const session = active.current;
    cursor.current = null;
    loadedHistory.current = false;
    pageRead.current = false;
    setView(emptyView(key));
    setLiveError(null);
    void refresh();
    let timer: number | undefined;
    let savedUpdate = false;
    const invalidate = (saved = false) => {
      savedUpdate ||= saved;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (active.current !== session) return;
        void refresh();
        if (savedUpdate) window.dispatchEvent(new CustomEvent("recovery-updated", { detail: { source: source.current } }));
        savedUpdate = false;
      }, 180);
    };
    const onWindowUpdate = (event: Event) => {
      if ((event as CustomEvent<{ source?: object }>).detail?.source !== source.current) invalidate();
    };
    const onOnline = () => invalidate();
    const onVisible = () => { if (document.visibilityState === "visible") invalidate(); };
    window.addEventListener("recovery-updated", onWindowUpdate);
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    const client = supabase;
    let channel: RealtimeChannel | undefined;
    if (client) {
      channel = client.channel(`recovery:${key}:${crypto.randomUUID()}`);
      for (const scope of ["state", "requests", ...(role && id ? [`${role}:${id}`] : [])]) {
        channel.on("postgres_changes", { event: "*", schema: "public", table: "recovery_updates", filter: `scope=eq.${scope}` }, () => invalidate(true));
      }
      channel.subscribe((status) => {
        if (active.current !== session) return;
        if (status === "SUBSCRIBED") { setLiveError(null); invalidate(); }
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setLiveError({ key, text: "Live updates are disconnected. Saved content remains visible; use Refresh while reconnecting." });
        }
      });
    } else setLiveError({ key, text: "Live updates are unavailable: browser Supabase configuration is missing. Use Refresh to load saved changes." });
    return () => {
      if (active.current === session) active.current = { key, generation: session.generation + 1 };
      window.clearTimeout(timer);
      window.removeEventListener("recovery-updated", onWindowUpdate);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
      if (client && channel) void client.removeChannel(channel);
    };
  }, [key, role, id, refresh]);

  const current = view.key === key ? view : emptyView(key);
  return { snapshot: current.snapshot, messages: current.messages, nextCursor: current.nextCursor, loading: current.loading, error: current.error || (liveError?.key === key ? liveError.text : null), refresh, loadMore, mutate };
}
