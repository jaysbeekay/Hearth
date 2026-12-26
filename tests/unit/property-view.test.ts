import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import * as appSettings from "@/lib/appSettings";
import type { DueContext } from "@/lib/duePolicy";
import { loadPropertyTenancy } from "@/lib/loadDueRecords";
import { propertyView } from "@/lib/views/propertyView";
import { tenancyView } from "@/lib/views/tenancyView";

// #675 — the Property and Tenancy detail views, against a real migrated
// database with a fixed household day.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/appSettings", async (original) => {
  const actual = await original<typeof import("@/lib/appSettings")>();
  return { ...actual, getDueContext: vi.fn(actual.getDueContext) };
});

const db = setupTestDb();
let createdById: string;

const context: DueContext = { today: "2026-12-31", defaultReminderDays: "30,7" };
const day = (d: string) => new Date(`${d}T00:00:00Z`);

beforeEach(async () => {
  vi.clearAllMocks();
  createdById = (await createTestUser({ name: "Alex" })).id;
  await setModuleEnabled("HOME", true);
});

function property(data: Record<string, unknown> = {}) {
  return db.prisma.property.create({
    data: { label: "Flat", createdById, isRented: true, ...data } as Parameters<typeof db.prisma.property.create>[0]["data"],
  });
}

function contract(data: Record<string, unknown> = {}) {
  return db.prisma.contract.create({
    data: {
      title: "Flat lease",
      category: "RENTAL",
      provider: "Agent",
      createdById,
      endDate: day("2027-01-25"),
      renewalType: "MANUAL_RENEWAL",
      ...data,
    } as Parameters<typeof db.prisma.contract.create>[0]["data"],
  });
}

function tenancy(propertyId: string, data: Record<string, unknown> = {}) {
  return db.prisma.rentalAgreement.create({
    data: { propertyId, tenantName: "Sam", weeklyRent: 600, leaseEnd: day("2027-01-01"), ...data } as Parameters<
      typeof db.prisma.rentalAgreement.create
    >[0]["data"],
  });
}

