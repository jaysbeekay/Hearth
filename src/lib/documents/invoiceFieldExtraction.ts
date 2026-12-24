import { getOllamaConfig, isOllamaConfigured } from "@/lib/appSettings";
import {
  findCompanyLine,
  findCost,
  findCostCurrency,
  findLabeledDate,
  findLabeledValue,
  matchDate,
  MAX_LABELED_LINE_LENGTH,
} from "@/lib/documents/textHeuristics";
import { extractWithByok, isByokConfigured } from "@/lib/ai/extract";
import { parseJsonObject, whitelistFields } from "@/lib/ai/parseJson";
import { CURRENCY_INSTRUCTION, withAiCurrency, withAmountCurrency } from "@/lib/documents/scannedCurrency";
import { untrustedTextPrompt } from "@/lib/ai/untrustedContent";
import { addMonths } from "@/lib/contractTerms";
import type { ByokUser } from "@/lib/ai/types";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

export interface ExtractedInvoiceFields {
  description?: string;
  manufacturer?: string;
  model?: string;
  vendor?: string;
  serialNumber?: string;
  purchaseDate?: string;
  price?: string;
  warrantyEndDate?: string;
  /**
   * #788 — a printed warranty length ("24 months"), in months. Not a field of
   * the record: the forms offer the end date it gives, never fill it in,
   * because saving counts as reviewing (ADR 0004).
   */
  warrantyMonths?: string;
  /** #920 — the amount's, when the document says which. */
  currency?: string;
}

const FIELD_KEYS = [
  "description",
  "manufacturer",
  "model",
  "vendor",
  "serialNumber",
  "purchaseDate",
  "price",
  "warrantyEndDate",
] as const;
const AMOUNT_KEYS = ["price"] as const;

