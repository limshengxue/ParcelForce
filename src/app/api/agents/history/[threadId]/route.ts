import { NextResponse } from "next/server";
import { ChatError, readChatRequest, record } from "@/modules/agents/chatValidation";
import { publicChatError } from "@/modules/agents/chatServer";
import { historyId, historyPageSize, interruptHistory, loadConversation } from "@/modules/agents/historyServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
type Context = { params: { threadId: string } };
function failure(error: unknown) {
  return NextResponse.json({ persisted: false, error: publicChatError(error) }, { status: error instanceof ChatError ? error.status : 503, headers });
}
export async function GET(request: Request, { params }: Context) {
  try {
    const query = new URL(request.url).searchParams, raw = query.get("before");
    const before = raw === null ? undefined : Number(raw);
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) throw new ChatError("Message cursor is invalid.");
    return NextResponse.json(await loadConversation(historyId(params.threadId), before, historyPageSize(query.get("limit"), 40)), { headers });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request, { params }: Context) {
  try {
    const body = record(await readChatRequest(request));
    const thread = await interruptHistory({ threadId: historyId(params.threadId), runId: historyId(body.runId, "Run ID"), participantId: historyId(body.participantId, "Participant ID") });
    return NextResponse.json({ thread }, { headers });
  } catch (error) { return failure(error); }
}
