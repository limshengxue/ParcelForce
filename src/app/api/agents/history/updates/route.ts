import { NextResponse } from "next/server";
import { ChatError } from "@/modules/agents/chatValidation";
import { publicChatError } from "@/modules/agents/chatServer";
import { refreshConversationHeads } from "@/modules/agents/historyServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request) {
  try {
    const ids = new URL(request.url).searchParams.get("ids");
    const threads = await refreshConversationHeads(ids ? ids.split(",") : []);
    return NextResponse.json({ version: 1, threads }, { headers });
  } catch (error) {
    return NextResponse.json({ persisted: false, error: publicChatError(error) }, { status: error instanceof ChatError ? error.status : 503, headers });
  }
}
