// #458 — a Contract still in the retired Warranty Category is moved to an
// Item when someone asks: details, Documents and sent Reminders go across,
// and the Contract goes to Trash so nothing is lost.
import { existsSync } from "fs";
import fs, { mkdir, readdir, readFile, writeFile } from "fs/promises";
import path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { keepWarrantyContract, moveWarrantyContractToItem } from "@/lib/actions/contracts";
import { setAppSetting } from "@/lib/appSettings";
import { restoreContractCommand } from "@/lib/commands/contracts";
import { RecordNotFoundError, StaleEditError } from "@/lib/commands/shared";
import { moveWarrantyContractToItemCommand, warrantyContractStays } from "@/lib/commands/warrantyContractMove";
import { ITEMS_CANONICAL_SETTING, ItemsNotCanonicalError } from "@/lib/items/canonical";
import { buildWarrantyContractsItem } from "@/lib/needsAttention";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));
const redirected = vi.hoisted(() => ({ to: vi.fn((url: string) => { throw new Error(`redirect:${url}`); }) }));
vi.mock("next/navigation", () => ({ redirect: redirected.to, notFound: vi.fn() }));

const db = setupTestDb();
let actorId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
  session.user = { id: actorId, role: "MEMBER" };
  await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
});

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

async function warrantyContract(data: object = {}) {
  return db.prisma.contract.create({
    data: {
      title: "Fridge extended cover", category: "WARRANTY", provider: "Good Guys", contractNumber: "W-77", contactPhone: "1300 000 000",
      startDate: day("2028-03-01"), endDate: day("2031-03-01"), renewalType: "FIXED_TERM", cost: 199, currency: "AUD", billingFrequency: "ONE_OFF",
      notes: "Covers the compressor", reminderDaysBefore: "30,7", createdById: actorId, ...data,
    },
  });
}

async function document(contractId: string, name: string, data: object = {}) {
  const dir = path.join(db.uploadsDir, contractId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, name), `bytes of ${name}`);
  return db.prisma.document.create({ data: { contractId, filename: `${name} (shown)`, storedName: name, mimeType: "application/pdf", size: 9, extractionStatus: "COMPLETED", ...data } });
}

const items = () => db.prisma.item.findMany({ include: { warranty: true, documents: { orderBy: { uploadedAt: "asc" } } } });

