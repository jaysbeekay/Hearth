// #380 part A: the staged Item and Warranty carry a Product's Snooze,
// scan-review state and editor, the verifier notices when they don't, a
// backfill rerun repairs it, and the switch-over step hands the Product's
// Reminder log and scan-review rows to its Item.
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { createProductCommand } from "@/lib/commands/products";
import { createPropertyCommand, deletePropertyCommand, permanentlyDeletePropertyCommand } from "@/lib/commands/home";
import { snoozeRecordCommand, unsnoozeRecordCommand } from "@/lib/commands/snooze";
import { syncLegacyInventory, syncLegacyProduct } from "@/lib/items/syncLegacyItem";
import { moveWarrantyHistoryToItems } from "@/lib/items/warrantyHistory";
import { recordNotificationOutcome } from "@/lib/notifications/logs";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb();
const repoRoot = path.resolve(__dirname, "../..");
const END = new Date("2027-06-30T00:00:00.000Z");
const PAST = new Date("2024-03-01T08:00:00.000Z");
const EDITED = new Date("2025-09-15T10:30:00.000Z");

/** Runs a stage script against the test database, as an operator would against a copy. */
function runScript(name: string, withUploads: boolean) {
  const databasePath = db.databaseUrl.slice("file:".length);
  mkdirSync(db.uploadsDir, { recursive: true });
  const env: NodeJS.ProcessEnv = { ...process.env, ITEM_STAGE_COPY: "yes-this-is-a-scratch-copy" };
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", `scripts/${name}.ts`, databasePath, ...(withUploads ? [db.uploadsDir] : [])],
    { cwd: repoRoot, env, encoding: "utf8" },
  );
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

async function snoozedProduct() {
  const user = await createTestUser();
  const product = await createProductCommand(
    { description: "Dishwasher", warrantyEndDate: END, currency: "AUD" },
    user.id,
    { extractionPending: true, extractionConfirmedAt: null },
  );
  await snoozeRecordCommand("warranty", product.id, "2027-06-20", "2027-06-01", user.id);
  return { user, product };
}

const staged = (productId: string) =>
  db.prisma.item.findUniqueOrThrow({ where: { legacyProductId: productId }, include: { warranty: true } });

describe("staged Item: carried state", () => {
  it("mirrors the Product's Snooze, scan-review state, editor and creation time", async () => {
    const { user, product } = await snoozedProduct();
    const item = await staged(product.id);

    expect(item.extractionPending).toBe(true);
    expect(item.warranty).toMatchObject({
      snoozedUntil: new Date("2027-06-20T00:00:00.000Z"),
      snoozedFor: "warranty:2027-06-30",
      snoozedById: user.id,
    });

    await db.prisma.product.update({
      where: { id: product.id },
      data: { updatedById: user.id, extractionPending: false, extractionConfirmedAt: END, createdAt: PAST, updatedAt: EDITED },
    });
    await db.prisma.$transaction((tx) => syncLegacyProduct(tx, product.id));
    expect(await staged(product.id)).toMatchObject({
      updatedById: user.id, extractionPending: false, extractionConfirmedAt: END, createdAt: PAST, updatedAt: EDITED,
    });

    // A Snooze isn't an edit: neither the Product's nor the Item's updatedAt moves.
    await snoozeRecordCommand("warranty", product.id, "2027-06-25", "2027-06-01", user.id);
    expect((await staged(product.id)).updatedAt).toEqual(EDITED);
  });

  it("mirrors an unlinked Inventory item's editor and times", async () => {
    const user = await createTestUser();
    const source = await db.prisma.inventoryItem.create({
      data: { label: "Ladder", createdById: user.id, updatedById: user.id, createdAt: PAST, updatedAt: EDITED },
    });
    await db.prisma.$transaction((tx) => syncLegacyInventory(tx, source.id));
    const link = await db.prisma.itemLegacyInventory.findUniqueOrThrow({ where: { inventoryItemId: source.id }, include: { item: true } });
    expect(link.item).toMatchObject({ updatedById: user.id, createdAt: PAST, updatedAt: EDITED });
  });

  it("a purged Property unlinks the staged Item without moving its updatedAt", async () => {
    const { user, product } = await snoozedProduct();
    await setModuleEnabled("HOME", true);
    const property = await createPropertyCommand({ label: "Beach house", lat: null, lng: null, occupancyStatus: "OWNER_OCCUPIED" }, user.id);
    await db.prisma.product.update({ where: { id: product.id }, data: { propertyId: property.id, updatedAt: EDITED } });
    await db.prisma.$transaction((tx) => syncLegacyProduct(tx, product.id));
    await deletePropertyCommand(property.id);
    await permanentlyDeletePropertyCommand(property.id);
    expect(await staged(product.id)).toMatchObject({ propertyId: null, updatedAt: EDITED });
  });

  it("clears the staged Snooze on Unsnooze", async () => {
    const { product } = await snoozedProduct();
    await unsnoozeRecordCommand("warranty", product.id);
    expect((await staged(product.id)).warranty).toMatchObject({ snoozedUntil: null, snoozedFor: null, snoozedById: null });
  });

  it("keeps the Snooze when its mirror fails, and logs it", async () => {
    const { product } = await snoozedProduct();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const transaction = vi.spyOn(db.prisma, "$transaction").mockRejectedValueOnce(new Error("disk full"));
    try {
      await unsnoozeRecordCommand("warranty", product.id);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("Snooze"), product.id, expect.any(Error));
    } finally {
      transaction.mockRestore();
      error.mockRestore();
    }
    expect((await db.prisma.product.findUniqueOrThrow({ where: { id: product.id } })).snoozedUntil).toBeNull();
    expect((await staged(product.id)).warranty?.snoozedUntil).not.toBeNull();
  });

  it("the verifier reports a stage that lost them, and a backfill rerun repairs it", async () => {
    const { product } = await snoozedProduct();
    expect(runScript("verify-item-stage", true)).toMatchObject({ status: 0 });

    // A stage written before these columns existed, or whose mirror failed.
    const item = await staged(product.id);
    await db.prisma.warranty.update({ where: { itemId: item.id }, data: { snoozedUntil: null, snoozedFor: null, snoozedById: null } });
    await db.prisma.item.update({ where: { id: item.id }, data: { extractionPending: false, createdAt: PAST, updatedAt: EDITED } });

    const stale = runScript("verify-item-stage", true);
    expect(stale.status).toBe(1);
    expect(stale.output).toContain(`Product ${product.id} Warranty field snoozedUntil differs`);
    expect(stale.output).toContain(`Product ${product.id} Item field extractionPending differs`);
    expect(stale.output).toContain(`Product ${product.id} Item field createdAt differs`);
    expect(stale.output).toContain(`Product ${product.id} Item field updatedAt differs`);

    expect(runScript("backfill-items", false)).toMatchObject({ status: 0 });
    expect(runScript("verify-item-stage", true)).toMatchObject({ status: 0 });
    expect((await staged(product.id)).warranty?.snoozedFor).toBe("warranty:2027-06-30");
  }, 120_000);

  it("the verifier checks an unlinked Inventory item's editor and creation time", async () => {
    const user = await createTestUser();
    const source = await db.prisma.inventoryItem.create({ data: { label: "Ladder", createdById: user.id, updatedById: user.id } });
    expect(runScript("backfill-items", false)).toMatchObject({ status: 0 });
    expect(runScript("verify-item-stage", true)).toMatchObject({ status: 0 });

    const link = await db.prisma.itemLegacyInventory.findUniqueOrThrow({ where: { inventoryItemId: source.id } });
    await db.prisma.item.update({ where: { id: link.itemId }, data: { updatedById: null } });
    const stale = runScript("verify-item-stage", true);
    expect(stale.status).toBe(1);
    expect(stale.output).toContain(`InventoryItem ${source.id} Item field updatedById differs`);
  }, 120_000);
});

