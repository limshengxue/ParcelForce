"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

export function useReviewCount() {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    let pending: AbortController | undefined;
    const refresh = async () => {
      pending?.abort();
      const request = new AbortController();
      pending = request;
      try {
        const response = await fetch("/api/recovery/review-count", { signal: request.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Request count unavailable");
        const { count } = await response.json();
        if (!request.signal.aborted) setCount(Number.isSafeInteger(count) && count >= 0 ? count : null);
      } catch {
        if (!request.signal.aborted) setCount(null);
      }
    };
    const invalidate = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), 180);
    };
    const onVisible = () => { if (document.visibilityState === "visible") invalidate(); };
    const client = supabase;
    const channel = client?.channel(`recovery-review-count:${crypto.randomUUID()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "recovery_updates", filter: "scope=eq.requests" }, invalidate)
      .subscribe(status => { if (status === "SUBSCRIBED") invalidate(); });

    invalidate();
    window.addEventListener("recovery-updated", invalidate);
    window.addEventListener("online", invalidate);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearTimeout(timer);
      pending?.abort();
      window.removeEventListener("recovery-updated", invalidate);
      window.removeEventListener("online", invalidate);
      document.removeEventListener("visibilitychange", onVisible);
      if (client && channel) void client.removeChannel(channel);
    };
  }, []);

  return count;
}
