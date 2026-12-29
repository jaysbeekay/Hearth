// #944 — a Contract or Warranty card said its date twice ("Expires 1 Mar 2027"
// in the badge and "Ends 1 Mar 2027" below), and cut a title short with room
// to spare.
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ContractModel, ProductModel } from "@/generated/prisma/models";
import { ContractCard } from "@/components/ContractCard";
import { ProductCard } from "@/components/ProductCard";

vi.mock("next/link", () => ({ default: (props: Record<string, unknown>) => createElement("a", props) }));

const due = { today: "2026-12-24", defaultReminderDays: "30,14,7,1" };
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

const contract = (over: Partial<ContractModel>) =>
  ({ id: "c1", title: "Car insurance - Comprehensive", provider: "Acme", category: "INSURANCE", status: "ACTIVE", renewalType: "MANUAL_RENEWAL", startDate: null, endDate: null, cost: 1245.5, currency: "ZAR", billingFrequency: "MONTHLY", noticePeriodDays: null, reminderDaysBefore: null, snoozedUntil: null, snoozedFor: null, ...over }) as ContractModel;
const product = (over: Partial<ProductModel>) =>
  ({ id: "p1", description: "Front-loader washing machine", brand: "Bosch", model: null, serialNumber: null, warrantyEndDate: null, price: 899, currency: "ZAR", reminderDaysBefore: null, snoozedUntil: null, snoozedFor: null, ...over }) as ProductModel;

const contractCard = (over: Partial<ContractModel>) => text(renderToStaticMarkup(createElement(ContractCard, { contract: contract(over), due, region: "en-ZA" })));
const productCard = (over: Partial<ProductModel>) => text(renderToStaticMarkup(createElement(ProductCard, { product: product(over), due, region: "en-ZA" })));

describe("Contract card", () => {
  it("names a far-off end date once, and still shows the cost", () => {
    const card = contractCard({ endDate: day("2027-03-01") });
    expect(count(card, "1 Mar 2027")).toBe(1);
    expect(card).toContain("a month");
  });

  it("says No end date once", () => {
    expect(count(contractCard({}), "No end date")).toBe(1);
  });

  it("keeps the end date under a badge that doesn't name it", () => {
    // Expired: the badge counts days, so the date below is the only place it reads.
    const card = contractCard({ endDate: day("2026-12-20") });
    expect(card).toContain("Expired 4 days ago");
    expect(count(card, "20 Dec 2026")).toBe(1);
  });

  it("keeps the end date under a Cancelled badge", () => {
    const card = contractCard({ status: "CANCELLED", endDate: day("2027-03-01") });
    expect(card).toContain("Cancelled");
    expect(count(card, "1 Mar 2027")).toBe(1);
  });

  it("lets a long title run to a second line", () => {
    const html = renderToStaticMarkup(createElement(ContractCard, { contract: contract({}), due }));
    expect(html).toMatch(/class="[^"]*line-clamp-2[^"]*font-medium[^"]*"[^>]*>Car insurance - Comprehensive/);
  });
});

describe("Warranty card", () => {
  it("names a far-off warranty end date once", () => {
    expect(count(productCard({ warrantyEndDate: day("2028-11-14") }), "14 Nov 2028")).toBe(1);
  });

  it("says No warranty end date once", () => {
    expect(count(productCard({}), "No warranty end date")).toBe(1);
  });

  it("lets a long description run to a second line", () => {
    const html = renderToStaticMarkup(createElement(ProductCard, { product: product({}), due }));
    expect(html).toMatch(/class="[^"]*line-clamp-2[^"]*font-medium[^"]*"[^>]*>Front-loader washing machine/);
  });
});
