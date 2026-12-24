import { getOllamaConfig, isOllamaConfigured } from "@/lib/appSettings";
import { HOME_ITEM_TYPES } from "@/lib/validation/home";
import {
  findCompanyLine,
  findCost,
  findCostCurrency,
  findLabeledDate,
  findLabeledValue,
} from "@/lib/documents/textHeuristics";
import { type ClearLabels, KEY_FIELDS, mergeAiFields, needsAi, SERVICE_DATE_LABEL, TOTAL_LABEL } from "@/lib/documents/aiFallback";
import { extractWithByok, isByokConfigured } from "@/lib/ai/extract";
import { parseJsonObject, whitelistFields } from "@/lib/ai/parseJson";
import { CURRENCY_INSTRUCTION, countScannedFields, withAiCurrency, withAmountCurrency } from "@/lib/documents/scannedCurrency";
import { untrustedTextPrompt } from "@/lib/ai/untrustedContent";
import type { ByokUser } from "@/lib/ai/types";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

export interface ExtractedHomeItemFields {
  type?: string;
  title?: string;
  provider?: string;
  date?: string;
  cost?: string;
  /** #920 — the amount's, when the document says which. */
  currency?: string;
}

const FIELD_KEYS = ["type", "title", "provider", "date", "cost"] as const;
const AMOUNT_KEYS = ["cost"] as const;

// Ordered most-specific-first; treated as a suggestion the user can
// override in the form, never silently auto-selected.
function findHomeItemType(text: string): string | undefined {
  const lower = text.toLowerCase();
  if (/\b(repair|fix(ed)?|burst|leak|broken|fault)\b/.test(lower)) {
    return "REPAIR";
  }
  if (/\b(install(ed|ation)?|upgrade|renovat|new|supply and install)\b/.test(lower)) {
    return "IMPROVEMENT";
  }
  if (/\b(service|maintenance|inspect(ion)?|clean(ing)?|replac(ed|ement))\b/.test(lower)) {
    return "MAINTENANCE";
  }
  return undefined;
}

export function heuristicExtract(text: string): ExtractedHomeItemFields {
  return {
    type: findHomeItemType(text),
    provider: findCompanyLine(text),
    date: findLabeledDate(text, /(invoice date|date|service date|completed)/i),
    cost: findCost(text),
    currency: findCostCurrency(text),
  };
}

function countFound(fields: ExtractedHomeItemFields): number {
  return countScannedFields(fields);
}

const EXTRACTION_INSTRUCTIONS =
  "Extract home maintenance/improvement record details from this document as a single JSON object " +
  `with these optional keys: type (one of ${HOME_ITEM_TYPES.join(", ")}), title, provider, ` +
  `date (YYYY-MM-DD), cost (number only, no currency symbol), ${CURRENCY_INSTRUCTION}. Omit keys you cannot determine. ` +
  "Respond with JSON only, no other text.";

async function llmExtract(text: string): Promise<ExtractedHomeItemFields | null> {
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
): Promise<ExtractedHomeItemFields | null> {
  const raw = await extractWithByok(byokUser, buffer, mimeType, EXTRACTION_INSTRUCTIONS);
  if (!raw) return null;
  const parsed = parseJsonObject(raw);
  if (!parsed) return null;
  return withAiCurrency(whitelistFields(parsed, FIELD_KEYS), parsed, AMOUNT_KEYS);
}

// Next to one of these labels, the rules' value is kept over the AI's.
const CLEAR_LABELS: ClearLabels<ExtractedHomeItemFields> = {
  date: SERVICE_DATE_LABEL,
  cost: TOTAL_LABEL,
};

export async function extractHomeItemFields(
  text: string,
  options: { buffer?: Buffer; mimeType?: string; byokUser?: ByokUser | null } = {},
): Promise<{ fields: ExtractedHomeItemFields; source: "byok" | "heuristic" | "llm" | "none" }> {
  if (!text.trim() && !options.buffer) return { fields: {}, source: "none" };

  const heuristic = heuristicExtract(text);
  if (!needsAi(heuristic, countFound(heuristic), KEY_FIELDS.MAINTENANCE)) {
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
