import { chat } from "@/modules/routing/engine/explain";

export function extractJson(text: string): unknown {
  const t = text.replace(/```(?:json)?/gi, "").trim(), a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b < a) throw new Error("no JSON object in the reply");
  return JSON.parse(t.slice(a, b + 1));
}
/** Ask for JSON, validate it, and retry once with the error fed back. Output is never trusted before `validate` passes. */
export async function chatJson<T>(messages: { role: "system" | "user"; content: string }[], validate: (x: any) => T, maxTokens = 900): Promise<{ value: T; model: string }> {
  let msgs = messages, last = "";
  for (let i = 0; i < 2; i++) {
    const out = await chat(msgs, maxTokens);
    try { return { value: validate(extractJson(out.text)), model: out.model }; }
    catch (e: any) { last = e.message; msgs = [...messages, { role: "user", content: `Your previous reply was invalid (${last}). Reply with ONLY one valid JSON object.` }]; }
  }
  throw new Error(`model did not return valid JSON: ${last}`);
}
