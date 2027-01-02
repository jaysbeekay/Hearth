// #651 — a Contract with two Due entries due at once (Cost review, #243,
// beside its notice deadline or end date) gets two Needs attention rows.
// Each needs its own id, since the queue keys rows by kind and id, while
// Mark as cancelled still acts on the Contract itself.
import { describe, expect, it, vi } from "vitest";
import type { DueContext, DueRecord } from "@/lib/duePolicy";

const TODAY = "2026-10-25";
const ctx = { today: TODAY, defaultReminderDays: "30" };

// Today's Due policy gives a Contract one entry at most, so the second one
// is borrowed: a notice deadline from a Contract that has one, beside this
// Contract's own end date.
vi.mock("@/lib/duePolicy", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/duePolicy")>();
  return {
    ...actual,
    dueEntries: vi.fn((record: Extract<DueRecord, { kind: "contract" }>, c: DueContext) => [
      ...actual.dueEntries({ ...record, endDate: new Date("2026-11-20T00:00:00.000Z"), noticePeriodDays: 14 }, c),
      ...actual.dueEntries(record, c),
    ]),
  };
});

const { buildContractAttentionItems } = await import("@/lib/needsAttention");
const { attentionSuggestions } = await import("@/lib/searchSuggestions");

const contract = {
  id: "c1",
  title: "Broadband",
  provider: "ISP",
  endDate: new Date("2026-10-22T00:00:00.000Z"),
  renewalType: "MANUAL_RENEWAL",
  noticePeriodDays: null,
  status: "ACTIVE",
  reminderDaysBefore: null,
  cost: null as number | null,
  billingFrequency: null,
  currency: "AUD",
  startDate: null as Date | null,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  lastCostReviewAt: null as Date | null,
  snoozedUntil: null as Date | null,
  snoozedFor: null as string | null,
  _count: { documents: 1 },
};

describe("Needs attention rows for a Contract with two Due entries (#651)", () => {
  const items = buildContractAttentionItems([contract], ctx);

  it("gives each row its own id", () => {
    expect(items.map((i) => i.entry?.field)).toEqual(["noticeDeadline", "endDate"]);
    expect(new Set(items.map((i) => `${i.kind}-${i.id}`)).size).toBe(2);
  });

  it("marks the Contract itself cancelled from its overdue row", () => {
    expect(items.map((i) => i.cancelContractId)).toEqual([undefined, "c1"]);
  });

  it("keeps the rows apart in Search suggestions too", () => {
    const ids = attentionSuggestions({ due: items, housekeeping: [] }, {}).map((s) => s.id);
    expect(new Set(ids).size).toBe(2);
  });
});
