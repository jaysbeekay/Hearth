import { getOllamaConfig, isOllamaConfigured } from "@/lib/appSettings";
import {
  BRAND_LABEL,
  type ExtractedInvoiceFields,
  heuristicExtract,
  MODEL_LABEL,
  SERIAL_LABEL,
  WARRANTY_END_LABEL,
} from "@/lib/documents/invoiceHeuristics";
import { type ClearLabels, isRealDay, KEY_FIELDS, mergeAiFields, needsAi, PURCHASE_DATE_LABEL, TOTAL_LABEL, type AiOutcome, aiOutcome } from "@/lib/documents/aiFallback";
import { extractWithByok, isByokConfigured } from "@/lib/ai/extract";
import { parseJsonObject, whitelistFields } from "@/lib/ai/parseJson";
import { CURRENCY_INSTRUCTION, withAiCurrency, withAmountCurrency } from "@/lib/documents/scannedCurrency";
import { untrustedTextPrompt } from "@/lib/ai/untrustedContent";
import { addMonths } from "@/lib/contractTerms";
import type { ByokUser } from "@/lib/ai/types";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

export {
  BRAND_LABEL,
  findManufacturer,
  findModel,
  findSerialNumber,
  heuristicExtract,
  MODEL_LABEL,
  SERIAL_LABEL,
} from "@/lib/documents/invoiceHeuristics";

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

// The warranty end date isn't counted (#788): it says little about how well
// the rest was read, so a thin read that has one is still sent to the AI.
export function countFound(fields: ExtractedInvoiceFields): number {
  return FIELD_KEYS.filter((key) => key !== "warrantyEndDate" && Boolean(fields[key])).length;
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
): Promise<ExtractedInvoiceFields | null | undefined> {
  const raw = await extractWithByok(byokUser, buffer, mimeType, EXTRACTION_INSTRUCTIONS);
  if (raw === null || raw === undefined) return raw;
  const answer = parseJsonObject(raw) ?? {};
  return withAiCurrency(whitelistFields(answer, FIELD_KEYS), answer, AMOUNT_KEYS);
}

// Next to one of these labels, the rules' value is kept over the AI's.
const CLEAR_LABELS: ClearLabels<ExtractedInvoiceFields> = {
  description: /(product|item)\s{0,3}(name|description)?(?=\s{0,3}[:#])/i,
  manufacturer: BRAND_LABEL,
  model: MODEL_LABEL,
  serialNumber: SERIAL_LABEL,
  purchaseDate: PURCHASE_DATE_LABEL,
  price: TOTAL_LABEL,
  warrantyEndDate: WARRANTY_END_LABEL,
};

/**
 * The rules' answer with the AI's over it. The AI's warranty end date is
 * dropped when it's just the purchase date plus the printed length: that one
 * is offered, never filled in (ADR 0004).
 */
function withAiFields(
  text: string,
  heuristic: ExtractedInvoiceFields,
  ai: ExtractedInvoiceFields,
): ExtractedInvoiceFields {
  const merged = mergeAiFields(text, heuristic, ai, CLEAR_LABELS);
  const { warrantyMonths } = heuristic;
  if (heuristic.warrantyEndDate || warrantyMonths === undefined) return merged;
  // From either purchase date: the AI may have read a different one.
  const workedOut = [merged.purchaseDate, ai.purchaseDate].some(
    (date) => date && isRealDay(date) && addMonths(date, Number(warrantyMonths)) === merged.warrantyEndDate,
  );
  return workedOut ? { ...merged, warrantyEndDate: undefined } : merged;
}

export async function extractInvoiceFields(
  text: string,
  options: { buffer?: Buffer; mimeType?: string; byokUser?: ByokUser | null } = {},
): Promise<{ fields: ExtractedInvoiceFields; source: "byok" | "heuristic" | "llm" | "none"; ai?: AiOutcome }> {
  if (!text.trim() && !options.buffer) return { fields: {}, source: "none" };

  const heuristic = heuristicExtract(text);
  if (!needsAi(heuristic, countFound(heuristic), KEY_FIELDS.WARRANTY)) {
    return { fields: heuristic, source: "heuristic" };
  }

  // The cloud provider's reply decides the outcome, if it was asked.
  let reply: object | null | undefined;
  if (options.buffer && options.mimeType && isByokConfigured(options.byokUser)) {
    const byok = await byokExtract(options.byokUser, options.buffer, options.mimeType);
    reply = byok;
    if (byok && Object.keys(byok).length > 0) {
      return { fields: withAmountCurrency(withAiFields(text, heuristic, byok), heuristic, byok, AMOUNT_KEYS), source: "byok" };
    }
  }

  // Ollama only sees extracted text, so skip it when stage 1 produced none.
  if (text.trim() && (await isOllamaConfigured())) {
    const llm = await llmExtract(text);
    if (reply === undefined) reply = llm;
    if (llm && Object.keys(llm).length > 0) {
      return { fields: withAmountCurrency(withAiFields(text, heuristic, llm), heuristic, llm, AMOUNT_KEYS), source: "llm" };
    }
  }

  return { fields: heuristic, source: "heuristic", ai: aiOutcome(reply) };
}
