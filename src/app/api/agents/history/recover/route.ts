import { NextResponse } from "next/server";
import { readChatRequest, ChatError } from "@/modules/agents/chatValidation";
import { verifyRecovery, wakeHeadings } from "@/modules/agents/historyRecovery";
import { recoverHistory, loadConversation } from "@/modules/agents/historyServer";
import { publicChatError } from "@/modules/agents/chatServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    const recovery = verifyRecovery(await readChatRequest(request));
    await recoverHistory({ threadId: recovery.threadId, runId: recovery.runId, participantId: recovery.participantId, assistant: recovery.message });
    void wakeHeadings();
    return NextResponse.json(await loadConversation(recovery.threadId), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json({ error: publicChatError(error) }, { status: error instanceof ChatError ? error.status : 503, headers: { "Cache-Control": "no-store" } });
  }
}
