import { NextResponse } from "next/server";
import { DemoToolsDatabaseError } from "@/lib/supabase/db";
import { DemoToolsError } from "@/modules/incidents/server";
import { executeChatAction } from "@/modules/agents/chatActions";
import { ChatError, readChatRequest } from "@/modules/agents/chatValidation";
import { publicChatError } from "@/modules/agents/chatServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try { return NextResponse.json(await executeChatAction(await readChatRequest(request)), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) { return NextResponse.json({ persisted: false, error: publicChatError(error) }, { status: error instanceof ChatError || error instanceof DemoToolsDatabaseError || error instanceof DemoToolsError ? error.status : 503, headers: { "Cache-Control": "no-store" } }); }
}
