// The rules that read a lease from its text. Kept apart from leaseAgreementExtraction.ts,
// which asks the AI, because the phone app will share these: nothing here may
// use the database, files, network or environment.

import { readLabeledAmount, sharedCurrency, matchDate } from "@/lib/documents/textHeuristics";

export interface ExtractedLeaseFields {
  weeklyRent?: string;
  tenantName?: string;
  leaseStart?: string;
  leaseEnd?: string;
  bondAmount?: string;
  /** #920 — the amount's, when the document says which. */
  currency?: string;
}

// REIWA Form 1AA encodes dates as "DD MM YYYY" in separate box characters.
// `matchDate` from textHeuristics handles slash/dash/dot separators but not spaces.
function matchLeaseDate(text: string): string | undefined {
  const standard = matchDate(text);
  if (standard) return standard;
  const spaced = text.match(/\b(\d{1,2})\s+(\d{1,2})\s+(20\d{2})\b/);
  if (spaced) {
    const d = Number(spaced[1]);
    const m = Number(spaced[2]);
    const y = spaced[3];
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  return undefined;
}

function findLabeledLeaseDate(text: string, labels: RegExp): string | undefined {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!labels.test(lines[i])) continue;
    const window = lines.slice(i, i + 2).join(" ");
    const iso = matchLeaseDate(lines[i]) ?? matchLeaseDate(window);
    if (iso) return iso;
  }
  return undefined;
}

function extractTenantName(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!/\bTenant\b/i.test(lines[i])) continue;
    // Scan up to 10 lines ahead for Given/Family name
    const block = lines.slice(i, i + 10).join(" ");
    const given = block.match(/Given\s+name[:\s]+([A-Za-z'-]+)/i)?.[1]?.trim();
    const family = block.match(/Family\s+name[:\s]+([A-Za-z'-]+)/i)?.[1]?.trim();
    const parts = [given, family].filter(Boolean);
    if (parts.length > 0) return parts.join(" ");
  }
  return undefined;
}

// Exported for contractHeuristics.ts's Contract extraction pass (#228), which
// merges these in as a fallback for lease/rental agreements uploaded
// directly to a Contract — the generic Contract heuristics don't know about
// lease-specific date layouts (e.g. REIWA's spaced-digit dates) or rent/bond
// phrasing. Synchronous and heuristic-only: no network escalation here, that
// stays owned by extractLeaseFields.
export function heuristicExtract(text: string): ExtractedLeaseFields {
  const weeklyRent =
    readLabeledAmount(text, /(rent\s+is|weekly\s+rent|rent\s+per\s+week)/i) ?? readLabeledAmount(text, /\brent\b/i);
  const bondAmount =
    readLabeledAmount(text, /(security\s+bond|bond\s+of|bond\s+amount)/i) ?? readLabeledAmount(text, /\bbond\b/i);
  return {
    weeklyRent: weeklyRent?.value,
    bondAmount: bondAmount?.value,
    currency: sharedCurrency([weeklyRent, bondAmount]),
    leaseStart: findLabeledLeaseDate(text, /(starting\s+on|commencement|lease\s+start|from\s+date)/i),
    leaseEnd: findLabeledLeaseDate(text, /(ending\s+on|expiry|lease\s+end|end\s+date)/i),
    tenantName: extractTenantName(text),
  };
}

// Normalise extracted amounts: strip commas so Zod coercion works downstream.
function normaliseAmount(val: string | undefined): string | undefined {
  if (!val) return undefined;
  return val.replace(/,/g, "");
}

export function normaliseFields(fields: ExtractedLeaseFields): ExtractedLeaseFields {
  return {
    ...fields,
    weeklyRent: normaliseAmount(fields.weeklyRent),
    bondAmount: normaliseAmount(fields.bondAmount),
  };
}
