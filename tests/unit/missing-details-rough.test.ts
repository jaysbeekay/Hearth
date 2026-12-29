// #678 — Missing key details is only narrowed in the database (ADR 0007), so
// anything that counts or limits rows has to do it after the in-memory rule.
// Each fixture has records the rough query returns and the rule rejects.
import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import type { ListFilterCounts } from "@/lib/recordFilters";

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "test-user", role: "ADMIN" } })) }));

const db = setupTestDb();
const { GET } = await import("@/app/api/search/route");
const { default: ContractsPage } = await import("@/app/(app)/contracts/page");
const { default: ProductsPage } = await import("@/app/(app)/products/page");
const { default: VehiclesPage } = await import("@/app/(app)/vehicles/page");

/** Search's limit per group. */
const LIMIT = 8;
const SOON = new Date(Date.now() + 5 * 86_400_000);
const FAR = new Date("2090-01-01T00:00:00Z");

let createdById: string;
beforeEach(async () => {
  createdById = (await createTestUser()).id;
  for (const key of ["VEHICLES", "INVENTORY"] as const) {
    await db.prisma.moduleEnablement.upsert({ where: { key }, update: { enabled: true }, create: { key, enabled: true } });
  }
});

type Data = Record<string, unknown>;
const create = {
  Contracts: (title: string, data: Data) =>
    db.prisma.contract.create({ data: { title, category: "OTHER", provider: "P", endDate: FAR, createdById, ...data } }),
  Warranties: (description: string, data: Data) =>
    db.prisma.product.create({ data: { description, warrantyEndDate: FAR, serialNumber: "S1", createdById, ...data } }),
  Vehicles: (label: string, data: Data) => db.prisma.vehicle.create({ data: { label, licensePlate: "ABC123", createdById, ...data } }),
  Inventory: (label: string, data: Data) => db.prisma.inventoryItem.create({ data: { label, serialNumber: "S1", createdById, ...data } }),
};
const GAP: Record<keyof typeof create, Data> = {
  Contracts: { cost: 10, billingFrequency: null },
  Warranties: { serialNumber: null },
  Vehicles: { licensePlate: null },
  Inventory: { serialNumber: null },
};
const at = (n: number) => new Date(Date.UTC(2026, 0, 1, 0, n));

async function search(query: string) {
  const res = await GET(new NextRequest(`http://localhost/api/search?${query}`));
  return ((await res.json()) as { groups: Record<string, { title: string }[]> }).groups;
}

describe("Search limits after the rule", () => {
  it.each(Object.keys(create) as (keyof typeof create)[])("%s", async (group) => {
    // The newest records are complete, and there are more of them than the
    // limit: limiting in the database would return none of the incomplete ones.
    for (let i = 0; i < LIMIT + 2; i++) await create[group](`gap ${i}`, { ...GAP[group], createdAt: at(i) });
    for (let i = 0; i < LIMIT + 2; i++) await create[group](`complete ${i}`, { createdAt: at(100 + i) });

    const found = (await search("missing=details"))[group] ?? [];
    // The newest LIMIT of the incomplete ones, newest first.
    expect(found.map((r) => r.title)).toEqual(Array.from({ length: LIMIT }, (_, i) => `gap ${LIMIT + 1 - i}`));
  });

  it("combines with a Due filter: both checks have to pass", async () => {
    await create.Contracts("due, gap", { ...GAP.Contracts, endDate: SOON });
    await create.Contracts("due, complete", { endDate: SOON });
    await create.Contracts("later, gap", GAP.Contracts);
    const groups = await search("missing=details&due=soon");
    expect(groups.Contracts.map((r) => r.title)).toEqual(["due, gap"]);
  });
});

type PageProps = { counts: ListFilterCounts } & Record<"contracts" | "products" | "vehicles", { id: string; title: string; description: string; label: string }[]>;
type ListPage = (args: { searchParams: Promise<Record<string, string>> }) => Promise<ReactElement>;
const load = async (page: ListPage, params: Record<string, string>) => (await page({ searchParams: Promise.resolve(params) })).props as PageProps;

describe("list counts are the length of the list they open", () => {
  it("Contracts", async () => {
    await create.Contracts("due, gap", { ...GAP.Contracts, endDate: SOON });
    await create.Contracts("later, gap", GAP.Contracts);
    await create.Contracts("due, complete", { endDate: SOON });
    await create.Contracts("later, complete", {});
    await create.Contracts("cancelled, gap", { ...GAP.Contracts, status: "CANCELLED" });

    expect((await load(ContractsPage, {})).counts).toMatchObject({ missingDetails: 2, dueSoon: 2, noDocument: 5 });

    // With the filter on, every other chip counts within it.
    const filtered = await load(ContractsPage, { missing: "details" });
    expect(filtered.contracts.map((c) => c.title)).toEqual(["due, gap", "later, gap"]);
    expect(filtered.counts).toMatchObject({ missingDetails: 2, dueSoon: 1, overdue: 0, noDocument: 2, review: 0, important: 0 });

    const both = await load(ContractsPage, { missing: "details", due: "soon" });
    expect(both.contracts.map((c) => c.title)).toEqual(["due, gap"]);
    expect(both.counts).toMatchObject({ missingDetails: 1, dueSoon: 1 });
  });

  it("Warranties", async () => {
    await create.Warranties("due, gap", { ...GAP.Warranties, warrantyEndDate: SOON });
    await create.Warranties("later, gap", GAP.Warranties);
    await create.Warranties("due, complete", { warrantyEndDate: SOON });
    await create.Warranties("later, complete", {});

    expect((await load(ProductsPage, {})).counts).toMatchObject({ missingDetails: 2, dueSoon: 2, noDocument: 4 });
    const filtered = await load(ProductsPage, { missing: "details" });
    expect(filtered.products.map((p) => p.description)).toEqual(["due, gap", "later, gap"]);
    expect(filtered.counts).toMatchObject({ missingDetails: 2, dueSoon: 1, lapsed: 0, noDocument: 2 });
  });

  it("Vehicles", async () => {
    await create.Vehicles("gap", GAP.Vehicles);
    await create.Vehicles("complete", {});
    await create.Vehicles("archived, gap", { ...GAP.Vehicles, archivedAt: at(0) });

    const all = await load(VehiclesPage, {});
    expect(all.vehicles.map((v) => v.label).sort()).toEqual(["complete", "gap"]);
    expect(all.counts).toEqual({ missingDetails: 1 });
    const filtered = await load(VehiclesPage, { missing: "details" });
    expect(filtered.vehicles.map((v) => v.label)).toEqual(["gap"]);
    expect(filtered.counts).toEqual({ missingDetails: 1 });
  });
});
