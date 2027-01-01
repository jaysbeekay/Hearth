import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import * as appSettings from "@/lib/appSettings";
import type { DueContext } from "@/lib/duePolicy";
import { snoozeKey } from "@/lib/snooze";
import { contractView, coverSnapshot, gainedCover, lostCover, vehicleCoverSnapshot } from "@/lib/views/contractView";

// #675 — the Contract detail view and the Covers notice it returns, against
// a real migrated database with a fixed household day.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/appSettings", async (original) => {
  const actual = await original<typeof import("@/lib/appSettings")>();
  return { ...actual, getDueContext: vi.fn(actual.getDueContext) };
});

const db = setupTestDb();
let createdById: string;

// New Year's Eve: 1 Jan is tomorrow in the household's day.
const context: DueContext = { today: "2026-12-31", defaultReminderDays: "30,7" };
const day = (d: string) => new Date(`${d}T00:00:00Z`);

beforeEach(async () => {
  vi.clearAllMocks();
  createdById = (await createTestUser({ name: "Alex" })).id;
  await setModuleEnabled("VEHICLES", true);
  await setModuleEnabled("HOME", true);
  // The save signs its `?resumed=` value with the server's secret (#1028).
  vi.stubEnv("AUTH_SECRET", "unit-test-secret");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A `?resumed=` value as a save of this Contract would sign it, for a Vehicle date nothing Covers. */
async function signedResumed(contractId: string, vehicleId: string, field: "regoExpiry" | "insuranceExpiry") {
  const value = await lostCover({ contractId, vehicleId, fields: new Set([field]) });
  if (!value) throw new Error("nothing to sign: the date is still Covered");
  return value;
}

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

const view = (id: string, options: { covered?: string | string[]; resumed?: string | string[]; context?: DueContext } = {}) =>
  contractView(id, { context, userId: createdById, ...options });

describe("contractView", () => {
  it("returns the Contract, its Due entry, card, Terms and live Documents", async () => {
    const c = await contract({ noticePeriodDays: 5, cost: 50, updatedById: createdById });
    const file = { filename: "a.pdf", mimeType: "application/pdf", size: 1, contractId: c.id };
    await db.prisma.document.create({ data: { ...file, storedName: "a", extractedText: "secret text" } });
    await db.prisma.document.create({ data: { ...file, storedName: "b", deletedAt: new Date() } });
    await db.prisma.contractTerm.create({ data: { contractId: c.id, endDate: day("2026-01-10"), cost: 40, createdAt: day("2026-01-01") } });
    await db.prisma.contractTerm.create({ data: { contractId: c.id, endDate: day("2025-01-10"), cost: 30, createdAt: day("2025-01-01") } });

    const v = await view(c.id);

    expect(v?.contract.title).toBe("Phone plan");
    expect(v?.cancelled).toBe(false);
    // Notice is due 5 Jan, across the year boundary, before the 10 Jan end date.
    expect(v?.entries.map((e) => [e.field, e.date, e.daysLeft])).toEqual([["noticeDeadline", "2027-01-05", 5]]);
    expect(v?.headline?.field).toBe("noticeDeadline");
    expect(v?.noticeDeadline).toBe("2027-01-05");
    expect(v?.reminderCard?.field).toBe("noticeDeadline");
    expect(v?.snooze).toEqual({ until: null, byName: null });
    expect(v?.canRenew).toBe(true);
    expect(v?.contract.terms.map((t) => t.cost)).toEqual([40, 30]);
    expect(v?.costChange).toBe(0.25);
    expect(v?.pendingReview).toEqual([]);
    expect(v?.contract.documents.map((d) => d.storedName)).toEqual(["a"]);
    expect(v?.contract.documents[0]).not.toHaveProperty("extractedText");
    expect([v?.coversField, v?.outrankedCover, v?.tenancy, v?.coveredNotice, v?.resumedNotice]).toEqual([null, false, null, null, null]);
    expect([v?.createdByName, v?.updatedByName]).toEqual(["Alex", "Alex"]);
  });

  it("gives a Cancelled Contract no entry, no card, nothing to Snooze and no Renew", async () => {
    const c = await contract({ status: "CANCELLED" });
    const v = await view(c.id);
    expect([v?.cancelled, v?.entries, v?.headline, v?.reminderCard, v?.snooze, v?.canRenew]).toEqual([true, [], null, null, null, false]);
  });

  it("gives a Contract with no end date no card", async () => {
    const c = await contract({ endDate: null });
    const v = await view(c.id);
    expect([v?.entries, v?.reminderCard, v?.noticeDeadline, v?.snooze]).toEqual([[], null, null, null]);
  });

  it("shows a card for a Contract whose only Due entry is a Cost review, and none while Cost reviews are off", async () => {
    const c = await contract({ endDate: null, renewalType: "AUTO_RENEW", cost: 20, startDate: day("2026-01-01") });
    // Its Cost review falls on New Year's Day, tomorrow.
    const v = await view(c.id, { context: { ...context, costReview: { intervalMonths: 12, since: day("2025-01-01") } } });
    expect(v?.entries.map((e) => [e.field, e.date])).toEqual([["costReview", "2027-01-01"]]);
    expect(v?.reminderCard?.field).toBe("costReview");
    expect(v?.reminderCard?.health).toMatchObject({ enabled: true, noReminder: null });

    const off = await view(c.id);
    expect([off?.entries, off?.reminderCard]).toEqual([[], null]);
  });

  it("names the card after the end date when a Cost review is the more pressing entry", async () => {
    const c = await contract({ endDate: day("2027-06-01"), renewalType: "AUTO_RENEW", cost: 20, startDate: day("2026-01-01") });
    const v = await view(c.id, { context: { ...context, costReview: { intervalMonths: 12, since: day("2025-01-01") } } });
    expect(v?.entries.map((e) => e.field)).toEqual(["costReview", "endDate"]);
    expect(v?.reminderCard?.field).toBe("endDate");
    // The Reminders that go out are the Cost review's: an auto-renewing end date sends none.
    expect(v?.reminderCard?.health.enabled).toBe(true);
  });

  it("keeps the card of an auto-renewing Contract whose end date has passed", async () => {
    const c = await contract({ endDate: day("2026-12-01"), renewalType: "AUTO_RENEW" });
    const v = await view(c.id);
    expect(v?.entries.map((e) => e.state)).toEqual(["needs-new-end-date"]);
    expect(v?.reminderCard?.field).toBe("endDate");
  });

  it("returns the scanned fields waiting for review and the links to trashed versions", async () => {
    const c = await contract({ extractionPending: true });
    await db.prisma.extractionReviewField.create({
      data: { ownerType: "CONTRACT", ownerId: c.id, contractId: c.id, fieldName: "endDate", value: "2027-01-10", source: "regex" },
    });
    const v = await view(c.id);
    expect(v?.pendingReview.map((f) => f.fieldName)).toEqual(["endDate"]);
    expect(v?.trashedLinks).toBeUndefined();
  });

  it("keeps a Snoozed Contract's card, and says who Snoozed it", async () => {
    const dates = { endDate: day("2027-01-05"), noticePeriodDays: null };
    const c = await contract({
      ...dates,
      snoozedUntil: day("2027-01-03"),
      snoozedFor: snoozeKey({ kind: "contract", renewalType: "MANUAL_RENEWAL", status: "ACTIVE", ...dates }),
      snoozedById: createdById,
    });
    const v = await view(c.id);
    expect(v?.snooze).toEqual({ until: "2027-01-03", byName: "Alex" });
    expect(v?.reminderCard?.field).toBe("endDate");
    expect(v?.reminderCard?.health).toMatchObject({ enabled: false, snoozedUntil: day("2027-01-03") });
  });

  it("says which Vehicle date it Covers, or that a later-ending Contract does", async () => {
    const car = await vehicle({ insuranceExpiry: day("2027-02-01") });
    const first = await contract({ category: "CAR_INSURANCE", vehicleId: car.id, endDate: day("2027-03-01") });
    expect([(await view(first.id))?.coversField, (await view(first.id))?.outrankedCover]).toEqual(["insuranceExpiry", false]);

    const later = await contract({ category: "CAR_INSURANCE", vehicleId: car.id, endDate: day("2027-09-01") });
    expect([(await view(first.id))?.coversField, (await view(first.id))?.outrankedCover]).toEqual([null, true]);
    expect((await view(later.id))?.coversField).toBe("insuranceExpiry");

    const plain = await contract({ vehicleId: car.id });
    const v = await view(plain.id);
    expect([v?.coversField, v?.outrankedCover, v?.contract.vehicle?.label]).toEqual([null, false, "Car"]);
  });

  it("returns the linked Tenancy of a rental Contract, unless it is in Trash", async () => {
    const property = await db.prisma.property.create({ data: { label: "Flat", createdById } });
    const c = await contract({ category: "RENTAL" });
    const agreement = await db.prisma.rentalAgreement.create({
      data: { propertyId: property.id, contractId: c.id, tenantName: "Sam", weeklyRent: 500 },
    });
    const v = await view(c.id);
    expect([v?.tenancy?.tenantName, v?.tenancy?.property.label, v?.tenancy?.propertyId]).toEqual(["Sam", "Flat", property.id]);

    await db.prisma.rentalAgreement.update({ where: { id: agreement.id }, data: { deletedAt: new Date() } });
    expect((await view(c.id))?.tenancy).toBeNull();
  });

  it("returns null for a Contract that doesn't exist or is in Trash", async () => {
    const trashed = await contract({ deletedAt: new Date() });
    await expect(view("no-such-id")).resolves.toBeNull();
    await expect(view(trashed.id)).resolves.toBeNull();
  });

  it("loads the Due context once for the whole page", async () => {
    const car = await vehicle({ insuranceExpiry: day("2027-02-01") });
    const c = await contract({ category: "CAR_INSURANCE", vehicleId: car.id });
    const old = await vehicle({ label: "Old car", regoExpiry: day("2027-02-01") });
    const loaded = await contractView(c.id, {
      userId: createdById,
      covered: `${car.id}:insuranceExpiry`,
      resumed: await signedResumed(c.id, old.id, "regoExpiry"),
    });
    expect(loaded?.resumedNotice?.label).toBe("Old car");
    expect(appSettings.getDueContext).toHaveBeenCalledTimes(1);
  });
});

describe("the Covers notice", () => {
  it("after a save that takes over a Vehicle date, names both dates and the Vehicle", async () => {
    const car = await vehicle({ insuranceExpiry: day("2027-02-01") });
    const before = await vehicleCoverSnapshot(car.id);
    const c = await contract({ category: "CAR_INSURANCE", vehicleId: car.id, endDate: day("2027-03-01") });
    const covered = await gainedCover(before, c.id);
    expect(covered).toBe(`${car.id}:insuranceExpiry`);

    const v = await view(c.id, { covered: covered ?? undefined });
    expect(v?.coveredNotice).toEqual({
      vehicleId: car.id,
      label: "Car",
      message:
        "This contract now sets the vehicle's insurance date: 1 Mar 2027. The vehicle's own date, 1 Feb 2027, no longer sends reminders. The vehicle's own date is earlier, so check this contract's end date is right.",
    });
    expect(v?.resumedNotice).toBeNull();
  });

  it("says nothing about a takeover it didn't make, a Vehicle in Trash, or a value it can't read", async () => {
    const car = await vehicle({ insuranceExpiry: day("2027-02-01"), regoExpiry: day("2027-02-01") });
    const c = await contract({ category: "CAR_INSURANCE", vehicleId: car.id, endDate: day("2027-03-01") });
    // It Covers insurance, not registration.
    expect((await view(c.id, { covered: `${car.id}:regoExpiry` }))?.coveredNotice).toBeNull();
    const twice = [`${car.id}:insuranceExpiry`, `${car.id}:insuranceExpiry`];
    for (const covered of ["", "nonsense", `${car.id}:nextServiceDue`, `:insuranceExpiry`, "no-such-vehicle:insuranceExpiry", twice]) {
      expect((await view(c.id, { covered }))?.coveredNotice).toBeNull();
    }
    await db.prisma.vehicle.update({ where: { id: car.id }, data: { deletedAt: new Date() } });
    expect((await view(c.id, { covered: `${car.id}:insuranceExpiry` }))?.coveredNotice).toBeNull();
  });

  it("after an edit that stops Covering, says the Vehicle's own date applies again", async () => {
    // The Vehicle's own date is New Year's Day: tomorrow, so not yet passed.
    const car = await vehicle({ insuranceExpiry: day("2027-01-01") });
    const c = await contract({ category: "CAR_INSURANCE", vehicleId: car.id, endDate: day("2027-03-01") });
    const before = await coverSnapshot(c.id);
    expect([...before.fields]).toEqual(["insuranceExpiry"]);
    await db.prisma.contract.update({ where: { id: c.id }, data: { category: "OTHER" } });
    const resumed = await lostCover(before);
    expect(resumed).toMatch(new RegExp(`^${car.id}:insuranceExpiry:[0-9a-f]{64}$`));

    const v = await view(c.id, { resumed: resumed ?? undefined });
    expect(v?.resumedNotice).toEqual({
      vehicleId: car.id,
      label: "Car",
      message: "The vehicle's own insurance date, 1 Jan 2027, will apply again. Update it if it's out of date.",
    });
    // A day later that date has passed.
    const nextDay = await view(c.id, { resumed: resumed ?? undefined, context: { ...context, today: "2027-01-02" } });
    expect(nextDay?.resumedNotice?.message).toContain("That date has already passed");
  });

  it("reports no lost cover while another Contract still Covers the date, or when nothing was Covered", async () => {
    const car = await vehicle();
    const first = await contract({ category: "CAR_INSURANCE", vehicleId: car.id, endDate: day("2027-03-01") });
    // Signed while nothing else Covered the date: an old address, opened again later.
    const stale = await db.prisma.contract
      .update({ where: { id: first.id }, data: { category: "OTHER" } })
      .then(() => signedResumed(first.id, car.id, "insuranceExpiry"));
    expect((await view(first.id, { resumed: stale }))?.resumedNotice).not.toBeNull();
    await db.prisma.contract.update({ where: { id: first.id }, data: { category: "CAR_INSURANCE" } });

    await contract({ category: "CAR_INSURANCE", vehicleId: car.id, endDate: day("2027-09-01") });
    const before = await coverSnapshot(first.id);
    await db.prisma.contract.update({ where: { id: first.id }, data: { category: "OTHER" } });
    expect(await lostCover(before)).toBeNull();
    // Still Covered, so the stale `?resumed=` shows nothing either.
    expect((await view(first.id, { resumed: stale }))?.resumedNotice).toBeNull();

    const unlinked = await contract();
    expect(await lostCover(await coverSnapshot(unlinked.id))).toBeNull();
    expect(await lostCover(await coverSnapshot("no-such-id"))).toBeNull();
  });

  it("always tells a Cancelled Covering Contract's reader which Vehicle date applies again", async () => {
    const car = await vehicle();
    const c = await contract({ category: "REGISTRATION", vehicleId: car.id, status: "CANCELLED" });
    const v = await view(c.id);
    expect(v?.resumedNotice?.message).toBe(
      "The vehicle has no registration date of its own, so it has no registration reminder until you add one.",
    );
  });

  it("goes by the Cancelled Contract's own Vehicle, not the address, and says nothing once that Vehicle is in Trash", async () => {
    const car = await vehicle({ regoExpiry: day("2027-01-01") });
    const other = await vehicle({ label: "Other", regoExpiry: day("2027-05-01") });
    const c = await contract({ category: "REGISTRATION", vehicleId: car.id, status: "CANCELLED" });
    const resumed = await signedResumed(c.id, other.id, "regoExpiry");
    expect((await view(c.id, { resumed }))?.resumedNotice?.vehicleId).toBe(car.id);
    await db.prisma.vehicle.update({ where: { id: car.id }, data: { deletedAt: new Date() } });
    expect((await view(c.id))?.resumedNotice).toBeNull();
  });

  // #1028 — the address is not proof that a save stopped this Contract Covering that Vehicle.
  it("says nothing for a Vehicle typed into the address, or a value signed for another Contract", async () => {
    const stranger = await vehicle({ label: "Stranger", insuranceExpiry: day("2027-01-01") });
    const c = await contract();
    expect((await view(c.id, { resumed: `${stranger.id}:insuranceExpiry` }))?.resumedNotice).toBeNull();
    expect((await view(c.id, { resumed: `${stranger.id}:insuranceExpiry:${"0".repeat(64)}` }))?.resumedNotice).toBeNull();
    expect((await view(c.id, { resumed: `${stranger.id}:insuranceExpiry:` }))?.resumedNotice).toBeNull();
    // A proof for one Vehicle is no use for another, and nothing may follow it.
    const mine = await signedResumed(c.id, stranger.id, "insuranceExpiry");
    const second = await vehicle({ label: "Second", insuranceExpiry: day("2027-01-01") });
    expect((await view(c.id, { resumed: mine }))?.resumedNotice?.label).toBe("Stranger");
    expect((await view(c.id, { resumed: mine.replace(stranger.id, second.id) }))?.resumedNotice).toBeNull();
    expect((await view(c.id, { resumed: `${mine}:extra` }))?.resumedNotice).toBeNull();

    // A real value, made when another Contract stopped Covering that Vehicle, is no use here.
    const other = await contract({ category: "CAR_INSURANCE", vehicleId: stranger.id, endDate: day("2027-03-01") });
    const before = await coverSnapshot(other.id);
    await db.prisma.contract.update({ where: { id: other.id }, data: { vehicleId: null } });
    const resumed = (await lostCover(before)) ?? undefined;
    expect((await view(other.id, { resumed }))?.resumedNotice?.label).toBe("Stranger");
    expect((await view(c.id, { resumed }))?.resumedNotice).toBeNull();
    // Nor is its proof any use for the Vehicle's other date.
    const swapped = resumed?.replace("insuranceExpiry", "regoExpiry");
    expect((await view(other.id, { resumed: swapped }))?.resumedNotice).toBeNull();
  });

  it("gives a save nothing to put on the address, and shows no notice, while the server has no secret", async () => {
    const car = await vehicle({ insuranceExpiry: day("2027-01-01") });
    const c = await contract({ category: "CAR_INSURANCE", vehicleId: car.id, endDate: day("2027-03-01") });
    const before = await coverSnapshot(c.id);
    await db.prisma.contract.update({ where: { id: c.id }, data: { vehicleId: null } });
    const signed = (await lostCover(before)) ?? undefined;
    vi.stubEnv("AUTH_SECRET", "");
    expect(await lostCover(before)).toBeNull();
    expect((await view(c.id, { resumed: signed }))?.resumedNotice).toBeNull();
    // A server whose sign-in secret is under its older name signs with that.
    vi.stubEnv("NEXTAUTH_SECRET", "unit-test-secret");
    expect(await lostCover(before)).toBe(signed);
  });
});

describe("a module that is off", () => {
  it("shows nothing of a Vehicle while Vehicles is off: no link, no Covers line and no notice", async () => {
    const car = await vehicle({ insuranceExpiry: day("2027-02-01") });
    const before = await vehicleCoverSnapshot(car.id);
    const c = await contract({ category: "CAR_INSURANCE", vehicleId: car.id, endDate: day("2027-03-01") });
    const covered = (await gainedCover(before, c.id)) ?? undefined;
    const cancelled = await contract({ category: "REGISTRATION", vehicleId: car.id, status: "CANCELLED" });
    expect((await view(c.id, { covered }))?.coveredNotice).not.toBeNull();
    expect((await view(cancelled.id))?.resumedNotice).not.toBeNull();

    await setModuleEnabled("VEHICLES", false);
    const v = await view(c.id, { covered });
    expect([v?.contract.vehicle, v?.coversField, v?.outrankedCover, v?.coveredNotice]).toEqual([null, null, false, null]);
    expect((await view(cancelled.id))?.resumedNotice).toBeNull();

    // A signed value for a Vehicle the Contract was unlinked from shows nothing either.
    await setModuleEnabled("VEHICLES", true);
    const snapshot = await coverSnapshot(c.id);
    await db.prisma.contract.update({ where: { id: c.id }, data: { vehicleId: null } });
    const resumed = (await lostCover(snapshot)) ?? undefined;
    expect((await view(c.id, { resumed }))?.resumedNotice).not.toBeNull();
    await setModuleEnabled("VEHICLES", false);
    expect((await view(c.id, { resumed }))?.resumedNotice).toBeNull();
  });

  it("shows no linked Property or Tenancy while Home is off", async () => {
    const property = await db.prisma.property.create({ data: { label: "Flat", createdById } });
    const c = await contract({ category: "RENTAL", propertyId: property.id });
    await db.prisma.rentalAgreement.create({ data: { propertyId: property.id, contractId: c.id, tenantName: "Sam", weeklyRent: 500 } });
    const on = await view(c.id);
    expect([on?.contract.property?.label, on?.tenancy?.tenantName]).toEqual(["Flat", "Sam"]);

    await setModuleEnabled("HOME", false);
    const off = await view(c.id);
    expect([off?.contract.property, off?.tenancy]).toEqual([null, null]);
  });
});

describe("the Contract page", () => {
  const page = readFileSync(path.join(process.cwd(), "src/app/(app)/contracts/[id]/page.tsx"), "utf8");

  it("renders the view and reads nothing from the database itself", () => {
    expect(page).toMatch(/contractView\(id, \{ userId: session\?\.user\.id, covered, resumed \}\)/);
    expect(page).not.toMatch(/@\/lib\/prisma|@\/lib\/covers|getReminderHealth|getDueContext|getTrashedVersionLinks/);
  });

  it("does no notice-deadline arithmetic and parses no redirect parameters", () => {
    expect(page).not.toMatch(/@\/lib\/duePolicy|noticeDeadlineOf|parseResumed|split\(/);
  });

  it("coverNotice.ts is gone", () => {
    expect(existsSync(path.join(process.cwd(), "src/lib/coverNotice.ts"))).toBe(false);
  });
});
