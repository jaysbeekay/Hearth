// #380: a Property's linked Warranties once Items are switched on.
import { describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { setAppSetting } from "@/lib/appSettings";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { propertyView } from "@/lib/views/propertyView";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb();
const context = { today: "2026-12-31", defaultReminderDays: "30,7" };

describe("propertyView once Items are switched on", () => {
  it("lists the Property's Items with a Warranty, linking to the Item, and not the old records", async () => {
    const createdById = (await createTestUser()).id;
    await setModuleEnabled("HOME", true);
    const flat = await db.prisma.property.create({ data: { label: "Flat", createdById } });
    const old = await db.prisma.product.create({ data: { description: "Old oven", currency: "AUD", createdById, propertyId: flat.id } });
    const item = (description: string, extra: Record<string, unknown> = {}, warranty = true) =>
      db.prisma.item.create({
        data: { description, createdById, propertyId: flat.id, ...extra, ...(warranty ? { warranty: { create: { endDate: new Date("2027-06-01T00:00:00Z") } } } : {}) },
      });
    const washer = await item("Washer");
    const dryer = await item("Dryer");
    await item("Sold fridge", { archivedAt: new Date() });
    await item("Deleted kettle", { deletedAt: new Date() });
    await item("Ladder", {}, false);

    // Before the switch-over the page still reads the old records.
    expect((await propertyView(flat.id, { context }))?.products.map((row) => row.id)).toEqual([old.id]);

    await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
    const view = await propertyView(flat.id, { context });

    expect(view?.products.map((row) => [row.id, row.href])).toEqual([
      [dryer.id, `/items/${dryer.id}`],
      [washer.id, `/items/${washer.id}`],
    ]);
  });
});
