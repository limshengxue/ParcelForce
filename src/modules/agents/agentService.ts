import type { AgentNarrationResponse, AgentPlanResponse, ChatToolResult, Clarification, PolicyEntities } from "./chatTypes";
import { llmConfig } from "@/modules/routing/engine/explain";
import { APPLICATION_CAPABILITIES } from "./applicationCapabilities";
import { INCIDENT_CATALOG } from "@/config/simulation";
import type { MessagePart, ResolvedMention } from "./mentions";

export class AgentServiceError extends Error {
  constructor(message: string, public readonly status = 503) { super(message); }
}
async function request<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const config = llmConfig();
  const token = process.env.AGENT_SERVICE_SECRET || config.key;
  if (!token) throw new AgentServiceError("The AI service is not configured. Set the server model credentials and start the optimizer service.");
  const base = (process.env.OPTIMIZER_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
  const timeout = Math.max(1000, Math.min(60000, config.timeoutMs * 2 + 5000));
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: "POST", headers: { "content-type": "application/json", "x-agent-token": token },
      body: JSON.stringify(body), signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeout)]) : AbortSignal.timeout(timeout), cache: "no-store",
    });
  } catch (error) {
    if (signal?.aborted) throw new AgentServiceError("The request was interrupted. No action was approved.", 499);
    throw new AgentServiceError(error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name)
      ? "The AI service timed out. No policy or plan was applied. Retry when it is available."
      : "The AI service could not be reached. Start the optimizer service with its agent dependencies and retry.");
  }
  const value: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    // Provider errors can contain credentials or request text. Only accept the Python service's public error field.
    const message = value && typeof value === "object" && "error" in value && typeof value.error === "string" ? value.error : "The AI service could not produce valid native structured output. No policy or plan was applied.";
    throw new AgentServiceError(message.slice(0, 500), response.status === 422 ? 422 : 503);
  }
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1)
    throw new AgentServiceError("The AI service contract is incompatible. Update the application and optimizer service together.");
  return value as T;
}
export async function planConversation(input: { request: string; history: { role: "user" | "assistant"; content: string; parts?: MessagePart[] }[]; clarification: Clarification | null; entities: PolicyEntities; resolvedMentions?: ResolvedMention[]; mentionOverview?: boolean; responseLanguage?: "en" }, signal?: AbortSignal): Promise<AgentPlanResponse> {
  const output = await request<AgentPlanResponse>("/agents/plan", { version: 1, ...input, capabilities: APPLICATION_CAPABILITIES, incidentTemplates: INCIDENT_CATALOG.map(({ id, category, label }) => ({ id, category, label })) }, signal);
  if (!output.plan || output.plan.version !== 1 || !["policy", "fleet", "clarify", "unsupported"].includes(output.plan.route) || !Array.isArray(output.plan.tools) || output.plan.tools.length > 4 || typeof output.model !== "string")
    throw new AgentServiceError("The AI service returned an invalid plan. No action was applied.");
  return output;
}
export async function narrateConversation(requestText: string, results: ChatToolResult[], unsupported: string | null, signal?: AbortSignal, resolvedMentions?: ResolvedMention[], mentionOverview = false, responseLanguage?: "en"): Promise<AgentNarrationResponse> {
  const output = await request<AgentNarrationResponse>("/agents/narrate", { version: 1, request: requestText, results, unsupported, resolvedMentions, mentionOverview, responseLanguage }, signal);
  if (typeof output.answer !== "string" || !output.answer.trim() || output.answer.length > 10000 || typeof output.model !== "string")
    throw new AgentServiceError("The AI summary was invalid. Verified tool results are still available.");
  return output;
}
