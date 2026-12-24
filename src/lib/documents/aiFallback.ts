import { addMonths } from "@/lib/contractTerms";
import { leadingDate, MAX_LABELED_LINE_LENGTH, MAX_LABELED_LINES_TRIED, parseAmount } from "@/lib/documents/textHeuristics";

// When a scan goes on from the built-in rules to the configured AI (or the
// local Ollama server), and how the two answers are put together (#798).
// Shared by every record type's extractor.

// Below this many matched fields, the rules' pass is considered unreliable
// (e.g. an unusual layout or noisy OCR).
const LOW_CONFIDENCE_THRESHOLD = 2;

/**
 * The rule for asking the AI, in one place: a scan asks when the rules found
 * fewer than two details, or missed one of its type's key fields. A key field
 * is an end date, title or description that the rules can normally read for
 * that type. One they never read (a contract's title, an item's name) can't
 * be here: it would send every document of the type. The AI still fills those
 * in when it's asked.
 *
 * Asking sends the document to the household's provider, so Settings > AI &
 * privacy and the README list the same cases: change them together.
 */
export const KEY_FIELDS = {
  CONTRACT: ["endDate"],
  WARRANTY: ["warrantyEndDate", "description"],
  LEASE: ["leaseEnd"],
  ITEM: [],
  TRIP_BOOKING: [],
  SERVICE: [],
  MAINTENANCE: [],
  RENTAL_STATEMENT: [],
} as const;

/** Whether to ask the AI about a scan; see KEY_FIELDS. */
export function needsAi<T extends object>(
  fields: T,
  foundCount: number,
  keyFields: readonly (keyof T & string)[],
): boolean {
  if (foundCount < LOW_CONFIDENCE_THRESHOLD) return true;
  const found = new Map(Object.entries(fields));
  return keyFields.some((key) => !found.get(key));
}

/**
 * How asking the AI ended when it gave no details (#798). "answered" is final:
 * it replied but found nothing. "failed" is worth another try. "notAsked" is
 * when none is set up that could read this document.
 */
export type AiOutcome = "answered" | "failed" | "notAsked";

export function aiOutcome(reply: object | null | undefined): AiOutcome {
  if (reply === undefined) return "notAsked";
  return reply === null ? "failed" : "answered";
}

/** The labels that make a value certain, for the fields that have one. */
export type ClearLabels<T> = Partial<Record<keyof T & string, RegExp>>;

export const TOTAL_LABEL =
  /(?<!sub[\s-]?)\btotal\b(?!\s*(?:gst|tax|vat|discount|savings)\b)|\b(?:amount due|balance due|amount payable|monthly fee|premium)\b/i;
export const PURCHASE_DATE_LABEL = /\b(?:(?:invoice|purchase|order|receipt|sale) date|date of purchase)\b|^\s*date(?=\s*:)/i;
export const SERVICE_DATE_LABEL = /\b(?:(?:invoice|service) date|completed)\b|^\s*date(?=\s*:)/i;

// Whether the value is printed right after the label, or at the start of the
// next line when the label ends its own. The rules look anywhere on the line,
// so a value of theirs that fails this is a guess.
function followsLabel(text: string, label: RegExp, value: string): boolean {
  const lines = text.split(/\r?\n/);
  let tried = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = line.length > MAX_LABELED_LINE_LENGTH ? null : label.exec(line);
    if (!match) continue;
    if (++tried > MAX_LABELED_LINES_TRIED) return false;
    let after = line.slice(match.index + match[0].length).replace(/^\s*(?:date|on|is)\b/i, "");
    if (/^[\s:#]*$/.test(after)) after = (lines[i + 1] ?? "").slice(0, MAX_LABELED_LINE_LENGTH);
    after = after.replace(/^[\s:#|.-]+/, "").trim();
    const plain = after.replace(/,/g, "");
    if (plain === value.replace(/,/g, "") || leadingDate(after) === value || parseAmount(after) === value) return true;
  }
  return false;
}

const DATE_FIELDS = new Set([
  "startDate",
  "endDate",
  "purchaseDate",
  "warrantyEndDate",
  "date",
  "leaseStart",
  "leaseEnd",
  "periodStart",
  "periodEnd",
  "statementDate",
]);

export function isRealDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && addMonths(value, 0) === value;
}

/**
 * The rules' fields with the AI's over them, except where the rules read a
 * value next to a clear label: that one stays. An AI date that isn't a real
 * YYYY-MM-DD day is dropped, as a form's date field would show it blank.
 */
export function mergeAiFields<T extends object>(text: string, rules: T, ai: T, labels: ClearLabels<T>): T {
  const answers = Object.entries(ai).filter(([key, value]) => !DATE_FIELDS.has(key) || isRealDay(String(value)));
  const clear = new Map(Object.entries<RegExp | undefined>(labels));
  const kept = Object.entries(rules).filter(([key, value]) => {
    const label = clear.get(key);
    return label !== undefined && typeof value === "string" && value !== "" && followsLabel(text, label, value);
  });
  return { ...rules, ...Object.fromEntries(answers), ...Object.fromEntries(kept) };
}
