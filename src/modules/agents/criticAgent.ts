import { chat, llmConfig } from "@/modules/routing/engine/explain";
import type { Incident, Option, PolicyRule } from "@/shared/types";
import { groundCheck, numbersIn } from "./ground";

export interface Flag { severity: "info" | "warn" | "block"; message: string }
export interface Critique { flags: Flag[]; review: string; source: "llm" | "rules"; model?: string; error?: string }

/** Deterministic checks first: cheap, reproducible, and the LLM review below can only add commentary on top. */
export function flagsFor(options: Option[], recId: string, rules: PolicyRule[]): Flag[] {
  const f: Flag[] = [], r = options.find((o) => o.id === recId), pct = (x: number) => Math.round(x * 100);
  for (const o of options.filter((o) => o.violations?.length).slice(0, 2)) f.push({ severity: "block", message: `${o.title} rejected by policy: ${o.violations!.slice(0, 2).join("; ")}` });
  if (!r) return [{ severity: "block", message: "No feasible recovery satisfies the selected requests and hard constraints. Resolve the incompatible inputs before approval." }, ...f];
  if (r.id === "none") f.push({ severity: "info", message: "No option beats the current plan by a meaningful margin." });
  else {
    if (r.score.peakDriver >= 0.95) f.push({ severity: "warn", message: `Driver capacity is nearly full (${pct(r.score.peakDriver)}%), leaving no slack if another delay hits.` });
    if (r.score.peakHub >= 0.95) f.push({ severity: "warn", message: `A hub would run at ${pct(r.score.peakHub)}% load after this plan.` });
    if (r.score.failed > 0) f.push({ severity: "warn", message: `${r.score.failed} deliveries remain unserved or stranded.` });
    if (r.changes.length > 8) f.push({ severity: "warn", message: `${r.changes.length} changes is a high-disruption plan.` });
    if (r.savings < 10) f.push({ severity: "info", message: `Saving is marginal (J ${Math.round(r.savings)}); holding may be acceptable.` });
    if (r.solver === "fallback") f.push({ severity: "info", message: "The built-in fallback solver was used; OR-Tools may find a better plan." });
  }
  if (rules.length) f.push({ severity: "info", message: `${rules.length} policy rule(s) shaped this result.` });
  return f;
}

const memo = new Map<string, Critique>();
export async function critique(options: Option[], recId: string, rules: PolicyRule[], incidents: Incident[]): Promise<Critique> {
  const flags = flagsFor(options, recId, rules), rec = options.find((o) => o.id === recId);
  const fallback = flags.find((x) => x.severity !== "info")?.message ?? "No major risks found by the rule checks.";
  if (!rec || !llmConfig().key) return { flags, review: fallback, source: "rules" };
  const facts = { incidents: incidents.map((i) => i.label), recommended: { title: rec.title, J: Math.round(rec.score.total), onTime: rec.score.onTime, of: rec.score.n, moves: rec.changes.length, peakDriverPct: Math.round(rec.score.peakDriver * 100), peakHubPct: Math.round(rec.score.peakHub * 100) }, flags: flags.map((x) => x.message) };
  const key = JSON.stringify(facts); if (memo.has(key)) return memo.get(key)!;
  try {
    const out = await chat([
      { role: "system", content: "You are the Critic agent in a logistics control tower. Another agent recommended an option. In at most 2 plain sentences, name the single biggest risk or what the dispatcher should verify before approving. Use only the given data. No markdown." },
      { role: "user", content: JSON.stringify(facts) }], 300);
    const g = groundCheck(out.text, numbersIn(facts));
    const res: Critique = g.ok ? { flags, review: out.text, source: "llm", model: out.model } : { flags, review: fallback, source: "rules", error: `review used numbers not in the data (${g.unsupported.join(", ")})` };
    memo.set(key, res); return res;
  } catch (e: any) { return { flags, review: fallback, source: "rules", error: e.message }; }
}
