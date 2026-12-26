// #380 part B: record commands for Items, refused until Items are the
// household's records.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import {
  createItemCommand,
  deleteItemCommand,
  permanentlyDeleteItemCommand,
  purgeItem,
  restoreItemCommand,
  updateItemCommand,
} from "@/lib/commands/items";
import { PurgeFilesPendingError, RecordNotFoundError, RecordNotInTrashError, RecordValidationError, StaleEditError } from "@/lib/commands/shared";
import { ITEMS_CANONICAL_SETTING, ItemsNotCanonicalError, itemsAreCanonical } from "@/lib/items/canonical";
import { setAppSetting } from "@/lib/appSettings";
import { recordNotificationOutcome } from "@/lib/notifications/logs";
import * as storage from "@/lib/storage";
import { itemPatchSchema, itemSchema } from "@/lib/validation/item";
import { parseNamedPatch } from "@/lib/validation/namedPatch";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb();
const END = new Date("2027-06-30T00:00:00.000Z");
const fridge = (extra: Record<string, unknown> = {}) => itemSchema.parse({ description: "Fridge", ...extra });
const load = (id: string) => db.prisma.item.findUniqueOrThrow({ where: { id }, include: { warranty: true } });

let actorId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
  await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
});

describe("before the switch-over", () => {
  it("Items aren't canonical by default, and every Item command is refused", async () => {
    await db.prisma.appSetting.deleteMany({ where: { key: ITEMS_CANONICAL_SETTING } });
    expect(await itemsAreCanonical()).toBe(false);
    // A staged Item, as the mirror would leave it.
    const staged = await db.prisma.item.create({ data: { description: "Staged", createdById: actorId, deletedAt: new Date() } });

    await expect(createItemCommand(fridge(), actorId)).rejects.toThrow(ItemsNotCanonicalError);
    await expect(updateItemCommand(staged.id, { notes: "x" }, actorId)).rejects.toThrow(ItemsNotCanonicalError);
    await expect(deleteItemCommand(staged.id)).rejects.toThrow(ItemsNotCanonicalError);
    await expect(restoreItemCommand(staged.id)).rejects.toThrow(ItemsNotCanonicalError);
    await expect(permanentlyDeleteItemCommand(staged.id)).rejects.toThrow(ItemsNotCanonicalError);
    await expect(purgeItem(staged.id)).rejects.toThrow(ItemsNotCanonicalError);

    expect(await db.prisma.item.findMany()).toMatchObject([{ id: staged.id, description: "Staged", notes: null }]);
  });
});

