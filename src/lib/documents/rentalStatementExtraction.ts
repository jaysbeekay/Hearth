import { getOllamaConfig, isOllamaConfigured } from "@/lib/appSettings";
import {
  findCompanyLine,
  findLabeledDate,
  findLabeledValue,
  readCost,
  readLabeledAmount,
  sharedCurrency,
} from "@/lib/documents/textHeuristics";
import { type ClearLabels, KEY_FIELDS, mergeAiFields, needsAi } from "@/lib/documents/aiFallback";
import { extractWithByok, isByokConfigured } from "@/lib/ai/extract";
import { parseJsonObject, whitelistFields } from "@/lib/ai/parseJson";
import { CURRENCY_INSTRUCTION, countScannedFields, withAiCurrency, withAmountCurrency } from "@/lib/documents/scannedCurrency";
import { untrustedTextPrompt } from "@/lib/ai/untrustedContent";
import type { ByokUser } from "@/lib/ai/types";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

export interface ExtractedRentalStatementFields {
  periodStart?: string;
  periodEnd?: string;
  statementDate?: string;
  grossRent?: string;
  managementFee?: string;
  otherDeductions?: string;
  netAmount?: string;
  /** #920 — the amount's, when the document says which. */
  currency?: string;
}

const FIELD_KEYS = [
  "periodStart",
  "periodEnd",
  "statementDate",
  "grossRent",
  "managementFee",
  "otherDeductions",
  "netAmount",
] as const;
const AMOUNT_KEYS = ["grossRent", "managementFee", "otherDeductions", "netAmount"] as const;

// A bare amount must have cents ("2600.00"), so a statement number, account
// number or date on the labelled line isn't read as money.
const DECIMAL_AMOUNT_PATTERN = /(?<![\d.,])((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{2})(?![\d.])/;

// A currency-marked amount ("$2,600.00", "€2.600,00", "R 2 600,00") comes back
// already normalised; a bare one has its thousands commas stripped ("2,600.00"
// → "2600.00"), as the form's number inputs would otherwise blank it out.
function bareAmount(text: string, label: RegExp): string | undefined {
  return findLabeledValue(text, label, DECIMAL_AMOUNT_PATTERN)?.replace(/,/g, "");
}

const GROSS_RENT = /(gross rent|rent received|rental income|\brent\b)/i;
const MANAGEMENT_FEE = /(management fee|mgmt fee|management commission)/i;
const DEDUCTIONS = /(other deductions?|deductions?|repairs?|water|council)/i;
const NET_AMOUNT = /(net (amount|proceeds|remittance)|amount (payable|remitted)|total payable)/i;

export function heuristicExtract(text: string): ExtractedRentalStatementFields {
  const grossRent = readLabeledAmount(text, GROSS_RENT);
  const managementFee = readLabeledAmount(text, MANAGEMENT_FEE);
  const otherDeductions = readLabeledAmount(text, DEDUCTIONS);
  const bareNet = bareAmount(text, NET_AMOUNT);
  const netAmount = readLabeledAmount(text, NET_AMOUNT) ?? (bareNet ? undefined : readCost(text));
  return {
    statementDate: findLabeledDate(text, /(statement date|invoice date|date|issued)/i),
    periodStart: findLabeledDate(text, /(period (from|start)|from|rental period start)/i),
    periodEnd: findLabeledDate(text, /(period (to|end)|to|rental period end)/i),
    grossRent: grossRent?.value ?? bareAmount(text, GROSS_RENT),
    managementFee: managementFee?.value ?? bareAmount(text, MANAGEMENT_FEE),
    otherDeductions: otherDeductions?.value ?? bareAmount(text, DEDUCTIONS),
    netAmount: netAmount?.value ?? bareNet,
    // An amount with no mark at all doesn't count against the others' currency.
    currency: sharedCurrency([grossRent, managementFee, otherDeductions, netAmount]),
  };
}

function countFound(fields: ExtractedRentalStatementFields): number {
  return countScannedFields(fields);
}

const EXTRACTION_INSTRUCTIONS =
  "Extract rental statement/property management invoice details from this document as a single JSON object " +
  "with these optional keys: statementDate (YYYY-MM-DD), periodStart (YYYY-MM-DD), periodEnd (YYYY-MM-DD), " +
  "grossRent (number, no currency symbol), managementFee (number), otherDeductions (number), " +
  "netAmount (number — the amount paid to the owner after all deductions), " +
  `${CURRENCY_INSTRUCTION}. ` +
  "Omit keys you cannot determine. Respond with JSON only, no other text.";

async function llmExtract(text: string): Promise<ExtractedRentalStatementFields | null> {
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
): Promise<ExtractedRentalStatementFields | null> {
  const raw = await extractWithByok(byokUser, buffer, mimeType, EXTRACTION_INSTRUCTIONS);
  if (!raw) return null;
  const parsed = parseJsonObject(raw);
  if (!parsed) return null;
  return withAiCurrency(whitelistFields(parsed, FIELD_KEYS), parsed, AMOUNT_KEYS);
}

// Next to one of these labels, the rules' value is kept over the AI's.
const CLEAR_LABELS: ClearLabels<ExtractedRentalStatementFields> = {
  statementDate: /(statement date|invoice date|issued)/i,
  periodStart: /(period (from|start)|rental period start)/i,
  periodEnd: /(period (to|end)|rental period end)/i,
  grossRent: /(gross rent|rent received|rental income)/i,
  managementFee: /(management fee|mgmt fee|management commission)/i,
  otherDeductions: /other deductions?/i,
  netAmount: /(net (amount|proceeds|remittance)|amount (payable|remitted)|total payable)/i,
};

export async function extractRentalStatementFields(
  text: string,
  options: { buffer?: Buffer; mimeType?: string; byokUser?: ByokUser | null } = {},
): Promise<{
  fields: ExtractedRentalStatementFields;
  source: "byok" | "heuristic" | "llm" | "none";
}> {
  if (!text.trim() && !options.buffer) return { fields: {}, source: "none" };

  const heuristic = heuristicExtract(text);
  if (!needsAi(heuristic, countFound(heuristic), KEY_FIELDS.RENTAL_STATEMENT)) {
    return { fields: heuristic, source: "heuristic" };
  }

  if (options.buffer && options.mimeType && isByokConfigured(options.byokUser)) {
    const byok = await byokExtract(options.byokUser, options.buffer, options.mimeType);
    if (byok && countFound(byok) > 0) {
      return { fields: withAmountCurrency(mergeAiFields(text, heuristic, byok, CLEAR_LABELS), heuristic, byok, AMOUNT_KEYS), source: "byok" };
    }
  }

  // Ollama only sees extracted text, so skip it when stage 1 produced none.
  if (text.trim() && (await isOllamaConfigured())) {
    const llm = await llmExtract(text);
    if (llm && countFound(llm) > 0) {
      return { fields: withAmountCurrency(mergeAiFields(text, heuristic, llm, CLEAR_LABELS), heuristic, llm, AMOUNT_KEYS), source: "llm" };
    }
  }

  return { fields: heuristic, source: "heuristic" };
}
