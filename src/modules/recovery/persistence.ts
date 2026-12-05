import { serverDb } from "@/lib/supabase/server";
import type { DemoToolsSnapshot } from "@/lib/supabase/db";
import type { RecoveryMessage, SavedRecoveryMessage, RecoveryRequest, RecoveryState, Participant } from "./types";

export class RecoveryError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}
export interface RecoveryContext { fleet: DemoToolsSnapshot; policies: Record<string, unknown>[]; state: RecoveryState }
export async function recoveryRpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const db = serverDb();
  if (!db) throw new RecoveryError("Shared persistence is not configured. No successful save was confirmed.", 503);
  const { data, error } = await db.rpc(name, args);
  if (error) {
    if (["40001", "PT409", "23505"].includes(error.code)) throw new RecoveryError(error.message || "Shared inputs changed. Refresh and review a new proposal.", 409);
    if (error.code === "PT404") throw new RecoveryError(error.message, 404);
    if (error.code === "22023") throw new RecoveryError(error.message, 400);
    throw new RecoveryError("The shared recovery transaction could not be confirmed. Refresh before retrying; check persistence and the recovery migration.", 503);
  }
  return data as T;
}
export const loadRecoveryContext = () => recoveryRpc<RecoveryContext>("recovery_context");
export interface RecoveryReceipt { solutionId?: string; requestId?: string; alreadyCompleted?: boolean }
export async function commitRecovery(operationId: string, fingerprint: unknown, expected: RecoveryContext, payload: Record<string, unknown>): Promise<RecoveryReceipt> {
  return recoveryRpc("recovery_commit", { p_operation_id: operationId, p_fingerprint: fingerprint, p_expected: expected, p_payload: payload });
}
export async function priorOperation(operationId: string, fingerprint: unknown): Promise<RecoveryReceipt | null> {
  return recoveryRpc("recovery_operation", { p_operation_id: operationId, p_fingerprint: fingerprint });
}
export async function readRequests(ids?: string[], before?: string | null): Promise<{ requests: RecoveryRequest[]; nextCursor: string | null }> {
  return recoveryRpc("recovery_requests_page", { p_ids: ids ?? null, p_before: before ?? null });
}
export async function readMessages(participant: Participant, before?: string | null): Promise<{ messages: SavedRecoveryMessage[]; nextCursor: string | null; currentInstruction: SavedRecoveryMessage | null }> {
  return recoveryRpc("recovery_messages_page", { p_role: participant.role, p_participant: participant.id, p_before: before ?? null });
}
export interface OutboundWork { id: string; operation_id: string; sequence: number; message: RecoveryMessage; status: "pending" | "failed" | "delivered" }
export const readOutbox = (operationId: string, after: number | null = null) => recoveryRpc<OutboundWork[]>("recovery_outbox_page", { p_operation_id: operationId, p_after: after });
export const notificationStatus = () => recoveryRpc<{ pending: number; failed: number }>("recovery_notification_status");
