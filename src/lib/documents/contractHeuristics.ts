// The rules that read a contract from its text. Kept apart from fieldExtraction.ts,
// which asks the AI, because the phone app will share these: nothing here may
// use the database, files, network or environment.

import {
  findCompanyLine,
  findCost,
  findCostCurrency,
  findEmail,
  findLabeledDate,
  findLabeledValue,
  findPhone,
} from "@/lib/documents/textHeuristics";
import {
  heuristicExtract as heuristicExtractLease,
  normaliseFields as normaliseLeaseFields,
} from "@/lib/documents/leaseHeuristics";

export interface ExtractedFields {
  title?: string;
  provider?: string;
  contractNumber?: string;
  startDate?: string;
  endDate?: string;
  cost?: string;
  billingFrequency?: string;
  contactName?: string;
  contactPhone?: string;
  contactEmail?: string;
  /** #920 — the amount's, when the document says which. */
  currency?: string;
}

const FREQUENCY_WORDS: [string, RegExp][] = [
  ["WEEKLY", /\bweekly\b/],
  ["MONTHLY", /\bmonthly\b/],
  ["QUARTERLY", /\bquarterly\b/],
  ["ANNUALLY", /\b(annual(ly)?|yearly|per annum|p\.a\.)\b/],
  ["ONE_OFF", /\bone[\s-]?(off|time)\b/],
];
// A line that states the amount, as readCost ranks them.
const AMOUNT_LINE = /(total|amount due|balance due|premium|monthly fee|amount payable|payment).*\d/i;

// The line up to its first rate: "Annual payment discount: 10% until 2026"
// states a rate, not the amount (#1090). Walked by hand, so a long run of
// digits is read once.
function beforeRate(line: string): string {
  let at = line.indexOf("%");
  if (at < 0) return line;
  if (/\s/.test(line[at - 1] ?? "")) at--;
  while (/[\d.,]/.test(line[at - 1] ?? "")) at--;
  return line.slice(0, at);
}

// An amount with its currency: "EUR 600", "R 14,946.00", "$50".
const MARKED_AMOUNT = /(?:[$£€¥]|\b(?:AUD|USD|NZD|GBP|EUR|JPY|ZAR|R))[^\S\r\n]?\d/;

// Whether the line states the amount. A rate doesn't, but an amount after it
// does: "Annual premium incl. 20% tax: EUR 600".
function statesAmount(line: string): boolean {
  if (AMOUNT_LINE.test(beforeRate(line))) return true;
  const rate = line.indexOf("%");
  return rate >= 0 && AMOUNT_LINE.test(line) && MARKED_AMOUNT.test(line.slice(rate + 1));
}

function frequenciesIn(text: string): string[] {
  const lower = text.toLowerCase();
  return FREQUENCY_WORDS.filter(([, word]) => word.test(lower)).map(([frequency]) => frequency);
}

/**
 * The one billing frequency the document states. When it names several
 * ("Annual premium … payable monthly"), the one on the amount's own line, and
 * none when that doesn't settle it, so a wrong guess can't multiply the cost
 * (#937). tests/fixtures/billing-frequency-scan-cases.json runs against this
 * and scanBillingFrequency in ios-shell/www/app.js.
 */
export function findBillingFrequency(text: string): string | undefined {
  const all = frequenciesIn(text);
  if (all.length <= 1) return all[0];
  const onAmountLines = frequenciesIn(
    text
      .split(/\r?\n/)
      .filter(statesAmount)
      .join("\n"),
  );
  return onAmountLines.length === 1 ? onAmountLines[0] : undefined;
}

// Fills gaps left by the generic pass with lease/rental-specific heuristics
// (#228) — a rental agreement uploaded to a Contract has dates and rent
// phrasing (e.g. REIWA's spaced-digit dates, "rent is $X per week") the
// generic patterns above don't recognize. Only fills fields the generic pass
// missed, so it can't override a correct generic match with a worse guess.
function fillFromLeaseHeuristics(text: string, fields: ExtractedFields): ExtractedFields {
  const lease = normaliseLeaseFields(heuristicExtractLease(text));
  return {
    ...fields,
    startDate: fields.startDate ?? lease.leaseStart,
    endDate: fields.endDate ?? lease.leaseEnd,
    cost: fields.cost ?? lease.weeklyRent,
    billingFrequency: fields.billingFrequency ?? (lease.weeklyRent ? "WEEKLY" : undefined),
    contactName: fields.contactName ?? lease.tenantName,
  };
}

// Exported for classifyDocument.ts's type-guessing pass (#195), which scores
// candidate types by heuristic-only field count — never triggers AI escalation.
export function heuristicExtract(text: string): ExtractedFields {
  const fields: ExtractedFields = {
    provider: findCompanyLine(text),
    contractNumber: findLabeledValue(
      text,
      /(account|policy|contract|reference|customer|member)\s*(no\.?|number|id)/i,
      /[:#]?\s*([A-Za-z0-9-/]{4,30})\s*$/,
    ),
    startDate: findLabeledDate(
      text,
      /(start date|commencement|effective date|policy start|contract start|term start|cover start)/i,
    ),
    endDate: findLabeledDate(
      text,
      /(end date|expiry|expiration|renewal date|valid until|valid to|policy end|contract end|term end|cover end)/i,
    ),
    cost: findCost(text),
    currency: findCostCurrency(text),
    billingFrequency: findBillingFrequency(text),
    contactPhone: findPhone(text),
    contactEmail: findEmail(text),
  };
  return fillFromLeaseHeuristics(text, fields);
}
