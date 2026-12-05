import { isEntityReference, type MentionKind, type MentionSearchPage } from "./mentions";

export type MentionCategory = "all" | MentionKind;
const MAX_RESPONSE_BYTES = 98304;

export function parseMentionSearchPage(value: unknown): MentionSearchPage {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("The entity search returned an invalid response.");
  const page = value as Record<string, unknown>;
  if (Object.keys(page).some(key => key !== "items" && key !== "nextCursor") || !Array.isArray(page.items) || page.items.length > 20
    || !(page.nextCursor === null || (typeof page.nextCursor === "string" && page.nextCursor.length > 0 && page.nextCursor.length <= 2048))) {
    throw new Error("The entity search returned an invalid response.");
  }
  const items = page.items.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("The entity search returned an invalid result.");
    const row = item as Record<string, unknown>;
    if (Object.keys(row).some(key => key !== "ref" && key !== "detail") || !isEntityReference(row.ref)
      || typeof row.detail !== "string" || row.detail.length > 600 || /[\u0000-\u001f\u007f]/.test(row.detail)) {
      throw new Error("The entity search returned an invalid result.");
    }
    return { ref: { ...row.ref }, detail: row.detail };
  });
  return { items, nextCursor: page.nextCursor as string | null };
}

export async function searchMentions(query: string, kind: MentionCategory, cursor: string | null, signal: AbortSignal): Promise<MentionSearchPage> {
  if (query.trim().length > 200 || (cursor !== null && cursor.length > 2048)) throw new Error("The entity search query is too long.");
  const params = new URLSearchParams({ q: query.trim(), kind });
  if (cursor !== null) params.set("cursor", cursor);
  const response = await fetch(`/api/agents/mentions?${params}`, { signal, cache: "no-store", headers: { Accept: "application/json" } });
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Entity search is unavailable. Retry to search current records.");
  const decoder = new TextDecoder();
  let body = "";
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("The entity search response is too large.");
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    body += decoder.decode();
  } finally {
    reader.releaseLock();
  }
  let value: unknown;
  try { value = JSON.parse(body); } catch { throw new Error("The entity search returned an invalid response."); }
  if (!response.ok) {
    const error = value && typeof value === "object" && "error" in value ? value.error : null;
    throw new Error(typeof error === "string" && error.length <= 500 ? error : "Entity search is unavailable. Retry to search current records.");
  }
  return parseMentionSearchPage(value);
}
