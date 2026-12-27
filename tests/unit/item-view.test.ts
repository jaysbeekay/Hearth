// #380 part C: the Item detail view, everything /items/[id] shows once
// Items are switched on, against a real migrated database with a fixed
// household day.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { setAppSetting } from "@/lib/appSettings";
import { createItemCommand, deleteItemCommand, snoozeItemWarrantyCommand, updateItemCommand } from "@/lib/commands/items";
import type { DueContext } from "@/lib/duePolicy";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { itemSchema } from "@/lib/validation/item";
import { groupDocumentVersions } from "@/lib/documents/documentList";
import { itemView } from "@/lib/views/itemView";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb();
// Across the year boundary: 3 Jan is four days after the household's today.
const context: DueContext = { today: "2026-12-30", defaultReminderDays: "30,7" };
const END = "2027-01-03";
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const input = (extra: Record<string, unknown> = {}) => itemSchema.parse({ description: "Fridge", ...extra });
const withWarranty = (extra: Record<string, unknown> = {}) => input({ hasWarranty: "true", warrantyEndDate: END, ...extra });

let actorId: string;
beforeEach(async () => {
  actorId = (await createTestUser({ name: "Alex" })).id;
  await db.prisma.appSetting.create({ data: { key: "household.timezone", value: "UTC", updatedAt: new Date() } });
  await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
});

function document(itemId: string, data: Record<string, unknown> = {}) {
  const id = crypto.randomUUID();
  return db.prisma.itemDocument.create({
    data: { id, itemId, sourceKind: "ITEM", sourceDocumentId: id, filename: "a.pdf", storedName: id, mimeType: "application/pdf", size: 1, ...data },
  });
}

