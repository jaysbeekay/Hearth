// Wording and limits shared by every kind of Search result (GET /api/search).

/** The most results one group shows. */
export const SEARCH_GROUP_LIMIT = 8;

export function matchedViaFields(q: string, fields: (string | null | undefined)[]) {
  const needle = q.toLowerCase();
  return fields.some((f) => f?.toLowerCase().includes(needle));
}

// #398 — a Document hit names the record it's attached to, its date, then
// that record's parent ("Logbook service · 12 Mar 2024 · Corolla").
export function ownerSubtitle(...parts: (string | null | undefined)[]): string {
  return parts.filter(Boolean).join(" · ");
}

// A Document whose latest version isn't among the hits, only an older one
// (an earlier policy's wording): it's shown, and says which it is. Rarely,
// the latest also matched but ranked below the 60 hits asked for; the label
// is still true.
export function olderLabel(hit: { olderVersion: boolean }): string | null {
  return hit.olderVersion ? "Older version" : null;
}

// #395 — under Missing key details each row says which part is missing
// ("No end date"), from the same rule that selected it.
export function missingSubtitle(parts: string[]): string | undefined {
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

// #355 — an Archived Vehicle or Property is still found, marked as such.
export function withArchived(subtitle: string | undefined, archivedAt: Date | null): string | undefined {
  return archivedAt ? [subtitle, "Archived"].filter(Boolean).join(" · ") : subtitle;
}
