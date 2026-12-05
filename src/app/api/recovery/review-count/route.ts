import { NextResponse } from "next/server";
import { serverDb } from "@/lib/supabase/server";
import { recoveryFailure, recoveryHeaders } from "@/modules/recovery/http";
import { RecoveryError } from "@/modules/recovery/persistence";
import { REVIEW_STATUSES } from "@/modules/recovery/reviewQueue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const db = serverDb();
    if (!db) throw new RecoveryError("Shared persistence is not configured.", 503);
    const { count, error } = await db.from("recovery_requests")
      .select("id", { count: "exact", head: true })
      .in("status", REVIEW_STATUSES)
      .abortSignal(request.signal);
    if (error || count === null) throw new RecoveryError("The request count is unavailable.", 503);
    return NextResponse.json({ count }, { headers: recoveryHeaders });
  } catch (error) {
    return recoveryFailure(error);
  }
}
