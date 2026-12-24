// #806 — why a dated record gets no Reminders, and #809 — a way to turn them
// on wherever Hearth says they can't be delivered.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { householdDay, type DueContext } from "@/lib/duePolicy";
import { noReminderReason, reminderEntries, type ReminderRecord } from "@/lib/notifications/reminderSchedule";
import { reminderSummary } from "@/lib/notifications/reminderSummary";
import { getReminderHealth, type HouseholdReminderHealth, type ReminderHealth } from "@/lib/notifications/health";
import { sendTestReminder } from "@/lib/actions/reminders";
import { sendTestEmail } from "@/lib/notifications/email";
import { isNtfyConfigured, isSmtpConfigured } from "@/lib/appSettings";
import { sendTestNtfy } from "@/lib/notifications/ntfy";
import { ReminderHealthCard } from "@/components/ReminderHealthCard";
import { HouseholdReminderHealthCard } from "@/components/HouseholdReminderHealthCard";
import { CanWriteProvider } from "@/components/CanWriteProvider";
import { FormMessage } from "@/components/FormMessage";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/appSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/appSettings")>()),
  isSmtpConfigured: vi.fn(async () => false),
  isNtfyConfigured: vi.fn(async () => false),
}));
vi.mock("@/lib/notifications/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications/email")>()),
  sendTestEmail: vi.fn(),
}));
vi.mock("@/lib/notifications/ntfy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications/ntfy")>()),
  sendTestNtfy: vi.fn(),
}));

setupTestDb();

const ctx = (now: string, timeZone = "UTC"): DueContext => ({
  today: householdDay(new Date(now), timeZone),
  defaultReminderDays: "30,14,7,1",
});
const contract = (over: Partial<Extract<ReminderRecord, { kind: "contract" }>> = {}): ReminderRecord => ({
  kind: "contract",
  endDate: "2027-01-15",
  noticePeriodDays: null,
  renewalType: "AUTO_RENEW",
  status: "ACTIVE",
  ...over,
});

describe("noReminderReason (#806)", () => {
  it("names a missing notice period on an auto-renewing Contract, blank or 0", () => {
    for (const noticePeriodDays of [null, 0]) {
      expect(noReminderReason(contract({ noticePeriodDays }), ctx("2026-12-23T12:00:00Z"))).toEqual({ kind: "no-notice-period" });
    }
  });

  it("turns over at the household's midnight, across the year end", () => {
    // The deadline is 31 Dec 2026: still ahead until Sydney's day ends.
    const record = contract({ noticePeriodDays: 15 });
    expect(noReminderReason(record, ctx("2026-12-31T12:59:00Z", "Australia/Sydney"))).toBeNull();
    expect(noReminderReason(record, ctx("2026-12-31T13:01:00Z", "Australia/Sydney"))).toEqual({
      kind: "notice-deadline-passed",
      renewsOn: "2027-01-15",
    });
    expect(noReminderReason(record, ctx("2026-12-31T13:01:00Z", "UTC"))).toBeNull();
  });

  it("says the date has passed for any record, an auto-renewing Contract included", () => {
    const now = ctx("2027-01-16T00:00:00Z");
    expect(noReminderReason(contract(), now)).toEqual({ kind: "date-passed" });
    expect(noReminderReason(contract({ renewalType: "MANUAL_RENEWAL" }), now)).toEqual({ kind: "date-passed" });
    expect(noReminderReason({ kind: "warranty", warrantyEndDate: "2027-01-15" }, now)).toEqual({ kind: "date-passed" });
    // On the day itself a Reminder can still go out.
    expect(noReminderReason({ kind: "warranty", warrantyEndDate: "2027-01-16" }, now)).toBeNull();
  });

  it("looks at one of a Vehicle's dates, and gives none to a record with no date", () => {
    const vehicle: ReminderRecord = { kind: "vehicle", regoExpiry: "2026-12-01", insuranceExpiry: "2027-03-01", nextServiceDue: null };
    const now = ctx("2026-12-23T12:00:00Z");
    expect(noReminderReason(vehicle, now, "regoExpiry")).toEqual({ kind: "date-passed" });
    expect(noReminderReason(vehicle, now, "insuranceExpiry")).toBeNull();
    expect(noReminderReason(vehicle, now, "nextServiceDue")).toBeNull();
    expect(noReminderReason(contract({ endDate: null }), now)).toBeNull();
  });

  it("gives a reason exactly when a dated Contract has nothing to remind about", () => {
    for (const renewalType of ["AUTO_RENEW", "MANUAL_RENEWAL", "FIXED_TERM"]) {
      for (const noticePeriodDays of [null, 0, 10, 60]) {
        for (const now of ["2026-12-23T12:00:00Z", "2027-01-15T12:00:00Z", "2027-02-01T12:00:00Z"]) {
          const record = contract({ renewalType, noticePeriodDays });
          expect(noReminderReason(record, ctx(now)) === null).toBe(reminderEntries(record, ctx(now)).length > 0);
        }
      }
    }
  });

  it("reaches the record page's health", async () => {
    const health = await getReminderHealth({ ownerType: "CONTRACT", ownerId: "c1", record: contract({ endDate: "2999-01-01" }) });
    expect(health).toMatchObject({ enabled: false, noReminder: { kind: "no-notice-period" } });
  });
});

