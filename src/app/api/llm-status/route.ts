import { NextResponse } from "next/server";
import { chat, llmConfig } from "@/modules/routing/engine/explain";
export const dynamic = "force-dynamic";

/** GET /api/llm-status         -> shows readiness without private endpoint configuration
 *  GET /api/llm-status?test=1  -> also sends one tiny request to the model and reports the result / error */
export async function GET(req: Request) {
  const c = llmConfig();
  const base = { configured: !!c.key, provider: c.isOpenRouter ? "openrouter" : "openai-compatible", model: c.model };
  if (!c.key) return NextResponse.json({ ...base, ok: false, problem: "No key. Set LLM_API_KEY in .env.local and restart npm run dev." });
  if (new URL(req.url).searchParams.get("test") !== "1") return NextResponse.json({ ...base, ok: null, hint: "Add ?test=1 to send one tiny test request to the model." });
  const t0 = Date.now();
  try { const r = await chat([{ role: "user", content: "Reply with the single word OK." }], 64); return NextResponse.json({ ...base, ok: true, ms: Date.now() - t0, modelUsed: r.model, sample: r.text.slice(0, 80) }); }
  catch { return NextResponse.json({ ...base, ok: false, ms: Date.now() - t0, error: "The model request failed. Check the private server configuration and logs." }); }
}