describe("moving a Warranty contract to an Item", () => {
  it("carries its details, Documents and sent Reminders, and puts the Contract in Trash", async () => {
    const contract = await warrantyContract();
    const first = await document(contract.id, "a.pdf", { extractedText: "the cover", isImportant: true, uploadedAt: day("2028-03-01") });
    await document(contract.id, "b.pdf", { supersedesId: first.id, uploadedAt: day("2028-03-02") });
    await document(contract.id, "c.pdf", { deletedAt: day("2028-04-01"), uploadedAt: day("2028-03-03") });
    await db.prisma.notificationLog.create({ data: { ownerType: "CONTRACT", ownerId: contract.id, field: "endDate", channel: "EMAIL", thresholdDays: 30, dueDate: day("2031-03-01") } });

    const itemId = await moveWarrantyContractToItemCommand(contract.id, actorId);

    const [item] = await items();
    expect(item).toMatchObject({
      id: itemId, description: "Fridge extended cover", vendor: "Good Guys", price: 199, currency: "AUD",
      notes: "Covers the compressor\nContract number: W-77\nContact: 1300 000 000",
    });
    expect(item.purchaseDate).toEqual(day("2028-03-01"));
    expect(item.warranty).toMatchObject({ endDate: day("2031-03-01"), reminderDaysBefore: "30,7" });
    expect(item.documents.map((doc) => [doc.filename, doc.sourceKind, doc.isImportant, doc.deletedAt != null])).toEqual([
      ["a.pdf (shown)", "CONTRACT", true, false],
      ["b.pdf (shown)", "CONTRACT", false, false],
      ["c.pdf (shown)", "CONTRACT", false, true],
    ]);
    expect(item.documents[0].extractedText).toBe("the cover");
    expect(item.documents[1].supersedesId).toBe(item.documents[0].id);
    for (const name of ["a.pdf", "b.pdf", "c.pdf"]) {
      expect(await readFile(path.join(db.uploadsDir, "items", itemId, name), "utf8")).toBe(`bytes of ${name}`);
      // Copied, not moved: the Contract in Trash keeps its files.
      expect(existsSync(path.join(db.uploadsDir, contract.id, name))).toBe(true);
    }
    expect(await db.prisma.notificationLog.findMany({ where: { ownerType: "ITEM", ownerId: itemId } })).toMatchObject([
      { field: "warrantyEndDate", channel: "EMAIL", thresholdDays: 30, dueDate: day("2031-03-01") },
    ]);
    // Moved, not copied: one delivery stays one row in the household's reminder health.
    expect(await db.prisma.notificationLog.count()).toBe(1);
    const moved = await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id }, include: { documents: true } });
    expect(moved.deletedAt).toBeInstanceOf(Date);
    expect(moved.documents).toHaveLength(3);
  });

  it("is refused for cover that is billed regularly, which stays a Contract", async () => {
    const contract = await warrantyContract({ billingFrequency: "MONTHLY", cost: 12.5 });
    expect(await moveWarrantyContractToItem(contract.id)).toEqual({ error: "Cover that is billed regularly can't be moved to items. Keep it as a contract instead." });
    expect(await db.prisma.item.count()).toBe(0);
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } })).deletedAt).toBeNull();
  });

  it("is refused, with nothing cut, when the notes wouldn't fit on the Item", async () => {
    const contract = await warrantyContract({ notes: "x".repeat(5000) });
    expect(await moveWarrantyContractToItem(contract.id)).toEqual({ error: "This contract's notes are too long to move. Shorten them by 44 characters, or keep it as a contract." });
    expect(await db.prisma.item.count()).toBe(0);
    await db.prisma.contract.update({ where: { id: contract.id }, data: { notes: "x".repeat(4956) } });
    await moveWarrantyContractToItemCommand(contract.id, actorId);
    const [item] = await items();
    expect(item.notes).toHaveLength(5000);
    expect(item.notes?.endsWith("x\nContract number: W-77\nContact: 1300 000 000")).toBe(true);
  });

  it("carries a Document whose file is already missing", async () => {
    const contract = await warrantyContract();
    await db.prisma.document.create({ data: { contractId: contract.id, filename: "lost.pdf", storedName: "lost.pdf", mimeType: "application/pdf", size: 1 } });
    await moveWarrantyContractToItemCommand(contract.id, actorId);
    expect((await items())[0].documents.map((doc) => doc.filename)).toEqual(["lost.pdf"]);
  });

  it("is refused for another Category, a Contract in Trash, and before Items are switched on", async () => {
    const other = await warrantyContract({ category: "OTHER" });
    await expect(moveWarrantyContractToItemCommand(other.id, actorId)).rejects.toThrow("Only a contract in the warranty category");
    const trashed = await warrantyContract({ deletedAt: new Date() });
    await expect(moveWarrantyContractToItemCommand(trashed.id, actorId)).rejects.toThrow(RecordNotFoundError);
    await expect(moveWarrantyContractToItemCommand("no-such-id", actorId)).rejects.toThrow(RecordNotFoundError);
    await setAppSetting(ITEMS_CANONICAL_SETTING, "0");
    const live = await warrantyContract();
    await expect(moveWarrantyContractToItemCommand(live.id, actorId)).rejects.toThrow(ItemsNotCanonicalError);
    expect(await db.prisma.item.count()).toBe(0);
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: live.id } })).deletedAt).toBeNull();
  });

  it("can't be moved twice: restored from Trash, the Contract is under Other", async () => {
    const contract = await warrantyContract();
    await document(contract.id, "a.pdf");
    await moveWarrantyContractToItemCommand(contract.id, actorId);
    await restoreContractCommand(contract.id);
    expect(await moveWarrantyContractToItem(contract.id)).toEqual({ error: "Only a contract in the warranty category can be moved to items." });
    expect(await db.prisma.item.count()).toBe(1);
  });

  it("is refused for a cancelled Contract, which sends no Reminders", async () => {
    const contract = await warrantyContract({ status: "CANCELLED" });
    expect(await moveWarrantyContractToItem(contract.id)).toEqual({ error: "A cancelled contract can't be moved to items. Keep it as a contract instead." });
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("carries a running Snooze, what an Item has no field for, and each Document's kind", async () => {
    const vehicle = await db.prisma.vehicle.create({ data: { label: "Ute", createdById: actorId } });
    const lost = await db.prisma.property.create({ data: { label: "Old flat", deletedAt: new Date(), createdById: actorId } });
    const until = new Date(Date.now() + 5 * 86_400_000);
    const contract = await warrantyContract({
      notes: "Kept", renewalType: "AUTO_RENEW", noticePeriodDays: 30, isTaxDeductible: true, vehicleId: vehicle.id, propertyId: lost.id,
      snoozedUntil: until, snoozedFor: "contract:2031-03-01:30", snoozedById: actorId,
    });
    await document(contract.id, "front.jpg", { category: "PHOTO" });
    await moveWarrantyContractToItemCommand(contract.id, actorId);

    const [item] = await items();
    expect(item.warranty).toMatchObject({ snoozedUntil: until, snoozedFor: "warranty:2031-03-01", snoozedById: actorId });
    expect(item.notes).toBe("Kept\nContract number: W-77\nContact: 1300 000 000\nRenews automatically\nNotice period: 30 days\nTax deductible\nVehicle: Ute");
    expect([item.propertyId, item.documents[0].kind]).toEqual([null, "PHOTO"]);
  });

  it("doesn't bring back a Snooze that ended when the Contract's end date moved", async () => {
    const contract = await warrantyContract({ snoozedUntil: new Date(Date.now() + 5 * 86_400_000), snoozedFor: "contract:2030-01-01:30", snoozedById: actorId });
    await moveWarrantyContractToItemCommand(contract.id, actorId);
    expect((await items())[0].warranty).toMatchObject({ snoozedUntil: null, snoozedFor: null, snoozedById: null });
  });

  it("carries a Snooze that is still running on the household's day, and not one that ended on it", async () => {
    // 00:30 UTC on 2 Jan is still 1 Jan in Los Angeles, so a Snooze until 2 Jan is running there.
    await setAppSetting("household.timezone", "America/Los_Angeles");
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2029-01-02T00:30:00Z") });
    try {
      const running = await warrantyContract({ snoozedUntil: day("2029-01-02"), snoozedFor: "contract:2031-03-01:", snoozedById: actorId });
      const ended = await warrantyContract({ title: "Ended", snoozedUntil: day("2029-01-01"), snoozedFor: "contract:2031-03-01:", snoozedById: actorId });
      const runningId = await moveWarrantyContractToItemCommand(running.id, actorId);
      const endedId = await moveWarrantyContractToItemCommand(ended.id, actorId);
      expect(await db.prisma.warranty.findUniqueOrThrow({ where: { itemId: runningId } })).toMatchObject({ snoozedUntil: day("2029-01-02"), snoozedFor: "warranty:2031-03-01" });
      expect(await db.prisma.warranty.findUniqueOrThrow({ where: { itemId: endedId } })).toMatchObject({ snoozedUntil: null, snoozedFor: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it("is refused as stale when the Contract is Snoozed while its files are copied", async () => {
    const contract = await warrantyContract();
    await document(contract.id, "a.pdf");
    const copyFile = fs.copyFile.bind(fs);
    const spy = vi.spyOn(fs, "copyFile").mockImplementationOnce(async (...args) => {
      // As the Snooze command does: the Contract's updatedAt stays as it was.
      await db.prisma.contract.update({ where: { id: contract.id }, data: { snoozedUntil: day("2030-01-01"), snoozedFor: "contract:2031-03-01:", updatedAt: contract.updatedAt } });
      return copyFile(...args);
    });
    await expect(moveWarrantyContractToItemCommand(contract.id, actorId)).rejects.toThrow(StaleEditError);
    spy.mockRestore();
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("is refused while the Contract's scanned details are waiting to be checked", async () => {
    const contract = await warrantyContract({ extractionPending: true });
    expect(await moveWarrantyContractToItem(contract.id)).toEqual({ error: "Check this contract's scanned details first, then move it." });
    expect(await db.prisma.item.count()).toBe(0);
  });

  it("is refused as stale when a Document changes while its files are copied", async () => {
    const contract = await warrantyContract();
    const doc = await document(contract.id, "a.pdf");
    const itemFolders = () => readdir(path.join(db.uploadsDir, "items")).catch(() => []);
    const before = await itemFolders();
    const copyFile = fs.copyFile.bind(fs);
    const spy = vi.spyOn(fs, "copyFile").mockImplementationOnce(async (...args) => {
      await db.prisma.document.update({ where: { id: doc.id }, data: { deletedAt: new Date() } });
      return copyFile(...args);
    });
    await expect(moveWarrantyContractToItemCommand(contract.id, actorId)).rejects.toThrow(StaleEditError);
    spy.mockRestore();
    expect(await db.prisma.item.count()).toBe(0);
    expect(await itemFolders()).toEqual(before);
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } })).deletedAt).toBeNull();
  });

  it("leaves the Contract as it was, and no files behind, when the write fails", async () => {
    const contract = await warrantyContract();
    const doc = await document(contract.id, "a.pdf");
    // Another Item's Document already claims this source, so the write is refused.
    const taken = await db.prisma.item.create({ data: { description: "Other", createdById: actorId } });
    await db.prisma.itemDocument.create({ data: { itemId: taken.id, sourceKind: "CONTRACT", sourceDocumentId: doc.id, filename: "x", storedName: "x", mimeType: "application/pdf", size: 1 } });

    const itemFolders = () => readdir(path.join(db.uploadsDir, "items")).catch(() => []);
    const before = await itemFolders();
    await expect(moveWarrantyContractToItemCommand(contract.id, actorId)).rejects.toThrow();

    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } })).deletedAt).toBeNull();
    expect(await db.prisma.item.count()).toBe(1);
    expect(await itemFolders()).toEqual(before);
  });
});

