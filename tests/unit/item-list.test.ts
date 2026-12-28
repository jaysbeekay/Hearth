// #380 part C: the Items list's reader. Every Item not in Trash, with or
// without a Warranty, under the Warranties list's search and chips, each
// chip's count the length of the list it opens.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { getDueContext, setAppSetting } from "@/lib/appSettings";
import { addItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { setItemDocumentImportantCommand } from "@/lib/commands/itemDocuments";
import { createItemCommand, deleteItemCommand } from "@/lib/commands/items";
import { createProductCommand } from "@/lib/commands/products";
import { productSchema } from "@/lib/validation/product";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { itemListCounts, itemListRows } from "@/lib/items/itemList";
import { loadDueSelection } from "@/lib/listDue";
import { parseListFilters } from "@/lib/recordFilters";
import { itemSchema } from "@/lib/validation/item";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const { prisma } = setupTestDb();
const NOW = new Date("2026-06-15T10:00:00Z");
const pdf = () => new File(["%PDF-1.4\nreceipt\n"], "receipt.pdf", { type: "application/pdf" });

let userId: string;
const add = (fields: Record<string, unknown>, extra = {}) => createItemCommand(itemSchema.parse(fields), userId, extra);

async function list(query: Record<string, string> = {}) {
  const filters = parseListFilters(query);
  const due = await loadDueSelection(["warranty"], await getDueContext(NOW));
  const rows = await itemListRows(query.q, filters, due);
  return { rows, names: rows.map((r) => r.description), counts: await itemListCounts(query.q, filters, due) };
}

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  userId = (await createTestUser()).id;
  await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
  await add({ description: "Kettle", serialNumber: "K-1", hasWarranty: true, warrantyEndDate: "2026-06-30" }); // due soon
  await add({ description: "Toaster", manufacturer: "Breadco", hasWarranty: true, warrantyEndDate: "2026-01-10" }); // lapsed
  await add({ description: "Fridge", serialNumber: "F-1", hasWarranty: true, warrantyEndDate: "2030-01-01" }, { extractionPending: true });
  await add({ description: "Wok", hasWarranty: true }); // no end date
  const drill = await add({ description: "Drill", barcode: "123" }); // no Warranty
  await addItemDocumentCommand(drill.id, { file: pdf() });
  await deleteItemCommand((await add({ description: "In Trash", hasWarranty: true, warrantyEndDate: "2026-06-20" })).id);
});

describe("the Items list", () => {
  it("lists every Item not in Trash: by Warranty end date, then by name those with no end date or no Warranty", async () => {
    const { rows, names } = await list();
    expect(names).toEqual(["Toaster", "Kettle", "Fridge", "Drill", "Wok"]);
    const drill = rows.find((r) => r.description === "Drill")!;
    expect(drill).toMatchObject({ warrantyEndDate: null, item: { href: `/items/${drill.id}`, hasWarranty: false, missing: [] }, _count: { documents: 1 } });
    expect(rows.find((r) => r.description === "Wok")!.item).toMatchObject({
      hasWarranty: true,
      missing: ["No warranty end date", "No serial number or barcode"],
    });
  });

  it("searches the Item's own fields", async () => {
    expect((await list({ q: "bread" })).names).toEqual(["Toaster"]);
    expect((await list({ q: "K-1" })).names).toEqual(["Kettle"]);
    expect((await list({ q: "123" })).names).toEqual(["Drill"]);
    expect((await list({ q: "nothing" })).names).toEqual([]);
  });

  it("filters by each chip, and counts what each chip would list", async () => {
    expect((await list({ due: "soon" })).names).toEqual(["Kettle"]);
    expect((await list({ due: "lapsed" })).names).toEqual(["Toaster"]);
    expect((await list({ review: "1" })).names).toEqual(["Fridge"]);
    expect((await list({ missing: "details" })).names).toEqual(["Toaster", "Wok"]);
    expect((await list({ noDocument: "1" })).names).toEqual(["Toaster", "Kettle", "Fridge", "Wok"]);
    expect((await list()).counts).toEqual({ dueSoon: 1, lapsed: 1, review: 1, noDocument: 4, missingDetails: 2, important: 0 });
  });

  it("leaves an Archived Item out of the list and every count, and lists a starred Document's Item", async () => {
    const kettle = await prisma.item.findFirstOrThrow({ where: { description: "Kettle" } });
    await prisma.item.update({ where: { id: kettle.id }, data: { archivedAt: NOW } });
    const drill = await prisma.item.findFirstOrThrow({ where: { description: "Drill" }, include: { documents: true } });
    await setItemDocumentImportantCommand(drill.documents[0].id, true);
    expect((await list()).names).toEqual(["Toaster", "Fridge", "Drill", "Wok"]);
    expect((await list({ due: "soon" })).names).toEqual([]);
    expect((await list({ important: "1" })).names).toEqual(["Drill"]);
    expect((await list()).counts).toMatchObject({ dueSoon: 0, important: 1 });
  });

  it("in the preview, before the switch-over, the Due chips follow each Item's Warranty", async () => {
    await setAppSetting(ITEMS_CANONICAL_SETTING, "0");
    const product = await createProductCommand(productSchema.parse({ description: "Lamp", warrantyEndDate: "2026-02-01" }), userId);
    const staged = await prisma.item.findFirstOrThrow({ where: { legacyProductId: product.id } });
    expect(staged.id).not.toBe(product.id);
    const { names, counts } = await list({ due: "lapsed" });
    expect(names).toEqual(["Lamp"]);
    expect(counts.lapsed).toBe(1);
  });

  it("the Due chips turn at midnight in the household's time zone", async () => {
    await setAppSetting("household.timezone", "Australia/Sydney");
    const at = async (now: string) => {
      const due = await loadDueSelection(["warranty"], await getDueContext(new Date(now)));
      return (await itemListRows(undefined, parseListFilters({ due: "lapsed" }), due)).map((r) => r.description);
    };
    // Kettle's Warranty ends on 30 June: lapsed from 1 July, Sydney time.
    expect(await at("2026-06-30T13:59:00Z")).toEqual(["Toaster"]);
    expect(await at("2026-06-30T14:00:00Z")).toEqual(["Toaster", "Kettle"]);
  });

  it("keeps the search and the other chips in a chip's count", async () => {
    const { names, counts } = await list({ missing: "details", q: "oast" });
    expect(names).toEqual(["Toaster"]);
    expect(counts).toMatchObject({ missingDetails: 1, lapsed: 1, dueSoon: 0 });
  });
});
