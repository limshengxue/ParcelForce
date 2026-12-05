import { NextResponse } from "next/server";
import { ChatError, readChatRequest, record } from "@/modules/agents/chatValidation";
import { publicChatError } from "@/modules/agents/chatServer";
import { deleteConversation, historyId, historyPageSize, importConversation, listConversations } from "@/modules/agents/historyServer";
import { wakeHeadings } from "@/modules/agents/historyRecovery";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
function failure(error: unknown) {
  return NextResponse.json({ persisted: false, error: publicChatError(error) }, { status: error instanceof ChatError ? error.status : 503, headers });
}
export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    return NextResponse.json(await listConversations(query.get("q") ?? "", query.get("cursor") ?? undefined, historyPageSize(query.get("limit"), 30)), { headers });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    const body = record(await readChatRequest(request));
    const page = await importConversation({ threadId: historyId(body.threadId), messages: body.messages });
    await wakeHeadings();
    return NextResponse.json(page, { headers });
  } catch (error) { return failure(error); }
}
export async function DELETE(request: Request) {
  try {
    const body = record(await readChatRequest(request));
    await deleteConversation(historyId(body.threadId));
    return NextResponse.json({ persisted: true }, { headers });
  } catch (error) { return failure(error); }
}
