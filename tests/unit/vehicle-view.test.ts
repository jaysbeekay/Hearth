import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import * as appSettings from "@/lib/appSettings";
import type { DueContext } from "@/lib/duePolicy";
import { loadDueRecord, type DueRecordKind } from "@/lib/loadDueRecords";
import { snoozeKey } from "@/lib/snooze";
import { newestFirst, reminderCards } from "@/lib/views/shared";
import { vehicleView } from "@/lib/views/vehicleView";

// #675 — the Vehicle detail view and the Reminder-card rule every detail
// view shares, against a real migrated database with a fixed household day.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/appSettings", async (original) => {
  const actual = await original<typeof import("@/lib/appSettings")>();
  return {
    ...actual,
    getDueContext: vi.fn(actual.getDueContext),
    getHouseholdToday: vi.fn(actual.getHouseholdToday),
    getReminderConfig: vi.fn(actual.getReminderConfig),
  };
});

const db = setupTestDb();
let createdById: string;

const context: DueContext = { today: "2026-12-31", defaultReminderDays: "30,7" };
const day = (d: string) => new Date(`${d}T00:00:00Z`);

beforeEach(async () => {
  vi.clearAllMocks();
  createdById = (await createTestUser({ name: "Alex" })).id;
  await setModuleEnabled("VEHICLES", true);
  await setModuleEnabled("HOME", true);
});

function vehicle(data: Record<string, unknown> = {}) {
  return db.prisma.vehicle.create({
    data: { label: "Car", createdById, ...data } as Parameters<typeof db.prisma.vehicle.create>[0]["data"],
  });
}

function contract(data: Record<string, unknown> = {}) {
  return db.prisma.contract.create({
    data: {
      title: "Phone plan",
      category: "OTHER",
      provider: "Telco",
      createdById,
      endDate: day("2027-01-10"),
      renewalType: "MANUAL_RENEWAL",
      ...data,
    } as Parameters<typeof db.prisma.contract.create>[0]["data"],
  });
}

async function cardsOf(kind: DueRecordKind, id: string) {
  const { record } = await loadDueRecord({ kind, id }, { context });
  if (!record) throw new Error("record not loaded");
  return { entries: record.entries, cards: await reminderCards(record, context, createdById) };
}

