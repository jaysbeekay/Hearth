import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { getCalendarFeedEvents } from "@/lib/calendarEvents";
import type { DueContext, DueEntry } from "@/lib/duePolicy";
import { contractDue, headlineEntry } from "@/lib/dueRecords";
import { CONTRACT_DUE_SELECT, contractDueCounts, contractDueFilter } from "@/lib/listDue";
import { loadDueRecords } from "@/lib/loadDueRecords";
import { plannedReminderRecords } from "@/lib/notifications/reminderRecords";
import { noReminderReason } from "@/lib/notifications/reminderSchedule";
import { serializeContract } from "@/lib/domainQueries";

// #243 — a Cost review (ADR 0005) through everything that reads the Due
// policy, against a real database: the loader, the lists' own select, the
// Reminder plan and its wording, the calendar and the tools' JSON. The
// household's setting reaches the context in a later change, so these pass
// their own.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb();
let createdById: string;

// 2026-11-10 is six months after the gym's start, 14 days ahead.
const ctx: DueContext = {
  today: "2026-10-27",
  defaultReminderDays: "30,14,7,1",
  costReview: { intervalMonths: 6, since: "2026-01-01" },
};
const off: DueContext = { ...ctx, costReview: null };
const day = (d: string) => new Date(`${d}T00:00:00Z`);

beforeEach(async () => {
  createdById = (await createTestUser()).id;
});

function gym(data: Record<string, unknown> = {}) {
  return db.prisma.contract.create({
    data: {
      title: "Gym",
      category: "SUBSCRIPTION",
      provider: "FitCo",
      createdById,
      renewalType: "AUTO_RENEW",
      cost: 20,
      startDate: day("2026-05-10"),
      ...data,
    } as Parameters<typeof db.prisma.contract.create>[0]["data"],
  });
}

const review: Omit<DueEntry, "labelParts"> = {
  field: "costReview",
  date: "2026-11-10",
  daysLeft: 14,
  state: "due-soon",
  label: "Cost review 10 Nov",
};

