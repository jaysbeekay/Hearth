// #880 — the current Tenancy is the lease that started latest, not the one
// entered last, and a Property that isn't rented has none: over MCP, in the
// Assistant and on the Tenancy page.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { queryProperties } from "@/lib/domainQueries";
import { Pill } from "@/components/ui/Pill";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "viewer", role: "MEMBER" } })) }));

const db = setupTestDb();
const { default: RentalOverviewPage } = await import("@/app/(app)/home/[id]/rental/page");
const day = (s: string) => new Date(`${s}T00:00:00.000Z`);

beforeEach(async () => {
  await setModuleEnabled("HOME", true);
});

/** A Property whose older lease was entered after its running one. */
async function seed(isRented = true) {
  const { id: createdById } = await createTestUser();
  const { id: propertyId } = await db.prisma.property.create({ data: { label: "Unit", isRented, createdById } });
  await db.prisma.rentalAgreement.create({
    data: { id: "running", propertyId, tenantName: "Kim", weeklyRent: 600, leaseStart: day("2026-01-01"), leaseEnd: day("2026-12-31"), createdAt: day("2026-01-01") },
  });
  await db.prisma.rentalAgreement.create({
    data: { id: "past", propertyId, tenantName: "Bob", weeklyRent: 400, leaseStart: day("2024-01-01"), leaseEnd: day("2024-12-31"), createdAt: day("2026-02-01") },
  });
  return propertyId;
}

const tenant = async () => (await queryProperties())[0].currentTenant;

/** Keys of the page's Tenancy cards that contain a "Current" pill. */
function currentCards(node: unknown, key: string | null = null): string[] {
  if (Array.isArray(node)) return node.flatMap((child) => currentCards(child, key));
  if (typeof node !== "object" || node === null || !("props" in node)) return [];
  const element = node as { type: unknown; key: string | null; props: { children?: unknown } };
  if (element.type === Pill && element.props.children === "Current") return [key ?? ""];
  return currentCards(element.props.children, element.key ?? key);
}
const marked = async (id: string) => currentCards(await RentalOverviewPage({ params: Promise.resolve({ id }) }));

describe("a Property whose past lease was entered last", () => {
  it("reports the running lease's tenant", async () => {
    await seed();
    expect(await tenant()).toEqual({ tenantName: "Kim", weeklyRent: 600, leaseEnd: "2026-12-31T00:00:00.000Z" });
  });

  it("marks the running lease as Current on the Tenancy page", async () => {
    expect(await marked(await seed())).toEqual(["running"]);
  });
});

describe("a Property that isn't rented", () => {
  it("has no current tenant, whatever its past leases", async () => {
    const id = await seed(false);
    expect(await tenant()).toBeNull();
    expect(await marked(id)).toEqual([]);
  });
});

describe("an Archived Property", () => {
  it("isn't listed, and has no current lease on its Tenancy page", async () => {
    const id = await seed();
    await db.prisma.property.update({ where: { id }, data: { archivedAt: day("2026-03-01") } });
    expect(await queryProperties()).toEqual([]);
    expect(await marked(id)).toEqual([]);
  });
});
