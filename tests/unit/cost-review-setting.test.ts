import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { getCostReviewSetting, getDueContext, setAppSetting } from "@/lib/appSettings";
import { saveCostReviewSetting } from "@/lib/actions/app-settings";
import { markContractStillNeededCommand } from "@/lib/commands/contracts";
import { getCalendarFeedEvents } from "@/lib/calendarEvents";
import { upcomingRenewals, whatsDue } from "@/lib/domainQueries";
import { loadDueRecords } from "@/lib/loadDueRecords";
import { sendTestReminder } from "@/lib/actions/reminders";
import { deviceReminderSchedule } from "@/lib/notifications/deviceReminders";
import { getReminderHealth } from "@/lib/notifications/health";
import { runExpirationCheck } from "@/lib/notifications/scheduler";
import { sendReminderEmail } from "@/lib/notifications/email";
import { sendExpiryWebhooks } from "@/lib/notifications/webhook";
import { buildReminderWebhookBody } from "@/lib/notifications/reminderContent";

// #243 — the household's Cost review setting (ADR 0005): every six months
// until an admin chooses, Off hides every Cost review, and switching them on
// stores the household's day. Then a Cost review end to end, from the stored
// setting to the scheduler's Reminder and its sent log.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
  notFound: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/notifications/channels", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/notifications/channels")>();
  return {
    ...actual,
    activeChannels: vi.fn(async () => ({
      email: true,
      ntfy: false,
      webhook: true,
      emailRecipients: [{ email: "owner@example.test", dateFormat: null }],
    })),
  };
});
vi.mock("@/lib/notifications/email", () => ({ sendReminderEmail: vi.fn(async () => undefined) }));
vi.mock("@/lib/notifications/webhook", () => ({
  getEnabledWebhookEndpoints: vi.fn(async () => [{ id: "hook", url: "https://example.test/hook", secret: null, secretEncrypted: false }]),
  sendExpiryWebhooks: vi.fn(async () => undefined),
}));

const db = setupTestDb();
let adminId: string;

// 31 Oct in UTC, already 1 Nov in the household's zone.
const NOW = new Date("2026-10-31T20:00:00.000Z");
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);
const form = (costReviewMonths: string) => {
  const data = new FormData();
  data.set("costReviewMonths", costReviewMonths);
  return data;
};
const stored = async () =>
  Object.fromEntries(
    (await db.prisma.appSetting.findMany({ where: { key: { startsWith: "costReview." } } })).map((r) => [r.key, r.value]),
  );

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.mocked(sendReminderEmail).mockClear();
  vi.mocked(sendExpiryWebhooks).mockClear();
  adminId = (await createTestUser({ role: "ADMIN" })).id;
  vi.mocked(auth).mockResolvedValue({ user: { id: adminId, role: "ADMIN" }, expires: "" } as never);
  await setAppSetting("household.timezone", "Australia/Sydney");
});

afterEach(() => {
  vi.useRealTimers();
});

function streaming(data: Record<string, unknown> = {}) {
  return db.prisma.contract.create({
    data: {
      title: "Streaming",
      category: "SUBSCRIPTION",
      provider: "Flix",
      createdById: adminId,
      renewalType: "AUTO_RENEW",
      cost: 15,
      billingFrequency: "MONTHLY",
      startDate: day("2026-04-20"),
      ...data,
    } as Parameters<typeof db.prisma.contract.create>[0]["data"],
  });
}