const NO_CHANNELS = { email: false, ntfy: false, webhook: false, push: false };
const health = (over: Partial<ReminderHealth> = {}): ReminderHealth => ({
  enabled: false,
  noReminder: null,
  onHold: false,
  snoozedUntil: null,
  thresholds: [1, 7, 14, 30],
  nextReminder: null,
  channels: { ...NO_CHANNELS, email: true },
  deliveryReady: true,
  lastSent: null,
  lastFailure: null,
  ...over,
});
const card = (over: Partial<ReminderHealth>, canWrite = true) =>
  renderToStaticMarkup(
    CanWriteProvider({
      canWrite,
      children: createElement(ReminderHealthCard, { health: health(over), noticePeriodHref: "/contracts/c1/edit#noticePeriodDays" }),
    }),
  );

describe("what the record page says (#806)", () => {
  it("gives each case its own reason", () => {
    expect(reminderSummary(health({ noReminder: { kind: "no-notice-period" } }))).toEqual({
      tone: "warning",
      text: "No reminders: this contract renews automatically and has no notice period.",
      addNoticePeriod: true,
    });
    expect(reminderSummary(health({ noReminder: { kind: "notice-deadline-passed", renewsOn: "2027-01-15" } }))).toEqual({
      tone: "neutral",
      text: "The notice deadline has passed. This contract renews on 15 Jan 2027.",
    });
    expect(reminderSummary(health({ noReminder: { kind: "date-passed" } }))).toEqual({
      tone: "neutral",
      text: "This date has passed.",
    });
  });

  it("offers Add notice period to members who can write, and only for that reason", () => {
    const link = 'href="/contracts/c1/edit#noticePeriodDays"';
    expect(card({ noReminder: { kind: "no-notice-period" } })).toContain(link);
    expect(card({ noReminder: { kind: "date-passed" } })).not.toContain(link);
    // While the line says something else, the link would answer nothing.
    for (const over of [{ onHold: true }, { snoozedUntil: new Date("2027-01-01") }]) {
      expect(card({ ...over, noReminder: { kind: "no-notice-period" } })).not.toContain(link);
    }
    const readOnly = card({ noReminder: { kind: "no-notice-period" } }, false);
    expect(readOnly).toContain("has no notice period");
    expect(readOnly).not.toContain(link);
  });

  it("leaves Enabled and Thresholds out of Details when no Reminder can go out", () => {
    const quiet = card({ noReminder: { kind: "no-notice-period" } });
    expect(quiet).not.toContain("Enabled");
    expect(quiet).not.toContain("Reminds you");
    for (const over of [{ enabled: true }, { onHold: true }, { snoozedUntil: new Date("2027-01-01") }]) {
      expect(card(over)).toContain("Enabled");
      expect(card(over)).toContain("Reminds you");
    }
  });
});

