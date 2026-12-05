import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { llmConfig } from "@/modules/routing/engine/explain";
import { ChatError } from "./chatValidation";
import { isHistoryRecovery } from "./historyValidation";
import type { ArchivedMessage, HistoryRecovery } from "./historyTypes";

function secret(): string {
  const key = process.env.AGENT_SERVICE_SECRET || llmConfig().key;
  if (!key) throw new ChatError("Response recovery signing is not configured.", 503);
  return key;
}
const digest = (message: ArchivedMessage) => createHash("sha256").update(JSON.stringify(message)).digest("hex");
export function signRecovery(threadId: string, runId: string, participantId: string, message: ArchivedMessage): HistoryRecovery {
  const packed = Buffer.from(JSON.stringify({ threadId, runId, participantId, digest: digest(message), expires: Date.now() + 7 * 86400000 })).toString("base64url");
  const signature = createHmac("sha256", secret()).update(packed).digest("base64url");
  return { threadId, runId, participantId, message, token: `${packed}.${signature}` };
}
export function verifyRecovery(value: unknown): HistoryRecovery {
  if (!isHistoryRecovery(value)) throw new ChatError("The saved response recovery is invalid.");
  const [packed, signature, extra] = value.token.split(".");
  if (!packed || !signature || extra) throw new ChatError("The response recovery could not be verified.", 403);
  const expected = createHmac("sha256", secret()).update(packed).digest(), submitted = Buffer.from(signature, "base64url");
  if (expected.length !== submitted.length || !timingSafeEqual(expected, submitted)) throw new ChatError("The response recovery was changed.", 403);
  let claims: { threadId: string; runId: string; participantId: string; digest: string; expires: number };
  try { claims = JSON.parse(Buffer.from(packed, "base64url").toString()); } catch { throw new ChatError("The response recovery is invalid.", 403); }
  if (claims.threadId !== value.threadId || claims.runId !== value.runId || claims.participantId !== value.participantId || claims.digest !== digest(value.message) || !Number.isFinite(claims.expires) || claims.expires < Date.now()) throw new ChatError("The response recovery no longer matches this conversation.", 409);
  return value;
}
/** A hint only: the durable database queue, not this request, owns heading work. */
export async function wakeHeadings(): Promise<void> {
  const key = process.env.AGENT_SERVICE_SECRET || llmConfig().key;
  if (!key) return;
  try {
    await fetch(`${(process.env.OPTIMIZER_URL || "http://localhost:8000").replace(/\/$/, "")}/agents/history/wake`, {
      method: "POST", headers: { "x-agent-token": key }, signal: AbortSignal.timeout(1500),
    });
  } catch { /* A later queue sweep will discover never-attempted queued work. */ }
}
