/** Match every search term across an asset's visible fields. */
export function matchesFleetQuery(query: string, ...fields: (string | undefined)[]) {
  const text = fields.filter(Boolean).join(" ").toLocaleLowerCase();
  return query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean).every((term) => text.includes(term));
}
