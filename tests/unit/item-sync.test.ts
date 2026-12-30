// #380 part C: a Warranty or Inventory change queued offline before the
// switch-over is applied to its Item once Items are switched on, instead of
// being refused.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { POST } from "@/app/api/sync/route";
import { setAppSetting } from "@/lib/appSettings";
import { addDocumentCommand } from "@/lib/commands/documents";
import { createInventoryItemCommand } from "@/lib/commands/inventory";
import { createProductCommand } from "@/lib/commands/products";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();
const pdf = (name: string) => new File(["%PDF-1.4\nreceipt\n"], name, { type: "application/pdf" });
const switchOn = () => setAppSetting(ITEMS_CANONICAL_SETTING, "1");

let opNumber = 0;
async function replay(op: Record<string, unknown>, files: Record<string, File> = {}) {
  const id = `op-${++opNumber}`;
  const body = new FormData();
  body.append("operations", JSON.stringify([{ id, ...op }]));
  for (const [field, file] of Object.entries(files)) body.append(`file:${id}:${field}`, file);
  const response = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body }));
  const { results } = (await response.json()) as { results: { success: boolean; error?: string }[] };
  return results[0];
}

let userId: string;
beforeEach(async () => {
  userId = (await createTestUser()).id;
  session.user = { id: userId, role: "MEMBER" };
  await setModuleEnabled("INVENTORY", true);
});

const warranty = (extra: object = {}) =>
  createProductCommand(productSchema.parse({ description: "Dishwasher", warrantyEndDate: "2030-01-01", ...extra }), userId);
const inventory = (extra: object = {}) =>
  createInventoryItemCommand(inventoryItemSchema.parse({ label: "Drill", category: "TOOL", ...extra }), userId);
const itemOf = (where: object) => db.prisma.item.findFirstOrThrow({ where, include: { warranty: true, documents: true } });

describe("before the switch-over", () => {
  it("a queued Warranty still makes a Warranty", async () => {
    expect(await replay({ entity: "product", operation: "create", formValues: { description: "Kettle" } })).toEqual({ id: "op-1", success: true });
    expect(await db.prisma.product.count({ where: { description: "Kettle" } })).toBe(1);
  });
});

describe("before the switch-over, with the Inventory module off", () => {
  it("still refuses a queued Inventory item", async () => {
    await setModuleEnabled("INVENTORY", false);
    const result = await replay({ entity: "inventoryItem", operation: "create", formValues: { label: "Drill", category: "TOOL" } });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining("module is disabled") });
    expect(await db.prisma.inventoryItem.count()).toBe(0);
  });
});

