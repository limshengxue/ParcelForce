import { NextResponse } from "next/server";
import { planConversation, AgentServiceError } from "@/modules/agents/agentService";
import { compileIntent } from "@/modules/agents/policyIntent";
import { ChatError, entitiesOf, parseChatState, readChatRequest, record, text } from "@/modules/agents/chatValidation";
import { logAgentRun } from "@/lib/supabase/db";

/** The Resolve special-request caller uses the same typed interpreter/compiler as the chat. */
export async function POST(request: Request) {
  try {
    const body = record(await readChatRequest(request)), requestText = text(body.text, "Policy request"), state = parseChatState(body.state);
    const result = await planConversation({ request: requestText, history: [{ role: "user", content: requestText }], clarification: state.clarification ?? null, entities: entitiesOf(state.fleet) }, request.signal);
    const compiled = result.plan.route === "policy" && result.plan.policy
      ? compileIntent(result.plan.policy, entitiesOf(state.fleet))
      : { status: result.plan.route === "clarify" ? "needs_clarification" : "unsupported", summary: result.plan.question || result.plan.message || "This is not a complete policy request. No one-off rules were changed.", question: result.plan.question, rules: [], descriptions: [], details: [] };
    void logAgentRun({ kind: "policy_compile", input: requestText.slice(0, 600), output: compiled, trace: [], model: result.model }).catch(() => {});
    return NextResponse.json({ ...compiled, model: result.model });
  } catch (error) {
    const known = error instanceof ChatError || error instanceof AgentServiceError;
    return NextResponse.json({ status: "failed", summary: known ? error.message : "The policy could not be interpreted. Existing rules are unchanged.", rules: [], descriptions: [], details: [] }, { status: known ? error.status : 503 });
  }
}
