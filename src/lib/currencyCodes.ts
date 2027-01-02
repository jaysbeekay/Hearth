import { z } from "zod";
import { CURRENCY_NAMES, isOfferedCurrency } from "@/lib/currencies";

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

/** A currency the app's selects offer: what a household or a member can have as their own. */
export const offeredCurrencySchema = currencyCodeSchema
  .transform((code) => code.toUpperCase())
  .refine(isOfferedCurrency, { message: "Pick one of the listed currencies." });
