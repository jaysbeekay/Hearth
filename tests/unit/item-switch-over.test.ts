// #380: the switch-over command. Nothing in the app calls it yet.
import { describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { createProductCommand, updateProductCommand } from "@/lib/commands/products";
import { ITEMS_SWITCHING_SETTING, ItemsSwitchingError, itemsAreCanonical } from "@/lib/items/canonical";
import { backfillItems } from "@/lib/items/backfillItems";
import { backfillItemDocuments } from "@/lib/items/backfillItemDocuments";
import { documentTrashMismatches, switchOverToItems, SwitchOverRefusedError } from "@/lib/items/switchOver";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
// The real copy step, wrapped so a test can look around while it runs.
vi.mock("@/lib/items/backfillItems", async (original) => {
  const actual = await original<typeof import("@/lib/items/backfillItems")>();
  return { backfillItems: vi.fn(actual.backfillItems) };
});

const db = setupTestDb();
const NOW = new Date("2026-12-28T10:00:00Z");

// Rows written straight to the old tables, as an install that never ran the mirrors has them.
async function household() {
  const user = await createTestUser();
  const fridge = await db.prisma.product.create({ data: { description: "Fridge", currency: "AUD", createdById: user.id, warrantyEndDate: new Date("2027-03-01T00:00:00Z") } });
  const linked = await db.prisma.inventoryItem.create({ data: { label: "Kitchen fridge", createdById: user.id, warrantyProductId: fridge.id, deletedAt: new Date("2026-12-01T00:00:00Z") } });
  const ladder = await db.prisma.inventoryItem.create({ data: { label: "Ladder", createdById: user.id } });
  return { user, fridge, linked, ladder };
}

describe("the switch-over to Items", () => {
  it("copies the records, hands their history across and turns the switch on", async () => {
    const { fridge, linked, ladder } = await household();
    await db.prisma.notificationLog.create({ data: { ownerType: "PRODUCT", ownerId: fridge.id, field: "warrantyEndDate", channel: "EMAIL", thresholdDays: 30, dueDate: new Date("2027-03-01T00:00:00Z") } });
    await db.prisma.extractionReviewField.create({ data: { ownerType: "PRODUCT", ownerId: fridge.id, productId: fridge.id, fieldName: "warrantyEndDate", source: "scan" } });
    const contractImport = await db.prisma.mcpImportProposal.create({ data: { kind: "CONTRACT", data: "{}", summary: "Plan", tokenLabel: "agent", status: "APPROVED", recordId: ladder.id } });
    const trashedDocument = await db.prisma.inventoryItemDocument.create({ data: { filename: "old.pdf", storedName: "old.pdf", mimeType: "application/pdf", size: 4, inventoryItemId: linked.id } });
    const imported = await db.prisma.mcpImportProposal.create({ data: { kind: "INVENTORY_ITEM", data: "{}", summary: "Ladder", tokenLabel: "agent", status: "APPROVED", recordId: ladder.id } });
    const document = await db.prisma.inventoryItemDocument.create({ data: { filename: "manual.pdf", storedName: "manual.pdf", mimeType: "application/pdf", size: 4, inventoryItemId: ladder.id } });
    const link = await db.prisma.documentShareLink.create({ data: { tokenHash: "hash", documentId: document.id, expiresAt: new Date("2027-01-01T00:00:00Z") } });
    await setModuleEnabled("INVENTORY", false);

    const result = await switchOverToItems(NOW);

    expect(result).toMatchObject({ switched: true, items: { mergedProducts: 1, unlinkedInventoryItems: 1 }, restoredFromTrash: 1, trashedDocuments: 1, reminderLogs: 1, reviewFields: 1, imports: 1, revokedLinks: 1 });
    expect(await itemsAreCanonical()).toBe(true);
    // The Warranty is still in use, so its Item isn't in Trash for the deleted duplicate.
    const item = await db.prisma.item.findUniqueOrThrow({ where: { legacyProductId: fridge.id } });
    expect(item.deletedAt).toBeNull();
    expect(await db.prisma.notificationLog.findFirstOrThrow()).toMatchObject({ ownerType: "ITEM", ownerId: item.id });
    const ladderItem = await db.prisma.itemLegacyInventory.findUniqueOrThrow({ where: { inventoryItemId: ladder.id } });
    expect((await db.prisma.mcpImportProposal.findUniqueOrThrow({ where: { id: imported.id } })).recordId).toBe(ladderItem.itemId);
    expect((await db.prisma.documentShareLink.findUniqueOrThrow({ where: { id: link.id } })).revokedAt).toEqual(NOW);
    // The deleted duplicate's Document is in Trash on the Item, and an import of another kind is left alone.
    expect(await db.prisma.itemDocument.findFirstOrThrow({ where: { sourceDocumentId: trashedDocument.id } })).toMatchObject({ itemId: item.id, deletedAt: NOW });
    expect(await db.prisma.extractionReviewField.findFirstOrThrow()).toMatchObject({ ownerType: "ITEM", itemId: item.id });
    expect((await db.prisma.mcpImportProposal.findUniqueOrThrow({ where: { id: contractImport.id } })).recordId).toBe(ladder.id);
    // The old records are as they were, and the hold is lifted.
    expect(await db.prisma.product.count()).toBe(1);
    expect(await db.prisma.inventoryItem.count()).toBe(2);
    expect(await db.prisma.appSetting.count({ where: { key: ITEMS_SWITCHING_SETTING } })).toBe(0);

    // A second run does nothing.
    expect(await switchOverToItems(NOW)).toEqual({ switched: false, reason: "already" });
  });

  it("keeps a share link to an Inventory item's Document when Inventory is on", async () => {
    const { ladder } = await household();
    await setModuleEnabled("INVENTORY", true);
    const document = await db.prisma.inventoryItemDocument.create({ data: { filename: "manual.pdf", storedName: "manual.pdf", mimeType: "application/pdf", size: 4, inventoryItemId: ladder.id } });
    const link = await db.prisma.documentShareLink.create({ data: { tokenHash: "hash", documentId: document.id, expiresAt: new Date("2027-01-01T00:00:00Z") } });
    expect(await switchOverToItems(NOW)).toMatchObject({ switched: true, revokedLinks: 0 });
    expect((await db.prisma.documentShareLink.findUniqueOrThrow({ where: { id: link.id } })).revokedAt).toBeNull();
  });

  it("stops, with the old records still in use, when the history can't be handed across", async () => {
    const { fridge } = await household();
    const log = { field: "warrantyEndDate", channel: "EMAIL", thresholdDays: 30, dueDate: new Date("2027-03-01T00:00:00Z") } as const;
    await db.prisma.notificationLog.create({ data: { ownerType: "PRODUCT", ownerId: fridge.id, ...log } });
    // A log already under the Item with the same key: the move fails on the unique key.
    await backfillItems(db.prisma);
    const item = await db.prisma.item.findUniqueOrThrow({ where: { legacyProductId: fridge.id } });
    await db.prisma.notificationLog.create({ data: { ownerType: "ITEM", ownerId: item.id, ...log } });

    await expect(switchOverToItems(NOW)).rejects.toThrow();
    expect(await itemsAreCanonical()).toBe(false);
    expect(await db.prisma.notificationLog.count({ where: { ownerType: "PRODUCT" } })).toBe(1);
    // Nothing of the last step stayed: the Item is still in Trash as staged, and the hold is lifted.
    expect((await db.prisma.item.findUniqueOrThrow({ where: { id: item.id } })).deletedAt).not.toBeNull();
    expect(await db.prisma.appSetting.count({ where: { key: ITEMS_SWITCHING_SETTING } })).toBe(0);
  });

  it("names a staged Document that is in Trash on one side only", async () => {
    const { fridge } = await household();
    const document = await db.prisma.productDocument.create({ data: { filename: "r.pdf", storedName: "r.pdf", mimeType: "application/pdf", size: 4, productId: fridge.id } });
    await backfillItems(db.prisma);
    await backfillItemDocuments(db.prisma, db.uploadsDir);
    expect(await documentTrashMismatches()).toEqual([]);
    await db.prisma.itemDocument.updateMany({ where: { sourceDocumentId: document.id }, data: { deletedAt: NOW } });
    expect(await documentTrashMismatches()).toEqual([`document PRODUCT/${document.id} is in Trash on one side only`]);
    expect(new SwitchOverRefusedError(["a", "b"]).message).toBe("The move to items stopped: a (and 1 more)");
  });

  it("refuses, and leaves the old records in use, when a Warranty in Trash still has a linked record in use", async () => {
    const { user, ladder } = await household();
    const kettle = await db.prisma.product.create({ data: { description: "Kettle", currency: "AUD", createdById: user.id, deletedAt: new Date("2026-12-02T00:00:00Z") } });
    await db.prisma.inventoryItem.update({ where: { id: ladder.id }, data: { warrantyProductId: kettle.id } });

    const refusal = await switchOverToItems(NOW).then(() => null, (error: unknown) => error);
    expect(refusal).toBeInstanceOf(SwitchOverRefusedError);
    expect((refusal as SwitchOverRefusedError).problems).toEqual([expect.stringContaining('"Kettle" is in Trash while a record linked to it is still in use')]);
    expect(await itemsAreCanonical()).toBe(false);
    expect(await db.prisma.appSetting.count({ where: { key: ITEMS_SWITCHING_SETTING } })).toBe(0);
  });

  it("holds old-record writes for as long as the copy runs", async () => {
    const { user, fridge } = await household();
    let refused: unknown;
    vi.mocked(backfillItems).mockImplementationOnce(async (client) => {
      refused = await updateProductCommand(fridge.id, { description: "Fridge 2", currency: "AUD" }, user.id).then(() => null, (error: unknown) => error);
      const { backfillItems: real } = await vi.importActual<typeof import("@/lib/items/backfillItems")>("@/lib/items/backfillItems");
      return real(client);
    });
    await expect(switchOverToItems(NOW)).resolves.toMatchObject({ switched: true });
    expect(refused).toBeInstanceOf(ItemsSwitchingError);
  });

  it("refuses a second run while one is going, and doesn't lift the first one's hold", async () => {
    await household();
    const first = new Date().toISOString();
    await db.prisma.appSetting.create({ data: { key: ITEMS_SWITCHING_SETTING, value: first } });
    await expect(switchOverToItems(NOW)).rejects.toThrow("a move to items is already running");
    expect((await db.prisma.appSetting.findUniqueOrThrow({ where: { key: ITEMS_SWITCHING_SETTING } })).value).toBe(first);
  });

  it("stops before the last step when its hold was lifted under it", async () => {
    await household();
    vi.mocked(backfillItems).mockImplementationOnce(async (client) => {
      await db.prisma.appSetting.deleteMany({ where: { key: ITEMS_SWITCHING_SETTING } });
      const { backfillItems: real } = await vi.importActual<typeof import("@/lib/items/backfillItems")>("@/lib/items/backfillItems");
      return real(client);
    });
    await expect(switchOverToItems(NOW)).rejects.toThrow("the hold on changes was lifted");
    expect(await itemsAreCanonical()).toBe(false);
  });

  it("holds Warranty writes while it runs, and for no longer than the hold", async () => {
    const user = await createTestUser();
    const product = await createProductCommand({ description: "Kettle", currency: "AUD" }, user.id);
    await db.prisma.appSetting.create({ data: { key: ITEMS_SWITCHING_SETTING, value: new Date().toISOString() } });
    await expect(updateProductCommand(product.id, { description: "Kettle 2", currency: "AUD" }, user.id)).rejects.toThrow("Your records are being moved to items");
    // A switch-over that died twenty minutes ago holds nothing.
    await db.prisma.appSetting.update({ where: { key: ITEMS_SWITCHING_SETTING }, data: { value: new Date(Date.now() - 20 * 60 * 1000).toISOString() } });
    await expect(updateProductCommand(product.id, { description: "Kettle 2", currency: "AUD" }, user.id)).resolves.toBeDefined();
  });
});
