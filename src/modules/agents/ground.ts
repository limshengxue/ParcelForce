// Only complete three-digit comma groups are separators; "12, 34" and "12,34" remain lists.
const NUMBER_TOKEN = /\d{1,3}(?:,\d{3})+(?:\.\d+)?(?!\d|,\d)|\d+(?:\.\d+)?/g;

/** Guardrail: every number an LLM writes must come from the data it was given. */
export function numbersIn(x: unknown, out = new Set<number>()): Set<number> {
  if (typeof x === "number" && Number.isFinite(x)) { out.add(x); out.add(Math.round(x)); }
  else if (typeof x === "string") {
    for (const [token] of x.matchAll(NUMBER_TOKEN)) {
      const value = Number(token.includes(",") ? token.replace(/,/g, "") : token);
      if (Number.isFinite(value)) out.add(value);
    }
  }
  else if (Array.isArray(x)) x.forEach((v) => numbersIn(v, out));
  else if (x && typeof x === "object") Object.values(x).forEach((v) => numbersIn(v, out));
  return out;
}
/** Numbers <= 10 are free (counts, "2-3 sentences"); IDs like DLV-48201 / V-KLG-1 are ignored; others must match the data (+-1 for rounding). */
export function groundCheck(text: string, allowed: Set<number>) {
  const clean = text.replace(/\b[A-Za-z]{1,6}(?:-[A-Za-z0-9]+)+\b/g, " ");
  const unsupported = new Set<number>(), unsupportedTokens: string[] = [];
  for (const [token] of clean.matchAll(NUMBER_TOKEN)) {
    const value = Number(token.includes(",") ? token.replace(/,/g, "") : token);
    if (value <= 10) continue;
    let supported = false;
    for (const candidate of allowed) {
      if (Math.abs(candidate - value) <= 1) { supported = true; break; }
    }
    if (supported) continue;
    unsupported.add(value);
    // Keep diagnostics numeric-only and bounded, never retaining the rejected summary or tool data.
    if (unsupportedTokens.length < 8) {
      const diagnostic = token.length > 40 ? `${token.slice(0, 40)}…` : token;
      if (!unsupportedTokens.includes(diagnostic)) unsupportedTokens.push(diagnostic);
    }
  }
  return { ok: unsupported.size === 0, unsupported: [...unsupported], unsupportedTokens };
}
