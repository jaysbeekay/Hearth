// The phone app's Contract form offers Fortnightly and the web's doesn't. The
// cost rules both use know it, so a fortnightly cost counts on the phone (#1204).
import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReviewFieldInput } from "@/components/ExtractionReviewPanel";
import { billingFrequencyText } from "@/lib/contractTerms";
import { formatCostPerPeriod } from "@/lib/money";
import { yearlyCostText } from "@/lib/needsAttention";
import { BILLING_LABELS, monthlyEquivalent } from "@/lib/utils";
import { contractSchema } from "@/lib/validation/contract";

describe("billing frequencies", () => {
  it.each([
    ["WEEKLY", 12, 52, "Weekly", "$12.00 a week", "$624.00 a year"],
    ["FORTNIGHTLY", 12, 26, "Fortnightly", "$12.00 a fortnight", "$312.00 a year"],
    ["MONTHLY", 12, 12, "Monthly", "$12.00 a month", "$144.00 a year"],
    ["QUARTERLY", 12, 4, "Quarterly", "$12.00 a quarter", "$48.00 a year"],
    ["ANNUALLY", 12, 1, "Annually", "$12.00 a year", "$12.00 a year"],
    ["ONE_OFF", 12, 0, "One-off", "$12.00 one-off", "$12.00"],
  ])("%s has one monthly amount, label and wording", (billingFrequency, cost, monthly, label, perPeriod, yearly) => {
    expect(monthlyEquivalent(cost, billingFrequency)).toBe(monthly);
    expect(BILLING_LABELS[billingFrequency]).toBe(label);
    expect(billingFrequencyText(billingFrequency)).toBe(label.toLowerCase());
    expect(formatCostPerPeriod("$12.00", billingFrequency)).toBe(perPeriod);
    expect(yearlyCostText({ cost, billingFrequency: billingFrequency as never, currency: "AUD" })).toBe(yearly);
  });
});

describe("the web's forms", () => {
  it("don't offer or accept Fortnightly", () => {
    const field = { fieldName: "billingFrequency", label: "Billing", currentValue: "" } as never;
    const html = renderToStaticMarkup(createElement(ReviewFieldInput, { id: "billing", field }));
    expect([...html.matchAll(/<option value="([^"]*)"/g)].map((match) => match[1])).toEqual([
      "", "WEEKLY", "MONTHLY", "QUARTERLY", "ANNUALLY", "ONE_OFF",
    ]);
    const contract = { title: "Gym", category: "OTHER", provider: "Acme", renewalType: "MANUAL_RENEWAL" };
    expect(contractSchema.safeParse({ ...contract, billingFrequency: "MONTHLY" }).success).toBe(true);
    expect(contractSchema.safeParse({ ...contract, billingFrequency: "FORTNIGHTLY" }).success).toBe(false);
  });

  it.each(["ContractForm", "ImportClient", "InboxReviewClient", "ExtractionReviewPanel"])("%s lists the frequencies the server accepts", (name) => {
    const source = readFileSync(path.join(__dirname, `../../src/components/${name}.tsx`), "utf8");
    expect(source).toContain("BILLING_FREQUENCIES.map");
    expect(source).not.toContain("Object.entries(BILLING_LABELS).map");
  });
});