describe("createItemCommand", () => {
  it("creates an Item with no Warranty", async () => {
    const created = await createItemCommand(fridge({ category: "APPLIANCE", location: "Kitchen", price: "1299.999" }), actorId);
    expect(await load(created.id)).toMatchObject({
      description: "Fridge", category: "APPLIANCE", location: "Kitchen", price: 1300, createdById: actorId, warranty: null,
    });
  });

  it("creates an Item with its Warranty, which may have no end date yet", async () => {
    const dated = await createItemCommand(fridge({ hasWarranty: "true", warrantyEndDate: "2027-06-30", reminderDaysBefore: "30,7", warrantyRegistered: "true" }), actorId);
    expect((await load(dated.id)).warranty).toMatchObject({ endDate: END, reminderDaysBefore: "30,7", registered: true, extended: false });
    const undated = await createItemCommand(fridge({ hasWarranty: "true" }), actorId);
    expect((await load(undated.id)).warranty).toMatchObject({ endDate: null, reminderDaysBefore: null });
  });

  it("refuses Warranty details on an Item with no Warranty, and a Warranty ending before the purchase", async () => {
    await expect(createItemCommand(fridge({ warrantyEndDate: "2027-06-30" }), actorId)).rejects.toThrow("Add a warranty to set its details.");
    expect(() => fridge({ hasWarranty: "true", purchaseDate: "2027-07-01", warrantyEndDate: "2027-06-30" })).toThrow("Warranty end date can't be before the purchase date.");
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("refuses a Property link that is in Trash, missing, or whose module is off", async () => {
    await setModuleEnabled("HOME", true);
    const property = await db.prisma.property.create({ data: { label: "Home", createdById: actorId, deletedAt: new Date() } });
    await expect(createItemCommand(fridge({ propertyId: property.id }), actorId)).rejects.toThrow("That property doesn't exist or has been deleted.");
    await expect(createItemCommand(fridge({ propertyId: "nope" }), actorId)).rejects.toThrow(RecordValidationError);
    await setModuleEnabled("HOME", false);
    await expect(createItemCommand(fridge({ propertyId: property.id }), actorId)).rejects.toThrow("The Properties module is off");
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("rolls the Item back when the caller's own write fails", async () => {
    await expect(createItemCommand(fridge({ hasWarranty: "true" }), actorId, async () => { throw new Error("no"); })).rejects.toThrow("no");
    expect(await db.prisma.item.count()).toBe(0);
    expect(await db.prisma.warranty.count()).toBe(0);
  });
});

describe("updateItemCommand", () => {
  it("writes only the fields given, clears a null, and records the editor", async () => {
    const editor = await createTestUser();
    const { id } = await createItemCommand(fridge({ model: "X1", notes: "Old", hasWarranty: "true", warrantyEndDate: "2027-06-30" }), actorId);
    await updateItemCommand(id, { notes: null, serialNumber: "S-9" }, editor.id);
    expect(await load(id)).toMatchObject({
      description: "Fridge", model: "X1", notes: null, serialNumber: "S-9", updatedById: editor.id, warranty: { endDate: END },
    });
  });

  it("adds, changes and removes the Warranty", async () => {
    const { id } = await createItemCommand(fridge({ purchaseDate: "2025-01-01" }), actorId);
    await expect(updateItemCommand(id, { warrantyEndDate: END }, actorId)).rejects.toThrow("Add a warranty to set its details.");

    await updateItemCommand(id, { hasWarranty: true, warrantyEndDate: END, warrantyExtended: true }, actorId);
    expect((await load(id)).warranty).toMatchObject({ endDate: END, extended: true, registered: false });

    await updateItemCommand(id, { reminderDaysBefore: "14", warrantyEndDate: null }, actorId);
    expect((await load(id)).warranty).toMatchObject({ endDate: null, reminderDaysBefore: "14", extended: true });

    // A Snooze lives on the Warranty, so it goes with it.
    await db.prisma.warranty.update({ where: { itemId: id }, data: { snoozedUntil: END, snoozedFor: "warranty:" } });
    await updateItemCommand(id, { hasWarranty: false }, actorId);
    expect((await load(id)).warranty).toBeNull();
    await updateItemCommand(id, { hasWarranty: true }, actorId);
    expect((await load(id)).warranty).toMatchObject({ snoozedUntil: null, endDate: null });
  });

  it("refuses a Warranty that would end before the purchase, whichever date moved", async () => {
    const { id } = await createItemCommand(fridge({ purchaseDate: "2025-01-01", hasWarranty: "true", warrantyEndDate: "2027-06-30" }), actorId);
    const message = "Warranty end date can't be before the purchase date.";
    await expect(updateItemCommand(id, { purchaseDate: new Date("2028-01-01") }, actorId)).rejects.toThrow(message);
    await expect(updateItemCommand(id, { warrantyEndDate: new Date("2024-01-01") }, actorId)).rejects.toThrow(message);
    expect(() => itemPatchSchema.parse({ purchaseDate: "2028-01-01", warrantyEndDate: "2027-01-01" })).toThrow(message);
    // Removing the Warranty lifts the constraint.
    await updateItemCommand(id, { hasWarranty: false, purchaseDate: new Date("2028-01-01") }, actorId);
    expect((await load(id)).purchaseDate).toEqual(new Date("2028-01-01"));
  });

  it("a patch that names neither the Warranty nor the currency keeps both, Snooze included", async () => {
    const { id } = await createItemCommand(fridge({ currency: "USD", hasWarranty: "true", warrantyEndDate: "2027-06-30", warrantyRegistered: "true" }), actorId);
    await db.prisma.warranty.update({ where: { itemId: id }, data: { snoozedUntil: END, snoozedFor: "warranty:2027-06-30" } });

    // Bare parse: the switches have no default in a patch.
    expect(itemPatchSchema.parse({ notes: "x" })).not.toHaveProperty("hasWarranty");
    expect(itemPatchSchema.parse({ notes: "x" })).not.toHaveProperty("warrantyRegistered");
    const patch = parseNamedPatch(itemPatchSchema, { notes: "x" });
    if (!patch.success) throw new Error(patch.error);
    expect(patch.data).toEqual({ notes: "x" });
    expect(await updateItemCommand(id, patch.data, actorId)).toEqual({ id });
    expect(await load(id)).toMatchObject({
      notes: "x", currency: "USD", warranty: { endDate: END, registered: true, snoozedUntil: END, snoozedFor: "warranty:2027-06-30" },
    });
  });

  it("an Item whose stored dates are out of order can still be edited, but not have a date moved into the wrong order", async () => {
    // As the merge can leave it: the purchase date and the end date come from two records.
    const item = await db.prisma.item.create({
      data: { description: "Merged", createdById: actorId, purchaseDate: new Date("2028-01-01"), warranty: { create: { endDate: new Date("2027-01-01") } } },
    });
    await updateItemCommand(item.id, { notes: "x" }, actorId);
    expect((await load(item.id)).notes).toBe("x");
    await expect(updateItemCommand(item.id, { warrantyEndDate: new Date("2027-06-01") }, actorId)).rejects.toThrow("Warranty end date can't be before the purchase date.");
  });

  it("refuses a stale edit, an Item in Trash, a missing Item, and a new link to a trashed Property", async () => {
    const { id } = await createItemCommand(fridge(), actorId);
    await expect(updateItemCommand(id, { notes: "late" }, actorId, { baseUpdatedAt: new Date("2020-01-01") })).rejects.toThrow(StaleEditError);
    await expect(updateItemCommand("nope", { notes: "x" }, actorId)).rejects.toThrow(RecordNotFoundError);

    await setModuleEnabled("HOME", true);
    const property = await db.prisma.property.create({ data: { label: "Home", createdById: actorId, deletedAt: new Date() } });
    await expect(updateItemCommand(id, { propertyId: property.id }, actorId)).rejects.toThrow("That property doesn't exist or has been deleted.");

    await deleteItemCommand(id);
    await expect(updateItemCommand(id, { notes: "x" }, actorId)).rejects.toThrow(RecordNotFoundError);
    expect(await load(id)).toMatchObject({ notes: null, propertyId: null });
  });
});

describe("Trash", () => {
  it("delete keeps the first Trash date, and restore brings the Item back with its Warranty", async () => {
    const { id } = await createItemCommand(fridge({ hasWarranty: "true", warrantyEndDate: "2027-06-30" }), actorId);
    await deleteItemCommand(id);
    expect((await load(id)).deletedAt).not.toBeNull();
    const first = new Date("2026-01-05T00:00:00.000Z");
    await db.prisma.item.update({ where: { id }, data: { deletedAt: first } });
    await deleteItemCommand(id);
    expect((await load(id)).deletedAt).toEqual(first);

    await restoreItemCommand(id);
    expect(await load(id)).toMatchObject({ deletedAt: null, warranty: { endDate: END } });
    await expect(deleteItemCommand("nope")).rejects.toThrow(RecordNotFoundError);
    await expect(restoreItemCommand("nope")).rejects.toThrow(RecordNotFoundError);
  });

  it("a permanent delete removes the Item, its Warranty, Document rows, files, scan-review rows and Reminder log", async () => {
    const { id } = await createItemCommand(fridge({ hasWarranty: "true", warrantyEndDate: "2027-06-30" }), actorId);
    const other = await createItemCommand(fridge({ description: "Oven" }), actorId);
    const dir = path.join(db.uploadsDir, "items", id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "receipt.pdf"), "bytes");
    await db.prisma.itemDocument.create({ data: { itemId: id, sourceKind: "ITEM", sourceDocumentId: "d1", filename: "receipt.pdf", storedName: "receipt.pdf", mimeType: "application/pdf", size: 5 } });
    await db.prisma.extractionReviewField.create({ data: { ownerType: "ITEM", ownerId: id, itemId: id, fieldName: "warrantyEndDate", source: "ai" } });
    const sent = { field: "warrantyEndDate", dueDate: END, channel: "EMAIL", thresholdDays: 30, status: "SENT" } as const;
    await recordNotificationOutcome({ ownerType: "ITEM", ownerId: id, ...sent });
    await recordNotificationOutcome({ ownerType: "ITEM", ownerId: other.id, ...sent });

    await expect(permanentlyDeleteItemCommand(id)).rejects.toThrow(RecordNotInTrashError);
    expect(existsSync(dir)).toBe(true);

    await deleteItemCommand(id);
    await permanentlyDeleteItemCommand(id);
    expect(await db.prisma.item.findMany({ select: { id: true } })).toEqual([{ id: other.id }]);
    expect(await db.prisma.warranty.count()).toBe(0);
    expect(await db.prisma.itemDocument.count()).toBe(0);
    expect(await db.prisma.extractionReviewField.count()).toBe(0);
    expect(existsSync(dir)).toBe(false);
    expect(await db.prisma.notificationLog.findMany({ select: { ownerId: true } })).toEqual([{ ownerId: other.id }]);
    await expect(permanentlyDeleteItemCommand(id)).rejects.toThrow(RecordNotFoundError);
  });

  it("a permanent delete whose files can't be removed still clears the Reminder log, and says the cleanup is pending", async () => {
    const { id } = await createItemCommand(fridge(), actorId);
    await recordNotificationOutcome({ ownerType: "ITEM", ownerId: id, field: "warrantyEndDate", dueDate: END, channel: "EMAIL", thresholdDays: 30, status: "SENT" });
    await deleteItemCommand(id);
    const remove = vi.spyOn(storage, "removeItemDocumentFiles").mockRejectedValue(new Error("EACCES"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(purgeItem(id)).rejects.toThrow(PurgeFilesPendingError);
      expect(logged).toHaveBeenCalled();
    } finally {
      remove.mockRestore();
      logged.mockRestore();
    }
    expect(await db.prisma.item.count()).toBe(0);
    expect(await db.prisma.notificationLog.count()).toBe(0);
  });

  it("Trash retention's purge leaves an Item deleted again since its cutoff", async () => {
    const { id } = await createItemCommand(fridge(), actorId);
    await deleteItemCommand(id);
    await expect(purgeItem(id, { deletedBefore: new Date("2020-01-01") })).rejects.toThrow(RecordNotInTrashError);
    expect(await db.prisma.item.count()).toBe(1);
  });
});
