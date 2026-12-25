import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { markContractStillNeeded } from "@/lib/actions/contracts";
import { auth } from "@/lib/auth";
import { markContractStillNeededCommand } from "@/lib/commands/contracts";
import { RecordNotFoundError, RecordValidationError } from "@/lib/commands/shared";
import { snoozeRecordCommand } from "@/lib/commands/snooze";
import type { DueContext } from "@/lib/duePolicy";
import { loadDueRecord, loadDueRecords } from "@/lib/loadDueRecords";
import { attentionRows, buildDueEntryItems, yearlyCostText } from "@/lib/needsAttention";
import { plannedReminderRecords } from "@/lib/notifications/reminderRecords";
import { isCurrentLogRow } from "@/lib/notifications/reminderSchedule";
import { activeSnoozeUntil, snoozeKey } from "@/lib/snooze";

// #243 — "Still needed", the answer to a Cost review (ADR 0005), against a
// real database: what it writes, what it moves, and who may.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(), authIncludingPasswordChangeDue: vi.fn(), signIn: vi.fn(), signOut: vi.fn() }));

const db = setupTestDb();
let actorId: string;

// The gym's first Cost review is 2026-11-10, 14 days ahead.
const TODAY = "2026-10-27";
const ctx: DueContext = { today: TODAY, defaultReminderDays: "30,14,7,1", costReview: { intervalMonths: 6, since: "2026-01-01" } };
const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

beforeEach(async () => {
  vi.mocked(auth).mockReset();
  actorId = (await createTestUser()).id;
  await db.prisma.appSetting.create({ data: { key: "household.timezone", value: "UTC", updatedAt: new Date() } });
});

function gym(data: Record<string, unknown> = {}) {
  return db.prisma.contract.create({
    data: {
      title: "Gym",
      category: "SUBSCRIPTION",
      provider: "FitCo",
      createdById: actorId,
      renewalType: "AUTO_RENEW",
      cost: 20,
      billingFrequency: "MONTHLY",
      startDate: day("2026-05-10"),
      ...data,
    } as Parameters<typeof db.prisma.contract.create>[0]["data"],
  });
}

const reviewOf = async (id: string) =>
  (await loadDueRecord({ kind: "contract", id }, { context: ctx })).record?.entries.find((e) => e.field === "costReview");

describe("markContractStillNeededCommand", () => {
  it("records the household day and who answered, without counting as an edit", async () => {
    const contract = await gym();
    const reviewer = await createTestUser({ email: "reviewer@example.test" });
    await markContractStillNeededCommand(contract.id, TODAY, reviewer.id);
    const after = await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } });
    expect(after.lastCostReviewAt).toEqual(day(TODAY));
    expect(after.lastCostReviewById).toBe(reviewer.id);
    expect(after.updatedAt).toEqual(contract.updatedAt);
    expect(after.updatedById).toBeNull();
  });

  it("moves the Cost review one interval on, which re-arms its Reminders", async () => {
    const contract = await gym();
    const before = (await reviewOf(contract.id))!;
    expect(before).toMatchObject({ date: "2026-11-10", state: "due-soon" });

    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    const after = (await reviewOf(contract.id))!;
    expect(after).toMatchObject({ date: "2027-04-27", state: "later", label: "Cost review 27 Apr 2027" });

    // The sent log is keyed by the entry's date (ADR 0003): what went out for
    // the old review is history, and the new one has every threshold ahead.
    const planned = (await plannedReminderRecords(ctx)).find((r) => r.ownerId === contract.id)!;
    const entries = planned.plan.entries.map((p) => p.entry);
    expect(isCurrentLogRow({ field: "costReview", dueDate: before.date }, entries)).toBe(false);
    expect(planned.plan.entries[0].schedule.EMAIL).toEqual({ sendNow: null, nextReminderOn: "2027-03-28" });
  });

  it("takes its row out of Needs attention", async () => {
    const contract = await gym();
    const rows = async () =>
      buildDueEntryItems(attentionRows((await loadDueRecords({ context: ctx })).records), ctx).map((i) => i.id);
    expect(await rows()).toEqual([`${contract.id}-costReview`]);
    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    expect(await rows()).toEqual([]);
  });

  it("ends a Snooze, and leaves one set before any review as it was", async () => {
    const contract = await gym();
    await snoozeRecordCommand("contract", contract.id, "2026-11-20", TODAY, actorId);
    const snoozed = await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } });
    // No review yet: the key is the one Snooze has always written.
    expect(snoozed.snoozedFor).toBe("contract::");
    expect(activeSnoozeUntil({ kind: "contract", ...snoozed }, TODAY)).toBe("2026-11-20");

    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    const answered = await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } });
    expect(snoozeKey({ kind: "contract", ...answered })).toBe(`contract:::${TODAY}`);
    expect(activeSnoozeUntil({ kind: "contract", ...answered }, TODAY)).toBeNull();
  });

  it("refuses a Contract that doesn't exist, is in Trash or is Cancelled, and writes nothing", async () => {
    const trashed = await gym({ deletedAt: new Date() });
    const cancelled = await gym({ status: "CANCELLED" });
    await expect(markContractStillNeededCommand("nope", TODAY, actorId)).rejects.toBeInstanceOf(RecordNotFoundError);
    await expect(markContractStillNeededCommand(trashed.id, TODAY, actorId)).rejects.toBeInstanceOf(RecordNotFoundError);
    await expect(markContractStillNeededCommand(cancelled.id, TODAY, actorId)).rejects.toBeInstanceOf(RecordValidationError);
    expect(await db.prisma.contract.count({ where: { lastCostReviewAt: { not: null } } })).toBe(0);
  });
});