describe("switch-over: Reminder log and scan-review rows", () => {
  const log = (ownerType: "PRODUCT" | "CONTRACT", ownerId: string) =>
    recordNotificationOutcome({ ownerType, ownerId, field: "warrantyEndDate", dueDate: END, channel: "EMAIL", thresholdDays: 30, status: "SENT" });
  const reviewField = (productId: string) =>
    db.prisma.extractionReviewField.create({ data: { ownerType: "PRODUCT", ownerId: productId, productId, fieldName: "warrantyEndDate", source: "ai" } });

  it("moves a Product's rows to its Item and leaves everything else", async () => {
    const { product } = await snoozedProduct();
    const item = await staged(product.id);
    await log("PRODUCT", product.id);
    await log("PRODUCT", "purged-product");
    await log("CONTRACT", "some-contract");
    await reviewField(product.id);

    const moved = await db.prisma.$transaction((tx) => moveWarrantyHistoryToItems(tx));
    expect(moved).toEqual({ reminderLogs: 1, reviewFields: 1 });

    const logs = await db.prisma.notificationLog.findMany({ orderBy: { ownerType: "asc" } });
    expect(logs.map((row) => [row.ownerType, row.ownerId])).toEqual([
      ["CONTRACT", "some-contract"], ["ITEM", item.id], ["PRODUCT", "purged-product"],
    ]);
    // The sent threshold is still the same Reminder: same field, date, channel and threshold.
    expect(logs[1]).toMatchObject({ field: "warrantyEndDate", dueDate: END, channel: "EMAIL", thresholdDays: 30, status: "SENT" });
    expect(await db.prisma.extractionReviewField.findMany()).toMatchObject([
      { ownerType: "ITEM", ownerId: item.id, itemId: item.id, productId: null, fieldName: "warrantyEndDate" },
    ]);

    // Running it again finds nothing left to move.
    expect(await db.prisma.$transaction((tx) => moveWarrantyHistoryToItems(tx))).toEqual({ reminderLogs: 0, reviewFields: 0 });

    // The legacy app ran again and logged the same Reminder: a second move
    // refuses and rolls back instead of picking a row.
    await log("PRODUCT", product.id);
    await expect(db.prisma.$transaction((tx) => moveWarrantyHistoryToItems(tx))).rejects.toThrow();
    expect(await db.prisma.notificationLog.count({ where: { ownerType: "PRODUCT", ownerId: product.id } })).toBe(1);
  });

  it("moved scan-review rows go when their Item is deleted", async () => {
    const { product } = await snoozedProduct();
    await reviewField(product.id);
    await db.prisma.$transaction((tx) => moveWarrantyHistoryToItems(tx));
    await db.prisma.item.delete({ where: { legacyProductId: product.id } });
    expect(await db.prisma.extractionReviewField.count()).toBe(0);
  });
});
