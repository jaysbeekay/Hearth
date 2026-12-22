import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import cases from "../fixtures/invoice-scan-cases.json";
import { countFound, heuristicExtract } from "@/lib/documents/invoiceFieldExtraction";

// #788 — one set of cases for the server's receipt rules and the standalone
// shell's hand port. The shell has no build step, so its block is lifted out
// of the source and run here.
type Scan = (text: string) => Record<string, string | undefined>;

function loadShellScan(): Scan {
  const source = readFileSync(path.join(__dirname, "../../ios-shell/www/app.js"), "utf8");
  const start = source.indexOf("// Hand port of the server's regex field rules");
  const from = source.indexOf("function productFieldsFromText(text)", start);
  const end = source.indexOf("\n}\n", from);
  if (start < 0 || from < 0 || end < 0) throw new Error("scan rules not found in ios-shell/www/app.js");
  return new Function(`${source.slice(start, end + 2)}\nreturn productFieldsFromText;`)() as Scan;
}

const implementations: Array<[string, Scan, boolean]> = [
  ["server", (text) => ({ ...heuristicExtract(text) }), true],
  ["mobile shell", loadShellScan(), false],
];

describe.each(implementations)("receipt scan rules: %s", (_name, scan, offersLength) => {
  it.each(cases.cases.map((c) => [c.name, c] as const))("%s", (_case, { text, expected }) => {
    const fields = new Map(Object.entries(scan(text)));
    for (const [field, value] of Object.entries(expected)) {
      if (field === "warrantyMonths" && !offersLength) continue;
      expect(fields.get(field) ?? null, field).toBe(value);
    }
  });
});

describe("countFound", () => {
  it("doesn't count a warranty length: it fills no field, so it can't stand in for one", () => {
    expect(countFound({ vendor: "Acme", warrantyMonths: "24" })).toBe(1);
  });
});
