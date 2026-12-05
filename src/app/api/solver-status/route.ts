import { NextResponse } from "next/server";
import { OPTIMIZER_URL } from "@/modules/routing/engine/solver";
export const dynamic = "force-dynamic";

/** Pings the Python OR-Tools service. Open /api/solver-status in the browser to validate the connection. */
export async function GET() {
  try {
    const r = await fetch(`${OPTIMIZER_URL}/health`, { signal: AbortSignal.timeout(2500), cache: "no-store" });
    return NextResponse.json({ online: r.ok, url: OPTIMIZER_URL, ...(await r.json()) });
  } catch (e: any) {
    return NextResponse.json({ online: false, url: OPTIMIZER_URL, error: String(e?.cause?.code ?? e?.message ?? e) });
  }
}
