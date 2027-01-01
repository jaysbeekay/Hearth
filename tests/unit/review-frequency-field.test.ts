import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ExtractionReviewPanel } from "@/components/ExtractionReviewPanel";
import { QuickCheckForm } from "@/components/QuickCheckForm";

const member = vi.hoisted(() => ({ canWrite: true }));
vi.mock("@/components/CanWriteProvider", () => ({ useCanWrite: () => member.canWrite }));
vi.mock("@/lib/actions/review", () => ({ confirmAllExtractions: async () => null }));

// #958 — a scanned billing frequency is a choice from the form's own list,
// on the record page's review panel and on Quick check.
const fields = [{ fieldName: "billingFrequency", currentValue: "MONTHLY", source: "heuristic", confidence: 0.7 }];
const MONTHLY_CHOSEN = /<option value="MONTHLY" selected="">Monthly<\/option>/;

describe("a scanned billing frequency in the review panels", () => {
  it("is a list on the record page, with the scanned one chosen", () => {
    member.canWrite = true;
    const html = renderToStaticMarkup(createElement(ExtractionReviewPanel, { fields, action: async () => null }));
    expect(html).toContain('<label for="reviewField:billingFrequency"');
    expect(html).toContain('<select id="reviewField:billingFrequency" name="reviewField:billingFrequency"');
    expect(html).toContain('<option value="">Not set</option>');
    expect(html).toMatch(MONTHLY_CHOSEN);
  });

  it("is shown by name to a read-only member", () => {
    member.canWrite = false;
    const html = renderToStaticMarkup(createElement(ExtractionReviewPanel, { fields, action: async () => null }));
    expect(html).toContain("Billing frequency<");
    expect(html).toContain("Monthly<");
    expect(html).not.toContain("<select");
  });

  it("is a list on Quick check", () => {
    const record = { kind: "CONTRACT" as const, id: "c1", title: "Gym", href: "/contracts/c1", version: "v", fields };
    const html = renderToStaticMarkup(createElement(QuickCheckForm, { records: [record], canWrite: true }));
    expect(html).toContain('<select id="CONTRACT:c1:reviewField:billingFrequency" name="CONTRACT:c1:reviewField:billingFrequency"');
    expect(html).toMatch(MONTHLY_CHOSEN);
  });
});
