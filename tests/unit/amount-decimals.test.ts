// #912 review: an amount keeps at most its currency's decimals, wherever it
// comes from. The browser's step is only a first check, so the schemas and
// commands do it too. They round, as the screens already did, rather than
// refuse a finer amount that is already saved.
import { describe, expect, it, vi } from "vitest";
import { phoneBlock, runPhoneCode } from "../helpers/phoneApp";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { amountStep, capAmount } from "@/lib/currencies";
import { contractPatchSchema, contractSchema } from "@/lib/validation/contract";
import { homeItemSchema, rentalAgreementSchema, rentalStatementSchema } from "@/lib/validation/home";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import { parseNamedPatch } from "@/lib/validation/namedPatch";
import { productSchema } from "@/lib/validation/product";
import { tripSegmentSchema } from "@/lib/validation/travel";
import { vehicleItemSchema } from "@/lib/validation/vehicles";
import { propertyValuationSchema, tradeSchema } from "@/lib/validation/wealth";
import { createContractCommand, renewContractCommand, updateContractCommand } from "@/lib/commands/contracts";
import { createProductCommand, updateProductCommand } from "@/lib/commands/products";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const db = setupTestDb();

const contract = { title: "Phone", category: "TELECOM", provider: "Acme", renewalType: "MANUAL_RENEWAL" };

describe("capAmount", () => {
  it("rounds to the currency's decimals", () => {
    expect(capAmount(12.345, "AUD")).toBe(12.35);
    expect(capAmount(12.345, "KWD")).toBe(12.345);
    expect(capAmount(12.3456, "KWD")).toBe(12.346);
    expect(capAmount(1234.5, "JPY")).toBe(1235);
    expect(capAmount(0.1 + 0.2, "aud")).toBe(0.3);
    expect(capAmount(-0.001, "AUD")).toBe(0);
    expect(capAmount(510.1, "AUD")).toBe(510.1);
  });

  it("leaves an amount alone when the currency isn't one it knows", () => {
    expect(capAmount(38.1234, "CLF")).toBe(38.1234);
  });
});

describe("amountStep", () => {
  it("follows the currency", () => {
    expect(["AUD", "JPY", "KWD", undefined].map((code) => amountStep(code))).toEqual(["0.01", "1", "0.001", "0.01"]);
  });

  it("doesn't block a form over a finer saved amount, or a currency it doesn't know", () => {
    expect(amountStep("AUD", "12.345")).toBe("any");
    expect(amountStep("KWD", "12.345")).toBe("0.001");
    expect(amountStep("AUD", "")).toBe("0.01");
    expect(amountStep("CLF")).toBe("any");
  });
});

describe("the schemas", () => {
  const cases: [string, { parse: (data: unknown) => unknown }, Record<string, unknown>, string[]][] = [
    ["contract", contractSchema, contract, ["cost"]],
    ["warranty", productSchema, { description: "Kettle" }, ["price"]],
    ["item", inventoryItemSchema, { label: "Kettle" }, ["purchasePrice"]],
    ["maintenance record", homeItemSchema, { type: "REPAIR", title: "Gutter" }, ["cost"]],
    ["service record", vehicleItemSchema, { type: "SERVICE", title: "Oil" }, ["cost"]],
    ["trip booking", tripSegmentSchema, { type: "FLIGHT", title: "Out" }, ["cost"]],
    ["tenancy", rentalAgreementSchema, {}, ["weeklyRent", "bondAmount"]],
    ["rental statement", rentalStatementSchema, {}, ["grossRent", "managementFee", "otherDeductions", "netAmount"]],
    ["valuation", propertyValuationSchema, { valuedAt: "2026-01-01" }, ["value"]],
  ];

  it.each(cases)("round a %s's amounts", (_name, schema, base, fields) => {
    const all = (value: unknown) => Object.fromEntries(fields.map((field) => [field, value]));
    expect(schema.parse({ ...base, ...all("12.345"), currency: "AUD" })).toMatchObject(all(12.35));
    expect(schema.parse({ ...base, ...all("12.345"), currency: "KWD" })).toMatchObject(all(12.345));
    expect(schema.parse({ ...base, ...all("1234.5"), currency: "JPY" })).toMatchObject(all(1235));
  });

  it("leave a blank amount blank", () => {
    expect(contractSchema.parse({ ...contract, cost: "" }).cost).toBeUndefined();
  });

  it("leave percentages and a trade's units, unit price, fees and rate alone", () => {
    const trade = { units: 0.12345678, pricePerUnit: 1.23456, fees: 0.3512, fxRate: 1.534321 };
    expect(tradeSchema.parse({ type: "BUY", date: "2026-01-01", currency: "USD", ...trade })).toMatchObject(trade);
    expect(rentalAgreementSchema.parse({ weeklyRent: 1, managementFeePercent: 8.125 }).managementFeePercent).toBe(8.125);
  });
});