describe("itemView", () => {
  it("returns the Item, its Warranty's Due entry, Reminders card and Snooze, and who wrote it", async () => {
    const { id } = await createItemCommand(withWarranty({ manufacturer: "Coolco", category: "APPLIANCE" }), actorId);
    const view = await itemView(id, { context, userId: actorId });

    expect(view?.item).toMatchObject({ id, description: "Fridge", manufacturer: "Coolco", category: "APPLIANCE" });
    expect(view?.warranty?.endDate).toEqual(day(END));
    expect(view?.entries.map((e) => [e.field, e.date, e.daysLeft])).toEqual([["warrantyEndDate", END, 4]]);
    expect(view?.reminderHealth?.enabled).toBe(true);
    expect(view?.snooze).toEqual({ until: null, byName: null });
    expect(view?.hasDetails).toBe(true);
    expect(view?.needsConfirm).toBe(false);
    expect(view?.pendingReview).toEqual([]);
    expect(view?.createdByName).toBe("Alex");
    expect(view?.updatedByName).toBeNull();
  });

  it("says who Snoozed the Warranty and until when", async () => {
    const { id } = await createItemCommand(withWarranty(), actorId);
    await snoozeItemWarrantyCommand(id, "2027-01-01", context.today, actorId);
    const view = await itemView(id, { context });
    expect(view?.snooze).toEqual({ until: "2027-01-01", byName: "Alex" });
  });

  it("an Item with no Warranty has no Due entry, no Snooze and no Reminders card", async () => {
    const { id } = await createItemCommand(input(), actorId);
    const view = await itemView(id, { context });
    expect(view).toMatchObject({ warranty: null, entries: [], snooze: null, reminderHealth: null, hasDetails: false });
  });

  it("a Warranty with no end date has no Reminders card, and still counts as a detail-less Item", async () => {
    const { id } = await createItemCommand(input({ hasWarranty: "true" }), actorId);
    const view = await itemView(id, { context });
    expect(view?.warranty).not.toBeNull();
    expect(view).toMatchObject({ entries: [], reminderHealth: null, hasDetails: false });
  });

  it("each kind of detail on its own gives the details card", async () => {
    for (const extra of [{ category: "TOOL" }, { location: "Shed" }, { hasWarranty: "true", warrantyRegistered: "true" }, { hasWarranty: "true", warrantyExtended: "true" }]) {
      const { id } = await createItemCommand(input(extra), actorId);
      expect((await itemView(id, { context }))?.hasDetails, JSON.stringify(extra)).toBe(true);
    }
  });

  it("names who last edited it", async () => {
    const editor = await createTestUser({ name: "Billie", email: "billie@example.com" });
    const { id } = await createItemCommand(input(), actorId);
    await updateItemCommand(id, input({ description: "Tall fridge" }), editor.id);
    expect(await itemView(id, { context })).toMatchObject({ createdByName: "Alex", updatedByName: "Billie" });
  });

  it("an Archived Item is never Due: no entry and no Reminders card, but its Warranty still shows", async () => {
    const { id } = await createItemCommand(withWarranty(), actorId);
    await db.prisma.item.update({ where: { id }, data: { archivedAt: new Date() } });
    const view = await itemView(id, { context });
    expect(view?.warranty?.endDate).toEqual(day(END));
    expect(view).toMatchObject({ entries: [], reminderHealth: null });
  });

  it("an Archived Item's Snooze no longer shows", async () => {
    const { id } = await createItemCommand(withWarranty(), actorId);
    await snoozeItemWarrantyCommand(id, "2027-01-01", context.today, actorId);
    await db.prisma.item.update({ where: { id }, data: { archivedAt: new Date() } });
    expect((await itemView(id, { context }))?.snooze).toBeNull();
  });

  it("lists Documents not in Trash, newest first, without their text, and picks the newest image photo", async () => {
    const { id } = await createItemCommand(input(), actorId);
    await document(id, { filename: "old.jpg", kind: "PHOTO", mimeType: "image/jpeg", uploadedAt: day("2026-01-01") });
    const newest = await document(id, { filename: "new.jpg", kind: "PHOTO", mimeType: "image/jpeg", uploadedAt: day("2026-03-01") });
    await document(id, { filename: "scan.pdf", kind: "PHOTO", uploadedAt: day("2026-04-01"), extractedText: "secret text" });
    await document(id, { filename: "gone.jpg", kind: "PHOTO", mimeType: "image/jpeg", uploadedAt: day("2026-05-01"), deletedAt: new Date() });

    const view = await itemView(id, { context });
    expect(view?.documents.map((d) => d.filename)).toEqual(["scan.pdf", "new.jpg", "old.jpg"]);
    expect(view?.documents[0]).not.toHaveProperty("extractedText");
    expect(view?.photo?.id).toBe(newest.id);
  });

  it("a version in Trash still links its Document's versions, and only this Item's", async () => {
    const { id } = await createItemCommand(input(), actorId);
    const other = await createItemCommand(input({ description: "Kettle" }), actorId);
    const v1 = await document(id, { filename: "v1.pdf", uploadedAt: day("2026-01-01") });
    const v2 = await document(id, { filename: "v2.pdf", uploadedAt: day("2026-02-01"), supersedesId: v1.id, deletedAt: new Date() });
    const v3 = await document(id, { filename: "v3.pdf", uploadedAt: day("2026-03-01"), supersedesId: v2.id });
    await document(other.id, { filename: "theirs.pdf", deletedAt: new Date() });

    const view = await itemView(id, { context });
    expect(view?.trashedLinks).toEqual([{ id: v2.id, supersedesId: v1.id }]);
    const groups = groupDocumentVersions(view?.documents ?? [], view?.trashedLinks);
    expect(groups.map((g) => [g.latest.id, g.older.map((o) => o.id)])).toEqual([[v3.id, [v1.id]]]);
  });

  it("scanned details wait for Confirm details, or for the field review while fields are pending", async () => {
    const { id } = await createItemCommand(withWarranty(), actorId, { extractionPending: true });
    expect(await itemView(id, { context })).toMatchObject({ needsConfirm: true, pendingReview: [] });
    // Held by the review: no Reminder goes out, and the card says so.
    expect((await itemView(id, { context }))?.reminderHealth?.enabled).toBe(false);

    await db.prisma.extractionReviewField.create({
      data: { ownerType: "ITEM", ownerId: id, itemId: id, fieldName: "manufacturer", source: "RULES", confidence: 0.4 },
    });
    const view = await itemView(id, { context });
    expect(view?.needsConfirm).toBe(false);
    expect(view?.pendingReview.map((f) => f.fieldName)).toEqual(["manufacturer"]);
  });

  it("an Item with no Warranty is not asked to review a scanned end date it can't hold", async () => {
    const { id } = await createItemCommand(input(), actorId, { extractionPending: true });
    const field = { ownerType: "ITEM", ownerId: id, itemId: id, source: "RULES", confidence: 0.4 } as const;
    await db.prisma.extractionReviewField.create({ data: { ...field, fieldName: "warrantyEndDate" } });
    expect(await itemView(id, { context })).toMatchObject({ pendingReview: [], needsConfirm: true, snooze: null });

    await db.prisma.extractionReviewField.create({ data: { ...field, fieldName: "manufacturer" } });
    const view = await itemView(id, { context });
    expect(view?.pendingReview.map((f) => f.fieldName)).toEqual(["manufacturer"]);
    expect(view?.needsConfirm).toBe(false);
  });

  it("links the Property only while the Home module is on and the Property isn't in Trash", async () => {
    const property = await db.prisma.property.create({ data: { label: "Beach house", createdById: actorId } });
    const { id } = await createItemCommand(input(), actorId);
    await db.prisma.item.update({ where: { id }, data: { propertyId: property.id } });

    await setModuleEnabled("HOME", false);
    expect((await itemView(id, { context }))?.property).toBeNull();
    await setModuleEnabled("HOME", true);
    expect((await itemView(id, { context }))?.property).toEqual({ id: property.id, label: "Beach house" });
    await db.prisma.property.update({ where: { id: property.id }, data: { deletedAt: new Date() } });
    expect((await itemView(id, { context }))?.property).toBeNull();
  });

  it("is null for an Item in Trash, and an id that doesn't exist", async () => {
    const { id } = await createItemCommand(withWarranty(), actorId);
    await deleteItemCommand(id);
    expect(await itemView(id, { context })).toBeNull();
    expect(await itemView("nope", { context })).toBeNull();
  });
});
