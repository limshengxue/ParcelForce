import { NextResponse } from "next/server";
import { RecoveryError } from "./persistence";
export const recoveryHeaders = { "Cache-Control": "no-store" };
export function recoveryFailure(error: unknown) {
  return NextResponse.json({ error: error instanceof RecoveryError ? error.message : "Recovery could not confirm shared persistence. Refresh before retrying." }, { status: error instanceof RecoveryError ? error.status : 503, headers: recoveryHeaders });
}
export async function recoveryBody(request: Request): Promise<unknown> {
  const target = new URL(request.url), host = request.headers.get("host"), origin = request.headers.get("origin");
  if (host) target.host = host;
  if (origin && origin !== target.origin) throw new RecoveryError("Recovery actions must be submitted from this application.", 403);
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) throw new RecoveryError("Send the recovery action as JSON.", 415);
  if (Number(request.headers.get("content-length")) > 12 * 1024 * 1024) throw new RecoveryError("The recovery submission is too large.", 413);
  const text = await request.text();
  if (Buffer.byteLength(text) > 12 * 1024 * 1024) throw new RecoveryError("The recovery submission is too large.", 413);
  try { return JSON.parse(text); } catch { throw new RecoveryError("Send valid JSON."); }
}
