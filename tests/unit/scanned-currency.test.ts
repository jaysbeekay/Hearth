import { readFileSync } from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import cases from "../fixtures/currency-scan-cases.json";
import { ExtractionReviewPanel } from "@/components/ExtractionReviewPanel";
import { QuickCheckForm } from "@/components/QuickCheckForm";
import { countFound as countContract, extractContractFields } from "@/lib/documents/fieldExtraction";
import { extractHomeItemFields } from "@/lib/documents/homeItemFieldExtraction";
import { extractInventoryItemFields } from "@/lib/documents/inventoryItemFieldExtraction";
import { extractInvoiceFields } from "@/lib/documents/invoiceFieldExtraction";
import { extractLeaseFields } from "@/lib/documents/leaseAgreementExtraction";
import { extractRentalStatementFields } from "@/lib/documents/rentalStatementExtraction";
import { findCost, findCostCurrency } from "@/lib/documents/textHeuristics";
import { extractTripSegmentFields } from "@/lib/documents/tripFieldExtraction";
import { extractVehicleItemFields } from "@/lib/documents/vehicleItemFieldExtraction";

const ai = vi.hoisted(() => ({ byok: true, answer: "", prompt: "" }));
vi.mock("@/lib/ai/extract", () => ({
  isByokConfigured: () => ai.byok,
  extractWithByok: async (_user: unknown, _buffer: unknown, _type: unknown, prompt: string) => {
    ai.prompt = prompt;
    return ai.answer;
  },
}));
vi.mock("@/lib/appSettings", () => ({
  isOllamaConfigured: async () => !ai.byok,
  getOllamaConfig: async () => ({ baseUrl: "http://ollama.test", model: "test" }),
}));
vi.mock("@/lib/ai/egressProxy", () => ({
  aiProviderFetch: async (_url: string, init: { body: string }) => {
    ai.prompt = (JSON.parse(init.body) as { prompt: string }).prompt;
    return Response.json({ response: ai.answer });
  },
}));
const member = vi.hoisted(() => ({ canWrite: true }));
vi.mock("@/components/CanWriteProvider", () => ({ useCanWrite: () => member.canWrite }));
vi.mock("@/lib/actions/review", () => ({ confirmAllExtractions: async () => null }));

// #920 — a scan returned "45.00" from "Total EUR 45.00" and nothing about the
// currency, so it was saved in the household's own.
type Reader = (text: string) => string | undefined;

function loadShell(): { scanCost: Reader; scanCostCurrency: Reader } {
  const source = readFileSync(path.join(__dirname, "../../ios-shell/www/app.js"), "utf8");
  const amounts = source.match(/^\/\/ --- Amount parsing:[\s\S]*?^\/\/ --- End of amount parsing\.$/m);
  const currencies = source.match(/^const CURRENCIES = \{[\s\S]*?^function currencyDecimals[\s\S]*?^\}$/m);
  if (!amounts || !currencies) throw new Error("amount parsing block not found in ios-shell/www/app.js");
  return new Function(`${currencies[0]}\n${amounts[0]}\nreturn { scanCost, scanCostCurrency };`)() as ReturnType<typeof loadShell>;
}

const shell = loadShell();
const implementations: Array<[string, Reader, Reader]> = [
  ["server", findCost, findCostCurrency],
  ["mobile shell", shell.scanCost, shell.scanCostCurrency],
];

describe.each(implementations)("the currency of a scanned amount: %s", (_name, cost, currency) => {
  it.each(cases.cases.map((c) => [c.text, c] as const))("%j", (text, expected) => {
    expect({ cost: cost(text) ?? null, currency: currency(text) ?? null }).toEqual({
      cost: expected.cost,
      currency: expected.currency,
    });
  });
});

const pdf = { buffer: Buffer.from("x"), mimeType: "application/pdf", byokUser: {} as never };
const extractors = [
  ["contract", extractContractFields, "cost"],
  ["invoice", extractInvoiceFields, "price"],
  ["item", extractInventoryItemFields, "purchasePrice"],
  ["home record", extractHomeItemFields, "cost"],
  ["vehicle record", extractVehicleItemFields, "cost"],
  ["trip segment", extractTripSegmentFields, "cost"],
  ["lease", extractLeaseFields, "weeklyRent"],
  ["rental statement", extractRentalStatementFields, "netAmount"],
] as const;

afterEach(() => {
  ai.byok = true;
  ai.answer = "";
});

