import { NextResponse } from "next/server";
import { deletePolicy, savePolicy, setPolicyStatus } from "@/lib/supabase/db";
import { serverDb } from "@/lib/supabase/server";
import { policyFromRow } from "@/lib/supabase/mappers";
import { validateRules } from "@/modules/routing/engine/policy";
import { ChatError, readChatRequest, record, text } from "@/modules/agents/chatValidation";

const fail = (e: unknown) => NextResponse.json({ persisted: false, error: e instanceof ChatError ? e.message : "The policy operation could not be confirmed. Reload saved policies before retrying." }, { status: e instanceof ChatError ? e.status : 503 });
export async function GET() {
  try {
    const db = serverDb(); if (!db) throw new ChatError("Shared policy persistence is not configured.", 503);
    const { data, error } = await db.from("policies").select("*").order("created_at", { ascending: false });
    if (error) throw error;
    return NextResponse.json({ policies: (data ?? []).map(policyFromRow) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return fail(error); }
}
export async function POST(request: Request) {
  try {
    const body = record(await readChatRequest(request)), rules = validateRules(body.rules);
    if (!Array.isArray(body.rules) || !body.rules.length || body.rules.length > 50 || rules.errors.length || rules.rules.length !== body.rules.length) throw new ChatError("The whole policy must contain valid rules before activation.", 422);
    return NextResponse.json(await savePolicy({ text: text(body.text, "Policy text"), rules: rules.rules, compiledBy: typeof body.compiledBy === "string" ? body.compiledBy : "", source: typeof body.source === "string" ? body.source : "" }));
  } catch (error) { return fail(error); }
}
export async function PATCH(request: Request) {
  try {
    const body = record(await readChatRequest(request));
    if (typeof body.active !== "boolean") throw new ChatError("Choose an explicit policy status.");
    return NextResponse.json(await setPolicyStatus(text(body.id, "Policy ID", 150), body.active));
  } catch (error) { return fail(error); }
}
export async function DELETE(request: Request) {
  try { const body = record(await readChatRequest(request)); return NextResponse.json(await deletePolicy(text(body.id, "Policy ID", 150))); }
  catch (error) { return fail(error); }
}