describe("propertyView", () => {
  it("returns the lease banner, its card and the rows the page shows", async () => {
    const p = await property({ updatedById: createdById });
    // Across the year boundary: the lease ends tomorrow in the household's day.
    const t = await tenancy(p.id);
    await contract({ title: "Insurance", category: "OTHER", propertyId: p.id });
    await contract({ title: "Trashed", category: "OTHER", propertyId: p.id, deletedAt: new Date() });
    await db.prisma.product.create({ data: { description: "Oven", createdById, propertyId: p.id } });
    const old = await db.prisma.homeItem.create({ data: { propertyId: p.id, type: "REPAIR", title: "Old", date: day("2025-01-01") } });
    await db.prisma.homeItem.create({ data: { propertyId: p.id, type: "REPAIR", title: "New", date: day("2026-06-01") } });
    await db.prisma.homeItem.create({ data: { propertyId: p.id, type: "REPAIR", title: "Gone", deletedAt: new Date() } });
    const file = { filename: "a.pdf", mimeType: "application/pdf", size: 1, homeItemId: old.id };
    await db.prisma.homeItemDocument.create({ data: { ...file, storedName: "a", extractedText: "secret text" } });
    await db.prisma.homeItemDocument.create({ data: { ...file, storedName: "b", deletedAt: new Date() } });
    await db.prisma.propertyValuation.create({ data: { propertyId: p.id, valuedAt: day("2025-01-01"), value: 1 } });
    await db.prisma.propertyValuation.create({ data: { propertyId: p.id, valuedAt: day("2026-01-01"), value: 2 } });
    await db.prisma.propertyValuation.create({ data: { propertyId: p.id, valuedAt: day("2026-06-01"), value: 3, deletedAt: new Date() } });

    const view = await propertyView(p.id, { context, userId: createdById });

    expect(view?.property.label).toBe("Flat");
    expect(view?.tenancyId).toBe(t.id);
    expect(view?.leaseEntries.map((e) => [e.field, e.daysLeft, e.state])).toEqual([["leaseEnd", 1, "due-soon"]]);
    expect(view?.leaseCoveredBy).toBeNull();
    expect(view?.leaseCard).toMatchObject({ field: "leaseEnd", health: { enabled: true } });
    expect(view?.contracts.map((c) => c.title)).toEqual(["Insurance"]);
    expect(view?.products.map((c) => c.description)).toEqual(["Oven"]);
    expect(view?.maintenanceRecords.map((r) => r.title)).toEqual(["New", "Old"]);
    const documents = view?.maintenanceRecords[1].documents ?? [];
    expect(documents.map((d) => d.storedName)).toEqual(["a"]);
    expect(documents[0]).not.toHaveProperty("extractedText");
    expect(view?.valuations.map((v) => v.value)).toEqual([2, 1]);
    expect(view?.createdByName).toBe("Alex");
    expect(view?.updatedByName).toBe("Alex");
    expect(view?.context).toBe(context);
  });

  it("gives a Covered lease no banner entry and no card, and names the Contract", async () => {
    const p = await property();
    const lease = await contract({ endDate: day("2027-01-25") });
    const t = await tenancy(p.id, { contractId: lease.id, leaseEnd: day("2027-01-25") });
    const view = await propertyView(p.id, { context });
    expect(view?.tenancyId).toBe(t.id);
    expect(view?.leaseEntries).toEqual([]);
    expect(view?.leaseCard).toBeNull();
    expect(view?.leaseCoveredBy).toEqual({ id: lease.id, title: "Flat lease" });
  });

  it("asks for the new lease end, with a card that says the date has passed, once the lease has ended", async () => {
    const p = await property();
    await tenancy(p.id, { leaseEnd: day("2026-12-30") });
    const view = await propertyView(p.id, { context });
    expect(view?.leaseEntries.map((e) => e.state)).toEqual(["needs-new-end-date"]);
    expect(view?.leaseCard?.health).toMatchObject({ enabled: false, noReminder: { kind: "date-passed" } });
  });

  it("hands the lease end back to the Tenancy once the fixed-term Contract Covering it has ended", async () => {
    const p = await property();
    const lease = await contract({ renewalType: "FIXED_TERM", endDate: day("2026-12-20") });
    await tenancy(p.id, { contractId: lease.id, leaseEnd: day("2026-12-20") });
    const view = await propertyView(p.id, { context });
    expect(view?.leaseEntries.map((e) => e.state)).toEqual(["needs-new-end-date"]);
    expect(view?.leaseCard?.health.noReminder).toEqual({ kind: "date-passed" });
    // No "reminders come from the linked contract" note beside a card that says otherwise.
    expect(view?.leaseCoveredBy).toBeNull();
  });

  it("has no lease banner or card for an Archived Property, one not rented, or a lease with no end", async () => {
    const archived = await property({ archivedAt: new Date() });
    await tenancy(archived.id);
    const notRented = await property({ isRented: false });
    await tenancy(notRented.id);
    const openEnded = await property();
    await tenancy(openEnded.id, { leaseEnd: null });
    for (const p of [archived, notRented, openEnded]) {
      const view = await propertyView(p.id, { context });
      expect([view?.tenancyId, view?.leaseEntries, view?.leaseCard, view?.leaseCoveredBy]).toEqual([null, [], null, null]);
    }
  });

  it("uses the current Tenancy, never an older lease", async () => {
    const p = await property();
    await tenancy(p.id, { leaseStart: day("2024-01-01"), leaseEnd: day("2025-01-01") });
    const current = await tenancy(p.id, { leaseStart: day("2026-01-01"), leaseEnd: day("2027-01-15") });
    expect((await propertyView(p.id, { context }))?.tenancyId).toBe(current.id);
  });

  it("returns null for a Property that doesn't exist or is in Trash", async () => {
    const trashed = await property({ deletedAt: new Date() });
    await expect(propertyView("no-such-id", { context })).resolves.toBeNull();
    await expect(propertyView(trashed.id, { context })).resolves.toBeNull();
  });

  it("redirects while the Home module is off", async () => {
    const p = await property();
    await setModuleEnabled("HOME", false);
    await expect(propertyView(p.id, { context })).rejects.toThrow("redirect:/dashboard");
  });

  it("loads the Due context once for the whole page", async () => {
    const p = await property();
    await tenancy(p.id, { leaseEnd: day("2030-01-01") });
    const view = await propertyView(p.id, { userId: createdById });
    expect(view?.leaseCard).not.toBeNull();
    expect(appSettings.getDueContext).toHaveBeenCalledTimes(1);
  });
});

describe("loadPropertyTenancy", () => {
  it("returns nothing for a Property in Trash, an Archived one, or a Tenancy in Trash", async () => {
    const trashed = await property({ deletedAt: new Date() });
    await tenancy(trashed.id);
    const archived = await property({ archivedAt: new Date() });
    await tenancy(archived.id);
    const tenancyTrashed = await property();
    await tenancy(tenancyTrashed.id, { deletedAt: new Date() });
    for (const p of [trashed, archived, tenancyTrashed]) {
      await expect(loadPropertyTenancy(p.id, { context })).resolves.toBeNull();
    }
  });

  it("returns nothing while the Home module is off", async () => {
    const p = await property();
    await tenancy(p.id);
    await setModuleEnabled("HOME", false);
    await expect(loadPropertyTenancy(p.id, { context })).resolves.toBeNull();
  });
});

