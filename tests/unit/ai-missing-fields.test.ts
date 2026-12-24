import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractContractFields } from "@/lib/documents/fieldExtraction";
import { extractHomeItemFields } from "@/lib/documents/homeItemFieldExtraction";
import { extractForImport } from "@/lib/documents/importExtraction";
import { extractInventoryItemFields } from "@/lib/documents/inventoryItemFieldExtraction";
import { extractInvoiceFields } from "@/lib/documents/invoiceFieldExtraction";
import { extractLeaseFields } from "@/lib/documents/leaseAgreementExtraction";
import { extractRentalStatementFields } from "@/lib/documents/rentalStatementExtraction";
import { extractTripSegmentFields } from "@/lib/documents/tripFieldExtraction";
import { extractVehicleItemFields } from "@/lib/documents/vehicleItemFieldExtraction";
import type { ByokUser } from "@/lib/ai/types";

// #798 — a scan missing its end date, or its title or description, asks the
// configured AI even when the built-in rules found plenty else.
const callCloud = vi.hoisted(() => vi.fn());
const providerFetch = vi.hoisted(() => vi.fn());
const ollama = vi.hoisted(() => ({ configured: false }));
vi.mock("@/lib/ai/providers/anthropic", () => ({ callAnthropic: callCloud }));
vi.mock("@/lib/ai/egressProxy", () => ({ aiProviderFetch: providerFetch }));
vi.mock("@/lib/crypto", () => ({
  decryptSecret: (value: string) => {
    if (value === "unreadable") throw new Error("bad decrypt");
    return value;
  },
}));
vi.mock("@/lib/appSettings", () => ({
  isOllamaConfigured: async () => ollama.configured,
  getOllamaConfig: async () => ({ baseUrl: "http://ollama.test", model: "test-model" }),
}));
const scanText = vi.hoisted(() => ({ value: "" }));
vi.mock("@/lib/documents/textExtraction", () => ({
  extractTextDetailed: async () => ({ text: scanText.value, unavailable: false }),
}));

const CLOUD: ByokUser = { aiProvider: "ANTHROPIC", aiApiKeyEncrypted: "test-key", aiModel: null };
const NO_PROVIDER: ByokUser = { aiProvider: null, aiApiKeyEncrypted: null, aiModel: null };
const NO_KEY: ByokUser = { aiProvider: "ANTHROPIC", aiApiKeyEncrypted: null, aiModel: null };
const using = (byokUser: ByokUser) => ({ buffer: Buffer.from("x"), mimeType: "application/pdf", byokUser });

type Extract = (
  text: string,
  options?: { buffer?: Buffer; mimeType?: string; byokUser?: ByokUser | null },
) => Promise<{ fields: object; source: string }>;

const RECEIPT = [
  "Harbour Appliances Pty Ltd",
  "Invoice date: 14/11/2026",
  "Product: 6kg Vented Dryer",
  "Brand: Bosch",
  "Serial number: FD0123456789",
  "Total: $1,299.00",
];
const WARRANTY_END = "Warranty expires: 14/11/2028";
const POLICY = ["Harbour Insurance", "Policy number: HI-123456", "Start date: 01/07/2026", "End date: 30/06/2027", "Total: $900.00"];
const LEASE = ["Weekly rent: $500.00", "Bond amount: $2,000.00", "Lease start: 01/07/2026"];
const STATEMENT = ["Statement date: 31/12/2026", "Gross rent: $2,600.00", "Net amount: $2,400.00"];
const RECORD = ["Harbour Garage", "Invoice date: 14/11/2026", "Logbook service", "Total: $320.00"];

beforeEach(() => {
  callCloud.mockReset().mockResolvedValue(null);
  providerFetch.mockReset().mockResolvedValue(new Response("{}", { status: 500 }));
  ollama.configured = false;
});

const cloudAnswers = (answer: object) => callCloud.mockResolvedValue(JSON.stringify(answer));

