import { describe, expect, it } from "vitest";
import cases from "../fixtures/billing-frequency-scan-cases.json";
import { findBillingFrequency } from "@/lib/documents/fieldExtraction";
import { phoneRules } from "../helpers/phoneApp";

// #937
describe.each([
  ["server", findBillingFrequency],
  ["mobile shell", (text: string): string | undefined => phoneRules.contractFieldsFromText(text).billingFrequency],
])("billing frequency scan (%s)", (_name, read) => {
  it.each(cases.cases.map((c) => [c.text, c.expected] as const))("%j", (text, expected) => {
    expect(read(text) ?? null).toBe(expected);
  });

  it("reads a long run of digits quickly", () => {
    const started = performance.now();
    read(`Monthly total ${"1".repeat(80_000)}\nAnnual total ${"1,".repeat(40_000)}`);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
