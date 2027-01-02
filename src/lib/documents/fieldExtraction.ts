import { getOllamaConfig, isOllamaConfigured } from "@/lib/appSettings";
import { BILLING_FREQUENCIES } from "@/lib/validation/contract";
import { type ExtractedFields, heuristicExtract } from "@/lib/documents/contractHeuristics";
import { type ClearLabels, KEY_FIELDS, mergeAiFields, needsAi, type AiOutcome, aiOutcome } from "@/lib/documents/aiFallback";
import { extractWithByok, isByokConfigured } from "@/lib/ai/extract";
import { parseJsonObject, whitelistFields } from "@/lib/ai/parseJson";
import { CURRENCY_INSTRUCTION, countScannedFields, withAiCurrency, withAmountCurrency } from "@/lib/documents/scannedCurrency";
import { untrustedTextPrompt } from "@/lib/ai/untrustedContent";
import type { ByokUser } from "@/lib/ai/types";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

export { findBillingFrequency, heuristicExtract } from "@/lib/documents/contractHeuristics";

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
