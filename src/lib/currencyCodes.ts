import { z } from "zod";
import { CURRENCY_NAMES } from "@/lib/currencies";

const CURRENCY_CODES: ReadonlySet<string> = new Set([
  ...Intl.supportedValuesOf("currency"),
  ...Object.keys(CURRENCY_NAMES),
]);

/**
 * Whether `code` is an ISO 4217 currency code, in any case ("aud" counts).
 * Wider than what the selects offer (isOfferedCurrency): a retired code on an
 * old record counts.
 */
export function isCurrencyCode(code: string): boolean {
  return CURRENCY_CODES.has(code.toUpperCase());
}

/** An ISO 4217 code input (spend_summary's `currency`, the household currency). */
export const currencyCodeSchema = z
  .string()
  .refine(isCurrencyCode, { message: "Must be an ISO 4217 currency code, such as AUD or USD." });

/** The common currencies, which the app's selects list first. */
export const POPULAR_CURRENCIES = [
  "AUD",
  "USD",
  "EUR",
  "GBP",
  "CAD",
  "NZD",
  "JPY",
  "CHF",
  "CNY",
  "HKD",
  "SGD",
  "INR",
  "MXN",
  "BRL",
  "ZAR",
  "SEK",
  "NOK",
  "DKK",
  "KRW",
  "THB",
] as const;

/** The rest of what the selects offer, by code. */
export const OTHER_CURRENCIES: readonly string[] = Object.keys(CURRENCY_NAMES).filter(
  (code) => !(POPULAR_CURRENCIES as readonly string[]).includes(code),
);

/**
 * Whether the app's currency selects offer `code`. Server actions validate
 * against it too (the household currency, a member's preferred currency).
 */
export function isOfferedCurrency(code: unknown): code is string {
  return typeof code === "string" && Object.hasOwn(CURRENCY_NAMES, code);
}
