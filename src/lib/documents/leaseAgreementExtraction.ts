import { getOllamaConfig, isOllamaConfigured } from "@/lib/appSettings";
import { readLabeledAmount, sharedCurrency, matchDate } from "@/lib/documents/textHeuristics";
import { type ClearLabels, KEY_FIELDS, mergeAiFields, needsAi } from "@/lib/documents/aiFallback";
import { extractWithByok, isByokConfigured } from "@/lib/ai/extract";
import { parseJsonObject, whitelistFields } from "@/lib/ai/parseJson";
import { CURRENCY_INSTRUCTION, countScannedFields, withAiCurrency, withAmountCurrency } from "@/lib/documents/scannedCurrency";
import { untrustedTextPrompt } from "@/lib/ai/untrustedContent";
import type { ByokUser } from "@/lib/ai/types";
import { aiProviderFetch } from "@/lib/ai/egressProxy";

export interface ExtractedLeaseFields {
  weeklyRent?: string;
  tenantName?: string;
  leaseStart?: string;
  leaseEnd?: string;
  bondAmount?: string;
  /** #920 — the amount's, when the document says which. */
  currency?: string;
}

const FIELD_KEYS = [
  "weeklyRent",
  "tenantName",
  "leaseStart",
  "leaseEnd",
  "bondAmount",
] as const;
const AMOUNT_KEYS = ["weeklyRent", "bondAmount"] as const;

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

// Exported for fieldExtraction.ts's Contract extraction pass (#228), which
// merges these in as a fallback for lease/rental agreements uploaded
// directly to a Contract — the generic Contract heuristics don't know about
// lease-specific date layouts (e.g. REIWA's spaced-digit dates) or rent/bond
// phrasing. Synchronous and heuristic-only: no network escalation here, that
// stays owned by extractLeaseFields below.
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
