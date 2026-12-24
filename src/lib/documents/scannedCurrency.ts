import { isOfferedCurrency } from "@/lib/currencyCodes";

// #920 — a scanned amount's currency goes with it into the form. It's left out
// whenever it isn't clear, so the household's default stays.

/** The `currency` key of every extractor's AI prompt. */
export const CURRENCY_INSTRUCTION =
  "currency (the 3-letter ISO 4217 code of the amount, only if the document prints that code, £ or €; " +
  "omit it when there is only $, ¥, kr or R)";

type Scanned = object & { currency?: string };

function fieldValue(fields: object, key: string): unknown {
  return new Map<string, unknown>(Object.entries(fields)).get(key);
}

/** The AI's `fields` with the currency from its `answer`, only when the app offers it and an amount came with it. */
export function withAiCurrency<T extends object>(
  fields: T,
  answer: Record<string, unknown>,
  amountKeys: readonly (keyof T & string)[],
): T & { currency?: string } {
  const code = typeof answer.currency === "string" ? answer.currency.trim().toUpperCase() : "";
  const hasAmount = amountKeys.some((key) => fieldValue(fields, key));
  return hasAmount && isOfferedCurrency(code) ? { ...fields, currency: code } : fields;
}

/**
 * `merged` (the rules' fields with the AI's over them) with the currency that
 * belongs to its amounts: the rules' for an amount they read, else the AI's.
 * None when the amounts don't share one. Call it last, whatever the merge does.
 */
export function withAmountCurrency<T extends Scanned>(
  merged: T,
  rules: T,
  ai: T,
  amountKeys: readonly (keyof T & string)[],
): T {
  const currencies = new Set<string | undefined>();
  for (const key of amountKeys) {
    const amount = fieldValue(merged, key);
    if (!amount) continue;
    const read = fieldValue(rules, key);
    currencies.add(read && Number(read) === Number(amount) ? rules.currency : ai.currency);
  }
  return { ...merged, currency: currencies.size === 1 ? [...currencies][0] : undefined };
}

/** How many fields were found. The currency goes with its amount, so it isn't one. */
export function countScannedFields(fields: object): number {
  return Object.entries(fields).filter(([key, value]) => key !== "currency" && value != null && value !== "").length;
}
