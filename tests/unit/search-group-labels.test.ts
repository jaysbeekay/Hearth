// #940 — Search names each group of records as the navigation does: a
// Warranty is under "Warranties", not "Products", and a Property under
// "Properties". The labels come from recordSection()/MODULE_REGISTRY, which
// nav-items.ts must agree with.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { getNavItems } from "@/components/nav-items";
import { MODULE_KEYS, MODULE_REGISTRY } from "@/lib/modules/registry";
import { recordSection } from "@/lib/recordTitles";

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "test-user" } })) }));

const db = setupTestDb();
const { GET } = await import("@/app/api/search/route");

let userId: string;
beforeEach(async () => {
  userId = (await createTestUser()).id;
});

async function groupsFor(q: string): Promise<Record<string, { title: string }[]>> {
  const res = await GET(new NextRequest(`http://localhost/api/search?q=${encodeURIComponent(q)}`));
  return ((await res.json()) as { groups: Record<string, { title: string }[]> }).groups;
}

describe("Search group labels", () => {
  it("lists a Warranty under the navigation's Warranties label", async () => {
    await db.prisma.product.create({ data: { description: "Samsung fridge", createdById: userId } });
    const groups = await groupsFor("fridge");
    expect(Object.keys(groups)).toEqual(["Warranties"]);
    expect(groups.Warranties.map((r) => r.title)).toEqual(["Samsung fridge"]);
  });

  it("lists a Property under the navigation's Properties label", async () => {
    await setModuleEnabled("HOME", true);
    await db.prisma.property.create({ data: { label: "Beach house", createdById: userId } });
    const groups = await groupsFor("beach");
    expect(Object.keys(groups)).toEqual(["Properties"]);
  });

  it("uses the same section labels as the navigation", () => {
    const nav = new Map(getNavItems(new Set(MODULE_KEYS), false).map((item) => [item.href, item.label]));
    expect(nav.get("/contracts")).toBe(recordSection("contract"));
    expect(nav.get("/products")).toBe(recordSection("product"));
    expect(nav.get("/vehicles")).toBe(recordSection("vehicle"));
    expect(nav.get("/home")).toBe(recordSection("property"));
    expect(nav.get("/travel")).toBe(recordSection("trip"));
    expect(nav.get("/inventory")).toBe(MODULE_REGISTRY.INVENTORY.label);
    expect(nav.get("/wealth")).toBe(MODULE_REGISTRY.WEALTH.label);
  });
});