describe("markContractStillNeeded (the action)", () => {
  const signIn = (role: "ADMIN" | "MEMBER" | "READONLY") =>
    vi.mocked(auth).mockResolvedValue({ user: { id: actorId, role }, expires: "" } as never);
  const reviewed = async (id: string) => (await db.prisma.contract.findUniqueOrThrow({ where: { id } })).lastCostReviewAt;

  it("lets a member answer, on the household's day", async () => {
    const contract = await gym();
    signIn("MEMBER");
    expect(await markContractStillNeeded(contract.id)).toEqual({ success: "Marked as still needed." });
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } })).lastCostReviewById).toBe(actorId);
    expect(await reviewed(contract.id)).not.toBeNull();
  });

  it("refuses a read-only member and a signed-out caller", async () => {
    const contract = await gym();
    signIn("READONLY");
    await expect(markContractStillNeeded(contract.id)).rejects.toThrow("read-only");
    vi.mocked(auth).mockResolvedValue(null as never);
    await expect(markContractStillNeeded(contract.id)).rejects.toThrow("Not signed in");
    expect(await reviewed(contract.id)).toBeNull();
  });

  it("reports an id that isn't one, or names no Contract", async () => {
    signIn("MEMBER");
    expect(await markContractStillNeeded("")).toEqual({ error: "Contract not found." });
    expect(await markContractStillNeeded(123 as unknown as string)).toEqual({ error: "Contract not found." });
    expect(await markContractStillNeeded("missing")).toEqual({ error: "Contract not found." });
  });
});

describe("a Cost review's Needs attention row", () => {
  it("shows the cost per year and offers Still needed, Mark cancelled and Snooze, with nothing to renew", async () => {
    const contract = await gym();
    const [row] = buildDueEntryItems(attentionRows((await loadDueRecords({ context: ctx })).records), ctx);
    expect(row).toMatchObject({
      id: `${contract.id}-costReview`,
      group: "due",
      title: "Gym",
      subtitle: "FitCo · $240.00 a year",
      href: `/contracts/${contract.id}`,
      stillNeededContractId: contract.id,
      cancelContractId: contract.id,
      snooze: { kind: "contract", recordId: contract.id },
    });
    expect(row.action).toBeUndefined();
  });

  it("works the yearly cost out from the billing frequency, else shows the cost as entered", () => {
    const cost = (billingFrequency: string | null, amount: number | null = 20) =>
      yearlyCostText({ cost: amount, billingFrequency: billingFrequency as never, currency: "AUD" });
    expect(cost("WEEKLY")).toBe("$1,040.00 a year");
    expect(cost("MONTHLY")).toBe("$240.00 a year");
    expect(cost("QUARTERLY")).toBe("$80.00 a year");
    expect(cost("ANNUALLY")).toBe("$20.00 a year");
    expect(cost(null)).toBe("$20.00");
    expect(cost("ONE_OFF")).toBe("$20.00");
    expect(cost("MONTHLY", null)).toBe("");
  });
});
