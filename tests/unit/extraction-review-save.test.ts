// #1001: a save that confirms a scan on the spot (Save on the form, or an
// Upload/Inbox row that counts as reviewed) marks its scanned fields as
// reviewed, so they don't come back in a later review of the same record.
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { updateContract } from "@/lib/actions/contracts";
import { updateProduct } from "@/lib/actions/products";
import { importContract, importProduct } from "@/lib/actions/import";
import { getPendingExtractionReview } from "@/lib/documents/extractionReview";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
// The actions redirect() after a successful save; a no-op lets them return.
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();
let actorId: string;

beforeEach(async () => {
  actorId = (await createTestUser()).id;
  vi.mocked(auth).mockResolvedValue({ user: { id: actorId, role: "MEMBER" } } as never);
});

function form(values: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(values)) fd.append(key, value);
  return fd;
}

// What the forms send after a scan: Save confirms it, "Save for later
// review" doesn't.
function scanned(fields: Record<string, string>, confirmed: boolean) {
  return {
    extractionUsed: "1",
    confirmExtraction: confirmed ? "1" : "0",
    extractionReviewFields: JSON.stringify(
      Object.entries(fields).map(([fieldName, value]) => ({ fieldName, value, source: "heuristic", confidence: 0.8 })),
    ),
  };
}

const CONTRACT = {
  title: "Power",
  category: "OTHER",
  provider: "Acme",
  renewalType: "MANUAL_RENEWAL",
  currency: "AUD",
  endDate: "2027-06-01",
};
const PRODUCT = { description: "Dishwasher", currency: "AUD", warrantyEndDate: "2028-01-01" };

const pendingNames = async (ownerType: "CONTRACT" | "PRODUCT", id: string) =>
  (await getPendingExtractionReview(ownerType, id)).map((f) => f.fieldName).sort();
const rows = (ownerId: string) => db.prisma.extractionReviewField.findMany({ where: { ownerId }, orderBy: { fieldName: "asc" } });

describe("a Contract's scanned fields", () => {
  it("from a save that confirmed them don't come back in a later review", async () => {
    const { id } = await importContract(form({ ...CONTRACT, ...scanned({ endDate: "2027-06-01" }, true) }));
    if (!id) throw new Error("not saved");
    expect(await rows(id)).toMatchObject([{ fieldName: "endDate", reviewedById: actorId }]);
    expect((await rows(id))[0].reviewedAt).toBeInstanceOf(Date);

    // The end date is then typed by hand, and a later scan fills the cost.
    await updateContract(id, {}, form({ ...CONTRACT, endDate: "2027-09-01" }));
    await updateContract(id, {}, form({ ...CONTRACT, endDate: "2027-09-01", cost: "45", ...scanned({ cost: "45" }, false) }));

    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id } })).extractionPending).toBe(true);
    expect(await pendingNames("CONTRACT", id)).toEqual(["cost"]);
  });

  it("left for later are all marked reviewed by a later save that confirms", async () => {
    const { id } = await importContract(form({ ...CONTRACT, ...scanned({ endDate: "2027-06-01" }, false) }));
    if (!id) throw new Error("not saved");
    expect(await pendingNames("CONTRACT", id)).toEqual(["endDate"]);

    await updateContract(id, {}, form({ ...CONTRACT, cost: "45", ...scanned({ cost: "45" }, true) }));

    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id } })).extractionPending).toBe(false);
    expect((await rows(id)).map((r) => [r.fieldName, r.reviewedById])).toEqual([
      ["cost", actorId],
      ["endDate", actorId],
    ]);
  });

  it("stay waiting through an edit that didn't scan anything", async () => {
    const { id } = await importContract(form({ ...CONTRACT, ...scanned({ endDate: "2027-06-01" }, false) }));
    if (!id) throw new Error("not saved");
    await updateContract(id, {}, form({ ...CONTRACT, provider: "Acme Energy" }));
    expect(await pendingNames("CONTRACT", id)).toEqual(["endDate"]);
  });

  it("scanned again and left for later are waiting again", async () => {
    const { id } = await importContract(form({ ...CONTRACT, ...scanned({ endDate: "2027-06-01" }, true) }));
    if (!id) throw new Error("not saved");
    await updateContract(id, {}, form({ ...CONTRACT, endDate: "2028-06-01", ...scanned({ endDate: "2028-06-01" }, false) }));
    expect(await rows(id)).toMatchObject([{ fieldName: "endDate", reviewedAt: null, reviewedById: null }]);
  });

  it("left for later with every scanned value typed over write nothing, and the record is still held", async () => {
    const { id } = await importContract(form({ ...CONTRACT, extractionUsed: "1", confirmExtraction: "0" }));
    if (!id) throw new Error("not saved");
    expect(await rows(id)).toEqual([]);
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id } })).extractionPending).toBe(true);
  });
});

describe("a Warranty's scanned fields", () => {
  it("from a save that confirmed them don't come back in a later review", async () => {
    const { id } = await importProduct(form({ ...PRODUCT, ...scanned({ warrantyEndDate: "2028-01-01" }, true) }));
    if (!id) throw new Error("not saved");

    await updateProduct(id, {}, form({ ...PRODUCT, warrantyEndDate: "2028-03-01" }));
    await updateProduct(id, {}, form({ ...PRODUCT, warrantyEndDate: "2028-03-01", price: "6499", ...scanned({ price: "6499" }, false) }));

    expect((await db.prisma.product.findUniqueOrThrow({ where: { id } })).extractionPending).toBe(true);
    expect(await pendingNames("PRODUCT", id)).toEqual(["price"]);
  });
});

describe("clean-up migration", () => {
  it("marks fields left waiting on a confirmed record as reviewed, and leaves a held record's alone", async () => {
    const stale = async (ownerType: "CONTRACT" | "PRODUCT", ownerId: string, fieldName: string) =>
      db.prisma.extractionReviewField.create({
        data: {
          ownerType,
          ownerId,
          contractId: ownerType === "CONTRACT" ? ownerId : null,
          productId: ownerType === "PRODUCT" ? ownerId : null,
          fieldName,
          source: "heuristic",
        },
      });
    const confirmed = await importContract(form(CONTRACT));
    const held = await importContract(form({ ...CONTRACT, ...scanned({ endDate: "2027-06-01" }, false) }));
    const confirmedProduct = await importProduct(form(PRODUCT));
    const heldProduct = await importProduct(form({ ...PRODUCT, ...scanned({ price: "6499" }, false) }));
    if (!confirmed.id || !held.id || !confirmedProduct.id || !heldProduct.id) throw new Error("not saved");
    // As the old code left them: waiting, on records that aren't held.
    await stale("CONTRACT", confirmed.id, "endDate");
    await stale("PRODUCT", confirmedProduct.id, "price");

    const sql = readFileSync(
      path.join(process.cwd(), "prisma/migrations/20261225160000_review_fields_confirmed_on_save/migration.sql"),
      "utf8",
    );
    for (const statement of sql.replace(/^\s*--.*$/gm, "").split(";").map((s) => s.trim()).filter(Boolean)) {
      await db.prisma.$executeRawUnsafe(statement);
    }

    for (const id of [confirmed.id, confirmedProduct.id]) {
      const [row] = await rows(id);
      expect(row.reviewedAt).toEqual(row.updatedAt);
    }
    expect(await pendingNames("CONTRACT", held.id)).toEqual(["endDate"]);
    expect(await pendingNames("PRODUCT", heldProduct.id)).toEqual(["price"]);
  });
});
