// #380 part C: the Quick check screen and its "Confirm all" list and confirm
// Items once Items are switched on, and Warranties until then.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { confirmAllExtractions } from "@/lib/actions/review";
import { setAppSetting } from "@/lib/appSettings";
import { createItemCommand, deleteItemCommand } from "@/lib/commands/items";
import { createProductCommand } from "@/lib/commands/products";
import { quickCheckRecords } from "@/lib/documents/quickCheckRecords";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { itemSchema } from "@/lib/validation/item";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();
let userId: string;
const signIn = (role = "MEMBER") => vi.mocked(auth).mockResolvedValue({ user: { id: userId, role } } as never);

beforeEach(async () => {
  userId = (await createTestUser()).id;
  signIn();
});

async function pendingItem(description: string, warrantyEndDate?: string) {
  const item = await createItemCommand(
    itemSchema.parse({ description, manufacturer: "Washco", hasWarranty: Boolean(warrantyEndDate), warrantyEndDate }),
    userId,
    { extractionPending: true },
  );
  if (warrantyEndDate) {
    await db.prisma.extractionReviewField.create({
      data: { ownerType: "ITEM", ownerId: item.id, itemId: item.id, fieldName: "warrantyEndDate", value: warrantyEndDate, source: "ocr" },
    });
  }
  return db.prisma.item.findUniqueOrThrow({ where: { id: item.id }, include: { warranty: true } });
}

function form(rows: { kind?: string; id: string; title: string; version?: string; warrantyEndDate?: string }[]) {
  const fd = new FormData();
  for (const row of rows) {
    const prefix = `${row.kind ?? "ITEM"}:${row.id}:`;
    fd.append("record", prefix.slice(0, -1));
    fd.set(`${prefix}label`, row.title);
    if (row.version) fd.set(`${prefix}version`, row.version);
    if (row.warrantyEndDate) fd.set(`${prefix}reviewField:warrantyEndDate`, row.warrantyEndDate);
  }
  return fd;
}

describe("before the switch-over", () => {
  it("lists the Warranty, not its staged Item, and refuses to confirm an Item", async () => {
    const product = await createProductCommand(productSchema.parse({ description: "Dishwasher" }), userId, { extractionPending: true });
    expect((await quickCheckRecords()).map((r) => [r.kind, r.id, r.href])).toEqual([["PRODUCT", product.id, `/products/${product.id}`]]);

    const staged = await db.prisma.item.findFirstOrThrow({ where: { legacyProductId: product.id } });
    const result = await confirmAllExtractions(null, form([{ id: staged.id, title: "Dishwasher" }]));
    expect(result?.error).toContain("Dishwasher: Items aren't switched on yet.");
    expect((await db.prisma.product.findUniqueOrThrow({ where: { id: product.id } })).extractionPending).toBe(true);
  });
});

