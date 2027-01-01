// #380 part C: the server actions behind the Item pages. They write through
// the Item commands, so nothing is written before Items are switched on.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import {
  addItemDocumentAction, confirmItemExtraction, createItem, deleteItem, deleteItemDocumentAction, permanentlyDeleteItem, restoreItem,
  restoreItemDocumentAction, reviewItemExtraction, setItemDocumentImportantAction, updateItem,
} from "@/lib/actions/items";
import { setAppSetting } from "@/lib/appSettings";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { listedDocumentHref } from "@/lib/documents/kinds";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
// Like the real redirect, it ends the action by throwing.
const redirected = vi.hoisted(() => ({ to: vi.fn((path: string) => { throw new Error(`REDIRECT ${path}`); }) }));
vi.mock("next/navigation", () => ({ redirect: redirected.to, notFound: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}
const FRIDGE = {
  description: "Fridge", manufacturer: "Coolco", model: "X1", vendor: "", serialNumber: "S-9", barcode: "", purchaseDate: "2026-01-02",
  warrantyEndDate: "2028-01-02", price: "1299", currency: "AUD", notes: "", reminderDaysBefore: "", category: "APPLIANCE",
  location: "Kitchen", warrantySection: "1", hasWarranty: "on",
};
const pdf = (name: string) => new File(["%PDF-1.4\ninvoice\n"], name, { type: "application/pdf" });
const theItem = () => db.prisma.item.findFirstOrThrow({ include: { warranty: true } });
async function made(fields: Record<string, string> = FRIDGE) {
  await expect(createItem(null, form(fields))).rejects.toThrow("REDIRECT /items/");
  return theItem();
}

let actorId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
  session.user = { id: actorId, role: "MEMBER" };
  redirected.to.mockClear();
});

