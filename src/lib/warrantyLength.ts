// #941 — a warranty length ("24 months") worked into an end date, for the
// "Warranty length (months)" field beside Warranty end date. Pure, so it's unit tested.

import { addMonths } from "@/lib/contractTerms";
import { isRealDay } from "@/lib/documents/aiFallback";

/** Fifty years: past this, a typed length is a typo, not a warranty. */
export const MAX_WARRANTY_MONTHS = 600;

/** A typed length as whole months, or null when it isn't 1 to MAX_WARRANTY_MONTHS. */
export function warrantyMonths(text: string | undefined): number | null {
  if (!text || !/^\d+$/.test(text.trim())) return null;
  const months = Number(text.trim());
  return months >= 1 && months <= MAX_WARRANTY_MONTHS ? months : null;
}

/** The warranty end date `months` after the purchase date, or null without a real purchase date. */
export function warrantyEndFromLength(purchaseDate: string, months: number): string | null {
  return isRealDay(purchaseDate) ? addMonths(purchaseDate, months) : null;
}
