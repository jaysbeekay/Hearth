import { describe, expect, it } from "vitest";
import { heuristicExtract as contractExtract } from "@/lib/documents/fieldExtraction";
import { heuristicExtract as invoiceExtract } from "@/lib/documents/invoiceFieldExtraction";
import {
  findEmail,
  findLabeledValue,
  MAX_LABELED_LINE_LENGTH,
  MAX_LABELED_LINES_TRIED,
} from "@/lib/documents/textHeuristics";
import { parseJsonObject } from "@/lib/ai/parseJson";
import { phoneRules } from "../helpers/phoneApp";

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

describe("whole-document costs (#711 review)", () => {
  it("finds an email quickly in a huge run of word characters", () => {
    const text = `${"a".repeat(100_000)}\nContact: billing@example.com`;
    expect(timed(() => contractExtract(text))).toBeLessThan(1000);
    expect(findEmail(text)).toBe("billing@example.com");
    expect(findEmail("mailto:first.last+tag@mail.example.co.uk.")).toBe("first.last+tag@mail.example.co.uk.");
    // Over-long addresses give nothing rather than a truncated value.
    expect(findEmail(`a@b.${"c".repeat(250)}.com`)).toBeUndefined();
    expect(findEmail(`${"l".repeat(65)}@example.com`)).toBeUndefined();
  });

  it("stops after a bounded number of labelled lines", () => {
    const crafted = Array.from({ length: 10_000 }, () => longLine("Policy number", 480)).join("\n");
    expect(timed(() => contractExtract(crafted))).toBeLessThan(1000);
    expect(timed(() => invoiceExtract(crafted))).toBeLessThan(1000);

    const pattern = /[:#]\s*([A-Za-z0-9-]{4,30})\s*$/;
    const filler = Array.from({ length: MAX_LABELED_LINES_TRIED - 1 }, () => "Policy number: n/a");
    expect(findLabeledValue([...filler, "Policy number: ABC-12345"].join("\n"), /policy\s*number/i, pattern)).toBe("ABC-12345");
    expect(findLabeledValue([...filler, "Policy number: n/a", "Policy number: ABC-12345"].join("\n"), /policy\s*number/i, pattern)).toBeUndefined();
  });

  // #1204: the phone app's own copy had no limits.
  it("keeps the same limits in the phone app", () => {
    const crafted = Array.from({ length: 10_000 }, () => longLine("Policy number", 480)).join("\n");
    expect(timed(() => phoneRules.contractFieldsFromText(crafted))).toBeLessThan(1000);
    expect(timed(() => phoneRules.contractFieldsFromText(longLine("Policy number", 100_000)))).toBeLessThan(1000);
    expect(timed(() => phoneRules.productFieldsFromText(longLine("Serial number", 100_000)))).toBeLessThan(1000);

    const filler = Array.from({ length: MAX_LABELED_LINES_TRIED }, () => "Policy number: n/a");
    const numberAfter = (lines: string[]) => phoneRules.contractFieldsFromText([...lines, "Policy number: ABC-12345"].join("\n")).contractNumber;
    expect(numberAfter(filler.slice(1))).toBe("ABC-12345");
    expect(numberAfter(filler)).toBeUndefined();
  });

  it("parses model output full of braces quickly", () => {
    expect(timed(() => parseJsonObject("{".repeat(100_000)))).toBeLessThan(1000);
    expect(parseJsonObject('Sure! ```json\n{"title": "Gym {annual}"}\n``` hope that helps')).toEqual({ title: "Gym {annual}" });
    expect(parseJsonObject("no object here")).toBeNull();
  });
});
