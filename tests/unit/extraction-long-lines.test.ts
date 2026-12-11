import { describe, expect, it } from "vitest";
import { heuristicExtract as contractExtract } from "@/lib/documents/fieldExtraction";
import { heuristicExtract as invoiceExtract } from "@/lib/documents/invoiceFieldExtraction";
import { findLabeledValue, MAX_LABELED_LINE_LENGTH } from "@/lib/documents/textHeuristics";

// #711 — the labelled-value patterns cost time quadratic in a line's length,
// so a document with one very long line after a label could block the server
// for seconds to minutes (a 20,000-character line took ~0.5 s; 80,000 took
// ~8 s). Lines that long can't be a label and its value, so they're skipped.

const longLine = (label: string, length: number) => `${label} ${" ".repeat(length)}!`;

function timed(fn: () => unknown): number {
  const start = performance.now();
  fn();
  return performance.now() - start;
}

describe("labelled-value extraction on very long lines (#711)", () => {
  it("returns quickly for a label followed by a huge run of spaces", () => {
    const text = [longLine("Policy number", 100_000), longLine("Serial number", 100_000)].join("\n");
    expect(timed(() => contractExtract(text))).toBeLessThan(1000);
    expect(timed(() => invoiceExtract(text))).toBeLessThan(1000);
  });

  it("skips lines longer than the cap", () => {
    const value = "ABC-12345";
    const padded = `Policy number: ${value}`.padEnd(MAX_LABELED_LINE_LENGTH + 1, " ");
    expect(findLabeledValue(padded, /policy\s*number/i, /[:#]?\s*([A-Za-z0-9-]{4,30})\s*$/)).toBeUndefined();
  });

  it("still reads a normal labelled line, and one at the cap", () => {
    const pattern = /[:#]?\s*([A-Za-z0-9-]{4,30})\s*$/;
    expect(findLabeledValue("Policy number: ABC-12345", /policy\s*number/i, pattern)).toBe("ABC-12345");
    const atCap = `Policy number:${" ".repeat(MAX_LABELED_LINE_LENGTH - 23)}ABC-12345`;
    expect(atCap).toHaveLength(MAX_LABELED_LINE_LENGTH);
    expect(findLabeledValue(atCap, /policy\s*number/i, pattern)).toBe("ABC-12345");
  });
});