describe("once Items are switched on", () => {
  beforeEach(() => setAppSetting(ITEMS_CANONICAL_SETTING, "1"));

  it("the form creates an Item with its Warranty and opens its page", async () => {
    const item = await made();
    expect(redirected.to).toHaveBeenCalledWith(`/items/${item.id}`);
    expect(item).toMatchObject({
      description: "Fridge", manufacturer: "Coolco", serialNumber: "S-9", price: 1299, category: "APPLIANCE", location: "Kitchen",
      createdById: actorId, vendor: null,
    });
    expect(item.warranty?.endDate?.toISOString()).toBe("2028-01-02T00:00:00.000Z");
  });

  it("an unticked Warranty box makes an Item without one, and the text 'false' is not a tick", async () => {
    expect((await made({ ...FRIDGE, warrantyEndDate: "", hasWarranty: "false" })).warranty).toBeNull();
  });

  it("a ticked Warranty box counts even when the form's hidden section field is missing", async () => {
    const noMarker = Object.fromEntries(Object.entries(FRIDGE).filter(([name]) => name !== "warrantySection"));
    const item = await made({ ...noMarker, warrantyRegistered: "on" });
    expect(item.warranty).toMatchObject({ registered: true });
    expect(item.warranty?.endDate?.toISOString()).toBe("2028-01-02T00:00:00.000Z");
  });

  it("an invalid form is returned with what was typed and writes nothing", async () => {
    const state = await createItem(null, form({ ...FRIDGE, description: "", warrantyEndDate: "2025-01-01" }));
    expect(state?.error).toBeTruthy();
    expect(state?.values).toMatchObject({ manufacturer: "Coolco", warrantyEndDate: "2025-01-01" });
    expect(await db.prisma.item.count()).toBe(0);

    const order = await createItem(null, form({ ...FRIDGE, warrantyEndDate: "2025-01-01" }));
    expect(order).toMatchObject({ error: "Warranty end date can't be before the purchase date.", field: "warrantyEndDate" });
  });

  it("an edit form clears a blanked field, and unticking the box removes the Warranty", async () => {
    const item = await made();
    await expect(updateItem(item.id, null, form({ ...FRIDGE, model: "", location: "Garage" }))).rejects.toThrow(`REDIRECT /items/${item.id}`);
    expect(await theItem()).toMatchObject({ model: null, location: "Garage", updatedById: actorId });

    // Unticked with its fields still filled in: the Warranty goes, with no complaint about the fields.
    const unticked = form({ ...FRIDGE, reminderDaysBefore: "30, 7", warrantyRegistered: "on" });
    unticked.delete("hasWarranty");
    await expect(updateItem(item.id, null, unticked)).rejects.toThrow("REDIRECT");
    expect((await theItem()).warranty).toBeNull();
  });

  it("a form with no Warranty section leaves the Warranty as it is", async () => {
    const item = await made({ ...FRIDGE, warrantyRegistered: "on", currency: "USD" });
    await expect(updateItem(item.id, null, form({ description: "Fridge freezer" }))).rejects.toThrow("REDIRECT");
    const after = await theItem();
    expect(after).toMatchObject({ description: "Fridge freezer", model: "X1", currency: "USD", price: 1299 });
    expect(after.warranty).toMatchObject({ registered: true });
    expect(after.warranty?.endDate?.toISOString()).toBe("2028-01-02T00:00:00.000Z");
  });

  it("a link to a Property in Trash is refused with what was typed", async () => {
    await setModuleEnabled("HOME", true);
    const property = await db.prisma.property.create({ data: { label: "Beach house", createdById: actorId, deletedAt: new Date() } });
    const state = await createItem(null, form({ ...FRIDGE, propertyId: property.id }));
    expect(state?.error).toBeTruthy();
    expect(state?.values).toMatchObject({ description: "Fridge" });
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("an edit to an Item in Trash, or one that doesn't exist, is refused with what was typed", async () => {
    const item = await made();
    await expect(deleteItem(item.id)).rejects.toThrow("REDIRECT /items");
    expect(await updateItem(item.id, null, form({ ...FRIDGE, description: "Changed" }))).toMatchObject({
      error: "Item not found.", values: { description: "Changed" },
    });
    expect(await updateItem("nope", null, form(FRIDGE))).toMatchObject({ error: "Item not found." });
    expect((await theItem()).description).toBe("Fridge");
  });

  // Review finding on #1049: the price was rounded to the default currency's two decimals first.
  it("an edit that sends no currency rounds the price to the Item's own currency", async () => {
    const item = await made({ ...FRIDGE, currency: "KWD", price: "1.234" });
    expect(item.price).toBe(1.234);
    await expect(updateItem(item.id, null, form({ description: "Fridge", price: "2.345" }))).rejects.toThrow("REDIRECT");
    expect(await theItem()).toMatchObject({ price: 2.345, currency: "KWD" });
    // With a currency sent, the price is rounded to that one.
    await expect(updateItem(item.id, null, form({ description: "Fridge", price: "2.345", currency: "AUD" }))).rejects.toThrow("REDIRECT");
    expect(await theItem()).toMatchObject({ price: 2.35, currency: "AUD" });
  });

  it("Trash: delete, restore and delete for good, each refused when it doesn't apply", async () => {
    const item = await made();
    expect(await permanentlyDeleteItem(item.id)).toEqual({ error: "That item has been restored, so it wasn't deleted." });
    await expect(deleteItem(item.id)).rejects.toThrow("REDIRECT /items");
    expect((await theItem()).deletedAt).not.toBeNull();
    expect(await restoreItem(item.id)).toEqual({ success: "Restored." });
    expect((await theItem()).deletedAt).toBeNull();
    await expect(deleteItem(item.id)).rejects.toThrow("REDIRECT /items");
    expect(await permanentlyDeleteItem(item.id)).toEqual({ success: "Deleted permanently." });
    expect(await db.prisma.item.count()).toBe(0);
    expect(await restoreItem(item.id)).toEqual({ error: "Item not found." });
    expect(await deleteItem("nope")).toEqual({ error: "Item not found." });
  });

  it("a scanned Item waits for review until its details are confirmed or corrected", async () => {
    const item = await made({ ...FRIDGE, extractionUsed: "1", confirmExtraction: "0" });
    expect(item.extractionPending).toBe(true);
    expect(await confirmItemExtraction(item.id)).toEqual({ success: "Details confirmed." });
    expect(await theItem()).toMatchObject({ extractionPending: false, description: "Fridge" });

    const second = await db.prisma.item.create({ data: { description: "Ovn", createdById: actorId, extractionPending: true } });
    await db.prisma.extractionReviewField.create({
      data: { ownerType: "ITEM", ownerId: second.id, itemId: second.id, fieldName: "description", value: "Ovn", source: "rules" },
    });
    expect(await reviewItemExtraction(second.id, null, form({ "reviewField:description": "Oven" }))).toEqual({ success: "Details confirmed." });
    expect(await db.prisma.item.findUniqueOrThrow({ where: { id: second.id } })).toMatchObject({ description: "Oven", extractionPending: false });
    expect(await reviewItemExtraction("nope", null, form({}))).toEqual({ error: "Item not found." });
  });

  it("the form's invoice and photo are filed on the new Item", async () => {
    const data = form(FRIDGE);
    data.set("invoiceFile", pdf("invoice.pdf"));
    data.set("photoFile", new File([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])], "fridge.jpg", { type: "image/jpeg" }));
    await expect(createItem(null, data)).rejects.toThrow("REDIRECT /items/");
    const item = await theItem();
    expect(redirected.to).toHaveBeenCalledWith(`/items/${item.id}`);
    const documents = await db.prisma.itemDocument.findMany({ where: { itemId: item.id }, orderBy: { filename: "asc" } });
    expect(documents).toMatchObject([
      { filename: "fridge.jpg", kind: "PHOTO", category: "PHOTO", extractionStatus: "COMPLETED" },
      { filename: "invoice.pdf", kind: "INVOICE", category: "INVOICE", extractionStatus: "PENDING" },
    ]);
  });

  it("a file that isn't what it claims stops the form before anything is saved", async () => {
    const data = form(FRIDGE);
    data.set("invoiceFile", new File(["<script>"], "invoice.pdf", { type: "application/pdf" }));
    const result = await createItem(null, data);
    expect(result?.error).toBeTruthy();
    expect(result?.values).toMatchObject({ description: "Fridge" });
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("a file refused while it's being filed goes to the Inbox, and the Item page is told", async () => {
    const { itemDocumentStore } = await import("@/lib/storage");
    const { UploadRejectedError } = await import("@/lib/uploadValidation");
    const save = vi.spyOn(itemDocumentStore(), "save").mockRejectedValue(new UploadRejectedError("That file can't be stored."));
    const data = form(FRIDGE);
    data.set("invoiceFile", pdf("invoice.pdf"));
    await expect(createItem(null, data)).rejects.toThrow("REDIRECT /items/");
    const item = await theItem();
    expect(redirected.to).toHaveBeenCalledWith(`/items/${item.id}?docFallback=inbox`);
    expect(await db.prisma.itemDocument.count()).toBe(0);
    expect(await db.prisma.inboxDocument.findMany()).toMatchObject([{ filename: "invoice.pdf" }]);

    // The Inbox can't take it either: the page says the file wasn't kept.
    const inbox = await import("@/lib/commands/inboxDocuments");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const noInbox = vi.spyOn(inbox, "addInboxDocumentCommand").mockRejectedValue(new Error("disk full"));
    const second = form({ ...FRIDGE, description: "Freezer" });
    second.set("invoiceFile", pdf("invoice.pdf"));
    await expect(createItem(null, second)).rejects.toThrow("REDIRECT /items/");
    expect(redirected.to).toHaveBeenLastCalledWith(expect.stringMatching(/\?docFallback=failed$/));
    expect(await db.prisma.item.count()).toBe(2);

    // A lost invoice outranks a photo that reached the Inbox, and an
    // unexpected error doesn't fail a form whose Item is already saved.
    noInbox.mockReset();
    noInbox.mockRejectedValueOnce(new Error("disk full"));
    save.mockRejectedValue(new Error("EIO"));
    const third = form({ ...FRIDGE, description: "Oven" });
    third.set("invoiceFile", pdf("invoice.pdf"));
    third.set("photoFile", pdf("photo.pdf"));
    await expect(createItem(null, third)).rejects.toThrow("REDIRECT /items/");
    expect(redirected.to).toHaveBeenLastCalledWith(expect.stringMatching(/\?docFallback=failed$/));
    expect(await db.prisma.item.count()).toBe(3);
    noInbox.mockRestore();
    errors.mockRestore();
    save.mockRestore();
  });

  it("a Document is uploaded to the Item itself, typed from the form", async () => {
    const item = await made();
    const upload = new FormData();
    upload.set("file", pdf("receipt.pdf"));
    upload.set("documentCategory", "RECEIPT");
    expect(await addItemDocumentAction(item.id, null, upload)).toEqual({ success: "Document uploaded." });
    expect(await db.prisma.itemDocument.findMany()).toMatchObject([
      { itemId: item.id, filename: "receipt.pdf", category: "RECEIPT", kind: "INVOICE", sourceKind: "ITEM" },
    ]);

    expect(await addItemDocumentAction(item.id, null, new FormData())).toEqual({ error: "Choose a file to upload." });
    const bad = new FormData();
    bad.set("file", new File(["<script>"], "x.pdf", { type: "application/pdf" }));
    expect((await addItemDocumentAction(item.id, null, bad))?.error).toBeTruthy();
    expect(await addItemDocumentAction("nope", null, upload)).toEqual({ error: "Item not found." });
    session.user = { id: actorId, role: "READONLY" };
    expect(await addItemDocumentAction(item.id, null, upload)).toEqual({ error: "Your account has read-only access." });
    session.user = null;
    expect(await addItemDocumentAction(item.id, null, upload)).toEqual({ error: "Unauthorized" });
    expect(await db.prisma.itemDocument.count()).toBe(1);
  });

  async function filed(itemId: string) {
    const upload = new FormData();
    upload.set("file", pdf("manual.pdf"));
    expect(await addItemDocumentAction(itemId, null, upload)).toEqual({ success: "Document uploaded." });
    return db.prisma.itemDocument.findFirstOrThrow({ where: { itemId } });
  }
  const stored = (id: string) => db.prisma.itemDocument.findUniqueOrThrow({ where: { id } });

  it("a Document's row stars it, moves it to Trash and brings it back", async () => {
    const item = await made();
    const doc = await filed(item.id);

    expect(await setItemDocumentImportantAction(doc.id, item.id, true)).toEqual({ success: "Marked as important." });
    expect((await stored(doc.id)).isImportant).toBe(true);
    expect(await setItemDocumentImportantAction(doc.id, item.id, false)).toEqual({ success: "Unmarked as important." });
    expect((await stored(doc.id)).isImportant).toBe(false);

    expect(await deleteItemDocumentAction(doc.id, item.id)).toEqual({ success: "Document deleted." });
    expect((await stored(doc.id)).deletedAt).not.toBeNull();
    // In Trash it can't be starred; Undo brings it back.
    expect(await setItemDocumentImportantAction(doc.id, item.id, true)).toEqual({ error: "Document not found." });
    expect(await restoreItemDocumentAction(doc.id)).toEqual({ success: "Restored." });
    expect(await stored(doc.id)).toMatchObject({ deletedAt: null, isImportant: false });
  });

  it("a Document of another Item, an unknown id and a malformed id are not found, and nothing changes", async () => {
    const item = await made();
    const doc = await filed(item.id);
    const other = await db.prisma.item.create({ data: { description: "Kettle", createdById: actorId } });
    const notFound = { error: "Document not found." };

    expect(await deleteItemDocumentAction(doc.id, other.id)).toEqual(notFound);
    expect(await setItemDocumentImportantAction(doc.id, other.id, true)).toEqual(notFound);
    for (const id of ["nope", "../etc"]) {
      expect(await deleteItemDocumentAction(id, item.id)).toEqual(notFound);
      expect(await restoreItemDocumentAction(id)).toEqual(notFound);
      expect(await setItemDocumentImportantAction(id, item.id, true)).toEqual(notFound);
    }
    expect(await stored(doc.id)).toMatchObject({ deletedAt: null, isImportant: false });
  });

  it("a Document can't be restored while its Item is in Trash", async () => {
    const item = await made();
    const doc = await filed(item.id);
    await deleteItemDocumentAction(doc.id, item.id);
    await db.prisma.item.update({ where: { id: item.id }, data: { deletedAt: new Date() } });
    expect(await restoreItemDocumentAction(doc.id)).toMatchObject({ error: expect.stringContaining("Restore") });
    expect((await stored(doc.id)).deletedAt).not.toBeNull();
  });

  it("an Item's Document is served from the Item file route, any other from the Document route", () => {
    expect(listedDocumentHref("ITEM", "d1")).toBe("/api/items/documents/d1");
    expect(listedDocumentHref("PRODUCT", "d1")).toBe("/api/documents/d1");
  });

  it("a read-only member and a signed-out visitor can't write", async () => {
    const item = await made();
    for (const user of [{ id: actorId, role: "READONLY" }, null]) {
      session.user = user;
      const refused = [
        () => createItem(null, form(FRIDGE)),
        () => updateItem(item.id, null, form({ ...FRIDGE, description: "Changed" })),
        () => confirmItemExtraction(item.id),
        () => reviewItemExtraction(item.id, null, form({})),
        () => deleteItem(item.id),
        () => restoreItem(item.id),
        () => permanentlyDeleteItem(item.id),
        () => deleteItemDocumentAction("any", item.id),
        () => restoreItemDocumentAction("any"),
        () => setItemDocumentImportantAction("any", item.id, true),
      ];
      for (const write of refused) await expect(write()).rejects.toThrow(user ? "read-only" : "Not signed in");
    }
    expect(await db.prisma.item.count()).toBe(1);
    expect(await theItem()).toMatchObject({ description: "Fridge", deletedAt: null });
  });
});

describe("before the switch-over", () => {
  it("every action is refused and nothing is written", async () => {
    const notYet = { error: "Items aren't switched on yet." };
    expect(await createItem(null, form(FRIDGE))).toMatchObject(notYet);
    expect(await db.prisma.item.count()).toBe(0);

    const staged = await db.prisma.item.create({ data: { description: "Staged", createdById: actorId, deletedAt: new Date() } });
    expect(await updateItem(staged.id, null, form(FRIDGE))).toMatchObject(notYet);
    expect(await confirmItemExtraction(staged.id)).toEqual(notYet);
    expect(await deleteItem(staged.id)).toEqual(notYet);
    expect(await restoreItem(staged.id)).toEqual(notYet);
    expect(await permanentlyDeleteItem(staged.id)).toEqual(notYet);
    const id = crypto.randomUUID();
    const row = { id, itemId: staged.id, sourceKind: "ITEM", sourceDocumentId: id, filename: "a.pdf", storedName: id, mimeType: "application/pdf", size: 1 };
    await db.prisma.itemDocument.create({ data: row });
    expect(await deleteItemDocumentAction(id, staged.id)).toEqual(notYet);
    expect(await restoreItemDocumentAction(id)).toEqual(notYet);
    expect(await setItemDocumentImportantAction(id, staged.id, true)).toEqual(notYet);
    expect(await db.prisma.itemDocument.findUniqueOrThrow({ where: { id } })).toMatchObject({ deletedAt: null, isImportant: false });
    expect(await db.prisma.item.findUniqueOrThrow({ where: { id: staged.id } })).toMatchObject({ description: "Staged" });
    expect(redirected.to).not.toHaveBeenCalled();
  });
});
