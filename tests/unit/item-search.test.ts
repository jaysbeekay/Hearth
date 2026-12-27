// #380 part C: once Items are switched on, Search finds Items and their
// Documents in place of the Warranties and Inventory items left in the old
// tables. Driven through the commands and GET /api/search.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "u1", role: "MEMBER" } })) }));

const db = setupTestDb();
const { setAppSetting } = await import("@/lib/appSettings");
const { ITEMS_CANONICAL_SETTING } = await import("@/lib/items/canonical");
const { addDocumentCommand } = await import("@/lib/commands/documents");
const { addItemDocumentCommand, deleteItemDocumentCommand, supersedeItemDocumentCommand } = await import("@/lib/commands/itemDocuments");
const { createItemCommand, deleteItemCommand } = await import("@/lib/commands/items");
const { createInventoryItemCommand } = await import("@/lib/commands/inventory");
const { createProductCommand } = await import("@/lib/commands/products");
const { itemSchema } = await import("@/lib/validation/item");
const { inventoryItemSchema } = await import("@/lib/validation/inventory");
const { productSchema } = await import("@/lib/validation/product");
const { GET } = await import("@/app/api/search/route");

type Hit = { id: string; title: string; subtitle?: string; href: string; matchedInDocument?: boolean };
async function search(query: string): Promise<Record<string, Hit[]>> {
  const res = await GET(new NextRequest(`http://localhost/api/search?${query}`));
  return ((await res.json()) as { groups: Record<string, Hit[]> }).groups;
}
const titles = (hits: Hit[] | undefined) => (hits ?? []).map((h) => h.title);
const docx = (name: string) =>
  new File(["PK\x03\x04"], name, { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
const item = (fields: Record<string, unknown>) => itemSchema.parse(fields);
const switchOn = () => setAppSetting(ITEMS_CANONICAL_SETTING, "1");

let actorId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
});

describe("before the switch-over", () => {
  it("finds the Warranty and the Inventory item, and no Item", async () => {
    await setModuleEnabled("INVENTORY", true);
    const oven = await createProductCommand(productSchema.parse({ description: "Wombat oven" }), actorId);
    await addDocumentCommand("PRODUCT", oven.id, { file: docx("wombat-receipt.docx") });
    await createInventoryItemCommand(inventoryItemSchema.parse({ label: "Wombat drill", category: "TOOL" }), actorId);

    const groups = await search("q=wombat");
    expect(Object.keys(groups).sort()).toEqual(["Documents", "Inventory", "Warranties"]);
    expect(groups.Warranties[0].href).toBe(`/products/${oven.id}`);
    expect(groups.Documents.map((h) => h.href)).toEqual([`/products/${oven.id}`]);
  });
});