describe.each(extractors)("the currency from a %s scan", (_name, extract, amountKey) => {
  async function scan(text: string, answer: object = {}) {
    ai.answer = JSON.stringify(answer);
    const { fields, source } = await extract(text, pdf);
    const found = new Map<string, unknown>(Object.entries(fields));
    return { amount: found.get(amountKey), currency: found.get("currency"), source };
  }

  it("comes from the rules' amount", async () => {
    const text = "Rent EUR 45.00\nInvoice date: 14/11/2026\nStart date: 14/11/2026\nLease start: 14/11/2026";
    expect(await scan(text)).toMatchObject({ currency: "EUR" });
  });

  it.each([true, false])("comes from the AI with its amount (cloud: %s)", async (byok) => {
    ai.byok = byok;
    expect(await scan("-", { [amountKey]: 45, currency: "eur" })).toEqual({
      amount: "45",
      currency: "EUR",
      source: byok ? "byok" : "llm",
    });
    expect(ai.prompt).toContain("currency (");
  });

  it.each(["$", "XYZ", "euros", "DEM", "constructor", 978])("is left out when the AI answers %j", async (currency) => {
    expect(await scan("-", { [amountKey]: 45, currency })).toMatchObject({ amount: "45", currency: undefined });
  });

  it("is left out when the AI gives no amount with it", async () => {
    expect((await scan("-", { currency: "EUR" })).currency).toBeUndefined();
  });
});

describe("the rules' amount and the AI's", () => {
  async function scan(text: string, answer: object) {
    ai.answer = JSON.stringify(answer);
    const { fields, source } = await extractInventoryItemFields(text, pdf);
    expect(source).toBe("byok"); // The rules find one field, so the AI is asked.
    return [fields.purchasePrice, fields.currency];
  }

  it("never pair the AI's amount with the rules' currency", async () => {
    expect(await scan("EUR 45.00", { purchasePrice: "60" })).toEqual(["60", undefined]);
    expect(await scan("EUR 45.00", { purchasePrice: "60", currency: "USD" })).toEqual(["60", "USD"]);
  });

  it("never pair the rules' amount with the AI's currency", async () => {
    expect(await scan("EUR 45.00", { label: "Kettle", currency: "USD" })).toEqual(["45.00", "EUR"]);
    expect(await scan("$45.00", { label: "Kettle", currency: "USD" })).toEqual(["45.00", undefined]);
  });

  it("go by what the rules read when both found the same amount", async () => {
    expect(await scan("EUR 45.00", { purchasePrice: 45, currency: "USD" })).toEqual(["45", "EUR"]);
    expect(await scan("$45.00", { purchasePrice: 45, currency: "USD" })).toEqual(["45", undefined]);
  });
});

describe("amounts that share one Currency field", () => {
  it("give no currency when they disagree", async () => {
    ai.answer = "";
    const lease = async (text: string) => (await extractLeaseFields(text, pdf)).fields.currency;
    expect(await lease("Weekly rent EUR 450.00\nSecurity bond EUR 900.00")).toBe("EUR");
    expect(await lease("Weekly rent EUR 450.00\nSecurity bond $900.00")).toBeUndefined();
    const statement = async (text: string) => (await extractRentalStatementFields(text, pdf)).fields.currency;
    expect(await statement("Gross rent EUR 900.00\nManagement fee EUR 90.00\nNet amount EUR 810.00")).toBe("EUR");
    expect(await statement("Gross rent EUR 900.00\nManagement fee USD 90.00\nNet amount EUR 810.00")).toBeUndefined();
  });
});

it("isn't counted as a found field, so a thin read still goes to the AI", () => {
  expect(countContract({ cost: "45.00", currency: "EUR" })).toBe(1);
});

describe("the review screens show the currency beside the amount", () => {
  const field = (fieldName: string, currentValue: string, currency?: string) => ({
    fieldName, currentValue, currency, source: "heuristic", confidence: 0.7,
  });
  const fields = [field("provider", "Acme"), field("cost", "45.00", "EUR")];

  it.each([true, false])("later-review panel (can write: %s)", (canWrite) => {
    const panel = createElement(ExtractionReviewPanel, { fields, action: async () => null });
    member.canWrite = canWrite;
    const html = renderToStaticMarkup(panel);
    expect(html).toContain("Cost (EUR)<");
    expect(html).toContain("Provider<");
  });

  it("quick check", () => {
    const record = { kind: "CONTRACT" as const, id: "c1", title: "Power", href: "/contracts/c1", version: "v", fields };
    const html = renderToStaticMarkup(createElement(QuickCheckForm, { records: [record], canWrite: true }));
    expect(html).toContain("Cost (EUR)<");
    expect(html).toContain("Provider<");
  });

  it("take the currency's decimals", () => {
    const panel = createElement(ExtractionReviewPanel, { fields: [field("price", "1.234", "KWD")], action: async () => null });
    member.canWrite = true;
    expect(renderToStaticMarkup(panel)).toContain('step="0.001"');
  });
});
