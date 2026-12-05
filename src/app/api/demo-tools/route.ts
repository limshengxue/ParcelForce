import { NextResponse } from "next/server";
import { DemoToolsDatabaseError } from "@/lib/supabase/db";
import { DemoToolsError, getDemoTools, parseDemoRequest, postDemoTools } from "@/modules/incidents/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };
function failure(error: unknown) {
  const known = error instanceof DemoToolsError || error instanceof DemoToolsDatabaseError;
  return NextResponse.json({ error: known ? error.message : "Demo Tools could not reach shared persistence. No successful save was confirmed; reload the fleet before retrying." },
    { status: known ? error.status : 503, headers });
}
export async function GET() {
  try { return NextResponse.json(await getDemoTools(), { headers }); }
  catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    const origin = request.headers.get("origin"), target = new URL(request.url);
    // Next's internal URL can use localhost even when the browser requested a loopback alias.
    const host = request.headers.get("host");
    if (host) target.host = host;
    if (origin && origin !== target.origin) throw new DemoToolsError("Demo Tools actions must be submitted from this application.", 403);
    if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new DemoToolsError("Send the Demo Tools action as JSON.", 415);
    const maxBytes = 12 * 1024 * 1024;
    if (Number(request.headers.get("content-length")) > maxBytes) throw new DemoToolsError("The scan submission is too large. Scan again.", 413);
    const text = await request.text();
    if (Buffer.byteLength(text) > maxBytes) throw new DemoToolsError("The scan submission is too large. Scan again.", 413);
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new DemoToolsError("Send a valid JSON action."); }
    return NextResponse.json(await postDemoTools(parseDemoRequest(body)), { headers });
  } catch (error) { return failure(error); }
}