describe("once Items are switched on", () => {
  it("a queued new Warranty becomes an Item with a Warranty, its files the Item's Documents", async () => {
    await switchOn();
    const result = await replay(
      { entity: "product", operation: "create", formValues: { description: "Kettle", warrantyEndDate: "2031-05-01", price: "49.5" } },
      { invoiceFile: pdf("invoice.pdf"), photoFile: pdf("photo.pdf") },
    );
    expect(result).toMatchObject({ success: true });
    const item = await itemOf({ description: "Kettle" });
    expect(item.warranty?.endDate?.toISOString()).toBe("2031-05-01T00:00:00.000Z");
    expect(item.price).toBe(49.5);
    expect(item.documents.map((d) => [d.filename, d.kind, d.sourceKind]).sort()).toEqual([
      ["invoice.pdf", "INVOICE", "ITEM"],
      ["photo.pdf", "PHOTO", "ITEM"],
    ]);
    expect(await db.prisma.product.count()).toBe(0);
  });

  it("a queued new Inventory item becomes an Item without a Warranty, with the Inventory module off", async () => {
    await switchOn();
    await setModuleEnabled("INVENTORY", false);
    const result = await replay(
      { entity: "inventoryItem", operation: "create", formValues: { label: "Ladder", category: "TOOL", brand: "Acme", purchasePrice: "120", warrantyRegistered: "on" } },
      { file: pdf("receipt.pdf") },
    );
    expect(result).toMatchObject({ success: true });
    const item = await itemOf({ description: "Ladder" });
    expect([item.manufacturer, item.category, item.price, item.warranty]).toEqual(["Acme", "TOOL", 120, null]);
    expect(item.documents.map((d) => d.filename)).toEqual(["receipt.pdf"]);
    expect(await db.prisma.inventoryItem.count()).toBe(0);
  });

  it("a queued Warranty edit and delete land on the Item made from it", async () => {
    const product = await warranty({ manufacturer: "Bosch" });
    await switchOn();
    const edit = await replay(
      { entity: "product", operation: "update", entityId: product.id, formValues: { description: "Dishwasher 2", manufacturer: "", warrantyEndDate: "2032-01-01" } },
      { invoiceFile: pdf("later.pdf") },
    );
    expect(edit).toMatchObject({ success: true });
    const item = await itemOf({ legacyProductId: product.id });
    expect([item.description, item.manufacturer, item.warranty?.endDate?.getUTCFullYear()]).toEqual(["Dishwasher 2", null, 2032]);
    expect(item.documents.map((d) => d.filename)).toEqual(["later.pdf"]);
    expect((await db.prisma.product.findUniqueOrThrow({ where: { id: product.id } })).description).toBe("Dishwasher");

    expect(await replay({ entity: "product", operation: "delete", entityId: product.id })).toMatchObject({ success: true });
    expect((await itemOf({ id: item.id })).deletedAt).not.toBeNull();
  });

  it("accepts an edit made against the record as it was at the switch-over", async () => {
    const product = await warranty();
    const drill = await inventory();
    await switchOn();
    const current = (row: { updatedAt: Date }) => row.updatedAt.toISOString();
    expect(
      await replay({ entity: "product", operation: "update", entityId: product.id, baseUpdatedAt: current(product), formValues: { description: "Dishwasher 2" } }),
    ).toMatchObject({ success: true });
    expect(
      await replay({ entity: "inventoryItem", operation: "update", entityId: drill.id, baseUpdatedAt: current(drill), formValues: { label: "Drill 2", category: "TOOL" } }),
    ).toMatchObject({ success: true });
    expect((await itemOf({ legacyProductId: product.id })).description).toBe("Dishwasher 2");
  });

  it("refuses an edit of an Item in Trash, and a Warranty change that names an Item by its own id", async () => {
    const product = await warranty();
    await switchOn();
    const item = await itemOf({ legacyProductId: product.id });
    const byOwnId = await replay({ entity: "product", operation: "update", entityId: item.id, formValues: { description: "X" } });
    expect(byOwnId).toMatchObject({ success: false, error: "Item not found" });
    await db.prisma.item.update({ where: { id: item.id }, data: { deletedAt: new Date() } });
    const trashed = await replay({ entity: "product", operation: "update", entityId: product.id, formValues: { description: "X" } });
    expect(trashed.success).toBe(false);
    expect((await itemOf({ id: item.id })).description).toBe("Dishwasher");
  });

  it("a stale Warranty edit is reported as stale and changes nothing", async () => {
    const product = await warranty();
    await switchOn();
    const result = await replay({
      entity: "product", operation: "update", entityId: product.id,
      baseUpdatedAt: new Date(product.updatedAt.getTime() - 60_000).toISOString(),
      formValues: { description: "Changed" },
    });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining("changed elsewhere") });
    expect((await itemOf({ legacyProductId: product.id })).description).toBe("Dishwasher");
  });

  it("a queued Inventory edit and delete land on its Item, under the Item's field names", async () => {
    const drill = await inventory({ brand: "Makita", location: "Shed" });
    await switchOn();
    const edit = await replay({
      entity: "inventoryItem", operation: "update", entityId: drill.id,
      formValues: { label: "Cordless drill", category: "TOOL", brand: "DeWalt", location: "", purchasePrice: "89" },
    });
    expect(edit).toMatchObject({ success: true });
    const item = await itemOf({ legacyInventories: { some: { inventoryItemId: drill.id } } });
    expect([item.description, item.manufacturer, item.location, item.price, item.warranty]).toEqual(["Cordless drill", "DeWalt", null, 89, null]);

    expect(await replay({ entity: "inventoryItem", operation: "delete", entityId: drill.id })).toMatchObject({ success: true });
    expect((await itemOf({ id: item.id })).deletedAt).not.toBeNull();
  });

  it("refuses a change to one of the records behind an Item made from a Warranty and an Inventory item", async () => {
    const product = await warranty();
    const drill = await inventory({ label: "Bosch dishwasher", brand: "Bosch", warrantyProductId: product.id });
    await switchOn();
    const before = await itemOf({ legacyProductId: product.id });
    const moved = { success: false, error: "This record has moved to your items. Open it from there." };
    // The offline forms send every field as their own record held it: applied, either would overwrite the other's side.
    expect(await replay({ entity: "inventoryItem", operation: "update", entityId: drill.id, formValues: { label: "Renamed", category: "TOOL" } })).toMatchObject(moved);
    expect(
      await replay({ entity: "product", operation: "update", entityId: product.id, formValues: { description: "Dishwasher", manufacturer: "", warrantyEndDate: "2033-01-01" } }),
    ).toMatchObject(moved);
    // Deleting one of them didn't delete the other.
    expect(await replay({ entity: "inventoryItem", operation: "delete", entityId: drill.id })).toMatchObject(moved);
    expect(await replay({ entity: "product", operation: "delete", entityId: product.id })).toMatchObject(moved);
    const after = await itemOf({ legacyProductId: product.id });
    expect([after.description, after.manufacturer, after.deletedAt, after.warranty?.endDate]).toEqual([
      before.description, before.manufacturer, null, before.warranty?.endDate,
    ]);
  });

  it("refuses an Inventory item that links itself to a Warranty, new or edited, and a record no Item was made from", async () => {
    const product = await warranty();
    const drill = await inventory();
    await switchOn();
    const moved = { success: false, error: "This record has moved to your items. Open it from there." };
    const linked = { label: "Bosch dishwasher", category: "APPLIANCE", warrantyProductId: product.id };
    expect(await replay({ entity: "inventoryItem", operation: "create", formValues: linked })).toMatchObject(moved);
    expect(await replay({ entity: "inventoryItem", operation: "update", entityId: drill.id, formValues: linked })).toMatchObject(moved);
    expect(await db.prisma.item.count()).toBe(2);
    expect((await itemOf({ legacyInventories: { some: { inventoryItemId: drill.id } } })).description).toBe("Drill");

    const missing = await replay({ entity: "product", operation: "update", entityId: "nope", formValues: { description: "X" } });
    expect(missing).toMatchObject({ success: false, error: "Item not found" });
    expect(await replay({ entity: "product", operation: "delete", entityId: "nope" })).toMatchObject({ success: false, error: "Item not found" });
  });

  it("a queued delete of a Warranty's Document puts the Item's Document in Trash; one with no Item's Document is refused", async () => {
    const product = await warranty();
    const legacy = await addDocumentCommand("PRODUCT", product.id, { file: pdf("invoice.pdf") });
    const orphan = await addDocumentCommand("PRODUCT", product.id, { file: pdf("orphan.pdf") });
    const elsewhere = await warranty({ description: "Fridge" });
    await switchOn();
    await db.prisma.itemDocument.deleteMany({ where: { sourceDocumentId: orphan.id } });

    const op = { entity: "document", operation: "delete", kind: "PRODUCT", parentId: product.id };
    expect(await replay({ ...op, entityId: legacy.id })).toMatchObject({ success: true });
    const staged = await db.prisma.itemDocument.findFirstOrThrow({ where: { sourceDocumentId: legacy.id } });
    expect(staged.deletedAt).not.toBeNull();
    // Replayed: already in Trash, nothing more to do.
    expect(await replay({ ...op, entityId: legacy.id })).toMatchObject({ success: true });

    expect(await replay({ ...op, entityId: orphan.id })).toMatchObject({ success: false });

    // A delete queued for another kind of record never reaches an Item's Document.
    const kept = await db.prisma.itemDocument.findFirstOrThrow({ where: { sourceDocumentId: legacy.id } });
    await db.prisma.itemDocument.update({ where: { id: kept.id }, data: { deletedAt: null } });
    await replay({ ...op, kind: "CONTRACT", entityId: legacy.id });
    // Nor one that names another record as the Document's owner.
    await replay({ ...op, parentId: elsewhere.id, entityId: legacy.id });
    await replay({ ...op, kind: "INVENTORY_ITEM", entityId: legacy.id });
    expect((await db.prisma.itemDocument.findUniqueOrThrow({ where: { id: kept.id } })).deletedAt).toBeNull();
  });

  it("refuses a read-only member and a signed-out request", async () => {
    await switchOn();
    session.user = { id: userId, role: "READONLY" };
    const readOnly = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body: new FormData() }));
    expect(readOnly.status).toBe(403);
    session.user = null;
    const signedOut = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body: new FormData() }));
    expect(signedOut.status).toBe(401);
    expect(await db.prisma.item.count()).toBe(0);
  });
});

