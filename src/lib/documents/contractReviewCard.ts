import { BILLING_FREQUENCIES } from "@/lib/validation/contract";

/**
 * #937 — what a scan pre-selects for Billing frequency on the Contract review
 * card (Upload and the Inbox): one of the form's own values, else "" (Not
 * set). An AI's answer can be any text, and the form would refuse it on save.
 */
export function scannedBillingFrequency(value: string | undefined): string {
  return BILLING_FREQUENCIES.find((frequency) => frequency === value) ?? "";
}
