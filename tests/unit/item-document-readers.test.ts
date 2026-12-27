// #380 part C: once Items are switched on, the Documents page and the
// Document counts read an Item's Documents, not the old tables' copies.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { setAppSetting } from "@/lib/appSettings";
import { addDocumentCommand } from "@/lib/commands/documents";
import { addItemDocumentCommand, deleteItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { createItemCommand, deleteItemCommand } from "@/lib/commands/items";
import { createProductCommand } from "@/lib/commands/products";
import { countLiveItemDocuments, liveItemDocumentRows } from "@/lib/documents/itemDocumentRows";
import { getDocumentStats } from "@/lib/documents/stats";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { itemSchema } from "@/lib/validation/item";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb();
const pdf = (name: string) => new File(["%PDF-1.4\nmanual\n"], name, { type: "application/pdf" });
const none = new Set<never>();

let actorId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
});

describe("Document counts", () => {
  it("count a Warranty's Document once, on its Item, after the switch-over", async () => {
    const product = await createProductCommand(productSchema.parse({ description: "Oven" }), actorId);
    await addDocumentCommand("PRODUCT", product.id, { file: pdf("receipt.pdf") });
    expect((await getDocumentStats(none)).total).toBe(1);

    await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
    // The old row is still there; the staged copy is what's counted.
    expect(await db.prisma.productDocument.count()).toBe(1);
    expect(await getDocumentStats(none)).toMatchObject({ total: 1, uploadedThisWeek: 1 });

    const kettle = await createItemCommand(itemSchema.parse({ description: "Kettle" }), actorId);
    await addItemDocumentCommand(kettle.id, { file: pdf("manual.pdf") });
    expect((await getDocumentStats(none)).total).toBe(2);
    // The Inventory module no longer adds the old table's rows on top.
    await setModuleEnabled("INVENTORY", true);
    expect((await getDocumentStats(new Set(["INVENTORY"] as const))).total).toBe(2);
  });

  it("leave out a Document in Trash, one under an Item in Trash, and one uploaded over a week ago", async () => {
    await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
    const fridge = await createItemCommand(itemSchema.parse({ description: "Fridge" }), actorId);
    const kettle = await createItemCommand(itemSchema.parse({ description: "Kettle" }), actorId);
    const old = await addItemDocumentCommand(fridge.id, { file: pdf("old.pdf") });
    const trashed = await addItemDocumentCommand(fridge.id, { file: pdf("trashed.pdf") });
    await addItemDocumentCommand(kettle.id, { file: pdf("kettle.pdf") });
    await db.prisma.itemDocument.update({ where: { id: old.id }, data: { uploadedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) } });
    await deleteItemDocumentCommand(trashed.id);
    await deleteItemCommand(kettle.id);

    expect(await getDocumentStats(none)).toMatchObject({ total: 1, uploadedThisWeek: 0 });
    expect(await countLiveItemDocuments()).toBe(1);
  });
});

describe("Documents page rows", () => {
  it("list live Item Documents newest first, linked to the Item and its file route", async () => {
    await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
    const fridge = await createItemCommand(itemSchema.parse({ description: "Fridge" }), actorId);
    const first = await addItemDocumentCommand(fridge.id, { file: pdf("first.pdf"), category: "INVOICE" });
    const second = await addItemDocumentCommand(fridge.id, { file: pdf("second.pdf") });
    const gone = await addItemDocumentCommand(fridge.id, { file: pdf("gone.pdf") });
    await db.prisma.itemDocument.update({ where: { id: first.id }, data: { uploadedAt: new Date("2026-01-01T00:00:00Z") } });
    await deleteItemDocumentCommand(gone.id);

    const rows = await liveItemDocumentRows(0, 10);
    expect(rows.map((r) => r.filename)).toEqual(["second.pdf", "first.pdf"]);
    expect(rows[1]).toMatchObject({
      type: "Items",
      parentTitle: "Fridge",
      ownerName: "Fridge",
      typeLabel: "Invoice",
      parentHref: `/items/${fridge.id}`,
      downloadHref: `/api/items/documents/${first.id}`,
    });
    expect((await liveItemDocumentRows(1, 10)).map((r) => r.id)).toEqual([first.id]);
    expect(second.id).not.toBe(first.id);
  });
});
