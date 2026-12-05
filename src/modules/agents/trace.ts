import type { AgentStep } from "@/shared/types";
/** Run one agent step and record who did what, how long it took, and whether it worked (shown in the UI as the agent trace). */
export async function step<T>(trace: AgentStep[], agent: string, role: string, fn: () => Promise<T>, note: (r: T) => string): Promise<T> {
  const t0 = Date.now();
  try { const r = await fn(); trace.push({ agent, role, ms: Date.now() - t0, ok: true, note: note(r) }); return r; }
  catch (e: any) { trace.push({ agent, role, ms: Date.now() - t0, ok: false, note: String(e?.message ?? e) }); throw e; }
}