describe("once Items are switched on", () => {
  it("finds each record once, as an Item, with the Inventory module off", async () => {
    await setModuleEnabled("INVENTORY", true);
    const oven = await createProductCommand(productSchema.parse({ description: "Wombat oven" }), actorId);
    await addDocumentCommand("PRODUCT", oven.id, { file: docx("wombat-receipt.docx") });
    await createInventoryItemCommand(inventoryItemSchema.parse({ label: "Wombat drill", category: "TOOL" }), actorId);
    await setModuleEnabled("INVENTORY", false);
    await switchOn();
    const staged = await db.prisma.item.findFirstOrThrow({ where: { legacyProductId: oven.id } });

    const groups = await search("q=wombat");
    expect(Object.keys(groups).sort()).toEqual(["Documents", "Items"]);
    expect(titles(groups.Items).sort()).toEqual(["Wombat drill", "Wombat oven"]);
    expect(groups.Items.find((h) => h.title === "Wombat oven")?.href).toBe(`/items/${staged.id}`);
    // The Document is found once, on the Item; the old copy isn't.
    expect(groups.Documents.map((h) => [h.title, h.href])).toEqual([["wombat-receipt.docx", `/items/${staged.id}`]]);
  });

  it("matches an Item's own fields and its Documents, and says which", async () => {
    await switchOn();
    const fridge = await createItemCommand(item({ description: "Fridge", manufacturer: "Coolco", serialNumber: "SN-NUMBAT-1" }), actorId);
    const kettle = await createItemCommand(item({ description: "Kettle" }), actorId);
    await addItemDocumentCommand(kettle.id, { file: docx("numbat-manual.docx") });

    const groups = await search("q=numbat");
    expect(groups.Items.map((h) => [h.title, h.subtitle, h.matchedInDocument]).sort()).toEqual([
      ["Fridge", "Coolco · # SN-NUMBAT-1", false],
      ["Kettle", undefined, true],
    ]);
    expect(groups.Items.find((h) => h.title === "Fridge")?.href).toBe(`/items/${fridge.id}`);
    expect(groups.Documents.map((h) => [h.title, h.subtitle, h.href])).toEqual([["numbat-manual.docx", "Kettle", `/items/${kettle.id}`]]);
  });

  it("leaves out an Item in Trash and a Document in Trash, and marks an Archived Item", async () => {
    await switchOn();
    const gone = await createItemCommand(item({ description: "Quoll toaster" }), actorId);
    const kept = await createItemCommand(item({ description: "Quoll blender" }), actorId);
    const archived = await createItemCommand(item({ description: "Quoll mixer", manufacturer: "Mixco" }), actorId);
    await addItemDocumentCommand(gone.id, { file: docx("quoll-toaster.docx") });
    const trashed = await addItemDocumentCommand(kept.id, { file: docx("quoll-trashed.docx") });
    await addItemDocumentCommand(kept.id, { file: docx("quoll-kept.docx") });
    await deleteItemDocumentCommand(trashed.id);
    await deleteItemCommand(gone.id);
    await db.prisma.item.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });

    const groups = await search("q=quoll");
    expect(groups.Items.map((h) => [h.title, h.subtitle]).sort()).toEqual([
      ["Quoll blender", undefined],
      ["Quoll mixer", "Mixco · Archived"],
    ]);
    expect(titles(groups.Documents)).toEqual(["quoll-kept.docx"]);
  });

  it("shows one result per Document: the latest version, or an older one saying so", async () => {
    await switchOn();
    const fridge = await createItemCommand(item({ description: "Fridge" }), actorId);
    const v1 = await addItemDocumentCommand(fridge.id, { file: docx("bilby-invoice.docx") });
    const v2 = await supersedeItemDocumentCommand(v1.id, { file: docx("bilby-invoice-final.docx") });
    const old = await addItemDocumentCommand(fridge.id, { file: docx("bandicoot-quote.docx") });
    await supersedeItemDocumentCommand(old.id, { file: docx("quote-final.docx") });

    expect((await search("q=bilby")).Documents.map((h) => [h.id, h.subtitle])).toEqual([[v2.id, "Fridge"]]);
    expect((await search("q=bandicoot")).Documents.map((h) => [h.id, h.subtitle])).toEqual([[old.id, "Older version · Fridge"]]);
  });

  it("keeps the order of the groups: Contracts, Items, then Documents", async () => {
    await switchOn();
    await db.prisma.contract.create({ data: { title: "Possum cover", category: "OTHER", provider: "Coverco", createdById: actorId } });
    const fridge = await createItemCommand(item({ description: "Possum fridge" }), actorId);
    await addItemDocumentCommand(fridge.id, { file: docx("possum-manual.docx") });
    expect(Object.keys(await search("q=possum"))).toEqual(["Contracts", "Items", "Documents"]);
  });

  it("'warranties' and 'purchase' find every Item with a Warranty, and any Item that says the word", async () => {
    await switchOn();
    await createItemCommand(item({ description: "Fridge", hasWarranty: "true", warrantyEndDate: "2031-01-01" }), actorId);
    await createItemCommand(item({ description: "Chair" }), actorId);
    await createItemCommand(item({ description: "Purchase folder" }), actorId);
    expect(titles((await search("q=warranties")).Items)).toEqual(["Fridge"]);
    // The Item with a Warranty comes first, though the other is newer.
    expect(titles((await search("q=purchase")).Items)).toEqual(["Fridge", "Purchase folder"]);
  });

  it("an Item found by its model isn't said to be found in a Document", async () => {
    await switchOn();
    await createItemCommand(item({ description: "Fridge", model: "RF-900X" }), actorId);
    expect((await search("q=RF-900")).Items.map((h) => [h.title, h.matchedInDocument])).toEqual([["Fridge", false]]);
  });

  it("a Document in Trash doesn't make its Item match", async () => {
    await switchOn();
    const kettle = await createItemCommand(item({ description: "Kettle" }), actorId);
    const doc = await addItemDocumentCommand(kettle.id, { file: docx("dunnart-old.docx") });
    expect(titles((await search("q=dunnart")).Items)).toEqual(["Kettle"]);
    await deleteItemDocumentCommand(doc.id);
    expect(await search("q=dunnart")).toEqual({});
  });

  it("matches the text read from a Document, and ranks a filename match above a text match", async () => {
    await switchOn();
    const fridge = await createItemCommand(item({ description: "Fridge" }), actorId);
    const byText = await addItemDocumentCommand(fridge.id, { file: docx("scan-0001.docx") });
    const byName = await addItemDocumentCommand(fridge.id, { file: docx("echidna-user-manual-and-installation-guide-second-edition.docx") });
    await db.prisma.itemDocument.update({ where: { id: byText.id }, data: { extractedText: "echidna" } });

    expect((await search("q=echidna")).Documents.map((h) => [h.id, h.matchedInDocument])).toEqual([
      [byName.id, false],
      [byText.id, true],
    ]);
  });

  it("a Warranty is never overdue, so Overdue selects no Item", async () => {
    await switchOn();
    await createItemCommand(item({ description: "Lapsed", hasWarranty: "true", warrantyEndDate: "2020-01-01" }), actorId);
    expect((await search("due=overdue")).Items).toBeUndefined();
  });

  it("applies the list filters to Items", async () => {
    await switchOn();
    const noEnd = await createItemCommand(item({ description: "No end", hasWarranty: "true", serialNumber: "S1" }), actorId);
    await createItemCommand(item({ description: "Complete", hasWarranty: "true", warrantyEndDate: "2031-01-01", serialNumber: "S2" }), actorId);
    const withDoc = await createItemCommand(item({ description: "With doc", serialNumber: "S3" }), actorId);
    const doc = await addItemDocumentCommand(withDoc.id, { file: docx("starred.docx") });
    await db.prisma.itemDocument.update({ where: { id: doc.id }, data: { isImportant: true } });
    await db.prisma.item.update({ where: { id: noEnd.id }, data: { extractionPending: true } });
    const archived = await createItemCommand(item({ description: "Archived" }), actorId);
    await db.prisma.item.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });

    const missing = (await search("missing=details")).Items;
    expect(missing.map((h) => [h.title, h.subtitle])).toEqual([["No end", "No warranty end date"]]);
    expect(titles((await search("review=1")).Items)).toEqual(["No end"]);
    expect(titles((await search("important=1")).Items)).toEqual(["With doc"]);
    expect(titles((await search("noDocument=1")).Items).sort()).toEqual(["Complete", "No end"]);
  });

  it("applies the Due filters by the Item's Warranty", async () => {
    await switchOn();
    const soon = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await createItemCommand(item({ description: "Ending soon", hasWarranty: "true", warrantyEndDate: soon }), actorId);
    await createItemCommand(item({ description: "Lapsed", hasWarranty: "true", warrantyEndDate: "2020-01-01" }), actorId);
    await createItemCommand(item({ description: "Far off", hasWarranty: "true", warrantyEndDate: "2040-01-01" }), actorId);

    expect(titles((await search("due=soon")).Items)).toEqual(["Ending soon"]);
    expect(titles((await search("due=lapsed")).Items)).toEqual(["Lapsed"]);
  });
});
