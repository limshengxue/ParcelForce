import { randomUUID } from "node:crypto";
import { DemoToolsDatabaseError, logAgentRun } from "@/lib/supabase/db";
import { solve } from "@/modules/routing/engine/solver";
import { DemoToolsError } from "@/modules/incidents/server";
import { runTool } from "./towerTools";
import { groundCheck, numbersIn } from "./ground";
import { compileIntent } from "./policyIntent";
import { planConversation, narrateConversation, AgentServiceError } from "./agentService";
import { prepareChatTool } from "./chatTools";
import { makeChatAction, registerChatRun } from "./chatActions";
import { ChatError, entitiesOf } from "./chatValidation";
import type { AgentStep } from "@/shared/types";
import type { AgentPlan, AgentPlanResponse, ChatEvent, ChatResult, ChatRunInput, PolicyCompilation } from "./chatTypes";

const TOOL_LABELS = { state_summary: "Checking fleet overview", entity_summary: "Checking selected entities", list_deliveries: "Finding deliveries", explain_delivery: "Checking delivery cause", what_if: "Running hypothetical disruption", resolve: "Comparing corrective plans" } as const;
export function publicChatError(error: unknown): string {
  return error instanceof ChatError || error instanceof AgentServiceError || error instanceof DemoToolsDatabaseError || error instanceof DemoToolsError ? error.message : "The request could not be completed. No successful action was confirmed. Retry or reload the fleet.";
}
export async function runConversation(input: ChatRunInput, emit: (event: ChatEvent) => void, signal: AbortSignal, preparedPlan?: AgentPlanResponse, responseLanguage?: "en"): Promise<ChatResult> {
  registerChatRun(input.threadId, input.runId);
  const messageId = input.assistantId ?? randomUUID(), original = input.state.clarification?.request ?? input.messages[input.messages.length - 1].content;
  const requestText = input.state.clarification ? `${original}\nClarifications: ${input.state.clarification.answers.join("; ")}` : original;
  const requestParts = input.state.clarification ? input.state.clarification.requestParts : input.messages[input.messages.length - 1].parts;
  const clarificationFor = (question: string) => ({
    request: original, answers: input.state.clarification?.answers ?? [], question,
    ...(requestParts === undefined ? {} : { requestParts }),
    ...(input.state.clarification?.answerParts === undefined ? {} : { answerParts: input.state.clarification.answerParts }),
  });
  const trace: AgentStep[] = [], started = Date.now();
  const output: ChatResult = { status: "complete", answer: "", results: [], actions: [], details: [] };
  emit({ type: "RUN_STARTED", threadId: input.threadId, runId: input.runId });
  emit({ type: "TEXT_MESSAGE_START", messageId, role: "assistant" });
  const step = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    signal.throwIfAborted();
    emit({ type: "STEP_STARTED", stepName: name });
    const start = Date.now();
    try {
      const result = await fn(); signal.throwIfAborted();
      trace.push({ agent: name, role: "Unified chat", ms: Date.now() - start, ok: true, note: "Completed" });
      emit({ type: "STEP_FINISHED", stepName: name }); return result;
    } catch (error) {
      trace.push({ agent: name, role: "Unified chat", ms: Date.now() - start, ok: false, note: publicChatError(error) });
      throw error;
    }
  };
  const setPolicy = (policy: PolicyCompilation) => {
    output.policy = policy;
    output.status = policy.status;
    output.answer = policy.summary;
    output.details = [...policy.details];
    if (policy.status === "needs_clarification" && policy.question) output.clarification = clarificationFor(policy.question);
    if (policy.status === "ready") output.actions.push(makeChatAction(input, { kind: "activate_policy", request: requestText, model: output.model ?? "", intent: policy.intent }, "Activate policy"));
  };
  try {
    // A tag-only request is explicitly read-only and covers every verified selection.
    // Narration still uses the real native structured provider below.
    if (input.mentionOverview && !input.resolvedMentions?.length) throw new ChatError("The selected entity context is missing. Send the tags again.", 422);
    const planned = input.mentionOverview ? null : preparedPlan ?? await step("Interpreting your request", () => planConversation({
      request: original, history: input.messages.map(({ role, content, parts }) => ({ role, content, ...(parts === undefined ? {} : { parts }) })),
      clarification: input.state.clarification ?? null, entities: entitiesOf(input.state.fleet),
      resolvedMentions: input.resolvedMentions, mentionOverview: false, responseLanguage,
    }, signal));
    if (planned) output.model = planned.model;
    const plan: AgentPlan = planned?.plan ?? {
      version: 1, route: "fleet", policy: null, question: null, message: null,
      tools: [{ name: "entity_summary", args: { deliveryId: null, targets: null, status: null, priority: null, vehicleId: null, hubId: null, limit: null, preset: null, category: null, templateId: null, extraPolicy: null } }],
    };
    if (plan.route === "policy") {
      if (!plan.policy || plan.tools.length) throw new ChatError("The policy interpretation contains incompatible actions. Nothing was activated.", 422);
      setPolicy(await step("Validating and compiling policy", async () => compileIntent(plan.policy, entitiesOf(input.state.fleet))));
    } else if (plan.route === "clarify") {
      if (!plan.question?.trim()) throw new ChatError("The AI requested clarification without a question.", 422);
      output.status = "needs_clarification"; output.answer = plan.question;
      output.clarification = clarificationFor(plan.question);
    } else if (plan.route === "unsupported") {
      output.status = "unsupported"; output.answer = plan.message || "This request is not supported. No policy or plan was applied.";
    } else {
      if (plan.policy || !plan.tools.length) throw new ChatError("The AI did not provide a valid read-only tool plan.", 422);
      const tools = await step("Validating fleet tool requests", async () => plan.tools.map(tool => prepareChatTool(tool, input.state.fleet, input.resolvedMentions)));
      const blocked = tools.find(tool => tool.policy && tool.policy.status !== "ready");
      if (blocked?.policy) {
        setPolicy(blocked.policy);
        // Clarification here belongs to a one-off Resolve constraint, not a standing policy activation.
        output.actions = [];
      } else {
        const rules = [...input.state.policies.filter(p => p.active).flatMap(p => p.rules), ...input.state.oneOff];
        for (const tool of tools) {
          const toolCallId = randomUUID();
          emit({ type: "TOOL_CALL_START", toolCallId, toolCallName: tool.name, parentMessageId: messageId });
          emit({ type: "TOOL_CALL_ARGS", toolCallId, delta: JSON.stringify(tool.args) });
          emit({ type: "TOOL_CALL_END", toolCallId });
          let result: unknown;
          try {
            result = await step(TOOL_LABELS[tool.name], () => runTool(tool.name, tool.args, { state: input.state.fleet, policies: input.state.policies, oneOff: input.state.oneOff, rules, solve, resolvedMentions: input.resolvedMentions }));
          } catch (error) {
            if (signal.aborted) throw error;
            result = { error: publicChatError(error) };
          }
          const error = result && typeof result === "object" && "error" in result && typeof result.error === "string" ? result.error : undefined;
          output.results.push({ id: toolCallId, tool: tool.name, result, ...(error ? { error } : {}) });
          emit({ type: "TOOL_CALL_RESULT", toolCallId, messageId: randomUUID(), content: JSON.stringify(result), role: "tool" });
          if (!error && tool.incident) output.actions.push(makeChatAction(input, { kind: "simulate_incident", request: requestText, model: output.model ?? "", incident: tool.incident }, "Confirm incident simulation"));
          const resolved = result as { targets?: number; note?: string };
          if (!error && tool.name === "resolve" && resolved.targets) output.actions.push(makeChatAction(input, { kind: "open_resolve", request: requestText, model: output.model ?? "", targets: Array.isArray(tool.args.targets) ? tool.args.targets as string[] : [], rules: tool.extraRules }, "Review in Resolve"));
          // Publish verified tool cards before the next model request completes.
          emit({ type: "CUSTOM", name: "tower.result", value: { ...output, answer: "Verified tool results are available. Preparing the summary.", results: [...output.results], actions: [] } });
        }
        try {
          const narration = await step("Preparing checked summary", async () => {
            const summary = await narrateConversation(requestText, output.results, plan.message, signal, input.resolvedMentions, input.mentionOverview, responseLanguage);
            const grounded = groundCheck(summary.answer, numbersIn(output.results));
            if (!grounded.ok) throw new ChatError(`The AI summary contained numbers not supported by the tool results. Unsupported numeric tokens (up to 8, first 40 characters each): ${grounded.unsupportedTokens.join(", ")}.`, 422);
            return summary;
          });
          output.answer = narration.answer; output.model = narration.model;
          if (output.results.some(result => result.error)) { output.status = "failed"; output.details.push("One or more fleet tools failed. Only successful tool results are verified."); }
        } catch (error) {
          if (signal.aborted) throw error;
          output.status = "failed";
          output.answer = "Results are available, but the AI summary failed. Review the verified result cards below.";
          output.details.push(publicChatError(error));
        }
      }
    }
    signal.throwIfAborted();
    emit({ type: "TEXT_MESSAGE_CONTENT", messageId, delta: output.answer });
    emit({ type: "TEXT_MESSAGE_END", messageId });
    emit({ type: "CUSTOM", name: "tower.result", value: output });
    if (output.status === "failed") emit({ type: "RUN_ERROR", message: output.answer, code: "PARTIAL_OR_VALIDATION_FAILURE" });
    else emit({ type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId });
    return output;
  } catch (error) {
    output.status = "failed"; output.answer = signal.aborted ? "The request was interrupted. No action was approved." : publicChatError(error);
    emit({ type: "TEXT_MESSAGE_CONTENT", messageId, delta: output.answer });
    emit({ type: "TEXT_MESSAGE_END", messageId });
    emit({ type: "CUSTOM", name: "tower.result", value: output });
    emit({ type: "RUN_ERROR", message: output.answer, code: signal.aborted ? "INTERRUPTED" : "AGENT_FAILED" });
    return output;
  } finally {
    if (!signal.aborted) void logAgentRun({ kind: output.policy ? "policy_compile" : "tower_query", input: requestText.slice(0, 600), output: { status: output.status, answer: output.answer, tools: output.results.map(r => r.tool), elapsedMs: Date.now() - started }, trace, model: output.model }).catch(() => {});
  }
}
