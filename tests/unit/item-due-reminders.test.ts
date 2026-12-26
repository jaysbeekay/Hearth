// #380 part B: once Items are switched on, a Warranty's Due record and its
// Reminders come from the Item, and the Reminder log's owner is the Item.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { setAppSetting } from "@/lib/appSettings";
import { createItemCommand, deleteItemCommand, snoozeItemWarrantyCommand, updateItemCommand } from "@/lib/commands/items";
import { createProductCommand } from "@/lib/commands/products";
import { warrantyHref } from "@/lib/dueRecords";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { loadDueRecord, loadDueRecords } from "@/lib/loadDueRecords";
import { snoozeRecord, unsnoozeRecord } from "@/lib/actions/snooze";
import { getCalendarFeedEvents } from "@/lib/calendarEvents";
import { attentionRows, buildReminderFailureItems, buildWarrantyAttentionItems } from "@/lib/needsAttention";
import { nextReminderPreview } from "@/lib/notifications/reminderSchedule";
import { deviceReminderSchedule } from "@/lib/notifications/deviceReminders";
import { getHouseholdReminderHealth } from "@/lib/notifications/health";
import { buildNtfyReminder, buildPushReminder, buildReminderEmail, buildReminderWebhookBody } from "@/lib/notifications/reminderContent";
import { getCurrentReminderFailures } from "@/lib/notifications/logs";
import { runExpirationCheck } from "@/lib/notifications/scheduler";
import { sendExpiryWebhooks } from "@/lib/notifications/webhook";
import { itemSchema } from "@/lib/validation/item";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: { id: "", role: "MEMBER" } }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => session) }));
// One configured channel (a webhook) whose sends we can count.
vi.mock("@/lib/notifications/webhook", () => ({
  getEnabledWebhookEndpoints: vi.fn(async () => [{ id: "hook", url: "https://example.test/hook", secret: null, secretEncrypted: false }]),
  sendExpiryWebhooks: vi.fn(async () => undefined),
}));

const db = setupTestDb();
const CTX = { today: "2026-12-20", defaultReminderDays: "30,14,7,1" };
const END = "2027-01-03";
const item = (extra: Record<string, unknown> = {}) =>
  itemSchema.parse({ description: "Fridge", manufacturer: "Coolco", hasWarranty: "true", warrantyEndDate: END, ...extra });
const warranties = async () => (await loadDueRecords({ context: CTX, kinds: ["warranty"] })).records;
const sends = () => vi.mocked(sendExpiryWebhooks).mock.calls.map(([input]) => input);

let actorId: string;
beforeEach(async () => {
  vi.mocked(sendExpiryWebhooks).mockReset();
  vi.mocked(sendExpiryWebhooks).mockResolvedValue(undefined);
  actorId = (await createTestUser()).id;
  session.user = { id: actorId, role: "MEMBER" };
  // Pin the household day so the dates below don't depend on the machine.
  await db.prisma.appSetting.create({ data: { key: "household.timezone", value: "UTC", updatedAt: new Date() } });
});
const switchOn = () => setAppSetting(ITEMS_CANONICAL_SETTING, "1");

describe("before the switch-over", () => {
  it("Warranties come from Products, and the staged Item is not a second Due record", async () => {
    const product = await createProductCommand(productSchema.parse({ description: "Oven", warrantyEndDate: END }), actorId);
    const records = await warranties();
    expect(records).toMatchObject([{ kind: "warranty", ownerType: "PRODUCT", id: product.id }]);
    expect(warrantyHref(records[0] as { ownerType: "PRODUCT"; id: string })).toBe(`/products/${product.id}`);
    const staged = await db.prisma.item.findFirstOrThrow({ where: { legacyProductId: product.id } });
    expect((await loadDueRecord({ kind: "warranty", id: staged.id }, { context: CTX })).record).toBeNull();
  });
});

