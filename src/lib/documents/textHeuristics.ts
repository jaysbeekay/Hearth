import { CURRENCY_NAMES, currencyDecimals } from "@/lib/currencies";

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

function toIsoDate(day: string, month: string, year: string): string | undefined {
  const y = year.length === 2 ? `20${year}` : year;
  const d = Number(day);
  const m = Number(month);
  if (m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return Number.isNaN(new Date(iso).getTime()) ? undefined : iso;
}

// Numeric dates are assumed day/month/year (en-AU convention) when ambiguous.
export function matchDate(text: string): string | undefined {
  const numeric = text.match(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\b/);
  if (numeric) {
    const iso = toIsoDate(numeric[1], numeric[2], numeric[3]);
    if (iso) return iso;
  }
  const iso8601 = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (iso8601) {
    const iso = toIsoDate(iso8601[3], iso8601[2], iso8601[1]);
    if (iso) return iso;
  }
  const monthName = text.match(
    /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})\b/i,
  );
  if (monthName) {
    const month = MONTHS[monthName[2].toLowerCase()];
    const iso = toIsoDate(monthName[1], month, monthName[3]);
    if (iso) return iso;
  }
  return undefined;
}

// A date with nothing but punctuation, a format hint or a weekday before it, so
// "24 months from 14/11/2026" isn't one. A lease form's boxed digits read as
// "14 11 2026".
const LEADING_DATE =
  /^[\s:#|.,–—-]*(?:\([dmy\s/.-]+\)[\s:]*|)(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*[\s.,]+|)(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s+[a-z]{3,9}\.?\s+\d{4}|\d{1,2} +\d{1,2} +20\d{2})\b/i;

/** The date the text starts with, if it starts with one. */
export function leadingDate(text: string): string | undefined {
  const date = LEADING_DATE.exec(text)?.[1];
  return date && matchDate(date.replace(/^(\d+) +(\d+) +(\d+)$/, "$1/$2/$3"));
}

export function findLabeledDate(text: string, labels: RegExp): string | undefined {
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!labels.test(line)) continue;
    const window = lines.slice(i, i + 2).join(" ");
    const iso = matchDate(window);
    if (iso) return iso;
  }
  return undefined;
}

// #711 — the value patterns are unanchored at the start and end in "\s*$",
// which costs time quadratic in the line's length. A label and its value fit
// on a short line; a line far longer than that is OCR or PDF noise (or a
// crafted document) and would only stall the server, so it is skipped.
export const MAX_LABELED_LINE_LENGTH = 500;

// Each labelled line can still cost up to ~0.3 ms at the length cap, so a
// crafted document of thousands of them would add up to seconds; real
// documents have a handful (#711).
export const MAX_LABELED_LINES_TRIED = 200;

export function findLabeledValue(
  text: string,
  labels: RegExp,
  valuePattern: RegExp,
): string | undefined {
  let tried = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.length > MAX_LABELED_LINE_LENGTH) continue;
    if (!labels.test(line)) continue;
    if (++tried > MAX_LABELED_LINES_TRIED) return undefined;
    const match = line.match(valuePattern);
    if (match) return match[1].trim();
  }
  return undefined;
}

