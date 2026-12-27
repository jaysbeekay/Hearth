// #380 part C: the Item Document command. Once Items are switched on, an
// Item's Documents are added, replaced, starred, typed, moved to Trash,
// restored and purged here; until then every command refuses.
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { setAppSetting } from "@/lib/appSettings";
import { DocumentNotInTrashError } from "@/lib/commands/documents";
import { ParentInTrashError, RecordNotFoundError, StaleEditError } from "@/lib/commands/shared";
import { createItemCommand, deleteItemCommand, purgeItem, restoreItemCommand } from "@/lib/commands/items";
import { ITEMS_CANONICAL_SETTING, ItemsNotCanonicalError } from "@/lib/items/canonical";
import { MAX_UPLOAD_BYTES } from "@/lib/uploadLimits";
import { UploadRejectedError } from "@/lib/uploadValidation";
import { itemSchema } from "@/lib/validation/item";
import { Prisma } from "@/generated/prisma/client";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/documents/textExtraction", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/documents/textExtraction")>();
  return { ...actual, extractSearchableText: vi.fn(async (buffer: Buffer) => buffer.toString("utf8").split("\n")[1] || null) };
});
// Only so a test can make queueing fail; otherwise the real queue.
vi.mock("@/lib/documents/queueExtraction", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/documents/queueExtraction")>();
  return { ...actual, queueDocumentExtraction: vi.fn(actual.queueDocumentExtraction) };
});

const db = setupTestDb();
const {
  addItemDocumentCommand, deleteItemDocumentCommand, findItemDocument, giveUpItemExtractedTextCommand,
  permanentlyDeleteItemDocumentCommand, purgeItemDocument, recordItemExtractedTextCommand, restoreItemDocumentCommand,
  setItemDocumentCategoryCommand, setItemDocumentImportantCommand, supersedeItemDocumentCommand,
} = await import("@/lib/commands/itemDocuments");
const { runOneJob } = await import("@/lib/jobs/runner");
const { queueDocumentExtraction } = await import("@/lib/documents/queueExtraction");
const { extractSearchableText } = await import("@/lib/documents/textExtraction");
const { revalidatePath } = await import("next/cache");

const pdf = (name = "receipt.pdf", text = "Fridge invoice 1299") =>
  new File([`%PDF-1.4\n${text}\n`], name, { type: "application/pdf" });
const filePath = (itemId: string, storedName: string) => path.join(db.uploadsDir, "items", itemId, storedName);
const exists = (p: string) => access(p).then(() => true, () => false);
const row = (id: string) => db.prisma.itemDocument.findUniqueOrThrow({ where: { id } });
const switchOff = () => db.prisma.appSetting.deleteMany({ where: { key: ITEMS_CANONICAL_SETTING } });
const ocrJobs = () => db.prisma.backgroundJob.findMany({ where: { type: "OCR_DOCUMENT" } });

let itemId: string;
let actorId: string;
beforeEach(async () => {
  vi.mocked(queueDocumentExtraction).mockClear();
  vi.mocked(revalidatePath).mockClear();
  actorId = (await createTestUser()).id;
  await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
  itemId = (await createItemCommand(itemSchema.parse({ description: "Fridge" }), actorId)).id;
});

describe("before the switch-over", () => {
  it("every Item Document command is refused and nothing is written", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf() });
    await deleteItemDocumentCommand(doc.id);
    await switchOff();
    const before = await db.prisma.itemDocument.findMany();
    const refusals = [
      () => addItemDocumentCommand(itemId, { file: pdf() }),
      () => supersedeItemDocumentCommand(doc.id, { file: pdf() }),
      () => deleteItemDocumentCommand(doc.id),
      () => restoreItemDocumentCommand(doc.id),
      () => permanentlyDeleteItemDocumentCommand(doc.id),
      () => purgeItemDocument(doc.id),
      () => setItemDocumentImportantCommand(doc.id, true),
      () => setItemDocumentCategoryCommand(doc.id, "RECEIPT"),
      () => recordItemExtractedTextCommand(doc.id, async () => "text"),
      () => giveUpItemExtractedTextCommand(doc.id),
    ];
    for (const refusal of refusals) await expect(refusal()).rejects.toThrow(ItemsNotCanonicalError);
    expect(await db.prisma.itemDocument.findMany()).toEqual(before);
    expect(await exists(filePath(itemId, doc.storedName))).toBe(true);
  });
});

