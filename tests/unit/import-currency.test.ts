// #817 — a record saved without a currency used to be stored in AUD.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { importContract, importInventoryItem, importProduct } from "@/lib/actions/import";
import { approveImportCommand, proposeImport } from "@/lib/mcp/imports";
import { runTool } from "@/lib/chat/tools";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

setupTestDb();

let userId: string;

beforeEach(async () => {
  userId = (await createTestUser()).id;
  await prisma.user.update({ where: { id: userId }, data: { preferredCurrency: "ZAR" } });
  await prisma.appSetting.create({ data: { key: "household.currency", value: "NZD" } });
  await setModuleEnabled("INVENTORY", true);
  vi.mocked(auth).mockResolvedValue({ user: { id: userId, role: "MEMBER" } } as never);
});

function form(values: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(values)) fd.append(key, value);
  return fd;
}

const CONTRACT = { title: "Power", category: "OTHER", provider: "Acme", renewalType: "MANUAL_RENEWAL", cost: "45" };

describe("Upload and the Inbox", () => {
  it("save in the currency that was chosen", async () => {
    const { id } = await importContract(form({ ...CONTRACT, currency: "EUR" }));
    expect(await prisma.contract.findUnique({ where: { id } })).toMatchObject({ cost: 45, currency: "EUR" });
  });

  it("save in the member's currency when none is sent", async () => {
    const contract = await importContract(form(CONTRACT));
    const product = await importProduct(form({ description: "Dishwasher", price: "6499" }));
    const item = await importInventoryItem(form({ label: "Drill", category: "TOOL", purchasePrice: "900" }));
    expect((await prisma.contract.findUnique({ where: { id: contract.id } }))?.currency).toBe("ZAR");
    expect((await prisma.product.findUnique({ where: { id: product.id } }))?.currency).toBe("ZAR");
    expect((await prisma.inventoryItem.findUnique({ where: { id: item.id } }))?.currency).toBe("ZAR");
  });

  it("save an Item in the currency that was chosen", async () => {
    const { id } = await importInventoryItem(form({ label: "Drill", category: "TOOL", purchasePrice: "900", currency: "EUR" }));
    expect((await prisma.inventoryItem.findUnique({ where: { id } }))?.currency).toBe("EUR");
  });
});

describe("an MCP import", () => {
  async function approved(currency?: string) {
    const proposed = await proposeImport("PRODUCT", { description: "Dishwasher", price: 6499, currency }, "agent");
    if (!proposed.ok) throw new Error(proposed.error);
    const { recordId } = await approveImportCommand(proposed.proposalId, userId);
    return prisma.product.findUnique({ where: { id: recordId } });
  }

  it("uses the household's currency when it gives none", async () => {
    expect((await approved())?.currency).toBe("NZD");
    expect((await approved(""))?.currency).toBe("NZD");
  });

  it("keeps the currency it gives", async () => {
    expect((await approved("USD"))?.currency).toBe("USD");
  });
});

describe("the Assistant", () => {
  it.each([
    ["propose_create_contract", { title: "Power", category: "OTHER", provider: "Acme", renewalType: "MANUAL_RENEWAL" }],
    ["propose_create_product", { description: "Dishwasher" }],
  ])("%s proposes the member's currency unless one is named", async (tool, input) => {
    const ctx = { userId, role: "MEMBER" as const, enabledModules: new Set<never>() };
    const propose = async (values: object) => JSON.parse(await runTool(tool, values, ctx));
    expect(await propose(input)).toMatchObject({ data: { currency: "ZAR" } });
    expect(await propose({ ...input, currency: "" })).toMatchObject({ data: { currency: "ZAR" } });
    expect(await propose({ ...input, currency: "USD" })).toMatchObject({ data: { currency: "USD" } });
  });
});