describe("the Cost review setting", () => {
  it("is every six months until an admin chooses, in the household's zone", async () => {
    expect(await getCostReviewSetting()).toEqual({ months: 6, since: null });
    expect(await getDueContext()).toMatchObject({
      today: "2026-11-01",
      costReview: { intervalMonths: 6, since: null, timeZone: "Australia/Sydney" },
    });
  });

  it.each(["0", "121", "1.5", "six", ""])("counts a stored interval of %j as the default", async (value) => {
    await db.prisma.appSetting.create({ data: { key: "costReview.months", value, updatedAt: new Date() } });
    expect((await getCostReviewSetting()).months).toBe(6);
  });

  it("Off hides every Cost review: no Due entry, calendar event or What's due row", async () => {
    const contract = await streaming({ startDate: day("2026-01-01") });
    const entries = async () =>
      (await loadDueRecords()).records.find((r) => r.id === contract.id)?.entries.map((e) => e.field);
    expect(await entries()).toEqual(["costReview"]);

    expect(await saveCostReviewSetting(null, form("off"))).toEqual({ success: "Cost reviews switched off." });
    expect((await getDueContext()).costReview).toBeNull();
    expect(await entries()).toEqual([]);
    expect((await getCalendarFeedEvents(new Set(), await getDueContext())).map((e) => e.id)).toEqual([]);
    expect((await whatsDue()).map((r) => r.title)).toEqual([]);
  });

  it("switching them on stores the household's day, so nothing is Overdue at once", async () => {
    // Started 18 months ago: Overdue if it counted from its start.
    const contract = await streaming({ startDate: day("2025-05-01") });
    await saveCostReviewSetting(null, form("off"));
    expect(await stored()).toEqual({ "costReview.months": "off" });

    expect(await saveCostReviewSetting(null, form("3"))).toEqual({ success: "Cost reviews saved." });
    // Not 31 Oct, the server's (UTC) day.
    expect(await stored()).toEqual({ "costReview.months": "3", "costReview.since": "2026-11-01" });
    const { records } = await loadDueRecords();
    expect(records.find((r) => r.id === contract.id)?.entries).toMatchObject([
      { field: "costReview", date: "2027-02-01", state: "later" },
    ]);
  });

  it("changing how often keeps the day they were switched on", async () => {
    await setAppSetting("costReview.since", "2026-03-01");
    await saveCostReviewSetting(null, form("12"));
    expect(await stored()).toEqual({ "costReview.months": "12", "costReview.since": "2026-03-01" });
    // Off, then on again: counted from the new day.
    await saveCostReviewSetting(null, form("off"));
    vi.setSystemTime(new Date("2026-12-31T13:30:00.000Z"));
    await saveCostReviewSetting(null, form("12"));
    expect(await stored()).toEqual({ "costReview.months": "12", "costReview.since": "2027-01-01" });
  });

  it("a shorter interval counts from today, so it can't make every Contract Overdue", async () => {
    const contract = await streaming({ startDate: day("2025-05-01") });
    await setAppSetting("costReview.since", "2026-06-15");
    // Three months after 15 Jun would be 15 Sep: Overdue by 47 days.
    await saveCostReviewSetting(null, form("3"));
    expect(await stored()).toEqual({ "costReview.months": "3", "costReview.since": "2026-11-01" });
    const { records } = await loadDueRecords();
    expect(records.find((r) => r.id === contract.id)?.entries).toMatchObject([{ date: "2027-02-01", state: "later" }]);
  });

  it.each(["0", "121", "1.5", "-3", "six", ""])("refuses %j and stores nothing", async (value) => {
    expect(await saveCostReviewSetting(null, form(value))).toEqual({
      error: "Choose Off, or a whole number of months from 1 to 120.",
    });
    expect(await stored()).toEqual({});
  });

  it.each(["MEMBER", "READONLY"] as const)("is an admin's to change, not a %s's", async (role) => {
    const user = await createTestUser({ role });
    vi.mocked(auth).mockResolvedValue({ user: { id: user.id, role }, expires: "" } as never);
    await expect(saveCostReviewSetting(null, form("off"))).rejects.toThrow("REDIRECT /settings");
    expect(await stored()).toEqual({});
  });

  it("is refused when signed out", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    await expect(saveCostReviewSetting(null, form("off"))).rejects.toThrow("REDIRECT /settings");
    expect(await stored()).toEqual({});
  });
});