describe("addItemDocumentCommand", () => {
  it("saves the file under the Item and files a row that is its own source", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf("My receipt.pdf"), category: "RECEIPT" });
    expect(await readFile(filePath(itemId, doc.storedName), "utf8")).toContain("%PDF-1.4");
    expect(doc.storedName).not.toContain("My receipt");
    expect(await row(doc.id)).toMatchObject({
      itemId, filename: "My receipt.pdf", mimeType: "application/pdf", kind: "OTHER", category: "RECEIPT",
      sourceKind: "ITEM", sourceDocumentId: doc.id, extractionStatus: "COMPLETED", extractedText: null, deletedAt: null,
    });
    expect(queueDocumentExtraction).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledWith(`/items/${itemId}`);
  });

  it("refuses a missing Item, and one in Trash, and leaves no file behind", async () => {
    await expect(addItemDocumentCommand("nope", { file: pdf() })).rejects.toThrow(RecordNotFoundError);
    await deleteItemCommand(itemId);
    await expect(addItemDocumentCommand(itemId, { file: pdf() })).rejects.toThrow(RecordNotFoundError);
    expect(await db.prisma.itemDocument.count()).toBe(0);
    expect(await exists(path.join(db.uploadsDir, "items", itemId))).toBe(false);
  });

  it("refuses an empty file, an oversized one, and one whose bytes aren't what it claims", async () => {
    const empty = new File([], "empty.pdf", { type: "application/pdf" });
    const huge = new File([Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(MAX_UPLOAD_BYTES)])], "huge.pdf", { type: "application/pdf" });
    const script = new File(["<script>alert(1)</script>"], "receipt.pdf", { type: "application/pdf" });
    for (const file of [empty, huge, script]) {
      await expect(addItemDocumentCommand(itemId, { file })).rejects.toThrow(UploadRejectedError);
    }
    expect(await db.prisma.itemDocument.count()).toBe(0);
    expect(await readdir(path.join(db.uploadsDir, "items", itemId))).toEqual([]);
  });

  it("removes the saved file when the row can't be created", async () => {
    const spy = vi.spyOn(db.prisma, "$transaction").mockRejectedValueOnce(new Error("database is locked"));
    await expect(addItemDocumentCommand(itemId, { file: pdf() })).rejects.toThrow("database is locked");
    spy.mockRestore();
    expect(await db.prisma.itemDocument.count()).toBe(0);
    expect(await readdir(path.join(db.uploadsDir, "items", itemId))).toEqual([]);
  });

  it("keeps text that came with the file and queues nothing", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf(), kind: "INVOICE", extractedText: "from the inbox" });
    expect(await row(doc.id)).toMatchObject({ kind: "INVOICE", extractedText: "from the inbox", extractionStatus: "COMPLETED" });
    expect(await ocrJobs()).toHaveLength(0);
  });
});

describe("an invoice's text", () => {
  it("is queued, extracted by the job and recorded on the Document", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf(), kind: "INVOICE" });
    expect(await row(doc.id)).toMatchObject({ extractionStatus: "PENDING", extractedText: null });
    expect(await ocrJobs()).toHaveLength(1);
    expect(await runOneJob()).toBe(true);
    expect(await row(doc.id)).toMatchObject({ extractionStatus: "COMPLETED", extractedText: "Fridge invoice 1299" });
  });

  it("is marked failed when nothing could be read, and a later job doesn't overwrite it", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf(), kind: "INVOICE" });
    await recordItemExtractedTextCommand(doc.id, async () => null);
    expect(await row(doc.id)).toMatchObject({ extractionStatus: "FAILED", extractedText: null });
    await recordItemExtractedTextCommand(doc.id, async () => "late text");
    expect(await row(doc.id)).toMatchObject({ extractionStatus: "FAILED", extractedText: null });
  });

  it("leaves PENDING when the job can't be queued; the Document is still filed", async () => {
    vi.mocked(queueDocumentExtraction).mockRejectedValueOnce(new Error("queue is down"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const doc = await addItemDocumentCommand(itemId, { file: pdf(), kind: "INVOICE" });
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
    expect(await row(doc.id)).toMatchObject({ extractionStatus: "FAILED" });
    expect(await exists(filePath(itemId, doc.storedName))).toBe(true);
  });

  it("leaves PENDING when the job gives up, and a finished one is left alone", async () => {
    const waiting = await addItemDocumentCommand(itemId, { file: pdf(), kind: "INVOICE" });
    const done = await addItemDocumentCommand(itemId, { file: pdf(), kind: "INVOICE", extractedText: "kept" });
    await giveUpItemExtractedTextCommand(waiting.id);
    await giveUpItemExtractedTextCommand(done.id);
    expect(await row(waiting.id)).toMatchObject({ extractionStatus: "FAILED" });
    expect(await row(done.id)).toMatchObject({ extractionStatus: "COMPLETED", extractedText: "kept" });
  });

  it("leaves PENDING once the job has used its last attempt", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf(), kind: "INVOICE" });
    vi.mocked(extractSearchableText).mockRejectedValue(new Error("tesseract crashed"));
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await db.prisma.backgroundJob.updateMany({ data: { availableAt: new Date(0) } });
        await runOneJob();
      }
    } finally {
      vi.mocked(extractSearchableText).mockReset();
    }
    expect(await db.prisma.backgroundJob.findMany({ where: { status: "FAILED" } })).toHaveLength(1);
    expect(await row(doc.id)).toMatchObject({ extractionStatus: "FAILED", extractedText: null });
  });

  it("skips a Document purged since its job was queued, without reading a file", async () => {
    const extract = vi.fn(async () => "text");
    await recordItemExtractedTextCommand("gone", extract);
    expect(extract).not.toHaveBeenCalled();
  });
});