describe("vehicleView", () => {
  it("returns the dates, who supplies them, the cards and the rows the page shows", async () => {
    // Across the year boundary: 1 Jan is tomorrow in the household's day.
    const v = await vehicle({
      regoExpiry: day("2027-01-01"),
      insuranceExpiry: day("2027-03-01"),
      nextServiceDue: day("2027-02-01"),
      updatedById: createdById,
    });
    const policy = await contract({ title: "Car cover", category: "CAR_INSURANCE", vehicleId: v.id, endDate: day("2027-06-30") });
    await contract({ title: "Trashed", vehicleId: v.id, deletedAt: new Date() });
    const old = await db.prisma.vehicleItem.create({ data: { vehicleId: v.id, type: "SERVICE", title: "Old", date: day("2025-01-01") } });
    await db.prisma.vehicleItem.create({ data: { vehicleId: v.id, type: "SERVICE", title: "Undated" } });
    await db.prisma.vehicleItem.create({ data: { vehicleId: v.id, type: "REPAIR", title: "New", date: day("2026-06-01") } });
    await db.prisma.vehicleItem.create({ data: { vehicleId: v.id, type: "REPAIR", title: "Gone", deletedAt: new Date() } });
    const file = { filename: "a.pdf", mimeType: "application/pdf", size: 1, vehicleItemId: old.id };
    await db.prisma.vehicleItemDocument.create({ data: { ...file, storedName: "a", extractedText: "secret text" } });
    await db.prisma.vehicleItemDocument.create({ data: { ...file, storedName: "b", deletedAt: new Date() } });

    const view = await vehicleView(v.id, { context, userId: createdById });

    expect(view?.vehicle.label).toBe("Car");
    expect(view?.regoExpiry).toEqual({ date: day("2027-01-01"), coveredBy: null, ownDateOnly: true });
    expect(view?.insuranceExpiry).toEqual({
      date: day("2027-06-30"),
      coveredBy: { id: policy.id, title: "Car cover" },
      ownDateOnly: false,
    });
    expect(view?.severalCoverOneDate).toBe(false);
    expect(view?.entries.map((e) => [e.field, e.daysLeft])).toEqual([
      ["regoExpiry", 1],
      ["nextServiceDue", 32],
    ]);
    // A Covered date has no card: the Contract reminds about it.
    expect(view?.reminderCards.map((c) => c.field)).toEqual(["regoExpiry", "nextServiceDue"]);
    expect(view?.reminderCards[0].health.enabled).toBe(true);
    expect(view?.snooze).toEqual({ until: null, byName: null });
    expect(view?.contracts.map((c) => c.title)).toEqual(["Car cover"]);
    expect(view?.serviceRecords.map((r) => r.title)).toEqual(["New", "Old", "Undated"]);
    const documents = view?.serviceRecords[1].documents ?? [];
    expect(documents.map((d) => d.storedName)).toEqual(["a"]);
    expect(documents[0]).not.toHaveProperty("extractedText");
    expect(view?.createdByName).toBe("Alex");
    expect(view?.updatedByName).toBe("Alex");
    expect(view?.context).toBe(context);
  });

  it("says when more than one Contract Covers the same date", async () => {
    const v = await vehicle();
    await contract({ category: "REGISTRATION", vehicleId: v.id, endDate: day("2027-02-01") });
    const later = await contract({ title: "Later", category: "REGISTRATION", vehicleId: v.id, endDate: day("2027-05-01") });
    const view = await vehicleView(v.id, { context });
    expect(view?.severalCoverOneDate).toBe(true);
    expect(view?.regoExpiry.coveredBy?.id).toBe(later.id);
  });

  it("shows a card that says the date has passed once a fixed-term Contract Covering it has ended", async () => {
    const v = await vehicle();
    await contract({ category: "REGISTRATION", renewalType: "FIXED_TERM", vehicleId: v.id, endDate: day("2026-12-20") });
    const view = await vehicleView(v.id, { context });
    expect(view?.entries.map((e) => [e.field, e.state])).toEqual([["regoExpiry", "overdue"]]);
    expect(view?.reminderCards.map((c) => [c.field, c.health.enabled, c.health.noReminder])).toEqual([
      ["regoExpiry", false, { kind: "date-passed" }],
    ]);
  });

  it("gives an Archived Vehicle no card, no banner entry and nothing to Snooze", async () => {
    const v = await vehicle({ regoExpiry: day("2027-01-05"), archivedAt: new Date() });
    const view = await vehicleView(v.id, { context });
    expect(view?.vehicle.archivedAt).not.toBeNull();
    expect(view?.entries).toEqual([]);
    expect(view?.reminderCards).toEqual([]);
    expect(view?.snooze).toBeNull();
  });

  it("keeps a Snoozed Vehicle's card, held until the Snooze ends", async () => {
    const snoozer = await createTestUser({ name: "Sam" });
    const dates = { regoExpiry: day("2027-01-05"), insuranceExpiry: null, nextServiceDue: null };
    const v = await vehicle({
      ...dates,
      snoozedUntil: day("2027-01-03"),
      snoozedFor: snoozeKey({ kind: "vehicle", ...dates }),
      snoozedById: snoozer.id,
    });
    const view = await vehicleView(v.id, { context });
    expect(view?.snooze).toEqual({ until: "2027-01-03", byName: "Sam" });
    expect(view?.reminderCards).toHaveLength(1);
    expect(view?.reminderCards[0].health).toMatchObject({ enabled: false, snoozedUntil: day("2027-01-03") });
  });

  it("keeps the Snooze, so it can be ended, after a Contract takes over the only date", async () => {
    const dates = { regoExpiry: day("2027-01-05"), insuranceExpiry: null, nextServiceDue: null };
    const v = await vehicle({ ...dates, snoozedUntil: day("2027-01-03"), snoozedFor: snoozeKey({ kind: "vehicle", ...dates }) });
    await contract({ category: "REGISTRATION", vehicleId: v.id, endDate: day("2027-06-30") });
    const view = await vehicleView(v.id, { context });
    expect(view?.entries).toEqual([]);
    expect(view?.reminderCards).toEqual([]);
    expect(view?.snooze).toEqual({ until: "2027-01-03", byName: null });
  });

  it("gives a Vehicle with no dates and no Snooze nothing to Snooze", async () => {
    const v = await vehicle();
    expect((await vehicleView(v.id, { context }))?.snooze).toBeNull();
  });

  it("reads each card's history from its own date's log rows", async () => {
    const v = await vehicle({ regoExpiry: day("2027-01-20"), insuranceExpiry: day("2027-01-25") });
    await db.prisma.notificationLog.create({
      data: {
        ownerType: "VEHICLE",
        ownerId: v.id,
        field: "insuranceExpiry",
        channel: "EMAIL",
        thresholdDays: 30,
        dueDate: day("2027-01-25"),
        status: "SENT",
      },
    });
    const view = await vehicleView(v.id, { context });
    expect(view?.reminderCards.map((c) => [c.field, c.health.lastSent?.thresholdDays ?? null])).toEqual([
      ["regoExpiry", null],
      ["insuranceExpiry", 30],
    ]);
  });

  it("returns null for a Vehicle that doesn't exist or is in Trash", async () => {
    const trashed = await vehicle({ deletedAt: new Date() });
    await expect(vehicleView("no-such-id", { context })).resolves.toBeNull();
    await expect(vehicleView(trashed.id, { context })).resolves.toBeNull();
  });

  it("redirects while the Vehicles module is off", async () => {
    const v = await vehicle();
    await setModuleEnabled("VEHICLES", false);
    await expect(vehicleView(v.id, { context })).rejects.toThrow("redirect:/dashboard");
  });

  it("loads the Due context once for the whole page", async () => {
    const v = await vehicle({ regoExpiry: day("2030-01-01"), insuranceExpiry: day("2030-02-01"), nextServiceDue: day("2030-03-01") });
    const view = await vehicleView(v.id, { userId: createdById });
    expect(view?.reminderCards).toHaveLength(3);
    expect(appSettings.getDueContext).toHaveBeenCalledTimes(1);
    expect(appSettings.getHouseholdToday).not.toHaveBeenCalled();
    expect(appSettings.getReminderConfig).not.toHaveBeenCalled();
  });
});