describe("a Cost review reaches every Due consumer", () => {
  it("is loaded for a Contract with no end date, and not while Cost reviews are off", async () => {
    const contract = await gym();
    const { records } = await loadDueRecords({ context: ctx });
    expect(records.find((r) => r.id === contract.id)?.entries).toMatchObject([review]);
    expect((await loadDueRecords({ context: off })).records.find((r) => r.id === contract.id)?.entries).toEqual([]);
  });

  it("is on the lists' and Search's rows too, which select their own fields", async () => {
    const contract = await gym();
    const row = await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id }, select: CONTRACT_DUE_SELECT });
    expect(contractDue(row, ctx)).toMatchObject([review]);
  });

  it("is found by the lists' Due soon and Overdue filters, whose queries narrow by end date", async () => {
    const soon = await gym({ title: "Soon" });
    const overdue = await gym({ title: "Overdue", startDate: day("2026-02-01"), endDate: day("2027-01-23") });
    const titles = async (due: "soon" | "overdue", context: DueContext) => {
      const f = contractDueFilter(due, context);
      const rows = await db.prisma.contract.findMany({ where: f.where, select: { title: true, ...CONTRACT_DUE_SELECT } });
      return rows.filter(f.matches).map((r) => r.title);
    };
    expect(await titles("soon", ctx)).toEqual([soon.title]);
    expect(await titles("overdue", ctx)).toEqual([overdue.title]);
    expect(await contractDueCounts(ctx)).toEqual({ dueSoon: 1, overdue: 1 });
    // Off, neither is a candidate, and the query is the one it always was.
    expect(await contractDueCounts(off)).toEqual({ dueSoon: 0, overdue: 0 });
    expect(contractDueFilter("soon", off).where).toEqual({
      deletedAt: null,
      status: { not: "CANCELLED" },
      endDate: { gte: day("2026-10-27") },
    });
  });

  it("gets Reminders on the usual thresholds, worded as a cost review about its own day", async () => {
    const contract = await gym();
    const planned = (await plannedReminderRecords(ctx)).find((r) => r.ownerId === contract.id)!;
    expect(planned.plan.entries.map(({ entry, schedule }) => [entry.field, schedule.EMAIL.sendNow])).toEqual([["costReview", 14]]);
    expect(planned.content(planned.plan.entries[0].entry)).toEqual({
      kind: "contract",
      id: contract.id,
      title: "Gym",
      detail: "FitCo",
      daysRemaining: 14,
      endDate: day("2026-11-10"),
      costReview: true,
      notice: undefined,
    });
  });

  it("stops its Reminders once it is Overdue, and holds them while the Contract Needs review", async () => {
    const overdue = await gym({ title: "Overdue", startDate: day("2026-02-01") });
    const held = await gym({ title: "Held", extractionPending: true });
    const planned = await plannedReminderRecords(ctx);
    expect(planned.find((r) => r.ownerId === overdue.id)?.plan.entries).toEqual([]);
    expect(planned.find((r) => r.ownerId === held.id)?.plan).toMatchObject({ held: true, entries: [] });
  });

  it("leaves a Contract in Trash or Cancelled out", async () => {
    const trashed = await gym({ title: "Trashed", deletedAt: new Date() });
    const cancelled = await gym({ title: "Cancelled", status: "CANCELLED" });
    const ids = (await loadDueRecords({ context: ctx })).records.map((r) => r.id);
    expect(ids).not.toContain(trashed.id);
    expect(ids).not.toContain(cancelled.id);
  });

  it("is an event in the calendar feed, beside the end date when there is one", async () => {
    const contract = await gym({ endDate: day("2027-01-23") });
    const events = (await getCalendarFeedEvents(new Set(), ctx)).filter((e) => e.href === `/contracts/${contract.id}`);
    expect(events.map((e) => [e.id, e.date, e.subtitle, e.feed?.summary])).toEqual([
      [`contract-${contract.id}-cost-review`, "2026-11-10", "Cost review · FitCo", "Gym (cost review)"],
      [`contract-${contract.id}`, "2027-01-23", "End date · FitCo", "Gym (renews)"],
    ]);
    expect((await getCalendarFeedEvents(new Set(), off)).map((e) => e.id)).toEqual([`contract-${contract.id}`]);
  });

  it("is in the tools' JSON, with the last review's day", async () => {
    const contract = await db.prisma.contract.findUniqueOrThrow({
      where: { id: (await gym({ lastCostReviewAt: day("2026-05-10"), startDate: null })).id },
    });
    expect(serializeContract(contract, ctx)).toMatchObject({ lastCostReviewAt: "2026-05-10", state: "due-soon", due: [review] });
  });
});

describe("why a Contract with a Cost review has no Reminders left", () => {
  const record = {
    kind: "contract" as const,
    endDate: "2027-01-23",
    noticePeriodDays: null,
    renewalType: "AUTO_RENEW",
    status: "ACTIVE",
    cost: 20,
    startDate: "2026-02-01",
  };

  it("still says an auto-renewing Contract has no notice period when its Cost review is Overdue", () => {
    expect(noReminderReason(record, ctx)).toEqual({ kind: "no-notice-period" });
  });

  it("says the date has passed when an Overdue Cost review is all it has", () => {
    expect(noReminderReason({ ...record, endDate: null }, ctx)).toEqual({ kind: "date-passed" });
  });

  it("gives no reason while the Cost review still has Reminders to come", () => {
    expect(noReminderReason({ ...record, startDate: "2026-05-10" }, ctx)).toBeNull();
  });
});

describe("headlineEntry", () => {
  const entry = (field: DueEntry["field"], daysLeft: number, state: DueEntry["state"]): DueEntry => ({
    field,
    date: "2026-10-27",
    daysLeft,
    state,
    label: "",
    labelParts: { key: "needsNewEndDate" },
  });

  it("is the Due Cost review, not the passed end date that sorts ahead of it", () => {
    const entries = [entry("endDate", -300, "needs-new-end-date"), entry("costReview", 14, "due-soon")];
    expect(headlineEntry(entries)?.field).toBe("costReview");
  });

  it("is still the soonest entry when none is Due, and null with none", () => {
    expect(headlineEntry([entry("endDate", 40, "later"), entry("costReview", 90, "later")])?.field).toBe("endDate");
    expect(headlineEntry([entry("endDate", -300, "needs-new-end-date")])?.field).toBe("endDate");
    expect(headlineEntry([])).toBeNull();
  });
});