describe("tenancyView", () => {
  it("returns the Tenancies, the current one, statements with live Documents and linkable Contracts", async () => {
    const p = await property();
    const linked = await contract({ title: "Linked lease" });
    await contract({ title: "Free lease" });
    await contract({ title: "Trashed lease", deletedAt: new Date() });
    await contract({ title: "Not rental", category: "OTHER" });
    const heldByTrashed = await contract({ title: "Held by trashed" });
    await tenancy(p.id, { leaseStart: day("2024-01-01"), leaseEnd: day("2025-01-01"), contractId: heldByTrashed.id, deletedAt: new Date() });
    // Entered a year apart: two rows made in the same millisecond have no order to go by.
    const older = await tenancy(p.id, { leaseStart: day("2025-01-01"), leaseEnd: day("2026-01-01"), createdAt: day("2025-01-01") });
    const current = await tenancy(p.id, {
      leaseStart: day("2026-01-01"),
      leaseEnd: day("2027-01-15"),
      contractId: linked.id,
      createdAt: day("2026-01-01"),
    });
    const early = await db.prisma.rentalStatement.create({ data: { propertyId: p.id, periodStart: day("2026-01-01") } });
    await db.prisma.rentalStatement.create({ data: { propertyId: p.id, periodStart: day("2026-02-01") } });
    await db.prisma.rentalStatement.create({ data: { propertyId: p.id, periodStart: day("2026-03-01"), deletedAt: new Date() } });
    const file = { filename: "a.pdf", mimeType: "application/pdf", size: 1, rentalStatementId: early.id };
    await db.prisma.rentalStatementDocument.create({ data: { ...file, storedName: "a", extractedText: "secret text" } });
    await db.prisma.rentalStatementDocument.create({ data: { ...file, storedName: "b", deletedAt: new Date() } });

    const view = await tenancyView(p.id);

    expect(view?.property.label).toBe("Flat");
    // Newest entered first; the Tenancy in Trash is left out.
    expect(view?.agreements.map((a) => a.id)).toEqual([current.id, older.id]);
    expect(view?.agreements.find((a) => a.id === current.id)?.contract?.title).toBe("Linked lease");
    expect(view?.currentTenancyId).toBe(current.id);
    expect(view?.statements.map((s) => s.periodStart)).toEqual([day("2026-02-01"), day("2026-01-01")]);
    const documents = view?.statements[1].documents ?? [];
    expect(documents.map((d) => d.storedName)).toEqual(["a"]);
    expect(documents[0]).not.toHaveProperty("extractedText");
    expect(view?.linkableContracts.map((c) => [c.title, c.rentalAgreement != null])).toEqual([
      ["Free lease", false],
      ["Held by trashed", true],
    ]);
  });

  it("has no current Tenancy for an Archived Property or one that isn't rented", async () => {
    for (const data of [{ archivedAt: new Date() }, { isRented: false }]) {
      const p = await property(data);
      await tenancy(p.id);
      expect((await tenancyView(p.id))?.currentTenancyId).toBeNull();
    }
  });

  it("marks an open-ended lease as current, though it has no Due record", async () => {
    const p = await property();
    const t = await tenancy(p.id, { leaseEnd: null });
    expect((await tenancyView(p.id))?.currentTenancyId).toBe(t.id);
    expect((await propertyView(p.id, { context }))?.tenancyId).toBeNull();
  });

  it("returns null for a Property that doesn't exist or is in Trash", async () => {
    const trashed = await property({ deletedAt: new Date() });
    await expect(tenancyView("no-such-id")).resolves.toBeNull();
    await expect(tenancyView(trashed.id)).resolves.toBeNull();
  });

  it("redirects while the Home module is off", async () => {
    const p = await property();
    await setModuleEnabled("HOME", false);
    await expect(tenancyView(p.id)).rejects.toThrow("redirect:/dashboard");
  });
});

describe("the Property and Tenancy pages", () => {
  it.each(["src/app/(app)/home/[id]/page.tsx", "src/app/(app)/home/[id]/rental/page.tsx"])(
    "%s renders its view and reads nothing from the database itself",
    (file) => {
      const page = readFileSync(path.join(process.cwd(), file), "utf8");
      expect(page).toMatch(/(propertyView|tenancyView)\(/);
      expect(page).not.toMatch(/@\/lib\/prisma|getDueContext|getReminderHealth|requireModuleEnabled|currentTenancy\(/);
    },
  );
});