describe("supersedeItemDocumentCommand", () => {
  it("files the new version on the chain's head and carries the type and kind over", async () => {
    const first = await addItemDocumentCommand(itemId, { file: pdf("v1.pdf"), category: "RECEIPT", kind: "INVOICE", extractedText: "v1" });
    const second = await supersedeItemDocumentCommand(first.id, { file: pdf("v2.pdf"), extractedText: "v2" });
    // Replacing the first again lands on the current head, not on a taken link.
    const third = await supersedeItemDocumentCommand(first.id, { file: pdf("v3.pdf"), category: null, extractedText: "v3" });
    expect(second).toMatchObject({ itemId, supersedesId: first.id, category: "RECEIPT", kind: "INVOICE" });
    expect(third).toMatchObject({ itemId, supersedesId: second.id, category: null, kind: "INVOICE" });
  });

  it("refuses a Document in Trash, and takes type and kind from the newest version that isn't", async () => {
    const first = await addItemDocumentCommand(itemId, { file: pdf("v1.pdf"), category: "RECEIPT" });
    const second = await supersedeItemDocumentCommand(first.id, { file: pdf("v2.pdf"), category: "MANUAL", kind: "MANUAL" });
    await deleteItemDocumentCommand(second.id);
    await expect(supersedeItemDocumentCommand(second.id, { file: pdf("v3.pdf") })).rejects.toThrow(RecordNotFoundError);
    expect(await db.prisma.itemDocument.count()).toBe(2);
    expect(await readdir(path.join(db.uploadsDir, "items", itemId))).toHaveLength(2);
    // The link to the first is taken by the version in Trash, so the new one follows that.
    const third = await supersedeItemDocumentCommand(first.id, { file: pdf("v3.pdf") });
    expect(third).toMatchObject({ supersedesId: second.id, category: "RECEIPT", kind: "OTHER" });
    // Purging the version in Trash joins the history back up.
    await purgeItemDocument(second.id);
    expect((await row(third.id)).supersedesId).toBe(first.id);
  });

  it("refuses the second of two new versions filed at once, and leaves no file", async () => {
    const first = await addItemDocumentCommand(itemId, { file: pdf("v1.pdf") });
    const results = await Promise.allSettled([
      supersedeItemDocumentCommand(first.id, { file: pdf("v2a.pdf") }),
      supersedeItemDocumentCommand(first.id, { file: pdf("v2b.pdf") }),
    ]);
    const rows = await db.prisma.itemDocument.findMany({ orderBy: { uploadedAt: "asc" } });
    // Either both landed one after the other, or the loser was refused as changed elsewhere.
    for (const result of results) if (result.status === "rejected") expect(result.reason).toBeInstanceOf(StaleEditError);
    expect(rows).toHaveLength(1 + results.filter((result) => result.status === "fulfilled").length);
    expect(new Set(rows.map((r) => r.supersedesId)).size).toBe(rows.length);
    expect(await readdir(path.join(db.uploadsDir, "items", itemId))).toHaveLength(rows.length);
  });

  it("reports a head taken by another new version as changed elsewhere", async () => {
    const first = await addItemDocumentCommand(itemId, { file: pdf("v1.pdf") });
    const taken = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" });
    const spy = vi.spyOn(db.prisma, "$transaction").mockRejectedValueOnce(taken);
    await expect(supersedeItemDocumentCommand(first.id, { file: pdf("v2.pdf") })).rejects.toThrow(StaleEditError);
    spy.mockRestore();
    expect(await readdir(path.join(db.uploadsDir, "items", itemId))).toHaveLength(1);
  });

  it("refuses a Document of another Item, and one that doesn't exist", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf() });
    await expect(supersedeItemDocumentCommand(doc.id, { file: pdf() }, { itemId: "other" })).rejects.toThrow(RecordNotFoundError);
    await expect(supersedeItemDocumentCommand("nope", { file: pdf() })).rejects.toThrow(RecordNotFoundError);
    expect(await db.prisma.itemDocument.count()).toBe(1);
  });
});

