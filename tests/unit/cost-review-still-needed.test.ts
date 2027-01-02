import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { markContractStillNeeded, undoContractStillNeeded } from "@/lib/actions/contracts";
import { auth } from "@/lib/auth";
import { markContractStillNeededCommand, undoContractStillNeededCommand } from "@/lib/commands/contracts";
import { RecordNotFoundError } from "@/lib/commands/shared";
import { snoozeRecordCommand } from "@/lib/commands/snooze";
import type { DueContext } from "@/lib/duePolicy";
import { loadDueRecord, loadDueRecords } from "@/lib/loadDueRecords";
import { yearlyCostText } from "@/lib/money";
import { attentionRows, buildDueEntryItems } from "@/lib/needsAttention";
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

  it("refuses a Contract that doesn't exist or is in Trash, and writes nothing", async () => {
    const trashed = await gym({ deletedAt: new Date() });
    await expect(markContractStillNeededCommand("nope", TODAY, actorId)).rejects.toBeInstanceOf(RecordNotFoundError);
    await expect(markContractStillNeededCommand(trashed.id, TODAY, actorId)).rejects.toBeInstanceOf(RecordNotFoundError);
    expect(await db.prisma.contract.count({ where: { lastCostReviewAt: { not: null } } })).toBe(0);
  });

  it("refuses a Contract that can't have a Cost review, so it can't end that Contract's Snooze", async () => {
    const refused = [
      await gym({ status: "CANCELLED" }),
      await gym({ renewalType: "MANUAL_RENEWAL", endDate: day("2026-11-20") }),
      await gym({ cost: null }),
      await gym({ endDate: day("2027-01-23"), noticePeriodDays: 30 }),
    ];
    await snoozeRecordCommand("contract", refused[1].id, "2026-11-05", TODAY, actorId);
    for (const contract of refused) {
      await expect(markContractStillNeededCommand(contract.id, TODAY, actorId)).rejects.toThrow("This contract has no cost review.");
    }
    expect(await db.prisma.contract.count({ where: { lastCostReviewAt: { not: null } } })).toBe(0);
    const snoozed = await db.prisma.contract.findUniqueOrThrow({ where: { id: refused[1].id } });
    expect(activeSnoozeUntil({ kind: "contract", ...snoozed }, TODAY)).toBe("2026-11-05");
  });

  it("keeps a concurrent edit's updatedAt: it reads again and lands on the edited row", async () => {
    const contract = await gym();
    const edited = new Date("2026-10-27T05:00:00.000Z");
    const find = vi.spyOn(db.prisma.contract, "findUnique");
    // The first read is followed by someone's edit, before the write.
    find.mockImplementationOnce(((args: never) => {
      const read = db.prisma.contract.findUnique(args);
      return (read as unknown as Promise<unknown>).then(async (row) => {
        await db.prisma.contract.update({ where: { id: contract.id }, data: { title: "Gym (edited)", updatedAt: edited } });
        return row;
      });
    }) as never);
    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    find.mockRestore();
    const after = await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } });
    expect(after).toMatchObject({ title: "Gym (edited)", updatedAt: edited, lastCostReviewAt: day(TODAY) });
  });

  it("gives up after three misses, with nothing written", async () => {
    const contract = await gym();
    const stale = { ...contract, updatedAt: new Date("2020-01-01T00:00:00.000Z") };
    const find = vi.spyOn(db.prisma.contract, "findUnique").mockResolvedValue(stale as never);
    await expect(markContractStillNeededCommand(contract.id, TODAY, actorId)).rejects.toThrow("just changed by someone else");
    expect(find).toHaveBeenCalledTimes(3);
    find.mockRestore();
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } })).lastCostReviewAt).toBeNull();
  });
});

const find = (id: string) => db.prisma.contract.findUniqueOrThrow({ where: { id } });

