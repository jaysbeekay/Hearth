// #380 part C: once Items are switched on, an approved Warranty or Inventory
// item import becomes an Item, duplicates are matched against Items, and the
// Item tools no longer follow the Inventory module.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { approveMcpImports } from "@/lib/actions/mcpImports";
import { setAppSetting } from "@/lib/appSettings";
import { createItemCommand } from "@/lib/commands/items";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { approveImportCommand, findImportDuplicates, proposeImport } from "@/lib/mcp/imports";
import { createMcpServer } from "@/lib/mcp/server";
import { itemSchema } from "@/lib/validation/item";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();
const WARRANTY = { description: "Dishwasher", manufacturer: "Washco", serialNumber: "DW-1", price: 899, currency: "EUR", warrantyEndDate: "2031-05-01" };
const INVENTORY = { label: "Drill", category: "TOOL", brand: "Boreco", model: "B2", purchasePrice: 250, currency: "EUR", location: "Garage", notes: "Cordless" };

let actorId: string;
const signInAs = (role: string) => vi.mocked(auth).mockResolvedValue({ user: { id: actorId, role } } as never);
async function propose(kind: "PRODUCT" | "INVENTORY_ITEM", input: Record<string, unknown>) {
  const result = await proposeImport(kind, input, "agent");
  if (!result.ok) throw new Error(result.error);
  return result.proposalId;
}
async function toolNames(importLabel: string | null = "agent") {
  const server = await createMcpServer(importLabel ? { importLabel } : {});
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "item-mcp-imports-test", version: "1.0.0" });
  await client.connect(clientTransport);
  return (await client.listTools()).tools.map((t) => t.name);
}

beforeEach(async () => {
  actorId = (await createTestUser()).id;
  signInAs("MEMBER");
});

describe("before the switch-over", () => {
  it("approves a Warranty import as a Warranty, and keeps the Item tools behind the Inventory module", async () => {
    const { recordId } = await approveImportCommand(await propose("PRODUCT", WARRANTY), actorId);
    expect(await db.prisma.product.findUnique({ where: { id: recordId } })).toMatchObject({ description: "Dishwasher" });
    const names = await toolNames();
    expect(names).not.toContain("list_inventory_items");
    expect(names).not.toContain("propose_import_inventory_item");
  });
});

describe("once Items are switched on", () => {
  beforeEach(() => setAppSetting(ITEMS_CANONICAL_SETTING, "1"));

  it("approves a Warranty import as an Item with a Warranty", async () => {
    const id = await propose("PRODUCT", WARRANTY);
    const { recordId } = await approveImportCommand(id, actorId);
    const item = await db.prisma.item.findUniqueOrThrow({ where: { id: recordId }, include: { warranty: true } });
    expect(item).toMatchObject({ description: "Dishwasher", manufacturer: "Washco", serialNumber: "DW-1", price: 899, currency: "EUR", createdById: actorId });
    expect(item.warranty?.endDate?.toISOString().slice(0, 10)).toBe("2031-05-01");
    expect(await db.prisma.product.count()).toBe(0);
    expect(await db.prisma.mcpImportProposal.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "APPROVED", recordId, reviewedById: actorId });
  });

  it("approves an Inventory item import as an Item without a Warranty, with the Inventory module off", async () => {
    await setModuleEnabled("INVENTORY", true);
    const id = await propose("INVENTORY_ITEM", INVENTORY);
    await setModuleEnabled("INVENTORY", false);
    const { recordId } = await approveImportCommand(id, actorId);
    const item = await db.prisma.item.findUniqueOrThrow({ where: { id: recordId }, include: { warranty: true } });
    expect(item).toMatchObject({
      description: "Drill", category: "TOOL", manufacturer: "Boreco", model: "B2", price: 250, currency: "EUR", location: "Garage", notes: "Cordless",
    });
    expect(item.warranty).toBeNull();
    expect(await db.prisma.inventoryItem.count()).toBe(0);
  });

  it("creates one Item when two reviewers approve at once, and refuses a second approval", async () => {
    const id = await propose("PRODUCT", WARRANTY);
    const results = await Promise.allSettled([approveImportCommand(id, actorId), approveImportCommand(id, actorId)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.prisma.item.count()).toBe(1);
    await expect(approveImportCommand(id, actorId)).rejects.toThrow("already been reviewed");
  });

  it("refuses a read-only member, and writes nothing", async () => {
    const id = await propose("PRODUCT", WARRANTY);
    signInAs("READONLY");
    await expect(approveMcpImports([id])).rejects.toThrow(/read-only/i);
    expect(await db.prisma.item.count()).toBe(0);
    expect((await db.prisma.mcpImportProposal.findUniqueOrThrow({ where: { id } })).status).toBe("PENDING");
  });

  it("leaves no Item behind when the proposal was rejected meanwhile", async () => {
    const id = await propose("INVENTORY_ITEM", INVENTORY);
    await db.prisma.mcpImportProposal.update({ where: { id }, data: { status: "REJECTED" } });
    await expect(approveImportCommand(id, actorId)).rejects.toThrow("already been reviewed");
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("takes a Warranty import and an Inventory import of the same thing for duplicates, and creates one Item in a batch", async () => {
    const warranty = await propose("PRODUCT", { description: "Drill", manufacturer: "Boreco", model: "B2" });
    const inventory = await propose("INVENTORY_ITEM", INVENTORY);
    const proposals = await db.prisma.mcpImportProposal.findMany({ select: { id: true, kind: true, data: true, summary: true } });
    const hints = await findImportDuplicates(proposals);
    expect(hints.get(warranty)?.map((hint) => hint.href)).toEqual([`#import-${inventory}`]);
    expect(hints.get(inventory)?.map((hint) => hint.href)).toEqual([`#import-${warranty}`]);
    const result = await approveMcpImports([warranty, inventory]);
    expect(result.ok).toBe(1);
    expect(await db.prisma.item.count()).toBe(1);
  });

  it("hints at an Item that looks like the proposal, by serial number or by name and maker", async () => {
    const dishwasher = await createItemCommand(itemSchema.parse({ description: "Old dishwasher", serialNumber: "dw-1" }), actorId);
    const drill = await createItemCommand(itemSchema.parse({ description: "drill", manufacturer: "BORECO", model: "B2" }), actorId);
    await setModuleEnabled("INVENTORY", true);
    const [warranty, inventory] = [await propose("PRODUCT", WARRANTY), await propose("INVENTORY_ITEM", INVENTORY)];
    const proposals = await db.prisma.mcpImportProposal.findMany({ select: { id: true, kind: true, data: true } });
    const hints = await findImportDuplicates(proposals);
    expect(hints.get(warranty)).toEqual([{ href: `/items/${dishwasher.id}`, label: "Old dishwasher" }]);
    expect(hints.get(inventory)).toEqual([{ href: `/items/${drill.id}`, label: "drill" }]);
  });

  it("offers the Item tools with the Inventory module off", async () => {
    const names = await toolNames();
    expect(names).toContain("list_inventory_items");
    expect(names).toContain("propose_import_inventory_item");
  });

  it("still keeps the import tools from a token that may not import", async () => {
    const names = await toolNames(null);
    expect(names).toContain("list_inventory_items");
    expect(names.filter((name) => name.startsWith("propose_import_"))).toEqual([]);
  });
});
