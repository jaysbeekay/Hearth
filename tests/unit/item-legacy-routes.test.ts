// #380 part C: once Items are switched on, the Warranty and Inventory pages
// lead to the Item pages, and the navigation shows Items.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { getNavItems } from "@/components/nav-items";
import { setAppSetting } from "@/lib/appSettings";
import { createInventoryItemCommand } from "@/lib/commands/inventory";
import { createProductCommand } from "@/lib/commands/products";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { itemRouteFor, redirectToAddItem, redirectToItems } from "@/lib/items/legacyRoutes";
import { uploadBackLink } from "@/lib/uploadOrigin";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const redirect = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ redirect }));

const db = setupTestDb();
let productId: string;
let inventoryId: string;
let productItemId: string;
let inventoryItemId: string;

beforeEach(async () => {
  redirect.mockClear();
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
    await redirectToItems("PRODUCT", { id: productId });
    await redirectToAddItem("PRODUCT");
    expect(redirect).not.toHaveBeenCalled();
  });

  it("stays where it is for any stored value but the switch's own", async () => {
    await setAppSetting(ITEMS_CANONICAL_SETTING, "0");
    expect(await itemRouteFor("PRODUCT", { id: productId })).toBeNull();
    await redirectToAddItem("INVENTORY_ITEM");
    expect(redirect).not.toHaveBeenCalled();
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
      expect(await itemRouteFor("PRODUCT", { params: { q: "a&b=c#d", tag: ["x", "y"] } })).toBe("/items?q=a%26b%3Dc%23d&tag=x&tag=y");
    });

    it("still leads to an Item in Trash, which its own page then refuses", async () => {
      await db.prisma.item.update({ where: { id: productItemId }, data: { deletedAt: new Date() } });
      expect(await itemRouteFor("PRODUCT", { id: productId })).toBe(`/items/${productItemId}`);
    });

    it("redirects the pages: a record to its Item, the Add pages to the Item form", async () => {
      await redirectToItems("INVENTORY_ITEM", { id: inventoryId, suffix: "/edit" });
      expect(redirect).toHaveBeenLastCalledWith(`/items/${inventoryItemId}/edit`);
      await redirectToItems("PRODUCT", { params: { due: "lapsed" } });
      expect(redirect).toHaveBeenLastCalledWith("/items?due=lapsed");
      await redirectToAddItem("PRODUCT");
      expect(redirect).toHaveBeenLastCalledWith("/items/new?warranty=1");
      await redirectToAddItem("INVENTORY_ITEM");
      expect(redirect).toHaveBeenLastCalledWith("/items/new");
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
