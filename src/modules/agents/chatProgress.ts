import type { ChatEvent, ChatToolName } from "./chatTypes";

export const toolLabels: Record<ChatToolName, string> = { state_summary: "Reading fleet overview", entity_summary: "Reading selected entities", list_deliveries: "Finding deliveries", explain_delivery: "Checking delivery", what_if: "Evaluating what-if preview", resolve: "Calculating Resolve preview" };
export function progressForEvent(event: ChatEvent): string | undefined {
  if (event.type === "STEP_STARTED" || event.type === "STEP_FINISHED") return `${event.stepName.slice(0, 900)}${event.type === "STEP_FINISHED" ? " — complete" : " — running"}`;
  if (event.type === "TOOL_CALL_START") return toolLabels[event.toolCallName as ChatToolName] ?? "Running verified tool";
}
