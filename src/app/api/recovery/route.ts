import { NextResponse } from "next/server";
import { getRecoveryPage, parseRecoveryAction, postRecoveryAction, RecoveryError } from "@/modules/recovery/server";
import { recoveryBody, recoveryFailure, recoveryHeaders } from "@/modules/recovery/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams, role = params.get("role"), id = params.get("id");
    if ((role !== null || id !== null) && (!id || (role !== "customer" && role !== "driver"))) throw new RecoveryError("Select a valid participant role and identity.");
    return NextResponse.json(await getRecoveryPage(role === "customer" || role === "driver" ? { role, id: id! } : undefined, params.get("before"), params.get("requestBefore")), { headers: recoveryHeaders });
  } catch (error) { return recoveryFailure(error); }
}
export async function POST(request: Request) {
  try { return NextResponse.json(await postRecoveryAction(parseRecoveryAction(await recoveryBody(request))), { headers: recoveryHeaders }); }
  catch (error) { return recoveryFailure(error); }
}
