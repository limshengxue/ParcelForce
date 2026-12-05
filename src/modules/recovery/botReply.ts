/** Extract the visible reply from messages saved by the previous bot. */
export function botReplyText(text: string): string {
  const missing = text.match(/(?:Missing information:|缺少的信息：)\s*([\s\S]+?)\s+(?:Report anchored at|报告基准时间) \d{4}-\d{2}-\d{2} \d{2}:\d{2} Asia\/Kuala_Lumpur/);
  if (missing?.[1].trim()) return missing[1].trim();

  const savedDetails = text.match(/\r?\n\s*\r?\nParcel DLV-[\w-]+:[^\r\n]*\. Saved delivery date \d{4}-\d{2}-\d{2}\./);
  return savedDetails?.index ? text.slice(0, savedDetails.index).trimEnd() : text;
}
