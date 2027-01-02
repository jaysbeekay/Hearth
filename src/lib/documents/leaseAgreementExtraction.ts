import { getOllamaConfig, isOllamaConfigured } from "@/lib/appSettings";
import { type ExtractedLeaseFields, heuristicExtract, normaliseFields } from "@/lib/documents/leaseHeuristics";
import { type ClearLabels, KEY_FIELDS, mergeAiFields, needsAi } from "@/lib/documents/aiFallback";
import { extractWithByok, isByokConfigured } from "@/lib/ai/extract";
import { parseJsonObject, whitelistFields } from "@/lib/ai/parseJson";
import { CURRENCY_INSTRUCTION, countScannedFields, withAiCurrency, withAmountCurrency } from "@/lib/documents/scannedCurrency";
import { untrustedTextPrompt } from "@/lib/ai/untrustedContent";
import type { ByokUser } from "@/lib/ai/types";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

export { heuristicExtract, normaliseFields } from "@/lib/documents/leaseHeuristics";

const FIELD_KEYS = [
  "weeklyRent",
  "tenantName",
  "leaseStart",
  "leaseEnd",
  "bondAmount",
] as const;
const AMOUNT_KEYS = ["weeklyRent", "bondAmount"] as const;

function countFound(fields: ExtractedLeaseFields): number {
  return countScannedFields(fields);
}

const EXTRACTION_INSTRUCTIONS =
  "Extract residential lease/tenancy agreement details from this document as a single JSON object " +
  "with these optional keys: weeklyRent (number, rent per week, no currency symbol), " +
  "tenantName (string, full name of primary tenant), leaseStart (YYYY-MM-DD), leaseEnd (YYYY-MM-DD, " +
  "omit if periodic/month-to-month), bondAmount (number, security bond amount, no currency symbol), " +
  `${CURRENCY_INSTRUCTION}. ` +
  "Omit keys you cannot determine. Respond with JSON only, no other text.";

async function llmExtract(text: string): Promise<ExtractedLeaseFields | null> {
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
): Promise<ExtractedLeaseFields | null> {
  const raw = await extractWithByok(byokUser, buffer, mimeType, EXTRACTION_INSTRUCTIONS);
  if (!raw) return null;
  const parsed = parseJsonObject(raw);
  if (!parsed) return null;
  return withAiCurrency(whitelistFields(parsed, FIELD_KEYS), parsed, AMOUNT_KEYS);
}

// Next to one of these labels, the rules' value is kept over the AI's.
const CLEAR_LABELS: ClearLabels<ExtractedLeaseFields> = {
  weeklyRent: /(rent\s+is|weekly\s+rent|rent\s+per\s+week)/i,
  bondAmount: /(security\s+bond|bond\s+of|bond\s+amount)/i,
  leaseStart: /(starting\s+on|commencement|lease\s+start|from\s+date)/i,
  leaseEnd: /(ending\s+on|expiry|lease\s+end|end\s+date)/i,
};

export async function extractLeaseFields(
  text: string,
  options: { buffer?: Buffer; mimeType?: string; byokUser?: ByokUser | null } = {},
): Promise<{
  fields: ExtractedLeaseFields;
  source: "byok" | "heuristic" | "llm" | "none";
}> {
  if (!text.trim() && !options.buffer) return { fields: {}, source: "none" };

  const heuristic = normaliseFields(heuristicExtract(text));
  if (!needsAi(heuristic, countFound(heuristic), KEY_FIELDS.LEASE)) {
    return { fields: heuristic, source: "heuristic" };
  }

  if (options.buffer && options.mimeType && isByokConfigured(options.byokUser)) {
    const byok = await byokExtract(options.byokUser, options.buffer, options.mimeType);
    if (byok && countFound(byok) > 0) {
      return { fields: normaliseFields(withAmountCurrency(mergeAiFields(text, heuristic, byok, CLEAR_LABELS), heuristic, byok, AMOUNT_KEYS)), source: "byok" };
    }
  }

  // Ollama only sees extracted text, so skip it when stage 1 produced none.
  if (text.trim() && (await isOllamaConfigured())) {
    const llm = await llmExtract(text);
    if (llm && countFound(llm) > 0) {
      return { fields: normaliseFields(withAmountCurrency(mergeAiFields(text, heuristic, llm, CLEAR_LABELS), heuristic, llm, AMOUNT_KEYS)), source: "llm" };
    }
  }

  return { fields: heuristic, source: "heuristic" };
}
