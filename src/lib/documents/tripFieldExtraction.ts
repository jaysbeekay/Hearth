import { getOllamaConfig, isOllamaConfigured } from "@/lib/appSettings";
import { TRIP_SEGMENT_TYPES } from "@/lib/validation/travel";
import {
  findCompanyLine,
  findCost,
  findCostCurrency,
  findLabeledDate,
  findLabeledValue,
} from "@/lib/documents/textHeuristics";
import { type ClearLabels, KEY_FIELDS, mergeAiFields, needsAi, TOTAL_LABEL } from "@/lib/documents/aiFallback";
import { extractWithByok, isByokConfigured } from "@/lib/ai/extract";
import { parseJsonObject, whitelistFields } from "@/lib/ai/parseJson";
import { CURRENCY_INSTRUCTION, countScannedFields, withAiCurrency, withAmountCurrency } from "@/lib/documents/scannedCurrency";
import { untrustedTextPrompt } from "@/lib/ai/untrustedContent";
import type { ByokUser } from "@/lib/ai/types";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

export interface ExtractedTripSegmentFields {
  type?: string;
  title?: string;
  provider?: string;
  confirmationCode?: string;
  startDate?: string;
  endDate?: string;
  location?: string;
  cost?: string;
  /** #920 — the amount's, when the document says which. */
  currency?: string;
}

const FIELD_KEYS = [
  "type",
  "title",
  "provider",
  "confirmationCode",
  "startDate",
  "endDate",
  "location",
  "cost",
] as const;
const AMOUNT_KEYS = ["cost"] as const;

// Ordered most-specific-first; treated as a suggestion the user can
// override in the form, never silently auto-selected.
function findTripSegmentType(text: string): string | undefined {
  const lower = text.toLowerCase();
  if (/\b(flight|boarding pass|departure|airline|e-?ticket|gate|terminal|pnr)\b/.test(lower)) {
    return "FLIGHT";
  }
  if (/\b(hotel|check-?in|check-?out|lodging|accommodation|room type|nights?)\b/.test(lower)) {
    return "LODGING";
  }
  if (/\b(activity|tour|admission|excursion|attraction|event ticket)\b/.test(lower)) {
    return "ACTIVITY";
  }
  return undefined;
}

export function heuristicExtract(text: string): ExtractedTripSegmentFields {
  return {
    type: findTripSegmentType(text),
    provider: findCompanyLine(text),
    confirmationCode: findLabeledValue(
      text,
      /(confirmation|booking|reservation|reference|record locator|pnr)\s*(no\.?|number|code|id)?/i,
      /[:#]?\s*([A-Za-z0-9-]{4,20})\s*$/,
    ),
    startDate: findLabeledDate(
      text,
      /(departure|check-?in|start date|arrival date|event date)/i,
    ),
    endDate: findLabeledDate(text, /(arrival|check-?out|return date|end date)/i),
    cost: findCost(text),
    currency: findCostCurrency(text),
  };
}

function countFound(fields: ExtractedTripSegmentFields): number {
  return countScannedFields(fields);
}

const EXTRACTION_INSTRUCTIONS =
  "Extract travel itinerary segment details from this document as a single JSON object " +
  `with these optional keys: type (one of ${TRIP_SEGMENT_TYPES.join(", ")}), title, provider, ` +
  "confirmationCode, startDate (YYYY-MM-DD), endDate (YYYY-MM-DD), location, cost (number only, " +
  `no currency symbol), ${CURRENCY_INSTRUCTION}. ` +
  "Omit keys you cannot determine. Respond with JSON only, no other text.";

async function llmExtract(text: string): Promise<ExtractedTripSegmentFields | null> {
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
): Promise<ExtractedTripSegmentFields | null> {
  const raw = await extractWithByok(byokUser, buffer, mimeType, EXTRACTION_INSTRUCTIONS);
  if (!raw) return null;
  const parsed = parseJsonObject(raw);
  if (!parsed) return null;
  return withAiCurrency(whitelistFields(parsed, FIELD_KEYS), parsed, AMOUNT_KEYS);
}

// Next to one of these labels, the rules' value is kept over the AI's.
// "Arrival" and "departure" aren't clear: a flight ends with its arrival, a
// hotel stay starts with one.
const CLEAR_LABELS: ClearLabels<ExtractedTripSegmentFields> = {
  confirmationCode: /(confirmation|booking|reservation|reference|record locator|pnr)\s*(no\.?|number|code|id)?/i,
  startDate: /(check-?in|start date|event date)/i,
  endDate: /(check-?out|return date|end date)/i,
  cost: TOTAL_LABEL,
};

export async function extractTripSegmentFields(
  text: string,
  options: { buffer?: Buffer; mimeType?: string; byokUser?: ByokUser | null } = {},
): Promise<{ fields: ExtractedTripSegmentFields; source: "byok" | "heuristic" | "llm" | "none" }> {
  if (!text.trim() && !options.buffer) return { fields: {}, source: "none" };

  const heuristic = heuristicExtract(text);
  if (!needsAi(heuristic, countFound(heuristic), KEY_FIELDS.TRIP_BOOKING)) {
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
