// #380 part C: once Items are switched on, the Warranty and Inventory pages
// lead to the Item pages, and the navigation shows Items.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { getNavItems } from "@/components/nav-items";
import { setAppSetting } from "@/lib/appSettings";
import { createInventoryItemCommand } from "@/lib/commands/inventory";
import { createProductCommand } from "@/lib/commands/products";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { itemRouteFor } from "@/lib/items/legacyRoutes";
import { uploadBackLink } from "@/lib/uploadOrigin";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb();
let productId: string;
let inventoryId: string;
let productItemId: string;
let inventoryItemId: string;

beforeEach(async () => {
  const userId = (await createTestUser()).id;
  await setModuleEnabled("INVENTORY", true);
  productId = (await createProductCommand(productSchema.parse({ description: "Dishwasher" }), userId)).id;
  inventoryId = (await createInventoryItemCommand(inventoryItemSchema.parse({ label: "Drill", category: "TOOL" }), userId)).id;
  productItemId = (await db.prisma.item.findFirstOrThrow({ where: { legacyProductId: productId } })).id;
  inventoryItemId = (await db.prisma.item.findFirstOrThrow({ where: { legacyInventories: { some: { inventoryItemId: inventoryId } } } })).id;
});

describe("a Warranty's or Inventory item's page", () => {
  it("stays where it is before the switch-over", async () => {
    expect(await itemRouteFor("PRODUCT")).toBeNull();
    expect(await itemRouteFor("PRODUCT", { id: productId })).toBeNull();
    expect(await itemRouteFor("INVENTORY_ITEM", { id: inventoryId, suffix: "/edit" })).toBeNull();
  });

  describe("once Items are switched on", () => {
    beforeEach(() => setAppSetting(ITEMS_CANONICAL_SETTING, "1"));

    it("leads to the Item made from that record, and its edit form", async () => {
      expect(await itemRouteFor("PRODUCT", { id: productId })).toBe(`/items/${productItemId}`);
      expect(await itemRouteFor("PRODUCT", { id: productId, suffix: "/edit" })).toBe(`/items/${productItemId}/edit`);
      expect(await itemRouteFor("INVENTORY_ITEM", { id: inventoryId })).toBe(`/items/${inventoryItemId}`);
      expect(await itemRouteFor("INVENTORY_ITEM", { id: inventoryId, suffix: "/edit" })).toBe(`/items/${inventoryItemId}/edit`);
    });

    it("never takes one kind's id for the other's, and sends an unknown id to the list", async () => {
      expect(await itemRouteFor("INVENTORY_ITEM", { id: productId })).toBe("/items");
      expect(await itemRouteFor("PRODUCT", { id: inventoryId })).toBe("/items");
      expect(await itemRouteFor("PRODUCT", { id: "missing" })).toBe("/items");
    });

    it("keeps the list's search and filters", async () => {
      expect(await itemRouteFor("PRODUCT")).toBe("/items");
      expect(await itemRouteFor("INVENTORY_ITEM", { params: {} })).toBe("/items");
      expect(await itemRouteFor("PRODUCT", { params: { due: "soon", q: "dish washer", missing: ["details"], page: undefined } })).toBe(
        "/items?due=soon&q=dish+washer&missing=details",
      );
    });
  });
});

describe("the navigation", () => {
  const labels = (items: boolean) => getNavItems(new Set(["INVENTORY", "VEHICLES"]), false, items).map((item) => `${item.label} ${item.href}`);

  it("shows Warranties and Inventory before the switch-over", () => {
    expect(labels(false)).toEqual([
      "Dashboard /dashboard", "Contracts /contracts", "Inventory /inventory", "Vehicles /vehicles", "Warranties /products",
      "Documents /documents", "Upcoming /calendar", "Spending /spend",
    ]);
    expect(getNavItems(new Set(["INVENTORY", "VEHICLES"]), false)).toEqual(getNavItems(new Set(["INVENTORY", "VEHICLES"]), false, false));
  });

  it("shows Items in their place once Items are switched on, in alphabetical order", () => {
    expect(labels(true)).toEqual([
      "Dashboard /dashboard", "Contracts /contracts", "Items /items", "Vehicles /vehicles",
      "Documents /documents", "Upcoming /calendar", "Spending /spend",
    ]);
  });

  it("Upload's back link knows the Items list", () => {
    expect(uploadBackLink("/items")).toEqual({ href: "/items", label: "Items" });
  });
});
