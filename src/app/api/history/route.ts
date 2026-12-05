import { NextResponse } from "next/server";
import { listHistory } from "@/lib/supabase/db";
export const dynamic = "force-dynamic";
export async function GET() {
  try { return NextResponse.json(await listHistory()); }
  catch (e: any) { return NextResponse.json({ persisted: false, error: String(e?.message ?? e) }, { status: 500 }); }
}
