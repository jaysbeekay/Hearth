// #380 part B: once Items are switched on, the readers written for Products
// and Inventory items (MCP and the Assistant, export, Housekeeping) read Items.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { inflateSync } from "node:zlib";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { setAppSetting } from "@/lib/appSettings";
import { createItemCommand, deleteItemCommand } from "@/lib/commands/items";
import { createInventoryItemCommand } from "@/lib/commands/inventory";
import { createProductCommand } from "@/lib/commands/products";
import { queryInventoryItems, queryProducts, whatsDue } from "@/lib/domainQueries";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { householdWarrantyRows, warrantyRowsToReview } from "@/lib/items/warrantyRows";
import { buildExtractionReviewItems } from "@/lib/needsAttention";
import { getNetWorth } from "@/lib/wealth";
import { GET as searchSuggestions } from "@/app/api/search/suggestions/route";
import { itemSchema } from "@/lib/validation/item";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();
const { GET: exportWarranties } = await import("@/app/api/export/products/route");

const NOW = new Date("2026-12-20T09:00:00Z");
const END = "2027-01-03";
const item = (extra: Record<string, unknown> = {}) => itemSchema.parse({ description: "Fridge", manufacturer: "Coolco", ...extra });
const covered = (extra: Record<string, unknown> = {}) => item({ hasWarranty: "true", warrantyEndDate: END, ...extra });
const exportCsv = async () => (await exportWarranties(new NextRequest("http://hearth.test/api/export/products"))).text();

let actorId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
  session.user = { id: actorId, role: "MEMBER" };
  await db.prisma.appSetting.create({ data: { key: "household.timezone", value: "UTC", updatedAt: new Date() } });
  // Only the clock is faked: the queries read the household's today themselves.
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  return () => vi.useRealTimers();
});

describe("before the switch-over", () => {
  it("the queries, export and Housekeeping read Products and Inventory items, not the staged Items", async () => {
    await setModuleEnabled("INVENTORY", true);
    const product = await createProductCommand(productSchema.parse({ description: "Oven", manufacturer: "Bakeco", warrantyEndDate: END }), actorId, { extractionPending: true });
    const thing = await createInventoryItemCommand(inventoryItemSchema.parse({ label: "Sofa", category: "FURNITURE" }), actorId);
    expect(await db.prisma.item.count()).toBe(2);

    expect(await queryProducts()).toMatchObject([{ id: product.id, description: "Oven", warrantyEndDate: `${END}T00:00:00.000Z` }]);
    expect(Object.keys((await queryProducts())[0]).slice(0, 10)).toEqual([
      "id", "description", "manufacturer", "model", "vendor", "purchaseDate", "warrantyEndDate", "price", "currency", "notes",
    ]);
    expect(await queryInventoryItems()).toEqual([
      {
        id: thing.id, label: "Sofa", category: "FURNITURE", brand: null, model: null, purchaseDate: null,
        purchasePrice: null, currency: "AUD", location: null, notes: null,
      },
    ]);
    expect((await householdWarrantyRows()).map((row) => [row.id, row.href])).toEqual([[product.id, undefined]]);
    expect(buildExtractionReviewItems([], await warrantyRowsToReview())).toMatchObject([{ href: `/products/${product.id}` }]);
    expect(await exportCsv()).toContain("Oven,Bakeco");
    // Net worth counts Inventory items only, and only while that module is on.
    await db.prisma.inventoryItem.update({ where: { id: thing.id }, data: { purchasePrice: 400 } });
    await db.prisma.product.update({ where: { id: product.id }, data: { price: 999 } });
    expect((await getNetWorth(new Set(["INVENTORY"]))).inventoryValue).toBe(400);
    expect((await getNetWorth(new Set())).components.map((c) => c.key)).toEqual(["INVESTMENTS"]);
  });
});

