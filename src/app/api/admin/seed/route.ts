import { NextResponse } from "next/server";
import { seedReferenceData } from "@/lib/supabase/db";

/** POST /api/admin/seed            -> upsert fleet data + incident table
 *  POST /api/admin/seed?reset=1    -> atomically restore starting fleet, clock and routes; clear operational history
 *  If ADMIN_KEY is set, send it as the x-admin-key header. */
export async function POST(req: Request) {
  const key = process.env.ADMIN_KEY;
  if (key && req.headers.get("x-admin-key") !== key) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try { return NextResponse.json(await seedReferenceData(new URL(req.url).searchParams.get("reset") === "1")); }
  catch (e: any) { console.error("[db] seed:", e?.message ?? e); return NextResponse.json({ error: String(e?.message ?? e) }, { status: 500 }); }
}
