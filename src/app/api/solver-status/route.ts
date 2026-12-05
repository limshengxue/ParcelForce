import { NextResponse } from "next/server";
import { OPTIMIZER_URL } from "@/modules/routing/engine/solver";
export const dynamic = "force-dynamic";

/** Pings the Python OR-Tools service. Open /api/solver-status in the browser to validate the connection. */
export async function GET() {
  try {
    const r = await fetch(`${OPTIMIZER_URL}/health`, { signal: AbortSignal.timeout(2500), cache: "no-store" });
    const status = await r.json();
    return NextResponse.json({ online: r.ok, ok: status.ok === true, solver: status.solver, agents: status.agents });
  } catch (e: any) {
    return NextResponse.json({ online: false, error: "The optimizer service could not be reached." });
  }
}
