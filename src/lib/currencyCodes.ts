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

/** A currency the app's selects offer: what a household or a member can have as their own. */
export const offeredCurrencySchema = currencyCodeSchema
  .transform((code) => code.toUpperCase())
  .refine(isOfferedCurrency, { message: "Pick one of the listed currencies." });

// The regions whose own currency each one is. The phone shell has a copy (#818).
const CURRENCY_REGIONS: Record<(typeof POPULAR_CURRENCIES)[number], string> = {
  AUD: "AU",
  USD: "US",
  EUR: "AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK",
  GBP: "GB",
  CAD: "CA",
  NZD: "NZ",
  JPY: "JP",
  CHF: "CH LI",
  CNY: "CN",
  HKD: "HK",
  SGD: "SG",
  INR: "IN",
  MXN: "MX",
  BRL: "BR",
  ZAR: "ZA",
  SEK: "SE",
  NOK: "NO",
  DKK: "DK",
  KRW: "KR",
  THB: "TH",
};

/**
 * The currency of the browser's region, from its Accept-Language header
 * ("en-ZA,en;q=0.9" gives ZAR), or "" when its first language names no region
 * or one whose currency isn't a common one.
 */
export function suggestedCurrency(acceptLanguage: string | null): string {
  const language = (acceptLanguage ?? "").split(/[,;]/)[0].trim();
  let region: string | undefined;
  try {
    region = new Intl.Locale(language).region;
  } catch {
    return ""; // Not a language tag, such as "*".
  }
  return POPULAR_CURRENCIES.find((code) => CURRENCY_REGIONS[code].split(" ").includes(region ?? "")) ?? "";
}
