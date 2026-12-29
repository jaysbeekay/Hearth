import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import cases from "../fixtures/invoice-scan-cases.json";
import { countFound, extractInvoiceFields, heuristicExtract } from "@/lib/documents/invoiceFieldExtraction";

const ai = vi.hoisted(() => ({ answer: "" }));
vi.mock("@/lib/ai/extract", () => ({
  isByokConfigured: () => true,
  extractWithByok: async () => ai.answer,
}));
vi.mock("@/lib/appSettings", () => ({ isOllamaConfigured: async () => false, getOllamaConfig: async () => ({}) }));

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
  // The amount rules read the shell's currency list (#910).
  const currencies = source.match(/^const CURRENCIES = \{[\s\S]*?^function currencyDecimals[\s\S]*?^\}$/m);
  if (!currencies) throw new Error("currency list not found in ios-shell/www/app.js");
  return new Function(`${currencies[0]}\n${source.slice(start, end + 2)}\nreturn productFieldsFromText;`)() as Scan;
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

  it("doesn't count a warranty end date, so a thin read with one is still sent to the AI", () => {
    expect(countFound({ vendor: "Acme", warrantyEndDate: "2028-11-14" })).toBe(1);
  });
});

describe("a warranty end date from the AI", () => {
  afterEach(() => {
    ai.answer = "";
  });

  async function endDate(answer: object, text = "Acme") {
    ai.answer = JSON.stringify({ price: "10", ...answer });
    const options = { buffer: Buffer.from("x"), mimeType: "application/pdf", byokUser: {} as never };
    const { fields, source } = await extractInvoiceFields(text, options);
    expect(source).toBe("byok");
    return fields.warrantyEndDate;
  }

  it("is kept when it is a real date", async () => {
    expect(await endDate({ warrantyEndDate: "2028-11-14" })).toBe("2028-11-14");
  });

  it.each(["24 months", "14/11/2028", "2028-13-01", "2028-02-30"])("is dropped when it is %s", async (value) => {
    expect(await endDate({ warrantyEndDate: value })).toBeUndefined();
  });

  it("is dropped when it was only worked out from the printed length", async () => {
    const text = "Acme\nManufacturer warranty: 24 months";
    expect(await endDate({ purchaseDate: "2026-11-14", warrantyEndDate: "2028-11-14" }, text)).toBeUndefined();
    expect(await endDate({ purchaseDate: "2026-11-14", warrantyEndDate: "2028-12-01" }, text)).toBe("2028-12-01");
  });
});