describe("a Cost review from the stored setting", () => {
  beforeEach(async () => {
    await setAppSetting("costReview.since", "2026-01-01");
  });

  it("isn't an upcoming renewal: the Contract has no end date to renew on", async () => {
    await streaming();
    expect(await upcomingRenewals(60)).toEqual([]);
    expect((await whatsDue()).map((r) => [r.title, r.field, r.date])).toEqual([
      ["Streaming", "costReview", "2026-10-20"],
    ]);
  });

  it("can be tried with Send test reminder, though the Contract has no end date", async () => {
    const contract = await streaming({ startDate: day("2026-05-08") });
    await setAppSetting("smtp.host", "smtp.example.test");
    await setAppSetting("smtp.user", "hearth@example.test");
    vi.mocked(auth).mockResolvedValue({ user: { id: adminId, role: "ADMIN", email: "owner@example.test" }, expires: "" } as never);
    expect(await sendTestReminder({ kind: "contract", id: contract.id })).toEqual({
      success: "Test reminder sent via email to owner@example.test.",
    });
    expect(vi.mocked(sendReminderEmail).mock.calls[0]).toMatchObject([
      "owner@example.test",
      { id: contract.id, costReview: true, test: true, endDate: day("2026-11-08"), daysRemaining: 7 },
    ]);
  });

  it("is on the phone's reminder schedule and in the household's reminder health", async () => {
    const contract = await streaming({ startDate: day("2026-05-08") });
    const keys = async () => (await deviceReminderSchedule(adminId)).map((r) => r.key);
    expect(await keys()).toEqual([
      `CONTRACT:${contract.id}:costReview:2026-11-08:7`,
      `CONTRACT:${contract.id}:costReview:2026-11-08:1`,
    ]);
    const health = async () =>
      (await getReminderHealth({ ownerType: "CONTRACT", ownerId: contract.id, record: { kind: "contract", ...contract } })).enabled;
    expect(await health()).toBe(true);

    await setAppSetting("costReview.months", "off");
    expect(await keys()).toEqual([]);
    expect(await health()).toBe(false);
  });

  it("sends its Reminder once, logged against the review day, and again for the next review after Still needed", async () => {
    // Six months after 8 May is 8 Nov: 7 days ahead of the household's 1 Nov.
    const contract = await streaming({ startDate: day("2026-05-08") });
    expect(await runExpirationCheck(NOW)).toMatchObject({ sent: 2 });
    expect(vi.mocked(sendReminderEmail).mock.calls[0][1]).toMatchObject({
      kind: "contract",
      id: contract.id,
      costReview: true,
      daysRemaining: 7,
      endDate: day("2026-11-08"),
    });
    const hook = vi.mocked(sendExpiryWebhooks).mock.calls[0][0];
    expect(buildReminderWebhookBody(hook)).toMatchObject({ event: "contract.cost_review", costReviewOn: "2026-11-08" });
    const log = () =>
      db.prisma.notificationLog.findMany({
        where: { ownerId: contract.id },
        select: { field: true, dueDate: true, channel: true, thresholdDays: true, status: true },
        orderBy: [{ dueDate: "asc" }, { channel: "asc" }],
      });
    const first = [
      { field: "costReview", dueDate: day("2026-11-08"), channel: "EMAIL", thresholdDays: 7, status: "SENT" },
      { field: "costReview", dueDate: day("2026-11-08"), channel: "WEBHOOK", thresholdDays: 7, status: "SENT" },
    ];
    expect(await log()).toEqual(first);

    // The same day again: nothing new.
    expect(await runExpirationCheck(NOW)).toMatchObject({ sent: 0 });

    // Still needed on 1 Nov: the next review is 1 May 2027, and its own Reminders are owed.
    await markContractStillNeededCommand(contract.id, "2026-11-01", adminId);
    expect(await runExpirationCheck(NOW)).toMatchObject({ sent: 0 });
    expect(await runExpirationCheck(new Date("2027-04-24T20:00:00.000Z"))).toMatchObject({ sent: 2 });
    expect(await log()).toEqual([
      ...first,
      { field: "costReview", dueDate: day("2027-05-01"), channel: "EMAIL", thresholdDays: 7, status: "SENT" },
      { field: "costReview", dueDate: day("2027-05-01"), channel: "WEBHOOK", thresholdDays: 7, status: "SENT" },
    ]);
  });
});