describe("the Item form saved offline", () => {
  const form = { description: "Kettle", category: "APPLIANCE", location: "Kitchen", currency: "AUD" };
  const withWarranty = { ...form, warrantySection: "1", hasWarranty: "on", warrantyEndDate: "2031-05-01" };

  it("is refused before the switch-over, and nothing is saved", async () => {
    const result = await replay({ entity: "item", operation: "create", formValues: withWarranty });
    expect(result.success).toBe(false);
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("adds the Item with its Warranty and files, with the Inventory module off", async () => {
    await switchOn();
    await setModuleEnabled("INVENTORY", false);
    const result = await replay({ entity: "item", operation: "create", formValues: withWarranty }, { invoiceFile: pdf("invoice.pdf"), photoFile: pdf("photo.pdf") });
    expect(result).toMatchObject({ success: true });
    const item = await itemOf({ description: "Kettle" });
    expect([item.category, item.location, item.warranty?.endDate?.toISOString()]).toEqual(["APPLIANCE", "Kitchen", "2031-05-01T00:00:00.000Z"]);
    expect(item.documents.map((d) => [d.filename, d.kind]).sort()).toEqual([["invoice.pdf", "INVOICE"], ["photo.pdf", "PHOTO"]]);
  });

  it("an edit clears what the form sent blank, and removes the Warranty when its box is unticked", async () => {
    await switchOn();
    await replay({ entity: "item", operation: "create", formValues: withWarranty });
    const { id } = await itemOf({ description: "Kettle" });
    const result = await replay({ entity: "item", operation: "update", entityId: id, formValues: { ...form, location: "", warrantySection: "1", warrantyEndDate: "2031-05-01" } });
    expect(result).toMatchObject({ success: true });
    const item = await itemOf({ id });
    expect([item.location, item.warranty]).toEqual([null, null]);
  });

  it("an edit that sent no Warranty section leaves the Warranty as it is", async () => {
    await switchOn();
    await replay({ entity: "item", operation: "create", formValues: withWarranty });
    const { id } = await itemOf({ description: "Kettle" });
    expect(await replay({ entity: "item", operation: "update", entityId: id, formValues: { description: "Kettle 2" } })).toMatchObject({ success: true });
    const item = await itemOf({ id });
    expect([item.description, item.warranty?.endDate?.toISOString()]).toEqual(["Kettle 2", "2031-05-01T00:00:00.000Z"]);
  });

  it("an edit that sent no currency rounds the price to the Item's own currency", async () => {
    await switchOn();
    await replay({ entity: "item", operation: "create", formValues: { ...form, currency: "KWD", price: "1.234" } });
    const { id } = await itemOf({ description: "Kettle" });
    expect(await replay({ entity: "item", operation: "update", entityId: id, formValues: { description: "Kettle", price: "2.345" } })).toMatchObject({ success: true });
    expect(await itemOf({ id })).toMatchObject({ price: 2.345, currency: "KWD" });
  });

  it("keeps the Item and its other file when one file can't be kept anywhere; sent again, nothing is added", async () => {
    await switchOn();
    const op = { id: "bad-file", entity: "item", operation: "create", formValues: form };
    const send = async () => {
      const body = new FormData();
      body.append("operations", JSON.stringify([op]));
      body.append("file:bad-file:invoiceFile", new File(["just some text"], "notes.txt", { type: "text/plain" }));
      body.append("file:bad-file:photoFile", pdf("photo.pdf"));
      const response = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body }));
      return ((await response.json()) as { results: { success: boolean; error?: string }[] }).results[0];
    };
    const first = await send();
    const again = await send();
    expect(again).toEqual(first);
    expect(await db.prisma.item.count()).toBe(1);
    // The second file is still attached, whatever became of the first.
    expect((await itemOf({ description: "Kettle" })).documents.map((d) => d.filename)).toEqual(["photo.pdf"]);
    // Neither the Item nor the Inbox takes a text file, so the change says so.
    expect(first).toMatchObject({ success: false, error: expect.stringContaining("Add the file again") });
  });

  it("refuses an edit of an Item in Trash", async () => {
    await switchOn();
    await replay({ entity: "item", operation: "create", formValues: form });
    const { id } = await itemOf({ description: "Kettle" });
    await replay({ entity: "item", operation: "delete", entityId: id });
    expect((await replay({ entity: "item", operation: "update", entityId: id, formValues: { ...form, description: "Back" } })).success).toBe(false);
    expect((await itemOf({ id })).description).toBe("Kettle");
  });

  it("an edit made from an older copy is refused, and a delete moves the Item to Trash", async () => {
    await switchOn();
    await replay({ entity: "item", operation: "create", formValues: form });
    const { id } = await itemOf({ description: "Kettle" });
    const stale = await replay({ entity: "item", operation: "update", entityId: id, baseUpdatedAt: "2020-01-01T00:00:00.000Z", formValues: { ...form, description: "Old edit" } });
    expect(stale.success).toBe(false);
    expect((await itemOf({ id })).description).toBe("Kettle");

    expect(await replay({ entity: "item", operation: "delete", entityId: id })).toMatchObject({ success: true });
    expect((await itemOf({ id })).deletedAt).not.toBeNull();
    expect(await replay({ entity: "item", operation: "delete", entityId: "missing" })).toMatchObject({ success: false });
  });

  it("is refused for a read-only member and when signed out", async () => {
    await switchOn();
    session.user = { id: userId, role: "READONLY" };
    const body = new FormData();
    body.append("operations", JSON.stringify([{ id: "x", entity: "item", operation: "create", formValues: form }]));
    const readOnly = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body }));
    session.user = null;
    const signedOut = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body: new FormData() }));
    expect([readOnly.status, signedOut.status]).toEqual([403, 401]);
    expect(await db.prisma.item.count()).toBe(0);
  });
});