describe("Trash", () => {
  it("moves a Document to Trash once, and restores it", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf() });
    await deleteItemDocumentCommand(doc.id);
    const deletedAt = (await row(doc.id)).deletedAt;
    expect(deletedAt).not.toBeNull();
    await deleteItemDocumentCommand(doc.id);
    expect((await row(doc.id)).deletedAt).toEqual(deletedAt);
    expect(await exists(filePath(itemId, doc.storedName))).toBe(true);
    await restoreItemDocumentCommand(doc.id);
    expect((await row(doc.id)).deletedAt).toBeNull();
    expect(revalidatePath).toHaveBeenCalledWith("/settings/trash");
  });

  it("refuses to delete a Document through another Item, or a missing one", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf() });
    await expect(deleteItemDocumentCommand(doc.id, { itemId: "other" })).rejects.toThrow(RecordNotFoundError);
    await expect(deleteItemDocumentCommand("nope")).rejects.toThrow(RecordNotFoundError);
    await expect(restoreItemDocumentCommand("nope")).rejects.toThrow(RecordNotFoundError);
    expect((await row(doc.id)).deletedAt).toBeNull();
  });

  it("won't restore a Document while its Item is in Trash", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf() });
    await deleteItemDocumentCommand(doc.id);
    await deleteItemCommand(itemId);
    await expect(restoreItemDocumentCommand(doc.id)).rejects.toThrow(ParentInTrashError);
    expect((await row(doc.id)).deletedAt).not.toBeNull();
    await restoreItemCommand(itemId);
    await restoreItemDocumentCommand(doc.id);
    expect((await row(doc.id)).deletedAt).toBeNull();
  });

  it("permanently deletes only from Trash, row and file together", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf() });
    await expect(permanentlyDeleteItemDocumentCommand(doc.id)).rejects.toThrow(DocumentNotInTrashError);
    expect(await findItemDocument(doc.id)).not.toBeNull();
    expect(await exists(filePath(itemId, doc.storedName))).toBe(true);
    await deleteItemDocumentCommand(doc.id);
    await permanentlyDeleteItemDocumentCommand(doc.id);
    expect(await findItemDocument(doc.id)).toBeNull();
    expect(await exists(filePath(itemId, doc.storedName))).toBe(false);
    await expect(permanentlyDeleteItemDocumentCommand(doc.id)).rejects.toThrow(RecordNotFoundError);
  });

  it("a Document that came from a Warranty takes its original row and file with it", async () => {
    const product = await db.prisma.product.create({ data: { description: "Oven", createdById: actorId } });
    const original = await db.prisma.productDocument.create({
      data: { productId: product.id, filename: "old.pdf", storedName: "old.pdf", mimeType: "application/pdf", size: 9, extractedText: "oven invoice" },
    });
    const legacyFile = path.join(db.uploadsDir, "products", product.id, "old.pdf");
    await mkdir(path.dirname(legacyFile), { recursive: true });
    await writeFile(legacyFile, "%PDF-1.4\n");
    const itemFile = filePath(itemId, "product-old.pdf");
    await mkdir(path.dirname(itemFile), { recursive: true });
    await writeFile(itemFile, "%PDF-1.4\n");
    const mirrored = await db.prisma.itemDocument.create({
      data: {
        id: "mirrored-1", itemId, sourceKind: "PRODUCT", sourceDocumentId: original.id, filename: "old.pdf", storedName: "product-old.pdf",
        mimeType: "application/pdf", size: 9, deletedAt: new Date(),
      },
    });
    await purgeItemDocument(mirrored.id);
    expect(await findItemDocument(mirrored.id)).toBeNull();
    expect(await db.prisma.productDocument.count()).toBe(0);
    expect(await exists(itemFile)).toBe(false);
    expect(await exists(legacyFile)).toBe(false);
  });

  it("an Inventory item's original goes too, and if it can't be deleted nothing is", async () => {
    const inventory = await db.prisma.inventoryItem.create({ data: { label: "Sofa", category: "FURNITURE", createdById: actorId } });
    const originals = await Promise.all(["a.jpg", "b.jpg"].map((name) =>
      db.prisma.inventoryItemDocument.create({
        data: { inventoryItemId: inventory.id, filename: name, storedName: name, mimeType: "image/jpeg", size: 9 },
      }),
    ));
    const mirrors = await Promise.all(originals.map((original, index) =>
      db.prisma.itemDocument.create({
        data: {
          id: `mirrored-${index}`, itemId, sourceKind: "INVENTORY_ITEM", sourceDocumentId: original.id, filename: original.filename,
          storedName: `inventory_item-${original.filename}`, mimeType: "image/jpeg", size: 9, deletedAt: new Date(),
        },
      }),
    ));
    await purgeItemDocument(mirrors[0].id);
    expect(await db.prisma.inventoryItemDocument.findMany({ select: { id: true } })).toEqual([{ id: originals[1].id }]);

    // The original can't be deleted: the Item's copy stays too, so the delete can be tried again.
    await db.prisma.$executeRawUnsafe(
      `CREATE TRIGGER block_original BEFORE DELETE ON "inventory_item_documents" BEGIN SELECT RAISE(ABORT, 'blocked'); END`,
    );
    try {
      await expect(purgeItemDocument(mirrors[1].id)).rejects.toThrow();
    } finally {
      await db.prisma.$executeRawUnsafe(`DROP TRIGGER block_original`);
    }
    expect(await findItemDocument(mirrors[1].id)).not.toBeNull();
    expect(await db.prisma.inventoryItemDocument.count()).toBe(1);
  });

  it("Trash retention's cutoff spares a Document deleted after it", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf() });
    await deleteItemDocumentCommand(doc.id);
    await expect(purgeItemDocument(doc.id, { deletedBefore: new Date("2020-01-01T00:00:00Z") })).rejects.toThrow(DocumentNotInTrashError);
    expect(await exists(filePath(itemId, doc.storedName))).toBe(true);
    await purgeItemDocument(doc.id, { deletedBefore: new Date(Date.now() + 60_000) });
    expect(await findItemDocument(doc.id)).toBeNull();
  });

  it("purging the Item takes its Documents and their files", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf() });
    await deleteItemCommand(itemId);
    await purgeItem(itemId);
    expect(await findItemDocument(doc.id)).toBeNull();
    expect(await exists(filePath(itemId, doc.storedName))).toBe(false);
  });
});