describe("the Reminder-card rule", () => {
  it("shows a held card for a Contract that Needs review", async () => {
    const c = await contract({ extractionPending: true });
    const { cards } = await cardsOf("contract", c.id);
    expect(cards.map((card) => card.field)).toEqual(["endDate"]);
    expect(cards[0].health).toMatchObject({ enabled: false, onHold: true });
  });

  it("shows no card for a Cancelled Contract", async () => {
    const c = await contract({ status: "CANCELLED" });
    expect((await cardsOf("contract", c.id)).cards).toEqual([]);
  });

  it("gives a Covered lease no banner entry and no card", async () => {
    const property = await db.prisma.property.create({ data: { label: "Flat", createdById, isRented: true } });
    const lease = await contract({ title: "Flat lease", endDate: day("2027-01-25") });
    const tenancy = await db.prisma.rentalAgreement.create({
      data: { propertyId: property.id, contractId: lease.id, tenantName: "Sam", weeklyRent: 600, leaseEnd: day("2027-01-25") },
    });
    expect(await cardsOf("tenancy", tenancy.id)).toEqual({ entries: [], cards: [] });
  });

  it("shows one card for a Tenancy's own lease end", async () => {
    const property = await db.prisma.property.create({ data: { label: "Flat", createdById, isRented: true } });
    const tenancy = await db.prisma.rentalAgreement.create({
      data: { propertyId: property.id, tenantName: "Sam", weeklyRent: 600, leaseEnd: day("2027-01-25") },
    });
    const { cards } = await cardsOf("tenancy", tenancy.id);
    expect(cards.map((card) => card.field)).toEqual(["leaseEnd"]);
  });
});

describe("the Vehicle page", () => {
  it("renders the view and reads nothing from the database itself", () => {
    const page = readFileSync(path.join(process.cwd(), "src/app/(app)/vehicles/[id]/page.tsx"), "utf8");
    expect(page).toContain("vehicleView(");
    expect(page).not.toMatch(/@\/lib\/prisma|getDueContext|getReminderHealth|requireModuleEnabled/);
  });
});

describe("newestFirst", () => {
  it("puts dated rows newest first and undated rows last, in the order given", () => {
    const rows = [{ id: "a", date: null }, { id: "b", date: day("2026-01-01") }, { id: "c", date: null }, { id: "d", date: day("2026-05-01") }];
    expect(newestFirst(rows).map((r) => r.id)).toEqual(["d", "b", "a", "c"]);
    expect(rows[0].id).toBe("a");
  });
});
