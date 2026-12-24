import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestUser, setupTestDb } from "../helpers/testDb";
import { addDays, householdDay } from "@/lib/duePolicy";
import { memberReminders } from "@/lib/notifications/channels";
import { onboardingSteps } from "@/lib/onboarding";
import { getHouseholdReminderHealth, getReminderHealth } from "@/lib/notifications/health";
import { buildReminderNudgeItem } from "@/lib/needsAttention";
import { NeedsAttentionQueue } from "@/components/NeedsAttentionQueue";
import { ReminderHealthCard } from "@/components/ReminderHealthCard";
import { HouseholdReminderHealthCard } from "@/components/HouseholdReminderHealthCard";

// #800 — ntfy and webhooks reach the household, so they count for everyone.
// Push and reminder emails reach one member, so they count only for that
// member: someone else's can't clear the warning.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();
let mine: string;
let theirs: string;

beforeEach(async () => {
  mine = (await createTestUser({ role: "ADMIN" })).id;
  theirs = (await createTestUser()).id;
});

const set = (key: string, value: string) => db.prisma.appSetting.create({ data: { key, value } });
const pushFor = (userId: string) =>
  db.prisma.pushSubscription.create({ data: { userId, endpoint: `https://push.example/${userId}`, p256dh: "k", auth: "a" } });
async function emailFor(...userIds: string[]) {
  await set("smtp.host", "smtp.example.test");
  await set("smtp.user", "hearth");
  await db.prisma.user.updateMany({ data: { emailReminders: false } });
  await db.prisma.user.updateMany({ where: { id: { in: userIds } }, data: { emailReminders: true } });
}

// The 30-day Reminder is due now, whatever today is.
const record = { kind: "warranty" as const, warrantyEndDate: addDays(householdDay(new Date(), "UTC"), 20) };
const healthFor = (userId?: string) => getReminderHealth({ ownerType: "PRODUCT", ownerId: "p1", record, userId });

const NONE = { email: false, ntfy: false, webhook: false, push: false };

describe("which channels count for a member (#800)", () => {
  it.each([
    ["push", () => pushFor(theirs), "others-only"],
    // Email on the server reaches everyone who hasn't turned it off, so this one has.
    ["email", () => emailFor(theirs), "off"],
  ] as const)("another member's %s doesn't count, and its own member's does", async (channel, turnOn, memberState) => {
    await turnOn();

    const other = await healthFor(mine);
    expect(other).toMatchObject({ channels: NONE, deliveryReady: false, memberState });
    expect((await getHouseholdReminderHealth(mine)).memberState).toBe(memberState);

    const own = await healthFor(theirs);
    expect(own).toMatchObject({ channels: { ...NONE, [channel]: true }, deliveryReady: true });
    expect(own.memberState).toBe("on");
    expect((await getHouseholdReminderHealth(theirs)).memberState).toBe("on");
  });

  it("the ntfy topic counts for everyone", async () => {
    await set("ntfy.url", "https://ntfy.example.test");
    await set("ntfy.topic", "home");
    for (const userId of [mine, theirs]) {
      expect(await healthFor(userId)).toMatchObject({ channels: { ...NONE, ntfy: true }, deliveryReady: true });
    }
  });

  it("a member with reminder emails off is reached by their own push, not by email", async () => {
    await emailFor(theirs);
    await pushFor(mine);
    const health = await healthFor(mine);
    expect(health).toMatchObject({ channels: { ...NONE, push: true }, deliveryReady: true, memberState: "on" });
  });

  it("an enabled webhook counts for everyone, and a disabled one for nobody", async () => {
    const hook = await db.prisma.webhookEndpoint.create({
      data: { name: "Hook", url: "https://hook.example.test/", createdById: mine },
    });
    for (const userId of [mine, theirs]) {
      expect(await healthFor(userId)).toMatchObject({ channels: { ...NONE, webhook: true }, deliveryReady: true });
    }
    await db.prisma.webhookEndpoint.update({ where: { id: hook.id }, data: { enabled: false } });
    expect((await healthFor(mine)).deliveryReady).toBe(false);
  });

  it("names only the member's own channels for the next Reminder", async () => {
    await emailFor(mine);
    await pushFor(theirs);
    expect((await healthFor(mine)).nextReminder).toEqual({ kind: "next-check", by: ["EMAIL"] });
    expect((await healthFor(theirs)).nextReminder).toEqual({ kind: "next-check", by: ["PUSH"] });
  });

  it("with nothing set up, or an unknown member, claims nothing about others wrongly", async () => {
    const health = await healthFor(mine);
    expect(health.deliveryReady).toBe(false);
    expect(health.memberState).toBe("not-set-up");
    await pushFor(theirs);
    expect(await healthFor(undefined)).toMatchObject({ deliveryReady: false, memberState: "others-only" });
    expect(await healthFor("nobody")).toMatchObject({ deliveryReady: false, memberState: "others-only" });
  });

  it("the household card still describes the whole household", async () => {
    await pushFor(theirs);
    expect(await getHouseholdReminderHealth(mine)).toMatchObject({
      channels: { ...NONE, push: true },
      deliveryReady: true,
      pushDevices: { total: 1, failing: 0 },
    });
  });
});