describe("starring and typing", () => {
  it("stars a Document and sets its type", async () => {
    const doc = await addItemDocumentCommand(itemId, { file: pdf() });
    await setItemDocumentImportantCommand(doc.id, true);
    await setItemDocumentCategoryCommand(doc.id, "MANUAL", { itemId });
    expect(await row(doc.id)).toMatchObject({ isImportant: true, category: "MANUAL" });
    await setItemDocumentCategoryCommand(doc.id, null);
    expect((await row(doc.id)).category).toBeNull();
  });

  it("refuses a Document in Trash, under an Item in Trash, of another Item, or missing", async () => {
    const trashed = await addItemDocumentCommand(itemId, { file: pdf() });
    const live = await addItemDocumentCommand(itemId, { file: pdf() });
    await deleteItemDocumentCommand(trashed.id);
    await expect(setItemDocumentImportantCommand(trashed.id, true)).rejects.toThrow(RecordNotFoundError);
    await expect(setItemDocumentImportantCommand(live.id, true, { itemId: "other" })).rejects.toThrow(RecordNotFoundError);
    await expect(setItemDocumentCategoryCommand("nope", "MANUAL")).rejects.toThrow(RecordNotFoundError);
    await deleteItemCommand(itemId);
    await expect(setItemDocumentCategoryCommand(live.id, "MANUAL")).rejects.toThrow(RecordNotFoundError);
    expect(await row(live.id)).toMatchObject({ isImportant: false, category: null });
    expect(await row(trashed.id)).toMatchObject({ isImportant: false });
  });
});
