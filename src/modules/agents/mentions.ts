export const MAX_MENTIONS = 10;
export const MENTION_KINDS = ["incident", "delivery", "driver", "hub"] as const;
export type MentionKind = typeof MENTION_KINDS[number];
export interface EntityReference {
  kind: MentionKind;
  id: string;
  label: string;
  /** Selection-time driver name; driver references identify an assignment, not a person master. */
  assignment?: string;
}
export type MessagePart = { type: "text"; text: string } | { type: "mention"; ref: EntityReference };
export interface MentionIssue { index: number; kind: MentionKind; id: string; reason: string }
export interface MentionSearchItem { ref: EntityReference; detail: string }
export interface MentionSearchPage { items: MentionSearchItem[]; nextCursor: string | null }
export interface ResolvedMention {
  ref: EntityReference;
  record: Record<string, unknown>;
  relatedDeliveryIds: string[];
  relatedDeliveryCount: number;
}
export const MENTION_LABELS: Record<MentionKind, string> = {
  incident: "Incident", delivery: "Delivery / parcel", driver: "Driver", hub: "Hub / centre",
};
const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;
const safeLabel = (value: unknown): value is string => typeof value === "string" && !!value.trim() && value.length <= 200 && !/[\u0000-\u001f\u007f]/.test(value);
export function isEntityReference(value: unknown): value is EntityReference {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const r = value as EntityReference;
  return MENTION_KINDS.includes(r.kind) && typeof r.id === "string" && idPattern.test(r.id) && safeLabel(r.label)
    && (r.kind === "driver" ? safeLabel(r.assignment) : r.assignment === undefined)
    && Object.keys(r).every(k => k === "kind" || k === "id" || k === "label" || k === "assignment");
}
export function mentionText(ref: EntityReference): string { return `@${ref.kind}:${ref.id} (${ref.label})`; }
export function partsText(parts: readonly MessagePart[]): string {
  return parts.map(part => part.type === "text" ? part.text : mentionText(part.ref)).join("");
}
export function parseMessageParts(value: unknown, content?: string): MessagePart[] {
  if (!Array.isArray(value) || value.length > 128) throw new Error("The tagged message is invalid or too large. Your draft has been kept.");
  let mentions = 0;
  const parts: MessagePart[] = [];
  for (const part of value) {
    if (!part || typeof part !== "object" || Array.isArray(part)) throw new Error("The message contains an invalid tag.");
    if (part.type === "text" && typeof part.text === "string" && Object.keys(part).every(k => k === "type" || k === "text")) {
      if (part.text.length > 4000) throw new Error("Your message must be at most 4000 characters. Your draft has been kept.");
      const previous = parts[parts.length - 1];
      if (previous?.type === "text") previous.text += part.text;
      else if (part.text) parts.push({ type: "text", text: part.text });
    } else if (part.type === "mention" && isEntityReference(part.ref) && Object.keys(part).every(k => k === "type" || k === "ref")) {
      if (++mentions > MAX_MENTIONS) throw new Error(`Use at most ${MAX_MENTIONS} tags per message. Remove a tag before adding another.`);
      const { kind, id, label, assignment } = part.ref;
      parts.push({ type: "mention", ref: { kind, id, label, ...(assignment === undefined ? {} : { assignment }) } });
    } else throw new Error("The message contains an invalid tag.");
  }
  const readable = partsText(parts);
  if (readable.length > 4000) throw new Error("Your message must be at most 4000 characters. Your draft has been kept.");
  if (content !== undefined && content !== readable) throw new Error("The message text and entity tags do not match. Your draft has been kept.");
  return parts;
}
export function isMessageParts(value: unknown, content?: string): value is MessagePart[] {
  try { parseMessageParts(value, content); return true; } catch { return false; }
}
export function uniqueReferences(parts: readonly MessagePart[]): EntityReference[] {
  const refs = new Map<string, EntityReference>();
  for (const part of parts) if (part.type === "mention") refs.set(`${part.ref.kind}:${part.ref.id}`, part.ref);
  return [...refs.values()];
}
export function onlyMentionParts(parts: readonly MessagePart[]): boolean {
  return parts.some(p => p.type === "mention") && parts.every(p => p.type === "mention" || !p.text.trim());
}