describe("undoContractStillNeededCommand", () => {
  it("puts back a Contract never reviewed, so its Cost review is due again, without counting as an edit", async () => {
    const contract = await gym();
    const entry = async () => (await loadDueRecords({ context: ctx })).records.find((r) => r.id === contract.id)?.entries[0];
    const due = await entry();
    expect(await markContractStillNeededCommand(contract.id, TODAY, actorId)).toBe(true);
    expect((await entry())?.date).not.toBe(due?.date);
    await undoContractStillNeededCommand(contract.id, TODAY, actorId);
    expect(await find(contract.id)).toMatchObject({
      lastCostReviewAt: null,
      lastCostReviewById: null,
      costReviewBeforeAt: null,
      costReviewBeforeById: null,
      updatedAt: contract.updatedAt,
    });
    expect(await entry()).toEqual(due);
    expect(due?.field).toBe("costReview");
  });

  it("puts back the earlier review and its reviewer, as kept on the Contract", async () => {
    const earlier = await createTestUser();
    const contract = await gym({ lastCostReviewAt: day("2026-03-01"), lastCostReviewById: earlier.id });
    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    expect(await find(contract.id)).toMatchObject({
      lastCostReviewAt: day(TODAY),
      costReviewBeforeAt: day("2026-03-01"),
      costReviewBeforeById: earlier.id,
    });
    await undoContractStillNeededCommand(contract.id, TODAY, actorId);
    expect(await find(contract.id)).toMatchObject({
      lastCostReviewAt: day("2026-03-01"),
      lastCostReviewById: earlier.id,
      costReviewBeforeAt: null,
      costReviewBeforeById: null,
    });
  });

  it("leaves out an earlier reviewer who has since been removed", async () => {
    const earlier = await createTestUser();
    const contract = await gym({ lastCostReviewAt: day("2026-03-01"), lastCostReviewById: earlier.id });
    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    await db.prisma.user.delete({ where: { id: earlier.id } });
    await undoContractStillNeededCommand(contract.id, TODAY, actorId);
    expect(await find(contract.id)).toMatchObject({ lastCostReviewAt: day("2026-03-01"), lastCostReviewById: null });
  });

  it("refuses anyone but the member who answered, a later day, and a review not made or already undone", async () => {
    const other = await createTestUser();
    const contract = await gym();
    const gone = "That review can't be undone any more.";
    // Nothing to undo yet.
    await expect(undoContractStillNeededCommand(contract.id, TODAY, actorId)).rejects.toThrow(gone);
    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    await expect(undoContractStillNeededCommand(contract.id, TODAY, other.id)).rejects.toThrow(gone);
    await expect(undoContractStillNeededCommand(contract.id, "2026-10-28", actorId)).rejects.toThrow(gone);
    await expect(undoContractStillNeededCommand("missing", TODAY, actorId)).rejects.toBeInstanceOf(RecordNotFoundError);
    expect(await find(contract.id)).toMatchObject({ lastCostReviewAt: day(TODAY), lastCostReviewById: actorId });
    await undoContractStillNeededCommand(contract.id, TODAY, actorId);
    await expect(undoContractStillNeededCommand(contract.id, TODAY, actorId)).rejects.toThrow(gone);
  });
});

describe("Still needed and its Undo beside other writes", () => {
  // Runs `write` between a command's first read of the Contract and its write.
  function between(write: () => Promise<unknown>) {
    const spy = vi.spyOn(db.prisma.contract, "findUnique");
    spy.mockImplementationOnce(((args: never) => {
      const read = db.prisma.contract.findUnique(args);
      return (read as unknown as Promise<unknown>).then(async (row) => {
        await write();
        return row;
      });
    }) as never);
    return spy;
  }

  it("an Undo doesn't overwrite another member's answer that landed in between", async () => {
    const other = await createTestUser();
    const contract = await gym();
    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    const spy = between(() => markContractStillNeededCommand(contract.id, TODAY, other.id));
    await expect(undoContractStillNeededCommand(contract.id, TODAY, actorId)).rejects.toThrow(
      "That review can't be undone any more.",
    );
    spy.mockRestore();
    expect(await find(contract.id)).toMatchObject({ lastCostReviewAt: day(TODAY), lastCostReviewById: other.id });
  });

  it("a second answer in between is seen: the later one's Undo puts back the first, not nothing", async () => {
    const other = await createTestUser();
    const contract = await gym();
    const spy = between(() => markContractStillNeededCommand(contract.id, TODAY, other.id));
    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    spy.mockRestore();
    await undoContractStillNeededCommand(contract.id, TODAY, actorId);
    expect(await find(contract.id)).toMatchObject({ lastCostReviewAt: day(TODAY), lastCostReviewById: other.id });
  });

  // #1095: two members answer the same Contract the same day, and both undo.
  it("an answer an Undo brought back can't be undone itself, so the review before it isn't erased", async () => {
    const other = await createTestUser();
    const earlier = await createTestUser();
    const contract = await gym({ lastCostReviewAt: day("2026-03-01"), lastCostReviewById: earlier.id });
    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    await markContractStillNeededCommand(contract.id, TODAY, other.id);
    await undoContractStillNeededCommand(contract.id, TODAY, other.id);
    expect(await find(contract.id)).toMatchObject({ lastCostReviewAt: day(TODAY), lastCostReviewById: actorId });

    await expect(undoContractStillNeededCommand(contract.id, TODAY, actorId)).rejects.toThrow(
      "That review can't be undone any more.",
    );
    expect(await find(contract.id)).toMatchObject({ lastCostReviewAt: day(TODAY), lastCostReviewById: actorId });
    // Answering again doesn't make it undoable, and a later member's answer and Undo still work.
    expect(await markContractStillNeededCommand(contract.id, TODAY, actorId)).toBe(false);
    await expect(undoContractStillNeededCommand(contract.id, TODAY, actorId)).rejects.toThrow("can't be undone");
    await markContractStillNeededCommand(contract.id, TODAY, other.id);
    await undoContractStillNeededCommand(contract.id, TODAY, other.id);
    expect(await find(contract.id)).toMatchObject({ lastCostReviewAt: day(TODAY), lastCostReviewById: actorId });
  });

  it("answering again the same day offers no Undo, and keeps the review from before the first answer", async () => {
    const contract = await gym({ lastCostReviewAt: day("2026-03-01") });
    expect(await markContractStillNeededCommand(contract.id, TODAY, actorId)).toBe(true);
    expect(await markContractStillNeededCommand(contract.id, TODAY, actorId)).toBe(false);
    expect((await find(contract.id)).costReviewBeforeAt).toEqual(day("2026-03-01"));
  });

  it("an Undo brings back the Snooze that Still needed ended", async () => {
    const contract = await gym();
    await snoozeRecordCommand("contract", contract.id, "2026-11-20", TODAY, actorId);
    await markContractStillNeededCommand(contract.id, TODAY, actorId);
    await undoContractStillNeededCommand(contract.id, TODAY, actorId);
    expect(activeSnoozeUntil({ kind: "contract", ...(await find(contract.id)) }, TODAY)).toBe("2026-11-20");
  });
});