describe("when a scan asks the AI (#798)", () => {
  it.each<[string, Extract, string[]]>([
    ["a warranty with no end date", extractInvoiceFields, RECEIPT],
    ["a warranty with no description", extractInvoiceFields, [...RECEIPT.filter((l) => !l.startsWith("Product")), WARRANTY_END]],
    ["a lease with no end date", extractLeaseFields, LEASE],
    ["a contract with no title", extractContractFields, POLICY],
    ["a contract with no end date", extractContractFields, POLICY.filter((l) => !l.startsWith("End"))],
    ["an item with no name", extractInventoryItemFields, RECEIPT],
    ["a maintenance record with no title", extractHomeItemFields, RECORD],
    ["a service record with no title", extractVehicleItemFields, RECORD],
    ["a trip booking with no title", extractTripSegmentFields, ["Harbour Hotel", "Check-in: 01/05/2027", "Check-out: 05/05/2027"]],
  ])("asks for %s", async (_case, extract, lines) => {
    await extract(lines.join("\n"), using(CLOUD));
    expect(callCloud).toHaveBeenCalledOnce();
  });

  it.each<[string, Extract, string[]]>([
    ["a warranty with a description and an end date", extractInvoiceFields, [...RECEIPT, WARRANTY_END]],
    ["a lease with an end date", extractLeaseFields, [...LEASE, "Lease end: 30/06/2027"]],
    ["a rental statement, which has no end date or title", extractRentalStatementFields, STATEMENT],
  ])("doesn't ask for %s", async (_case, extract, lines) => {
    ollama.configured = true;
    expect((await extract(lines.join("\n"), using(CLOUD))).source).toBe("heuristic");
    expect(callCloud).not.toHaveBeenCalled();
    expect(providerFetch).not.toHaveBeenCalled();
  });

  it("asks when fewer than two fields were found, for a type with no key fields", async () => {
    await extractRentalStatementFields("Statement date: 31/12/2026", using(CLOUD));
    expect(callCloud).toHaveBeenCalledOnce();
  });

  it("asks the local Ollama in the same cases", async () => {
    ollama.configured = true;
    providerFetch.mockResolvedValue(
      new Response(JSON.stringify({ response: JSON.stringify({ warrantyEndDate: "2028-11-14" }) })),
    );
    const { fields, source } = await extractInvoiceFields(RECEIPT.join("\n"), using(NO_PROVIDER));
    expect(source).toBe("llm");
    expect(fields).toMatchObject({ warrantyEndDate: "2028-11-14", description: "6kg Vented Dryer" });
    expect(callCloud).not.toHaveBeenCalled();
  });

  it("asks once for an uploaded file, for the type it looks like", async () => {
    scanText.value = RECEIPT.join("\n");
    cloudAnswers({ warrantyEndDate: "2028-11-14" });
    const scan = await extractForImport(Buffer.from("x"), "application/pdf", { inventoryEnabled: true, byokUser: CLOUD });
    expect(scan.guessedType).toBe("PRODUCT");
    expect(scan.results.PRODUCT).toMatchObject({ source: "byok", fields: { warrantyEndDate: "2028-11-14" } });
    expect(callCloud).toHaveBeenCalledOnce();
  });
});

describe("nothing is sent when no provider is configured (#798)", () => {
  const extractors: [string, Extract][] = [
    ["contract", extractContractFields],
    ["warranty", extractInvoiceFields],
    ["item", extractInventoryItemFields],
    ["maintenance record", extractHomeItemFields],
    ["service record", extractVehicleItemFields],
    ["trip booking", extractTripSegmentFields],
    ["lease", extractLeaseFields],
    ["rental statement", extractRentalStatementFields],
  ];
  it.each(extractors)("%s", async (_name, extract) => {
    for (const user of [NO_PROVIDER, NO_KEY]) {
      for (const text of ["Harbour", RECEIPT.join("\n")]) await extract(text, using(user));
    }
    expect(callCloud).not.toHaveBeenCalled();
    expect(providerFetch).not.toHaveBeenCalled();
  });
});