describe("the two answers on a Warranty contract", () => {
  it("Move to items opens the new Item", async () => {
    const contract = await warrantyContract();
    await expect(moveWarrantyContractToItem(contract.id)).rejects.toThrow(/^redirect:\/items\//);
    expect(await db.prisma.item.count()).toBe(1);
  });

  it("reports a refusal instead of moving", async () => {
    expect(await moveWarrantyContractToItem("no-such-id")).toEqual({ error: "Contract not found." });
    await setAppSetting(ITEMS_CANONICAL_SETTING, "0");
    const contract = await warrantyContract();
    expect(await moveWarrantyContractToItem(contract.id)).toEqual({ error: "Items aren't switched on yet." });
  });

  it("Keep as a contract files it under Other", async () => {
    const contract = await warrantyContract();
    expect(await keepWarrantyContract(contract.id)).toEqual({ success: "Kept as a contract." });
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } })).category).toBe("OTHER");
  });

  it("Keep as a contract is only an answer for a Warranty contract", async () => {
    const other = await warrantyContract({ category: "CAR_INSURANCE" });
    expect(await keepWarrantyContract(other.id)).toEqual({ error: "This contract isn't in the warranty category." });
    expect(await keepWarrantyContract("no-such-id")).toEqual({ error: "Contract not found." });
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: other.id } })).category).toBe("CAR_INSURANCE");
  });

  it("refuses a read-only member and a signed-out request", async () => {
    const contract = await warrantyContract();
    session.user = { id: actorId, role: "READONLY" };
    await expect(moveWarrantyContractToItem(contract.id)).rejects.toThrow("read-only");
    await expect(keepWarrantyContract(contract.id)).rejects.toThrow("read-only");
    session.user = null;
    await expect(moveWarrantyContractToItem(contract.id)).rejects.toThrow("Not signed in");
    await expect(keepWarrantyContract(contract.id)).rejects.toThrow("Not signed in");
    expect(await db.prisma.item.count()).toBe(0);
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } })).category).toBe("WARRANTY");
  });
});

describe("which Warranty contracts can only be kept", () => {
  it("is a cancelled one, and cover billed regularly", () => {
    expect(warrantyContractStays({ status: "ACTIVE", billingFrequency: "ONE_OFF" })).toBeNull();
    expect(warrantyContractStays({ status: "ACTIVE", billingFrequency: null })).toBeNull();
    expect(warrantyContractStays({ status: "ACTIVE", billingFrequency: "ANNUALLY" })).toBe("recurring");
    expect(warrantyContractStays({ status: "CANCELLED", billingFrequency: "ANNUALLY" })).toBe("cancelled");
  });
});

describe("the Needs attention row", () => {
  it("counts the Contracts still waiting, and goes when there are none", () => {
    expect(buildWarrantyContractsItem(0)).toEqual([]);
    expect(buildWarrantyContractsItem(1)[0]).toMatchObject({ title: "1 contract looks like a warranty", href: "/contracts?category=WARRANTY", group: "housekeeping" });
    expect(buildWarrantyContractsItem(3)[0].title).toBe("3 contracts look like warranties");
  });
});
