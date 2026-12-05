import type { ChatMessage } from "./chatTypes";
import type { ArchivedAction, ArchivedMessage } from "./historyTypes";

const privateFields: Record<string, true> = { token: true, authorization: true, apiKey: true, api_key: true, secret: true, systemPrompt: true, system_prompt: true };
/** Display evidence only: never retain executable credentials from live results. */
export function archiveMessage(message: ChatMessage, seq = message.historySeq ?? 0, runId?: string): ArchivedMessage {
  const result = message.result;
  const actions: ArchivedAction[] = result?.actions.length ? result.actions.map(({ id, kind, label, status }) => ({ id, kind, label, status: status ?? "pending" })) : message.historicalActions ?? [];
  const evidence = result ? {
    status: result.status, answer: result.answer, model: result.model, policy: result.policy,
    clarification: result.clarification, results: result.results, details: result.details,
  } : undefined;
  return JSON.parse(JSON.stringify({ id: message.id, seq, runId, role: message.role, content: message.content,
    parts: message.parts, status: message.status, progress: message.progress, result: evidence, actions },
  (key, value) => Object.hasOwn(privateFields, key) ? undefined : value)) as ArchivedMessage;
}
export function restoreMessages(messages: readonly ArchivedMessage[]): ChatMessage[] {
  return messages.map(({ seq, actions, result, runId: _runId, ...message }) => ({
    ...message, historySeq: seq, historical: true, historicalActions: actions,
    result: result ? { ...result, actions: [] } : undefined,
  }));
}