describe("once Items are switched on", () => {
  beforeEach(() => setAppSetting(ITEMS_CANONICAL_SETTING, "1"));

  it("lists Items held for review, with or without a Warranty, and no Warranty left in the old table", async () => {
    const product = await createProductCommand(productSchema.parse({ description: "Old" }), userId, { extractionPending: true }).catch(() => null);
    expect(product).toBeNull(); // the old command refuses now
    const kettle = await pendingItem("Kettle", "2031-05-01");
    const drill = await pendingItem("Drill");
    await db.prisma.item.update({ where: { id: kettle.id }, data: { createdAt: new Date("2026-01-01") } });
    await pendingItem("In Trash").then((item) => deleteItemCommand(item.id));
    await pendingItem("Archived").then((item) => db.prisma.item.update({ where: { id: item.id }, data: { archivedAt: new Date() } }));

    const records = await quickCheckRecords();
    expect(records.map((r) => [r.kind, r.title, r.href])).toEqual([
      ["ITEM", "Drill", `/items/${drill.id}`],
      ["ITEM", "Kettle", `/items/${kettle.id}`],
    ]);
    const listed = records.find((r) => r.id === kettle.id)!;
    expect(listed).toMatchObject({ subtitle: "Washco" });
    expect(listed.fields).toMatchObject([{ fieldName: "warrantyEndDate", currentValue: "2031-05-01" }]);
  });

  it("doesn't ask for a warranty end date on an Item without a Warranty", async () => {
    const drill = await pendingItem("Drill");
    await db.prisma.extractionReviewField.createMany({
      data: ["warrantyEndDate", "price"].map((fieldName) => ({
        ownerType: "ITEM" as const, ownerId: drill.id, itemId: drill.id, fieldName, value: "1", source: "ocr",
      })),
    });
    const [record] = await quickCheckRecords();
    expect(record.fields.map((f) => f.fieldName)).toEqual(["price"]);
    expect(await confirmAllExtractions(null, form([{ id: drill.id, title: "Drill" }]))).toEqual({ success: "1 record confirmed." });
    expect(await db.prisma.warranty.count({ where: { itemId: drill.id } })).toBe(0);
  });

  it("keeps an Item whose correction doesn't validate, saying why", async () => {
    const kettle = await pendingItem("Kettle", "2031-05-01");
    await db.prisma.item.update({ where: { id: kettle.id }, data: { purchaseDate: new Date("2030-01-01") } });
    const result = await confirmAllExtractions(null, form([{ id: kettle.id, title: "Kettle", warrantyEndDate: "2029-01-01" }]));
    expect(result?.error).toContain("Kettle: Warranty end date can't be before the purchase date.");
    expect((await db.prisma.item.findUniqueOrThrow({ where: { id: kettle.id } })).extractionPending).toBe(true);
  });

  it("tells a page loaded before the switch-over that its Warranty has moved", async () => {
    const result = await confirmAllExtractions(null, form([{ kind: "PRODUCT", id: "old-product", title: "Dishwasher" }]));
    expect(result?.error).toContain("Dishwasher: This record has moved to your items. Open it from there.");
    expect(await db.prisma.item.count({ where: { extractionPending: false } })).toBe(0);
  });

  it("Confirm all confirms each Item with the correction typed there", async () => {
    const kettle = await pendingItem("Kettle", "2031-05-01");
    const drill = await pendingItem("Drill");
    const result = await confirmAllExtractions(
      null,
      form([
        { id: kettle.id, title: "Kettle", version: kettle.updatedAt.toISOString(), warrantyEndDate: "2032-01-15" },
        { id: drill.id, title: "Drill", version: drill.updatedAt.toISOString() },
      ]),
    );
    expect(result).toEqual({ success: "2 records confirmed." });
    const saved = await db.prisma.item.findUniqueOrThrow({ where: { id: kettle.id }, include: { warranty: true } });
    expect(saved.extractionPending).toBe(false);
    expect(saved.warranty?.endDate?.toISOString().slice(0, 10)).toBe("2032-01-15");
    expect(await db.prisma.extractionReviewField.count({ where: { ownerType: "ITEM", reviewedAt: null } })).toBe(0);
    expect(await quickCheckRecords()).toEqual([]);
  });

  it("keeps an Item changed since the page loaded, and says an Item in Trash is gone", async () => {
    const kettle = await pendingItem("Kettle", "2031-05-01");
    const gone = await pendingItem("Toaster");
    await deleteItemCommand(gone.id);
    const result = await confirmAllExtractions(
      null,
      form([
        { id: kettle.id, title: "Kettle", version: new Date(kettle.updatedAt.getTime() - 1000).toISOString() },
        { id: gone.id, title: "Toaster" },
        { id: "missing", title: "Nothing" },
      ]),
    );
    expect(result?.error).toContain("0 confirmed.");
    expect(result?.error).toContain("Toaster, Nothing were deleted since this page loaded.");
    expect(result?.error).toContain("Kettle: someone changed it since this page loaded");
    expect((await db.prisma.item.findUniqueOrThrow({ where: { id: kettle.id } })).extractionPending).toBe(true);
  });

  it("refuses a read-only member and a signed-out visitor", async () => {
    const kettle = await pendingItem("Kettle", "2031-05-01");
    signIn("READONLY");
    await expect(confirmAllExtractions(null, form([{ id: kettle.id, title: "Kettle" }]))).rejects.toThrow("read-only");
    vi.mocked(auth).mockResolvedValue(null as never);
    await expect(confirmAllExtractions(null, form([{ id: kettle.id, title: "Kettle" }]))).rejects.toThrow("Not signed in");
    expect((await db.prisma.item.findUniqueOrThrow({ where: { id: kettle.id } })).extractionPending).toBe(true);
  });
});