describe("once Items are switched on", () => {
  beforeEach(() => setAppSetting(ITEMS_CANONICAL_SETTING, "1"));
  // A record made before the switch-over: the old commands refuse after it.
  async function beforeTheSwitch<T>(make: () => Promise<T>): Promise<T> {
    await setAppSetting(ITEMS_CANONICAL_SETTING, "0");
    const made = await make();
    await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
    return made;
  }

  it("list_products gives the Items that have a Warranty, under the ids whats_due uses", async () => {
    await db.prisma.product.create({ data: { description: "Legacy", warrantyEndDate: new Date(`${END}T00:00:00.000Z`), createdById: actorId } });
    const fridge = await createItemCommand(covered({ model: "X1", price: "1299", notes: "Kitchen" }), actorId);
    await createItemCommand(item({ description: "Sofa" }), actorId);
    const archived = await createItemCommand(covered({ description: "Sold telly" }), actorId);
    await db.prisma.item.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
    const trashed = await createItemCommand(covered({ description: "Binned kettle" }), actorId);
    await deleteItemCommand(trashed.id);

    expect(await queryProducts()).toEqual([
      {
        id: fridge.id, description: "Fridge", manufacturer: "Coolco", model: "X1", vendor: null, purchaseDate: null,
        warrantyEndDate: `${END}T00:00:00.000Z`, price: 1299, currency: "AUD", notes: "Kitchen",
        state: "due-soon",
        due: [expect.objectContaining({ field: "warrantyEndDate", date: END, daysLeft: 14 })],
      },
    ]);
    expect((await whatsDue(30)).filter((due) => due.kind === "warranty")).toMatchObject([{ id: fridge.id, title: "Fridge" }]);
    expect(await queryProducts("coolco")).toHaveLength(1);
    expect(await queryProducts("sofa")).toEqual([]);
  });

  it("list_inventory_items gives every Item the household still has, under an Inventory item's field names", async () => {
    await setModuleEnabled("INVENTORY", true);
    await beforeTheSwitch(() => createInventoryItemCommand(inventoryItemSchema.parse({ label: "Legacy lamp", category: "FURNITURE" }), actorId));
    await db.prisma.item.deleteMany();
    const fridge = await createItemCommand(covered({ category: "APPLIANCE", location: "Kitchen", price: "1299", purchaseDate: "2025-01-02" }), actorId);
    const sofa = await createItemCommand(item({ description: "Sofa", manufacturer: "" }), actorId);
    const archived = await createItemCommand(item({ description: "Sold telly" }), actorId);
    await db.prisma.item.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });

    const trashed = await createItemCommand(item({ description: "Binned kettle" }), actorId);
    await deleteItemCommand(trashed.id);

    expect(await queryInventoryItems()).toEqual([
      {
        id: fridge.id, label: "Fridge", category: "APPLIANCE", brand: "Coolco", model: null,
        purchaseDate: "2025-01-02T00:00:00.000Z", purchasePrice: 1299, currency: "AUD", location: "Kitchen", notes: null,
      },
      expect.objectContaining({ id: sofa.id, label: "Sofa", brand: null, category: "OTHER" }),
    ]);
    expect(await queryInventoryItems("coolco")).toMatchObject([{ id: fridge.id }]);
    expect(await queryInventoryItems("sofa")).toMatchObject([{ id: sofa.id }]);
  });

  it("the export lists every Item the household still owns, soonest Warranty end first, and still needs a sign-in", async () => {
    await db.prisma.product.create({ data: { description: "Legacy", createdById: actorId } });
    // Made latest end date first, so the order below is the query's, not the order they were made in.
    await createItemCommand(covered({ description: "Washer", warrantyEndDate: "2027-02-01" }), actorId);
    const archived = await createItemCommand(covered({ description: "Sold telly" }), actorId);
    await db.prisma.item.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
    await createItemCommand(covered({ serialNumber: "S-9", price: "1299" }), actorId);
    await createItemCommand(item({ description: "Sofa", category: "FURNITURE", location: "Lounge" }), actorId);
    const trashed = await createItemCommand(covered({ description: "Binned kettle" }), actorId);
    await deleteItemCommand(trashed.id);

    const lines = (await exportCsv()).trim().split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/Serial Number,Category,Location$/);
    expect(lines[1]).toContain("Fridge,Coolco");
    expect(lines[1]).toContain("1299,AUD,S-9");
    expect(lines[2]).toContain("Washer");
    // An Item with no Warranty comes last, with its category and place.
    expect(lines[3]).toMatch(/^Sofa,.*,Furniture,Lounge$/);
    const response = await exportWarranties(new NextRequest("http://hearth.test/api/export/products"));
    expect(response.headers.get("Content-Disposition")).toBe('attachment; filename="items.csv"');

    const pdfExport = await exportWarranties(new NextRequest("http://hearth.test/api/export/products?format=pdf"));
    expect(pdfExport.headers.get("Content-Disposition")).toBe('attachment; filename="items.pdf"');
    // The page's text, out of the PDF's compressed stream and its hex strings.
    const pdfBytes = Buffer.from(await pdfExport.arrayBuffer());
    const start = pdfBytes.indexOf("stream\n") + 7;
    const page = inflateSync(pdfBytes.subarray(start, pdfBytes.indexOf("\nendstream", start))).toString("latin1");
    const text = [...page.matchAll(/<([0-9a-f]+)>/gi)].map((hex) => Buffer.from(hex[1], "hex").toString("latin1")).join("");
    expect(text).toContain("Category: Furniture   Location: Lounge");

    session.user = null;
    expect((await exportWarranties(new NextRequest("http://hearth.test/api/export/products"))).status).toBe(401);
  });

  it("the dashboard's Warranties and the scans to review are Items, linked to the Item's page", async () => {
    const fridge = await createItemCommand(covered(), actorId, { extractionPending: true });
    const sofa = await createItemCommand(item({ description: "Sofa" }), actorId, { extractionPending: true });
    await createItemCommand(covered({ description: "Kettle" }), actorId);
    const archived = await createItemCommand(covered({ description: "Sold telly" }), actorId, { extractionPending: true });
    await db.prisma.item.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
    const trashed = await createItemCommand(covered({ description: "Binned kettle" }), actorId, { extractionPending: true });
    await deleteItemCommand(trashed.id);

    const warranties = await householdWarrantyRows();
    expect(warranties.map((row) => row.description).sort()).toEqual(["Fridge", "Kettle"]);
    expect(warranties.every((row) => row.href === `/items/${row.id}`)).toBe(true);

    // Any Item can be scanned in, with or without a Warranty.
    // One row at a time: several are folded into one "quick check" row.
    const review = (await warrantyRowsToReview()).flatMap((row) => buildExtractionReviewItems([], [row]));
    expect(review.map((row) => [row.title, row.href, row.action?.href]).sort()).toEqual([
      ["Fridge", `/items/${fridge.id}`, `/items/${fridge.id}`],
      ["Sofa", `/items/${sofa.id}`, `/items/${sofa.id}`],
    ]);
  });

  it("recently viewed Warranties and Inventory items are found among Items and open the Item's page", async () => {
    const legacy = await db.prisma.product.create({ data: { description: "Legacy", createdById: actorId } });
    const fridge = await createItemCommand(covered(), actorId);
    const sofa = await createItemCommand(item({ description: "Sofa" }), actorId);
    const trashed = await createItemCommand(covered({ description: "Binned kettle" }), actorId);
    await deleteItemCommand(trashed.id);

    // Remembered before the switch-over, under the Product's own id.
    const oven = await beforeTheSwitch(() => createProductCommand(productSchema.parse({ description: "Oven" }), actorId));
    const ovenItem = await db.prisma.item.findUniqueOrThrow({ where: { legacyProductId: oven.id } });

    const recent = `warranty:${fridge.id},inventory:${sofa.id},warranty:${legacy.id},warranty:${trashed.id},warranty:${oven.id}`;
    const response = await searchSuggestions(new NextRequest(`http://hearth.test/api/search/suggestions?recent=${recent}`));
    expect((await response.json()).recent.map((r: { title: string; href: string }) => [r.title, r.href])).toEqual([
      ["Fridge", `/items/${fridge.id}`],
      ["Sofa", `/items/${sofa.id}`],
      ["Oven", `/items/${ovenItem.id}`],
    ]);
  });

  it("net worth counts every Item the household still has, with or without a Warranty or the Inventory module", async () => {
    await setModuleEnabled("INVENTORY", true);
    await beforeTheSwitch(() => createInventoryItemCommand(inventoryItemSchema.parse({ label: "Legacy lamp", category: "FURNITURE", purchasePrice: "50" }), actorId));
    await db.prisma.item.deleteMany();
    await setModuleEnabled("INVENTORY", false);
    await createItemCommand(covered({ price: "1299" }), actorId);
    await createItemCommand(item({ description: "Sofa", price: "701" }), actorId);
    await createItemCommand(item({ description: "No price" }), actorId);
    const archived = await createItemCommand(item({ description: "Sold telly", price: "900" }), actorId);
    await db.prisma.item.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
    const trashed = await createItemCommand(item({ description: "Binned kettle", price: "40" }), actorId);
    await deleteItemCommand(trashed.id);

    const worth = await getNetWorth(new Set());
    expect(worth.inventoryValue).toBe(2000);
    expect(worth.totalNetWorth).toBe(2000);
    expect(worth.components.map((c) => c.key)).toEqual(["INVESTMENTS", "ITEMS"]);
  });
});
