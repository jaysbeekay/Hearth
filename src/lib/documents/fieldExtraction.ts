import { getOllamaConfig, isOllamaConfigured } from "@/lib/appSettings";
import { BILLING_FREQUENCIES } from "@/lib/validation/contract";
import {
  findCompanyLine,
  findCost,
  findCostCurrency,
  findEmail,
  findLabeledDate,
  findLabeledValue,
  findPhone,
} from "@/lib/documents/textHeuristics";
import { type ClearLabels, KEY_FIELDS, mergeAiFields, needsAi, type AiOutcome, aiOutcome } from "@/lib/documents/aiFallback";
import { extractWithByok, isByokConfigured } from "@/lib/ai/extract";
import { parseJsonObject, whitelistFields } from "@/lib/ai/parseJson";
import { CURRENCY_INSTRUCTION, countScannedFields, withAiCurrency, withAmountCurrency } from "@/lib/documents/scannedCurrency";
import { untrustedTextPrompt } from "@/lib/ai/untrustedContent";
import type { ByokUser } from "@/lib/ai/types";
import {
  heuristicExtract as heuristicExtractLease,
  normaliseFields as normaliseLeaseFields,
} from "@/lib/documents/leaseAgreementExtraction";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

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

const FIELD_KEYS = [
  "title",
  "provider",
  "contractNumber",
  "startDate",
  "endDate",
  "cost",
  "billingFrequency",
  "contactName",
  "contactPhone",
  "contactEmail",
] as const;
const AMOUNT_KEYS = ["cost"] as const;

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

export function countFound(fields: ExtractedFields): number {
  return countScannedFields(fields);
}

const EXTRACTION_INSTRUCTIONS =
  "Extract contract details from this document as a single JSON object " +
  "with these optional keys: title, provider, contractNumber, startDate (YYYY-MM-DD), " +
  `endDate (YYYY-MM-DD), cost (number only, no currency symbol), ${CURRENCY_INSTRUCTION}, billingFrequency (one of ` +
  `${BILLING_FREQUENCIES.join(", ")}), contactName, contactPhone, contactEmail. Omit keys ` +
  "you cannot determine. Respond with JSON only, no other text.";

async function llmExtract(text: string): Promise<ExtractedFields | null> {
  const ollama = await getOllamaConfig();
  const prompt = untrustedTextPrompt(EXTRACTION_INSTRUCTIONS, text);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  try {
    const res = await aiProviderFetch(`${ollama.baseUrl}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: ollama.model, prompt, format: "json", stream: false }),
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const data = (await res.json()) as { response?: string };
    if (typeof data.response !== "string") return null;
    const answer = parseJsonObject(data.response) ?? {};
    return withAiCurrency(whitelistFields(answer, FIELD_KEYS), answer, AMOUNT_KEYS);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function byokExtract(
  byokUser: ByokUser,
  buffer: Buffer,
  mimeType: string,
): Promise<ExtractedFields | null | undefined> {
  const raw = await extractWithByok(byokUser, buffer, mimeType, EXTRACTION_INSTRUCTIONS);
  if (raw === null || raw === undefined) return raw;
  const answer = parseJsonObject(raw) ?? {};
  return withAiCurrency(whitelistFields(answer, FIELD_KEYS), answer, AMOUNT_KEYS);
}

// Next to one of these labels, the rules' value is kept over the AI's.
const CLEAR_LABELS: ClearLabels<ExtractedFields> = {
  contractNumber: /(account|policy|contract|reference|customer|member)\s*(no\.?|number|id)/i,
  startDate:
    /(start date|commencement|effective date|policy start|contract start|term start|cover start|starting\s+on|lease\s+start)/i,
  endDate:
    /(end date|expiry|expiration|renewal date|valid until|valid to|policy end|contract end|term end|cover end|ending\s+on|lease\s+end)/i,
  // TOTAL_LABEL, or a lease's rent.
  cost: /(?<!sub[\s-]?)\btotal\b(?!\s*(?:gst|tax|vat|discount|savings)\b)|\b(?:amount due|balance due|amount payable|monthly fee|premium)\b|rent\s+is|weekly\s+rent|rent\s+per\s+week/i,
  contactPhone: /\b(?:phone|tel(?:ephone)?|mobile)\b\.?(?:\s*(?:no\.?|number))?/i,
  contactEmail: /\be-?mail\b/i,
};

// A cost kept from the rules keeps their frequency too: the AI's belongs to
// the different cost it read (a weekly rent against a monthly one).
function withAiFields(text: string, heuristic: ExtractedFields, ai: ExtractedFields): ExtractedFields {
  const merged = mergeAiFields(text, heuristic, ai, CLEAR_LABELS);
  if (ai.cost === undefined || merged.cost === ai.cost || Number(merged.cost) === Number(ai.cost)) return merged;
  return { ...merged, billingFrequency: heuristic.billingFrequency };
}

export async function extractContractFields(
  text: string,
  options: { buffer?: Buffer; mimeType?: string; byokUser?: ByokUser | null } = {},
): Promise<{ fields: ExtractedFields; source: "byok" | "heuristic" | "llm" | "none"; ai?: AiOutcome }> {
  if (!text.trim() && !options.buffer) return { fields: {}, source: "none" };

  const heuristic = heuristicExtract(text);
  if (!needsAi(heuristic, countFound(heuristic), KEY_FIELDS.CONTRACT)) {
    return { fields: heuristic, source: "heuristic" };
  }

  // The cloud provider's reply decides the outcome, if it was asked.
  let reply: object | null | undefined;
  if (options.buffer && options.mimeType && isByokConfigured(options.byokUser)) {
    const byok = await byokExtract(options.byokUser, options.buffer, options.mimeType);
    reply = byok;
    if (byok && countFound(byok) > 0) {
      return { fields: withAmountCurrency(withAiFields(text, heuristic, byok), heuristic, byok, AMOUNT_KEYS), source: "byok" };
    }
  }

  // Ollama only sees extracted text, so skip it when stage 1 produced none.
  if (text.trim() && (await isOllamaConfigured())) {
    const llm = await llmExtract(text);
    if (reply === undefined) reply = llm;
    if (llm && countFound(llm) > 0) {
      return { fields: withAmountCurrency(withAiFields(text, heuristic, llm), heuristic, llm, AMOUNT_KEYS), source: "llm" };
    }
  }

  return { fields: heuristic, source: "heuristic", ai: aiOutcome(reply) };
}