// These carry no currency of their own, so the saved record's counts.
describe("the update commands", () => {
  const costOf = async (id: string) => (await db.prisma.contract.findUniqueOrThrow({ where: { id } })).cost;
  const kwd = async (userId: string) =>
    (await createContractCommand(contractSchema.parse({ ...contract, currency: "KWD", cost: 1, endDate: "2026-06-30" }), userId)).id;

  it("round a contract's new cost to the saved currency", async () => {
    const user = await createTestUser();
    const id = await kwd(user.id);
    const patch = parseNamedPatch(contractPatchSchema, { cost: 12.3456 });
    if (!patch.success) throw new Error(patch.error);
    await updateContractCommand(id, patch.data, user.id);
    expect(await costOf(id)).toBe(12.346);
    await updateContractCommand(id, { cost: 12.345, currency: "AUD" }, user.id);
    expect(await costOf(id)).toBe(12.35);
    await updateContractCommand(id, { cost: null }, user.id);
    expect(await costOf(id)).toBeNull();
  });

  it("round a renewal's cost to the contract's currency", async () => {
    const user = await createTestUser();
    const id = await kwd(user.id);
    await renewContractCommand(id, { endDate: new Date("2027-06-30"), cost: 12.3456 }, user.id);
    expect(await costOf(id)).toBe(12.346);
  });

  it("leave a finer saved cost alone when the change isn't about it", async () => {
    const user = await createTestUser();
    const id = await kwd(user.id);
    await db.prisma.contract.update({ where: { id }, data: { cost: 1.23456 } });
    await updateContractCommand(id, { title: "Mobile" }, user.id);
    expect(await costOf(id)).toBe(1.23456);
  });

  it("round a warranty's new price to the saved currency", async () => {
    const user = await createTestUser();
    const { id } = await createProductCommand(productSchema.parse({ description: "Kettle", currency: "JPY", price: 1 }), user.id);
    await updateProductCommand(id, { price: 1234.5 }, user.id);
    expect((await db.prisma.product.findUniqueOrThrow({ where: { id } })).price).toBe(1235);
  });
});

describe("the phone app", () => {
  const phone = runPhoneCode<{
    capAmount: (amount: number | null, currency: string) => number | null;
    amountStep: typeof amountStep;
    moneyInputValue: (value: unknown, currency?: string | null) => string;
  }>(
    phoneBlock(/^function capAmount\([\s\S]*?^\}$/m) + phoneBlock(/^function moneyInputValue\([\s\S]*?^\}$/m),
    "capAmount, amountStep, moneyInputValue",
  );

  it("rounds to the currency, and leaves no amount as none", () => {
    expect(phone.capAmount(12.345, "AUD")).toBe(12.35);
    expect(phone.capAmount(12.345, "kwd")).toBe(12.345);
    expect(phone.capAmount(38.1234, "CLF")).toBe(38.1234);
    expect(phone.capAmount(null, "AUD")).toBeNull();
    expect(phone.amountStep("KWD", "12.345")).toBe("0.001");
  });

  it("fills an amount field from a stored number, text or nothing", () => {
    expect(phone.moneyInputValue(510.1, "AUD")).toBe("510.10");
    expect(phone.moneyInputValue("510.1", "KWD")).toBe("510.100");
    expect(phone.moneyInputValue(12.345, "AUD")).toBe("12.345");
    expect(phone.moneyInputValue("about 50", "AUD")).toBe("about 50");
    expect([null, undefined, ""].map((value) => phone.moneyInputValue(value, "AUD"))).toEqual(["", "", ""]);
  });
});