// An amount after a currency sign or code: "$1,234.56", "€1.234,56",
// "R 1 234,56", "¥12,000", "CHF 1'234.50", "kr 450". The sign and number are
// on one line, and the number takes one of three forms:
// - grouped in threes by one consistent comma, dot, apostrophe, non-breaking
//   space or thin space, with an optional decimal part;
// - grouped in threes by plain spaces, but only with a decimal part or at the
//   end of the line / before punctuation, so "$50 100 items" reads as 50;
// - a plain digit run with an optional decimal part.
// "R" only counts when a digit follows it (after an optional space), and the
// amount mustn't run on into more digits. Any three capitals match here;
// isCurrencyMark says which are codes.
const AMOUNT_PATTERN =
  /(\b(?:[A-Z]{3}|[Kk]r\.?)|[$£€¥]|\bR(?=[^\S\r\n]?\d))[^\S\r\n]*(\d{1,3}([,.'\u2019\u00A0\u2009\u202F])\d{3}(?:\3\d\d\d)*(?:(?!\3)[.,]\d+|)|\d{1,3} \d{3}(?: \d\d\d)*(?:[.,]\d+|(?=[^\S\r\n]*(?:[\r\n]|$|[^\w\s])))|\d+(?:[.,]\d+|))(?!\d)/g;

// An amount before its code: "45.00 PLN", "1 234,56 kr". Group 4 is a number
// straight after the code, which the code may belong to instead ("2 USD 45.00").
// It isn't consumed, so it can still be an amount itself ("2 PCS 45.00 PLN").
// A percentage there is a rate, not an amount ("100 CHF 20% VAT", #1090).
const AMOUNT_BEFORE_CODE_PATTERN =
  /(?:^|[^\w,.'\u2019/$£€¥-])(\d{1,3}([ ,.'\u2019\u00A0\u2009\u202F])\d{3}(?:\2\d\d\d){0,5}(?:(?!\2)[.,]\d+|)|\d+(?:[.,]\d+|))[^\S\r\n]*([A-Z]{3}|[Kk]r)\b(?=[^\S\r\n]*(\d[\d.,]*)(?![\d.,]|[^\S\r\n]?%)|)/g;

const SPACES = /[ '\u2019\u00A0\u2009\u202F]/g;

// An amount cut short by a malformed grouping ("$1.234.56", "$12,34,567", "CHF 1'23'456").
const MALFORMED_TAIL = /[.,'\u2019]\d/y;
// "EUR 8.1% VAT": a rate, not an amount (#1090).
const PERCENT_TAIL = /[^\S\r\n]?%/y;
// "R2D2", "R2 D2": a reference, not an amount in rand.
const REFERENCE_TAIL = /[A-Za-z]|[^\S\r\n]?[A-Za-z]\d/y;
// "CAD 2D", "SEK 14/11/2026": a name or a date, not a whole amount.
const NAME_OR_DATE_TAIL = /[A-Za-z]|[/:-]\d/y;

// These count whatever the number after them looks like.
const PLAIN_MARKS = new Set(["$", "£", "€", "¥", "AUD", "USD", "NZD", "GBP", "EUR", "JPY", "ZAR"]);
// Codes that are also words, names or abbreviations ("ALL 12", "TOP 10"). They
// only count beside a number written as money ("ALL 1,200.00").
const WORD_CODES = new Set("ALL AMD BAM BOB COP CUP CVE GEL MAD MOP PEN RON SDG SOS TOP TRY".split(" "));

// "$45.00 CAD" and "NZD $45.00": a code that says which $ it is, unless it goes
// with another number ("$45.00 USD 30.00").
const CODE_AFTER_AMOUNT = /[^\S\r\n]*([A-Z]{3})\b(?![^\S\r\n]*(?:[$£€¥]|\d(?![\d.,]*[^\S\r\n]?%)))/y;
const CODE_BEFORE_MARK = /(\d[^\S\r\n]*|)\b([A-Z]{3})[^\S\r\n]*$/;

// How sure it is that a number is an amount. The surest one in a line wins,
// and the first of those.
const CLEAR = 0;
const RAND = 1;
const POSSIBLE = 2;
const UNLIKELY = 3;

function followedBy(pattern: RegExp, text: string, at: number): boolean {
  pattern.lastIndex = at;
  return pattern.test(text);
}

function isCurrencyMark(mark: string): boolean {
  return PLAIN_MARKS.has(mark) || /^(?:R|kr\.?)$/i.test(mark) || Object.hasOwn(CURRENCY_NAMES, mark);
}

// With one kind of separator, three digits after a lone one are a thousands
// group ("1.234"), except after a lone 0 ("0.500"), or after a dot in a
// currency with three decimals ("KWD 1.234"). Tunisia writes that dot as a comma.
function isGrouped(parts: string[], separator: string, mark: string): boolean {
  if (parts.length > 2) return true;
  if (parts[0] === "0" || parts[0].length > 3 || parts[1].length !== 3) return false;
  return currencyDecimals(mark) !== 3 || (separator === "," && mark !== "TND");
}

// Turns a matched number into a plain decimal string ("1.234,56" → "1234.56").
// With both "." and "," the last one is the decimal separator. With one kind
// only, it's a thousands separator when it splits the number into groups of
// three ("1.234", "12,000,000"), otherwise a decimal separator ("12,50", "12.5").
function normaliseNumber(raw: string, mark: string): string {
  const digits = raw.replace(SPACES, "");
  const lastDot = digits.lastIndexOf(".");
  const lastComma = digits.lastIndexOf(",");
  let whole: string;
  let fraction: string | undefined;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalAt = Math.max(lastDot, lastComma);
    whole = digits.slice(0, decimalAt).replace(/[.,]/g, "");
    fraction = digits.slice(decimalAt + 1);
  } else if (lastDot >= 0 || lastComma >= 0) {
    const parts = digits.split(/[.,]/);
    if (isGrouped(parts, lastDot >= 0 ? "." : ",", mark)) {
      whole = parts.join("");
    } else {
      whole = parts[0];
      fraction = parts[1];
    }
  } else {
    whole = digits;
  }
  // Yen and the like have no minor unit, so a decimal part is dropped rather than kept.
  if (fraction === undefined || currencyDecimals(mark === "¥" ? "JPY" : mark) === 0) return whole;
  return `${whole}.${fraction}`;
}

interface Amount {
  at: number;
  value: string;
  rank: number;
  /** Undefined when the mark doesn't say which currency it is ("$", "kr"). */
  currency?: string;
}

// Undefined when the number isn't an amount: a bare one beside a word code
// ("ALL 12"), or one that starts with a 0.
function rankBesideCode(mark: string, number: string): number | undefined {
  const isWord = WORD_CODES.has(mark);
  if (/\D/.test(number)) return isWord ? POSSIBLE : CLEAR;
  return isWord || /^0\d/.test(number) ? undefined : POSSIBLE;
}

// A single digit straight after the R ("Unit R2") is more likely a name than an amount.
function rankRand(number: string, text: string, end: number): number | undefined {
  if (/^0\d/.test(number) || followedBy(REFERENCE_TAIL, text, end)) return undefined;
  return /^\d$/.test(number) && text[end - 2] === "R" ? UNLIKELY : RAND;
}

function rankAfterMark(mark: string, number: string, text: string, end: number): number | undefined {
  if (mark === "R") return rankRand(number, text, end);
  if (PLAIN_MARKS.has(mark)) return CLEAR;
  if (/^\d+$/.test(number) && followedBy(NAME_OR_DATE_TAIL, text, end)) return undefined;
  return rankBesideCode(mark, number);
}

// The currency of an amount after `mark`: the mark's own, or a code beside it
// when the mark is shared by several currencies ("$", "¥", "kr", "R").
function currencyOfMark(mark: string, text: string, at: number, end: number): string | undefined {
  if (mark === "£") return "GBP";
  if (mark === "€") return "EUR";
  if (Object.hasOwn(CURRENCY_NAMES, mark)) return mark;
  CODE_AFTER_AMOUNT.lastIndex = end;
  const before = CODE_BEFORE_MARK.exec(text.slice(Math.max(0, at - 40), at));
  const codes = [CODE_AFTER_AMOUNT.exec(text)?.[1], before?.[1] ? undefined : before?.[2]];
  return codes.find((code) => code !== undefined && Object.hasOwn(CURRENCY_NAMES, code) && !WORD_CODES.has(code));
}

function amountsAfterMarks(text: string): Amount[] {
  const amounts: Amount[] = [];
  for (const match of text.matchAll(AMOUNT_PATTERN)) {
    const [whole, mark] = match;
    const at = match.index;
    let number = match[2];
    let end = at + whole.length;
    if (followedBy(PERCENT_TAIL, text, end)) {
      // "$45 100% refundable": the amount ends before the rate.
      const lead = /^\d{1,3}(?= \d)/.exec(number)?.[0];
      if (!lead) continue;
      end -= number.length - lead.length;
      number = lead;
    }
    if (!isCurrencyMark(mark) || followedBy(MALFORMED_TAIL, text, end)) continue;
    const rank = rankAfterMark(mark, number, text, end);
    if (rank === undefined) continue;
    amounts.push({ at, value: normaliseNumber(number, mark), rank, currency: currencyOfMark(mark, text, at, end) });
  }
  return amounts;
}

// "Invoice 2024 PLN" or "Tel 021 555 1234 CHF": a year, or the end of a phone
// number or another run of numbers, not an amount. One written with decimals or
// a thousands separator is an amount, and a date before it doesn't count as a run.
function isYearOrRun(number: string, text: string, start: number): boolean {
  if (/[.,'\u2019]/.test(number)) return false;
  if (/^(?:(?:19|20)\d\d$|0\d)/.test(number)) return true;
  const before = text.slice(Math.max(0, start - 12), start);
  // The spaces a number can be grouped with all count (#1090).
  if (/(?:\d{4}-\d\d-\d\d|[/:.,]\d+)[ \u00A0\u2009\u202F]$/.test(before)) return false;
  return /(?:\d\)?[ \u00A0\u2009\u202F]|\+)$/.test(before);
}

function amountsBeforeCodes(text: string): Amount[] {
  const amounts: Amount[] = [];
  for (const match of text.matchAll(AMOUNT_BEFORE_CODE_PATTERN)) {
    const [, number, , mark, next] = match;
    if (!isCurrencyMark(mark)) continue;
    // "2 USD 45.00": the code belongs to the second number, unless only the
    // first is written as money ("45.00 PLN 12 months").
    if (next && (/^\d+$/.test(number) || /[.,]\d/.test(next))) continue;
    // The match can start with the character before the number.
    if (isYearOrRun(number, text, match.index + (/^\d/.test(match[0]) ? 0 : 1))) continue;
    const rank = rankBesideCode(mark, number);
    if (rank === undefined) continue;
    const currency = Object.hasOwn(CURRENCY_NAMES, mark) ? mark : undefined;
    amounts.push({ at: match.index, value: normaliseNumber(number, mark), rank, currency });
  }
  return amounts;
}

function readAmount(text: string): Amount | undefined {
  return [...amountsAfterMarks(text), ...amountsBeforeCodes(text)].sort((a, b) => a.rank - b.rank || a.at - b.at)[0];
}

// The first currency-marked amount in the text, as a plain decimal string
// ("Total €1.234,56" → "1234.56"), or undefined if there isn't one. A whole
// number beside a code other than the PLAIN_MARKS is only used when there's no
// clearer amount ("CAD 2024 licence $500" → 500). An "R" amount comes between
// the two ("Total R 450 CAD 12" → 450), or last when it's one digit straight
// after the R ("Unit R2 total 500 PLN" → 500). It's never used when it looks
// like a reference ("R2D2", "R2 D2") or starts with a 0 ("R 0412 345 678"). A
// malformed grouping ("$1.234.56") is skipped rather than read as its first part.
export function parseAmount(text: string): string | undefined {
  return readAmount(text)?.value;
}

// The first amount on a line matching `labels` ("Weekly rent £1,200.00").
export function findLabeledAmount(text: string, labels: RegExp): string | undefined {
  return readLabeledAmount(text, labels)?.value;
}

export function readLabeledAmount(text: string, labels: RegExp): Amount | undefined {
  let possible: Amount | undefined;
  for (const line of text.split(/\r?\n/)) {
    if (!labels.test(line)) continue;
    const amount = readAmount(line);
    if (!amount) continue;
    if (amount.rank !== POSSIBLE) return amount;
    possible ??= amount;
  }
  return possible;
}

// The amount on a "total" line, or else the first one. On each kind of line, a
// clear amount comes before a possible one.
export function findCost(text: string): string | undefined {
  return readCost(text)?.value;
}

/** The currency of the amount findCost picks, or undefined when its mark doesn't say (#920). */
export function findCostCurrency(text: string): string | undefined {
  return readCost(text)?.currency;
}

/** The one currency of these amounts, or undefined when they differ or a mark doesn't say. */
export function sharedCurrency(amounts: readonly (Amount | undefined)[]): string | undefined {
  const currencies = new Set(amounts.filter((amount) => amount !== undefined).map((amount) => amount.currency));
  return currencies.size === 1 ? [...currencies][0] : undefined;
}

export function readCost(text: string): Amount | undefined {
  const priority = /(total|amount due|balance due|premium|monthly fee|amount payable|payment)/i;
  let best: { amount: Amount; order: number } | undefined;
  for (const line of text.split(/\r?\n/)) {
    const amount = readAmount(line);
    if (!amount) continue;
    const order = (priority.test(line) ? 0 : 2) + (amount.rank === POSSIBLE ? 1 : 0);
    if (order === 0) return amount;
    if (!best || order < best.order) best = { amount, order };
  }
  return best?.amount;
}

export function findEmail(text: string): string | undefined {
  // Starts only where a local part starts, with bounded parts, so a long
  // run of word characters is scanned once rather than once per position
  // (#711).
  // An address longer than the bounds isn't returned cut short (#720 review).
  // No lookbehind: the phone app will share this, and iOS before 16.4 can't read one.
  return text.match(/(?:^|[^\w.+-])([\w.+-]{1,64}@[\w-]{1,63}\.[\w.-]{1,190})(?![\w.-])/)?.[1];
}

// Requires at least one separator (space/dash/dot/parenthesis) so bare digit
// runs — account numbers, policy numbers — aren't mistaken for phone numbers.
export function findPhone(text: string): string | undefined {
  const pattern = /(\+?\d[\d\s().-]{6,}\d)/;
  const hasSeparator = (value: string) => /[\s().-]/.test(value);

  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (!/(phone|tel\.?|mobile|fax|contact)/i.test(line)) continue;
    const match = line.match(pattern);
    if (match && hasSeparator(match[1])) return match[1].trim();
  }
  for (const line of lines) {
    const match = line.match(pattern);
    if (match && hasSeparator(match[1])) return match[1].trim();
  }
  return undefined;
}

// Picks out a likely company/organisation name: a line bearing a common
// business suffix, falling back to the first short line in the document
// (letterheads and invoice headers both tend to lead with the org name).
export function findCompanyLine(text: string): string | undefined {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 1 && line.length < 80);
  // Skip financial-summary lines (e.g. "Total Inc GST: $467.00") so the
  // "Inc" suffix match below doesn't mistake a tax/total line for a company name.
  const companyLine = lines.find(
    (line) =>
      !/\$|gst|total|balance due|amount due/i.test(line) &&
      /(pty ltd|ltd\.?|inc\.?|llc|limited|insurance|telecom|energy|utilities)/i.test(line),
  );
  return (companyLine ?? lines[0])?.slice(0, 200);
}