describe("markContractStillNeeded (the action)", () => {
  const signIn = (role: "ADMIN" | "MEMBER" | "READONLY") =>
    vi.mocked(auth).mockResolvedValue({ user: { id: actorId, role }, expires: "" } as never);
  const reviewed = async (id: string) => (await db.prisma.contract.findUniqueOrThrow({ where: { id } })).lastCostReviewAt;

  it("lets a member answer, on the household's day: already the new year in Sydney", async () => {
    await db.prisma.appSetting.update({ where: { key: "household.timezone" }, data: { value: "Australia/Sydney" } });
    const contract = await gym();
    signIn("MEMBER");
    vi.useFakeTimers({ now: new Date("2026-12-31T13:30:00.000Z"), toFake: ["Date"] });
    try {
      expect(await markContractStillNeeded(contract.id)).toEqual({
        success: "Marked as still needed.",
        canUndo: true,
      });
    } finally {
      vi.useRealTimers();
    }
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } })).lastCostReviewById).toBe(actorId);
    expect(await reviewed(contract.id)).toEqual(day("2027-01-01"));
  });

  it("refuses a read-only member and a signed-out caller", async () => {
    const contract = await gym();
    signIn("READONLY");
    await expect(markContractStillNeeded(contract.id)).rejects.toThrow("read-only");
    vi.mocked(auth).mockResolvedValue(null as never);
    await expect(markContractStillNeeded(contract.id)).rejects.toThrow("Not signed in");
    expect(await reviewed(contract.id)).toBeNull();
  });

  it("can be undone by the member who answered, the same day", async () => {
    const contract = await gym();
    signIn("MEMBER");
    await markContractStillNeeded(contract.id);
    expect(await undoContractStillNeeded(contract.id)).toEqual({ success: "Cost review is due again." });
    expect(await reviewed(contract.id)).toBeNull();
    // Already undone: nothing left to take back.
    expect(await undoContractStillNeeded(contract.id)).toEqual({ error: "That review can't be undone any more." });
  });

  it("takes nothing from the caller but the Contract: an Undo can't set a review of its choosing", async () => {
    const contract = await gym({ lastCostReviewAt: day("2026-03-01") });
    signIn("MEMBER");
    await markContractStillNeeded(contract.id);
    // Extra arguments, as a tampered call would send, are never read.
    const tampered = undoContractStillNeeded as unknown as (id: string, before: unknown) => Promise<unknown>;
    await tampered(contract.id, { at: "2020-01-01", byId: "someone-else" });
    expect(await reviewed(contract.id)).toEqual(day("2026-03-01"));
  });

  it("refuses an Undo from a read-only member, a signed-out caller, or with no Contract id", async () => {
    const contract = await gym();
    signIn("MEMBER");
    await markContractStillNeeded(contract.id);
    expect(await undoContractStillNeeded("")).toEqual({ error: "Contract not found." });
    expect(await undoContractStillNeeded(123 as unknown as string)).toEqual({ error: "Contract not found." });
    signIn("READONLY");
    await expect(undoContractStillNeeded(contract.id)).rejects.toThrow("read-only");
    vi.mocked(auth).mockResolvedValue(null as never);
    await expect(undoContractStillNeeded(contract.id)).rejects.toThrow("Not signed in");
    expect(await reviewed(contract.id)).not.toBeNull();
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