function findProductDescription(text: string): string | undefined {
  return findLabeledValue(
    text,
    /(product|item)\s*(name|description)?\s*[:#]/i,
    /[:#]\s*(.{3,100})\s*$/,
  );
}

// The label needs a colon ("Brand: Bosch"), so "Manufacturer warranty: 24
// months" and "Brand new" aren't brands, and a length of time never is (#788).
const MANUFACTURER_PATTERN =
  /\b(?:(?:manufacturer|brand)(?:\s*name)?\s*[:#]|made by\b[:#]?)(?!\s*\d+\s*(?:months?|years?)\b)\s*([A-Za-z0-9&'.\- ]{2,60})\s*$/i;

export function findManufacturer(text: string): string | undefined {
  return findLabeledValue(text, /(manufacturer|brand|made by)/i, MANUFACTURER_PATTERN);
}

const WARRANTY_END_LABEL =
  /\b(?:warranty|guarantee)(?:\s+(?:period|cover|coverage))?\s+(?:expires|expiry|expiration|ends?|valid\s+(?:until|to|till)|until)\b(?:\s+(?:date|on)\b)?/i;

// A date with nothing but punctuation, a format hint or a weekday before it, so
// "24 months from 14/11/2026" isn't an end date.
const LEADING_DATE =
  /^[\s:#|.,–—-]*(?:\([dmy\s/.-]+\)[\s:]*)?(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*[\s.,]+)?(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s+[a-z]{3,9}\.?\s+\d{4})\b/i;

// The date after the label, or alone at the start of the next line. A date
// elsewhere on either line belongs to something else, such as the invoice.
function findWarrantyEndDate(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const label = WARRANTY_END_LABEL.exec(lines[i]);
    if (!label) continue;
    const rest = lines[i].slice(label.index + label[0].length);
    const next = lines[i + 1] ?? "";
    const date = LEADING_DATE.exec(/^[\s:]*$/.test(rest) ? next : rest);
    const iso = date ? matchDate(date[1]) : undefined;
    if (iso) return iso;
  }
  return undefined;
}

// The one warranty length the document gives. Different lengths (parts and
// labour, or an extension on offer) leave no single answer, so none is given,
// and nor is one when a length is a range or a fraction this can't read.
function findWarrantyMonths(text: string): string | undefined {
  const lengths = new Set<number>();
  for (const line of text.split(/\r?\n/)) {
    if (line.length > MAX_LABELED_LINE_LENGTH || !/\b(?:warranty|guarantee)\b/i.test(line)) continue;
    for (const [, printed, unit] of line.matchAll(/\b(\d[\d.,/½¼¾–-]*)[\s-]{0,3}(month|year)s?\b/gi)) {
      const count = printed.replace(/-+$/, "").replace(",", ".");
      const months = /^\d{1,3}(?:\.\d{1,2})?$/.test(count) ? Number(count) * (unit.toLowerCase() === "year" ? 12 : 1) : NaN;
      if (!Number.isInteger(months)) return undefined;
      if (months > 0) lengths.add(months);
    }
  }
  return lengths.size === 1 ? String([...lengths][0]) : undefined;
}

export function findModel(text: string): string | undefined {
  return findLabeledValue(
    text,
    /model\s*(no\.?|number)?\s*[:#]/i,
    /[:#]\s*([A-Za-z0-9-/]{2,40})\s*$/,
  );
}

export function findSerialNumber(text: string): string | undefined {
  return findLabeledValue(
    text,
    /(serial\s*(no\.?|number)?|s\/n|imei)/i,
    /[:#]?\s*([A-Za-z0-9-/]{4,40})\s*$/,
  );
}

export function heuristicExtract(text: string): ExtractedInvoiceFields {
  return {
    vendor: findCompanyLine(text),
    manufacturer: findManufacturer(text),
    model: findModel(text),
    description: findProductDescription(text),
    serialNumber: findSerialNumber(text),
    purchaseDate: findLabeledDate(
      text,
      /(invoice date|purchase date|date of purchase|order date|tax invoice|receipt date)/i,
    ),
    price: findCost(text),
    currency: findCostCurrency(text),
    warrantyEndDate: findWarrantyEndDate(text),
    warrantyMonths: findWarrantyMonths(text),
  };
}

// The warranty end date isn't counted (#788): it says little about how well
// the rest was read, so a thin read that has one is still sent to the AI.
export function countFound(fields: ExtractedInvoiceFields): number {
  return FIELD_KEYS.filter((key) => key !== "warrantyEndDate" && Boolean(fields[key])).length;
}

function isRealDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && addMonths(value, 0) === value;
}

/**
 * The rules' answer with the AI's over it. The AI's warranty end date is kept
 * only if it's a real date, and not when it's just the purchase date plus the
 * printed length: that one is offered, never filled in (ADR 0004).
 */
function withAiFields(heuristic: ExtractedInvoiceFields, ai: ExtractedInvoiceFields): ExtractedInvoiceFields {
  const { warrantyEndDate, ...rest } = ai;
  const merged = { ...heuristic, ...rest };
  if (!warrantyEndDate || !isRealDay(warrantyEndDate)) return merged;
  const { purchaseDate, warrantyMonths } = merged;
  const workedOut =
    purchaseDate !== undefined && isRealDay(purchaseDate) && warrantyMonths !== undefined
      ? addMonths(purchaseDate, Number(warrantyMonths))
      : null;
  return warrantyEndDate === workedOut ? merged : { ...merged, warrantyEndDate };
}

const EXTRACTION_INSTRUCTIONS =
  "Extract product purchase details from this invoice or receipt as a single JSON object " +
  "with these optional keys: description (what the product is, e.g. '6kg Vented Dryer'), " +
  "manufacturer (brand), model (model number/code), vendor (retailer/seller), serialNumber, " +
  `purchaseDate (YYYY-MM-DD), price (number only, no currency symbol), ${CURRENCY_INSTRUCTION}, warrantyEndDate ` +
  "(YYYY-MM-DD, only if the end date itself is printed; never work it out from a length). " +
  "Omit keys you cannot determine. Respond with JSON only, no other text.";

async function llmExtract(text: string): Promise<ExtractedInvoiceFields | null> {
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
    if (!data.response) return null;
    const parsed = JSON.parse(data.response);
    if (typeof parsed !== "object" || parsed === null) return null;

    const answer = parsed as Record<string, unknown>;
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
): Promise<ExtractedInvoiceFields | null> {
  const raw = await extractWithByok(byokUser, buffer, mimeType, EXTRACTION_INSTRUCTIONS);
  if (!raw) return null;
  const parsed = parseJsonObject(raw);
  if (!parsed) return null;
  return withAiCurrency(whitelistFields(parsed, FIELD_KEYS), parsed, AMOUNT_KEYS);
}

// Below this many matched fields, the regex pass is considered unreliable
// (e.g. an unusual layout or noisy OCR) and worth retrying with an LLM.
const LOW_CONFIDENCE_THRESHOLD = 2;

export async function extractInvoiceFields(
  text: string,
  options: { buffer?: Buffer; mimeType?: string; byokUser?: ByokUser | null } = {},
): Promise<{ fields: ExtractedInvoiceFields; source: "byok" | "heuristic" | "llm" | "none" }> {
  if (!text.trim() && !options.buffer) return { fields: {}, source: "none" };

  const heuristic = heuristicExtract(text);
  if (countFound(heuristic) >= LOW_CONFIDENCE_THRESHOLD) {
    return { fields: heuristic, source: "heuristic" };
  }

  if (options.buffer && options.mimeType && isByokConfigured(options.byokUser)) {
    const byok = await byokExtract(options.byokUser, options.buffer, options.mimeType);
    if (byok && Object.keys(byok).length > 0) {
      return { fields: withAmountCurrency(withAiFields(heuristic, byok), heuristic, byok, AMOUNT_KEYS), source: "byok" };
    }
  }

  // Ollama only sees extracted text, so skip it when stage 1 produced none.
  if (text.trim() && (await isOllamaConfigured())) {
    const llm = await llmExtract(text);
    if (llm && Object.keys(llm).length > 0) {
      return { fields: withAmountCurrency(withAiFields(heuristic, llm), heuristic, llm, AMOUNT_KEYS), source: "llm" };
    }
  }

  return { fields: heuristic, source: "heuristic" };
}
