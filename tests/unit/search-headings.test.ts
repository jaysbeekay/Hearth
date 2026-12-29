// #940 — Search files a record under the heading the navigation uses.
import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createTestUser, setModuleEnabled, setupTestDb } from "../helpers/testDb";
import { MODULE_REGISTRY } from "@/lib/modules/registry";

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "viewer", role: "MEMBER" } })) }));

const db = setupTestDb();
const { GET } = await import("@/app/api/search/route");

async function headings(q: string): Promise<string[]> {
  const res = await GET(new NextRequest(`http://localhost/api/search?q=${q}`));
  return Object.keys(((await res.json()) as { groups: Record<string, unknown> }).groups);
}

describe("Search headings", () => {
  it("files a warranty under Warranties", async () => {
    const { id: createdById } = await createTestUser();
    await db.prisma.product.create({ data: { description: "Heading fridge", createdById } });
    expect(await headings("Heading")).toEqual(["Warranties"]);
  });

  it("files a property under the navigation's Properties", async () => {
    await setModuleEnabled("HOME", true);
    const { id: createdById } = await createTestUser();
    await db.prisma.property.create({ data: { label: "Heading house", createdById } });
    expect(await headings("Heading")).toEqual([MODULE_REGISTRY.HOME.label]);
    expect(MODULE_REGISTRY.HOME.label).toBe("Properties");
  });
});