// Every combination that can happen. Email on with SMTP set up always reaches
// the member, so those rows are "on" whatever else is set.
describe("what each member's Reminders are (#800)", () => {
  type Case = {
    wantsEmail: boolean;
    smtp?: true;
    othersEmail?: true;
    ownPush?: true;
    othersPush?: true;
    ntfy?: true;
    webhook?: true;
  };
  const stateOf = (c: Case, isAdmin: boolean) =>
    memberReminders(
      {
        smtp: c.smtp ?? false,
        email: Boolean(c.smtp && (c.wantsEmail || c.othersEmail)),
        ntfy: c.ntfy ?? false,
        webhook: c.webhook ?? false,
        push: Boolean(c.ownPush || c.othersPush),
      },
      { emailReminders: c.wantsEmail, pushDevices: c.ownPush ? 1 : 0, isAdmin },
    ).state;

  it.each<[string, Case, admin: string, member: string]>([
    ["wants email, SMTP set up", { wantsEmail: true, smtp: true }, "on", "on"],
    ["wants email, SMTP set up, others have push", { wantsEmail: true, smtp: true, othersPush: true }, "on", "on"],
    ["wants email, no SMTP, nothing else", { wantsEmail: true }, "not-set-up", "not-set-up"],
    ["wants email, no SMTP, others have push", { wantsEmail: true, othersPush: true }, "others-only", "others-only"],
    ["wants email, no SMTP, own push", { wantsEmail: true, ownPush: true }, "on", "on"],
    ["wants email, no SMTP, ntfy", { wantsEmail: true, ntfy: true }, "on", "on"],
    ["wants email, no SMTP, webhook", { wantsEmail: true, webhook: true }, "on", "on"],
    ["email off, nothing set up", { wantsEmail: false }, "not-set-up", "off"],
    ["email off, SMTP set up, nobody gets email", { wantsEmail: false, smtp: true }, "off", "off"],
    ["email off, SMTP set up, others get email", { wantsEmail: false, smtp: true, othersEmail: true }, "off", "off"],
    ["email off, no SMTP, others have push", { wantsEmail: false, othersPush: true }, "off", "off"],
    ["email off, SMTP set up, others have push", { wantsEmail: false, smtp: true, othersPush: true }, "off", "off"],
    ["email off, own push", { wantsEmail: false, ownPush: true }, "on", "on"],
    ["email off, SMTP set up, own push", { wantsEmail: false, smtp: true, ownPush: true }, "on", "on"],
    ["email off, ntfy", { wantsEmail: false, ntfy: true }, "on", "on"],
    ["email off, webhook", { wantsEmail: false, webhook: true }, "on", "on"],
  ])("%s", (_name, c, admin, member) => {
    expect(stateOf(c, true)).toBe(admin);
    expect(stateOf(c, false)).toBe(member);
  });
});

describe("a member who turned their Reminder emails off (#800)", () => {
  it("isn't warned on a record page or the household card", async () => {
    await pushFor(theirs);
    await db.prisma.user.update({ where: { id: mine }, data: { emailReminders: false } });
    const card = renderToStaticMarkup(createElement(ReminderHealthCard, { health: await healthFor(mine) }));
    expect(card).not.toContain("Other members get reminders");
    expect(card).not.toContain("be delivered yet");
    expect(card).not.toContain('href="/reminders"');
    expect(card).not.toContain("Not configured");
    expect(card).toContain("Off for you");
    const household = renderToStaticMarkup(
      createElement(HouseholdReminderHealthCard, { health: await getHouseholdReminderHealth(mine) }),
    );
    expect(household).not.toContain("Other members get reminders");
  });

  it("isn't asked to turn them on by the getting-started checklist", () => {
    const base = { enabledModuleCount: 0, memberCount: 1, remindersConfigured: false, modulesReviewed: false };
    expect(onboardingSteps({ ...base, remindersOff: true }).map((s) => s.key)).toEqual(["members", "modules"]);
    expect(onboardingSteps(base).map((s) => s.key)).toEqual(["members", "reminders", "modules"]);
  });
});

describe("what a member with no channel is told (#800)", () => {
  const OTHERS = "Other members get reminders, but you don&#x27;t yet.";

  it("on a record page", async () => {
    await pushFor(theirs);
    const render = async (userId: string) =>
      renderToStaticMarkup(createElement(ReminderHealthCard, { health: await healthFor(userId) }));
    const html = await render(mine);
    expect(html).toContain(OTHERS);
    expect(html).toContain('href="/reminders"');
    expect(html).toContain("Not set up for you");
    expect(html).not.toContain("None configured");
    expect(await render(theirs)).not.toContain(OTHERS);
  });

  it("on the household card", async () => {
    await pushFor(theirs);
    const render = async (userId: string) =>
      renderToStaticMarkup(createElement(HouseholdReminderHealthCard, { health: await getHouseholdReminderHealth(userId) }));
    expect(await render(mine)).toContain(OTHERS);
    expect(await render(theirs)).not.toContain(OTHERS);
  });

  it("on the dashboard", () => {
    expect(buildReminderNudgeItem({ onlyOthers: true })).toMatchObject({
      id: "system-reminders-member",
      title: "You don't get reminders yet",
      badge: "Not set up for you",
    });
    expect(buildReminderNudgeItem().title).toBe("Household reminders aren't set up");
  });

  it("on the dashboard even where the household's row was dismissed once", () => {
    // Static markup takes useDismissible's server snapshot: everything it guards is dismissed.
    const render = (onlyOthers: boolean) =>
      renderToStaticMarkup(
        createElement(NeedsAttentionQueue, { due: [], housekeeping: [buildReminderNudgeItem({ onlyOthers })], canWrite: true }),
      );
    expect(render(false)).not.toContain("Reminders aren");
    expect(render(true)).toContain("You don&#x27;t get reminders yet");
  });
});
