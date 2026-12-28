// #380 part C: the Items list's reader. Every Item not in Trash, with or
// without a Warranty, under the Warranties list's search and chips, each
// chip's count the length of the list it opens.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { getDueContext, setAppSetting } from "@/lib/appSettings";
import { addItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { createItemCommand, deleteItemCommand } from "@/lib/commands/items";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { itemListCounts, itemListRows } from "@/lib/items/itemList";
import { loadDueSelection } from "@/lib/listDue";
import { parseListFilters } from "@/lib/recordFilters";
import { itemSchema } from "@/lib/validation/item";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

setupTestDb();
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
  await add({ description: "Blender", hasWarranty: true }); // no end date
  const drill = await add({ description: "Drill", barcode: "123" }); // no Warranty
  await addItemDocumentCommand(drill.id, { file: pdf() });
  await deleteItemCommand((await add({ description: "In Trash", hasWarranty: true, warrantyEndDate: "2026-06-20" })).id);
});

describe("the Items list", () => {
  it("lists every Item not in Trash: Warranties by end date, then the rest by name", async () => {
    const { rows, names } = await list();
    expect(names).toEqual(["Toaster", "Kettle", "Fridge", "Blender", "Drill"]);
    const drill = rows.find((r) => r.description === "Drill")!;
    expect(drill).toMatchObject({ warrantyEndDate: null, item: { href: `/items/${drill.id}`, hasWarranty: false, missing: [] }, _count: { documents: 1 } });
    expect(rows.find((r) => r.description === "Blender")!.item).toMatchObject({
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
    expect((await list({ missing: "details" })).names).toEqual(["Toaster", "Blender"]);
    expect((await list({ noDocument: "1" })).names).toEqual(["Toaster", "Kettle", "Fridge", "Blender"]);
    expect((await list()).counts).toEqual({ dueSoon: 1, lapsed: 1, review: 1, noDocument: 4, missingDetails: 2, important: 0 });
  });

  it("keeps the search and the other chips in a chip's count", async () => {
    const { names, counts } = await list({ missing: "details", q: "o" });
    expect(names).toEqual(["Toaster"]);
    expect(counts).toMatchObject({ missingDetails: 1, lapsed: 1, dueSoon: 0 });
  });
});