describe("once Items are switched on", () => {
  beforeEach(switchOn);

  it("a Warranty's Due record is its Item's, with the Warranty's dates, thresholds and Snooze", async () => {
    const { id } = await createItemCommand(item({ reminderDaysBefore: "20,5" }), actorId);
    const [loaded] = await warranties();
    expect(loaded).toMatchObject({
      kind: "warranty", ownerType: "ITEM", id,
      row: { id, description: "Fridge", warrantyEndDate: new Date(`${END}T00:00:00.000Z`), reminderDaysBefore: "20,5", snoozedUntil: null, _count: { documents: 0 } },
      entries: [{ field: "warrantyEndDate", date: END, daysLeft: 14 }],
    });
    expect(warrantyHref({ ownerType: "ITEM", id })).toBe(`/items/${id}`);
    expect((await loadDueRecord({ kind: "warranty", id }, { context: CTX })).record).toMatchObject({ ownerType: "ITEM", id });

    await snoozeItemWarrantyCommand(id, "2026-12-27", CTX.today, actorId);
    expect((await warranties())[0].record).toMatchObject({ snoozedFor: `warranty:${END}`, snoozedUntil: new Date("2026-12-27T00:00:00.000Z") });
  });

  it("leaves out Products, and Items that are in Trash, Archived, or have no Warranty or no end date", async () => {
    await db.prisma.product.create({ data: { description: "Legacy", warrantyEndDate: new Date(`${END}T00:00:00.000Z`), createdById: actorId } });
    const trashed = await createItemCommand(item({ description: "Trashed" }), actorId);
    await deleteItemCommand(trashed.id);
    const archived = await createItemCommand(item({ description: "Archived" }), actorId);
    await db.prisma.item.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
    const bare = await createItemCommand(itemSchema.parse({ description: "Bare" }), actorId);
    await createItemCommand(item({ description: "Undated", warrantyEndDate: "" }), actorId);
    const kept = await createItemCommand(item({ description: "Kept" }), actorId);

    expect((await warranties()).map((r) => r.id)).toEqual([kept.id]);
    for (const gone of [trashed.id, bare.id, "nope"]) {
      expect((await loadDueRecord({ kind: "warranty", id: gone }, { context: CTX })).record).toBeNull();
    }
    // Loaded on its own, an Archived Item is there but never Due.
    const { record: shelved } = await loadDueRecord({ kind: "warranty", id: archived.id }, { context: CTX });
    expect(shelved).toMatchObject({ id: archived.id, entries: [], record: { warrantyEndDate: null }, row: { warrantyEndDate: new Date(`${END}T00:00:00.000Z`) } });
    // So a test Reminder for it finds nothing to preview.
    expect(nextReminderPreview(shelved!.record, CTX, [], { channels: ["WEBHOOK"] })).toBeNull();
    expect((await loadDueRecord({ kind: "warranty", id: kept.id }, { context: CTX })).record?.entries).toHaveLength(1);
  });

  it("a failed read of the switch fails the load instead of falling back to Products", async () => {
    const read = vi.spyOn(db.prisma.appSetting, "findUnique").mockRejectedValue(new Error("database is locked"));
    try {
      await expect(loadDueRecords({ context: CTX, kinds: ["warranty"] })).rejects.toThrow("database is locked");
    } finally {
      read.mockRestore();
    }
  });

  it("sends the Item's Reminder once, logs it against the Item, and links to the Item's page", async () => {
    const { id } = await createItemCommand(item(), actorId);
    // 14 days out, across the year end.
    await runExpirationCheck(new Date("2026-12-20T09:00:00Z"));
    await runExpirationCheck(new Date("2026-12-20T15:00:00Z"));

    expect(sends()).toHaveLength(1);
    expect(sends()[0]).toMatchObject({ kind: "warranty", id, item: true, title: "Fridge", detail: "Coolco", daysRemaining: 14 });
    // Every channel links to the Item's page.
    const sent = { ...sends()[0], appUrl: "https://hearth.test/" };
    expect(buildReminderWebhookBody(sent)).toMatchObject({ url: `https://hearth.test/items/${id}` });
    expect(buildNtfyReminder(sent).headers.Click).toBe(`https://hearth.test/items/${id}`);
    expect(buildReminderEmail(sent).text).toContain(`https://hearth.test/items/${id}`);
    expect(buildPushReminder(sent).url).toBe(`/items/${id}`);
    expect(await db.prisma.notificationLog.findMany()).toMatchObject([
      { ownerType: "ITEM", ownerId: id, field: "warrantyEndDate", thresholdDays: 14, status: "SENT", dueDate: new Date(`${END}T00:00:00.000Z`) },
    ]);

    // The next threshold, a week into the new year's run-up.
    await runExpirationCheck(new Date("2026-12-27T09:00:00Z"));
    expect(sends().map((s) => s.daysRemaining)).toEqual([14, 7]);
  });

  it("a Reminder already in the log for the Item is not sent again, and moving the end date re-arms it", async () => {
    const { id } = await createItemCommand(item(), actorId);
    // As handed across at the switch-over: the Product's row, now the Item's.
    await db.prisma.notificationLog.create({
      data: { ownerType: "ITEM", ownerId: id, field: "warrantyEndDate", channel: "WEBHOOK", thresholdDays: 14, status: "SENT", dueDate: new Date(`${END}T00:00:00.000Z`) },
    });
    await runExpirationCheck(new Date("2026-12-20T09:00:00Z"));
    expect(sends()).toEqual([]);

    await updateItemCommand(id, { warrantyEndDate: new Date("2027-01-02T00:00:00.000Z") }, actorId);
    await runExpirationCheck(new Date("2026-12-20T09:00:00Z"));
    expect(sends()).toMatchObject([{ id, daysRemaining: 13 }]);
  });

  it("the phone's Reminder schedule and Reminder health name the Item", async () => {
    const { id } = await createItemCommand(item(), actorId);
    // Only the clock is faked: both read the household's today themselves.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-20T09:00:00Z") });
    try {
      const schedule = await deviceReminderSchedule(actorId);
      expect(schedule.map((reminder) => reminder.url)).toEqual([`/items/${id}`, `/items/${id}`, `/items/${id}`]);
      expect(schedule.map((reminder) => reminder.key)).toEqual(
        [14, 7, 1].map((days) => `ITEM:${id}:warrantyEndDate:${END}:${days}`),
      );
      const health = await getHouseholdReminderHealth(actorId);
      expect(health.uncovered.every((row) => row.href === `/items/${id}`)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("Needs attention and the calendar link a Due Warranty to its Item's page", async () => {
    const { id } = await createItemCommand(item(), actorId);
    const rows = attentionRows(await warranties());
    expect(buildWarrantyAttentionItems(rows.products, CTX)).toMatchObject([
      { kind: "warranty", title: "Fridge", href: `/items/${id}`, snooze: { kind: "warranty", recordId: id } },
    ]);
    const events = await getCalendarFeedEvents(new Set(), CTX);
    expect(events.filter((event) => event.kind === "warranty")).toMatchObject([{ href: `/items/${id}`, date: END }]);
  });

  it("Snoozing a Warranty from Needs attention Snoozes the Item's Warranty, and READONLY can't", async () => {
    const { id } = await createItemCommand(item(), actorId);
    const form = (fields: Record<string, string>) => {
      const data = new FormData();
      for (const [key, value] of Object.entries({ kind: "warranty", id, ...fields })) data.set(key, value);
      return data;
    };
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-31T09:00:00Z") });
    try {
      expect(await snoozeRecord({}, form({ days: "7" }))).toMatchObject({ success: expect.stringContaining("Snoozed until") });
      expect(await db.prisma.warranty.findUniqueOrThrow({ where: { itemId: id } })).toMatchObject({
        snoozedUntil: new Date("2027-01-07T00:00:00.000Z"), snoozedFor: `warranty:${END}`, snoozedById: actorId,
      });
      expect(await unsnoozeRecord({}, form({}))).toEqual({ success: "Snooze ended." });
      expect((await db.prisma.warranty.findUniqueOrThrow({ where: { itemId: id } })).snoozedUntil).toBeNull();

      expect(await snoozeRecord({}, form({ id: "nope", days: "7" }))).toEqual({ error: "That record no longer exists." });
      session.user.role = "READONLY";
      await expect(snoozeRecord({}, form({ days: "7" }))).rejects.toThrow("read-only");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a Snoozed Warranty gets no Reminder", async () => {
    const { id } = await createItemCommand(item(), actorId);
    await snoozeItemWarrantyCommand(id, "2026-12-27", CTX.today, actorId);
    await runExpirationCheck(new Date("2026-12-20T09:00:00Z"));
    expect(sends()).toEqual([]);
  });

  it("a failed Reminder is recorded against the Item and shows as needing attention, linked to the Item", async () => {
    const { id } = await createItemCommand(item(), actorId);
    vi.mocked(sendExpiryWebhooks).mockRejectedValue(new Error("webhook down"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await runExpirationCheck(new Date("2026-12-20T09:00:00Z"));
    } finally {
      logged.mockRestore();
    }
    const records = await warranties();
    const byOwner = { CONTRACT: new Map(), PRODUCT: new Map(), VEHICLE: new Map(), TENANCY: new Map(), ITEM: new Map(records.map((r) => [r.id, r.record])) };
    const failing = await getCurrentReminderFailures(byOwner, CTX);
    expect(failing).toMatchObject([{ ownerType: "ITEM", ownerId: id, status: "FAILED" }]);

    const rows = records.flatMap((r) => (r.kind === "warranty" ? [r.row] : []));
    expect(buildReminderFailureItems(failing, [], rows, [])).toMatchObject([
      { kind: "warranty", title: "Fridge", href: `/items/${id}`, action: { href: `/items/${id}` }, badge: "Reminder failed" },
    ]);
  });
});