describe("the AI's answer and the rules' (#798)", () => {
  it("keeps values printed next to a clear label, and takes the AI's over guesses", async () => {
    cloudAnswers({
      vendor: "Harbour Appliances",
      manufacturer: "Siemens",
      serialNumber: "WRONG123",
      purchaseDate: "2026-01-01",
      price: "1",
      warrantyEndDate: "2028-11-14",
    });
    const { fields } = await extractInvoiceFields(RECEIPT.join("\n"), using(CLOUD));
    expect(fields).toMatchObject({
      vendor: "Harbour Appliances",
      manufacturer: "Bosch",
      serialNumber: "FD0123456789",
      purchaseDate: "2026-11-14",
      price: "1299.00",
      warrantyEndDate: "2028-11-14",
    });
  });

  it("keeps a labelled warranty end date", async () => {
    cloudAnswers({ description: "Dryer", warrantyEndDate: "2030-01-01" });
    const { fields } = await extractInvoiceFields(`Acme\n${WARRANTY_END}`, using(CLOUD));
    expect(fields).toMatchObject({ description: "Dryer", warrantyEndDate: "2028-11-14" });
  });

  it("doesn't fill in an end date worked out from the AI's own purchase date", async () => {
    cloudAnswers({ purchaseDate: "2026-11-15", warrantyEndDate: "2028-11-15" });
    const { fields } = await extractInvoiceFields([...RECEIPT, "Warranty: 24 months"].join("\n"), using(CLOUD));
    expect(fields.warrantyEndDate).toBeUndefined();
  });

  it.each([
    ["a date that belongs to another label", "Tax invoice 1234\nDue date: 01/12/2026", "purchaseDate", "2026-11-14"],
    ["a subtotal", "Subtotal: $90.00\nTotal: $99.00", "price", "99.00"],
  ])("lets the AI correct %s", async (_case, text, key, answer) => {
    cloudAnswers({ [key]: answer });
    const { fields } = await extractInvoiceFields(text, using(CLOUD));
    expect(new Map(Object.entries(fields)).get(key)).toBe(answer);
  });

  it("keeps a contract's labelled dates and number, wherever the date sits by its label", async () => {
    const text = ["Harbour Insurance", "Policy number: HI-123456", "Commencement date", "01/07/2026", "ending on 30 06 2027"];
    cloudAnswers({ title: "Car insurance", contractNumber: "X", startDate: "2020-01-01", endDate: "2020-01-01" });
    const { fields } = await extractContractFields(text.join("\n"), using(CLOUD));
    expect(fields).toMatchObject({
      title: "Car insurance",
      contractNumber: "HI-123456",
      startDate: "2026-07-01",
      endDate: "2027-06-30",
    });
  });

  it("doesn't pair a kept cost with the frequency of the AI's different one", async () => {
    cloudAnswers({ title: "Unit 4", cost: "2166", billingFrequency: "MONTHLY" });
    const { fields } = await extractContractFields("Harbour Realty\nWeekly rent: $500.00\nBond: $2,000.00", using(CLOUD));
    expect(fields).toMatchObject({ cost: "500.00", billingFrequency: "WEEKLY" });
  });

  it.each(["12 months", "2027-02-30"])("drops an AI date that isn't one: %s", async (endDate) => {
    cloudAnswers({ title: "Gym", endDate });
    const { fields } = await extractContractFields("Harbour Gym\nTotal: $20.00", using(CLOUD));
    expect(fields.title).toBe("Gym");
    expect(fields.endDate).toBeUndefined();
  });
});

describe("when the AI can't answer (#798)", () => {
  it.each([null, "Sorry, I can't read that."])("keeps what the rules found: %s", async (answer) => {
    callCloud.mockResolvedValue(answer);
    const { fields, source } = await extractInvoiceFields(RECEIPT.join("\n"), using(CLOUD));
    expect(source).toBe("heuristic");
    expect(fields).toMatchObject({ manufacturer: "Bosch", price: "1299.00" });
  });

  it("keeps what the rules found, and logs it, when the saved key can't be read", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { fields, source } = await extractInvoiceFields(
      RECEIPT.join("\n"),
      using({ ...CLOUD, aiApiKeyEncrypted: "unreadable" }),
    );
    expect(source).toBe("heuristic");
    expect(fields.manufacturer).toBe("Bosch");
    expect(callCloud).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
  });
});
