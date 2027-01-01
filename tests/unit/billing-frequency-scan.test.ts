import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import cases from "../fixtures/billing-frequency-scan-cases.json";
import { findBillingFrequency } from "@/lib/documents/fieldExtraction";

// #937 — the mobile shell's copy (ios-shell/www/app.js) has no build step, so
// its block is cut out of the file and run here against the same cases.
type Reader = (text: string) => string | undefined;
function loadShell(): Reader {
  const source = readFileSync(path.join(__dirname, "../../ios-shell/www/app.js"), "utf8");
  const block = source.match(/const SCAN_FREQUENCY_WORDS[\s\S]*?\nfunction scanBillingFrequency\(text\) \{[\s\S]*?\n\}\n/);
  if (!block) throw new Error("scanBillingFrequency block not found in ios-shell/www/app.js");
  return new Function(`${block[0]}\nreturn scanBillingFrequency;`)() as Reader;
}

describe.each([
  ["server", findBillingFrequency],
  ["mobile shell", loadShell()],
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
