import { NextResponse } from "next/server";
import { approveRecovery } from "@/modules/recovery/server";
import { recoveryBody, recoveryFailure, recoveryHeaders } from "@/modules/recovery/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request: Request) {
  try { return NextResponse.json(await approveRecovery(await recoveryBody(request)), { headers: recoveryHeaders }); }
  catch (error) { return recoveryFailure(error); }
}
