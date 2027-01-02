// How amounts are written, converted and how often they're paid, apart from
// utils.ts and fx.ts so the phone app can share it (ADR 0010).
import { currencyDecimals } from "@/lib/currencies";
import type { Region } from "@/lib/utils";

export const DEFAULT_REGION: Region = "en-AU";

export interface CurrencyFormatOptions {
  /**
   * Render the ISO code ("AUD 1,234.50") instead of the locale's symbol.
   *
   * Intl already spells out non-local currencies — in en-AU, USD renders as
   * "USD 1,234.50" — but the household's *own* currency collapses to a bare
   * "$", which says nothing about which dollar it is (#174). Set this on any
   * view that can show more than one currency at once, so amounts there are
   * never ambiguous.
   */
  showCode?: boolean;
}

/**
 * A saved money amount as a form field's starting value, padded to the
 * currency's decimals (two when no currency is given): amounts are stored as
 * floats, so 510.10 comes back as 510.1 and would otherwise show in the field
 * without its trailing zero.
 *
 * Display only, and it never rounds: the padded text is used only when it
 * reads back as exactly the stored number, so saving the form untouched
 * writes the same value. Anything else (12.345 in AUD, float noise such as
 * 0.1 + 0.2) is shown as stored.
 */
export function moneyInputValue(amount: number | null | undefined, currency?: string | null): string {
  if (amount == null) return "";
  const padded = amount.toFixed(currencyDecimals(currency));
  return Number(padded) === amount ? padded : String(amount);
}

export function formatCurrency(
  amount: number | null | undefined,
  currency: string,
  fractionDigits: number = currencyDecimals(currency),
  region: string = DEFAULT_REGION,
  { showCode = false }: CurrencyFormatOptions = {},
) {
  if (amount == null) return "—";
  try {
    const opts: Intl.NumberFormatOptions = {
      style: "currency",
      currency,
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    };
    if (showCode) opts.currencyDisplay = "code";
    return new Intl.NumberFormat(region, opts).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(fractionDigits)}`;
  }
}

/**
 * Fortnightly is only on the phone app's Contract form. The web's forms list
 * BILLING_FREQUENCIES (validation/contract.ts) instead of these.
 */
export const BILLING_LABELS: Record<string, string> = {
  WEEKLY: "Weekly",
  FORTNIGHTLY: "Fortnightly",
  MONTHLY: "Monthly",
  QUARTERLY: "Quarterly",
  ANNUALLY: "Annually",
  ONE_OFF: "One-off",
};

// #944 — how often a cost is paid, to follow the amount: "$45.00 a month".
const COST_PERIOD = new Map([
  ["WEEKLY", "a week"],
  ["FORTNIGHTLY", "a fortnight"],
  ["MONTHLY", "a month"],
  ["QUARTERLY", "a quarter"],
  ["ANNUALLY", "a year"],
  ["ONE_OFF", "one-off"],
]);

/** A cost with how often it's paid, as "$1,200.00 a year"; the amount alone with no billing frequency. */
export function formatCostPerPeriod(amount: string, billingFrequency: string | null | undefined): string {
  const period = billingFrequency ? COST_PERIOD.get(billingFrequency) : undefined;
  return period ? `${amount} ${period}` : amount;
}

export function monthlyEquivalent(cost: number | null, frequency: string | null): number {
  if (cost == null || frequency == null) return 0;
  switch (frequency) {
    case "WEEKLY":
      return (cost * 52) / 12;
    case "FORTNIGHTLY":
      return (cost * 26) / 12;
    case "MONTHLY":
      return cost;
    case "QUARTERLY":
      return cost / 3;
    case "ANNUALLY":
      return cost / 12;
    default:
      return 0;
  }
}

/**
 * #243 — what a Contract costs a year, worked out from its billing frequency:
 * "$240.00 a year". With no billing frequency, or a one-off, the cost as
 * entered. Empty with no cost.
 */
export function yearlyCostText(
  contract: { cost: number | null; billingFrequency: string | null; currency: string },
  region?: string,
): string {
  if (contract.cost == null) return "";
  const monthly = monthlyEquivalent(contract.cost, contract.billingFrequency);
  return monthly > 0
    ? `${formatCurrency(monthly * 12, contract.currency, undefined, region)} a year`
    : formatCurrency(contract.cost, contract.currency, undefined, region);
}

/** How a rate map names the rate from one currency to another. */
export function fxPairKey(from: string, to: string): string {
  return `${from}_${to}`;
}

/**
 * Convert an amount from one currency to another using a rate map from
 * getFxRateMap() (fx.ts). Returns null (rather than the raw, unconverted amount) when
 * no rate is available, so callers can exclude it from a sum instead of
 * silently mixing currencies.
 */
export function convertAmount(
  amount: number,
  from: string,
  to: string,
  rateMap: Map<string, number>,
): number | null {
  if (from === to) return amount;
  const rate = rateMap.get(fxPairKey(from, to));
  return rate != null ? amount * rate : null;
}
