import type { SavedRecoveryMessage } from "./types";

/** Merge paged/updated saved history using the database's insertion order, never UUIDs or local clocks. */
export function mergeRecoveryMessages(previous: readonly SavedRecoveryMessage[], incoming: readonly SavedRecoveryMessage[]): SavedRecoveryMessage[] {
  const messages = new Map(previous.map(message => [message.id, message]));
  for (const message of incoming) messages.set(message.id, message);
  return [...messages.values()].sort((a, b) => a.sequence - b.sequence);
}
