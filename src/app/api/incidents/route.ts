import { NextResponse } from "next/server";
import { clearIncidents, logIncident } from "@/lib/supabase/db";

const fail = (tag: string, e: any) => { console.error(`[db] ${tag}:`, e?.message ?? e); return NextResponse.json({ persisted: false, error: String(e?.message ?? e) }, { status: 500 }); };
export async function POST(req: Request) { try { return NextResponse.json(await logIncident(await req.json())); } catch (e) { return fail("logIncident", e); } }
export async function PATCH(req: Request) { try { return NextResponse.json(await clearIncidents((await req.json()).ids ?? [])); } catch (e) { return fail("clearIncidents", e); } }
