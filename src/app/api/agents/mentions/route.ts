import { NextResponse } from "next/server";
import { ChatError } from "@/modules/agents/chatValidation";
import { searchMentions } from "@/modules/agents/mentionsServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
export async function GET(request: Request) {
  try {
    const query = new URL(request.url).searchParams;
    return NextResponse.json(await searchMentions(query.get("q") ?? "", query.get("kind") ?? "all", query.get("cursor") ?? undefined), { headers });
  } catch (error) {
    return NextResponse.json({ error: error instanceof ChatError ? error.message : "Live entity search is unavailable. Keep your draft and retry the search." }, { status: error instanceof ChatError ? error.status : 503, headers });
  }
}