describe("a way to turn Reminders on (#809)", () => {
  const LINK = 'href="/reminders"';

  it("is on the record page for everyone, read-only members included", () => {
    for (const canWrite of [true, false]) {
      const html = card({ enabled: true, deliveryReady: false, channels: NO_CHANNELS }, canWrite);
      expect(html).toContain("Reminders can&#x27;t be delivered yet.");
      expect(html).toContain(LINK);
      expect(html).not.toContain("admin");
    }
    expect(card({ enabled: true })).not.toContain(LINK);
  });

  it("is on the household card, except on the Turn on reminders page itself", () => {
    const household: HouseholdReminderHealth = {
      channels: NO_CHANNELS,
      deliveryReady: false,
      recentSent: 0,
      recentFailed: 0,
      pushDevices: { total: 0, failing: 0 },
      lastActivityAt: null,
      uncovered: [],
    };
    const render = (onSetupPage: boolean) =>
      renderToStaticMarkup(createElement(HouseholdReminderHealthCard, { health: household, onSetupPage }));
    expect(render(false)).toContain(LINK);
    expect(render(true)).not.toContain(LINK);
  });

  describe("on a failed test Reminder", () => {
    const link = { href: "/reminders", label: "Turn on reminders" };
    beforeEach(async () => {
      const user = await createTestUser({ role: "MEMBER" });
      vi.mocked(auth).mockResolvedValue({ user: { id: user.id, role: "MEMBER", email: user.email } } as never);
      vi.mocked(isSmtpConfigured).mockResolvedValue(false);
    });

    it("with nowhere to send it", async () => {
      const result = await sendTestReminder();
      expect(result).toEqual({
        error: "There's nowhere to send a test yet. Turn on notifications on this device, or set up email.",
        link,
      });
    });

    it("with only a webhook, which a test can't use", async () => {
      const user = await createTestUser();
      const endpoint = await prisma.webhookEndpoint.create({
        data: { name: "Hook", url: "https://hook.invalid/", createdById: user.id },
      });
      expect(await sendTestReminder()).toEqual({ error: "Reminders go to your webhook, and this test can't check that. To try one here, turn on notifications on this device, or set up email.", link });
      await prisma.webhookEndpoint.update({ where: { id: endpoint.id }, data: { enabled: false } });
      expect((await sendTestReminder())?.error).toMatch(/^There's nowhere to send a test yet\./);
    });

    it("when sending it failed", async () => {
      vi.mocked(isSmtpConfigured).mockResolvedValue(true);
      vi.mocked(sendTestEmail).mockRejectedValue(new Error("SMTP refused"));
      expect(await sendTestReminder()).toEqual({ error: "SMTP refused", link });
    });

    it("when one channel sent and another failed, naming both (#946)", async () => {
      vi.mocked(isSmtpConfigured).mockResolvedValue(true);
      vi.mocked(isNtfyConfigured).mockResolvedValue(true);
      vi.mocked(sendTestEmail).mockResolvedValue(undefined as never);
      vi.mocked(sendTestNtfy).mockRejectedValue(new Error("ntfy request failed: HTTP 500"));
      const result = await sendTestReminder();
      expect(result?.success).toMatch(/^Test reminder sent via email to \S+\. Some channels failed: ntfy request failed: HTTP 500$/);
      vi.mocked(isNtfyConfigured).mockResolvedValue(false);
    });

    it("shown with the message", () => {
      const html = renderToStaticMarkup(createElement(FormMessage, { error: "Nowhere to send.", link }));
      expect(html).toContain('href="/reminders"');
      expect(html).toContain("Turn on reminders");
    });
  });
});
