import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  addMonths,
  costReviewDay,
  dueEntries,
  householdDay,
  isDue,
  noticeDeadline,
  renderDueLabel,
  resolveTimeZone,
  serverTimeZone,
  type DueContext,
  type DueEntry,
  type DueRecord,
} from "@/lib/duePolicy";

// The shared cases (ADR 0002): the standalone shell runs this same file
// against its own port (#386), so every Due rule is pinned there rather
// than in one-off assertions here.
interface DueCase {
  name: string;
  now?: string;
  timezone?: string;
  defaultReminderDays?: string;
  record: DueRecord;
  /** The entries without `labelParts`: the shared cases pin the plain label (#422). */
  expected: Omit<DueEntry, "labelParts">[];
}

// An entry as the shared cases pin it: everything but `labelParts`.
const plain = ({ field, date, daysLeft, state, label }: DueEntry): DueCase["expected"][number] => ({
  field,
  date,
  daysLeft,
  state,
  label,
});

const fixture = JSON.parse(
  readFileSync(path.resolve(__dirname, "../fixtures/due-policy-cases.json"), "utf8"),
) as { defaults: Required<Pick<DueCase, "now" | "timezone" | "defaultReminderDays">>; cases: DueCase[] };

describe("Due policy shared cases", () => {
  it.each(fixture.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const { now, timezone, defaultReminderDays } = { ...fixture.defaults, ...c };
    const today = householdDay(new Date(now), timezone);
    const entries = dueEntries(c.record, { today, defaultReminderDays });
    expect(entries.map(plain)).toEqual(c.expected);
    // The plain label is the default rendering of the label's parts (#422).
    for (const entry of entries) expect(renderDueLabel(entry.labelParts)).toBe(entry.label);
  });

  it("covers every record kind and state", () => {
    const kinds = new Set(fixture.cases.map((c) => c.record.kind));
    const states = new Set(fixture.cases.flatMap((c) => c.expected.map((e) => e.state)));
    expect([...kinds].sort()).toEqual(["contract", "tenancy", "vehicle", "warranty"]);
    expect([...states].sort()).toEqual(["due-soon", "ended", "lapsed", "later", "needs-new-end-date", "overdue"]);
  });
});

// Cost review (ADR 0005, #243): the same shape, plus the household's setting.
const costReviewFixture = JSON.parse(
  readFileSync(path.resolve(__dirname, "../fixtures/cost-review-cases.json"), "utf8"),
) as {
  defaults: Required<Pick<DueCase, "now" | "timezone" | "defaultReminderDays">> & { costReview: DueContext["costReview"] };
  cases: (DueCase & { costReview?: DueContext["costReview"] })[];
};

describe("Cost review shared cases", () => {
  it.each(costReviewFixture.cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const { now, timezone, defaultReminderDays, costReview } = { ...costReviewFixture.defaults, ...c };
    const today = householdDay(new Date(now), timezone);
    const entries = dueEntries(c.record, { today, defaultReminderDays, costReview });
    expect(entries.map(plain)).toEqual(c.expected);
    for (const entry of entries) expect(renderDueLabel(entry.labelParts)).toBe(entry.label);
  });

  it("is off unless the context carries the household's setting", () => {
    const record = costReviewFixture.cases[0].record;
    expect(dueEntries(record, { today: "2026-10-24", defaultReminderDays: "30,14,7,1" })).toEqual([]);
  });

  it("ignores a setting that can't be used", () => {
    const record = costReviewFixture.cases[0].record as Extract<DueRecord, { kind: "contract" }>;
    expect(costReviewDay(record, { costReview: { intervalMonths: 1.5, since: "2026-01-01" } })).toBeNull();
    // No usable switch-on day: it still counts from the Contract's own start.
    expect(costReviewDay(record, { costReview: { intervalMonths: 6, since: "not a date" } })).toBe("2025-09-10");
    expect(costReviewDay({ ...record, startDate: null, createdAt: null }, { costReview: { intervalMonths: 6, since: null } })).toBeNull();
  });

  it("addMonths keeps the day of the month, or takes the month's last day", () => {
    expect(addMonths("2026-01-15", 6)).toBe("2026-07-15");
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
    expect(addMonths("2027-08-31", 6)).toBe("2028-02-29");
    expect(addMonths("2026-11-30", 3)).toBe("2027-02-28");
    expect(addMonths("2026-12-31", 12)).toBe("2027-12-31");
  });
});

describe("household day helpers", () => {
  it("resolveTimeZone takes the first valid zone, else UTC", () => {
    expect(resolveTimeZone("", "Australia/Perth")).toBe("Australia/Perth");
    expect(resolveTimeZone("Not/AZone", undefined)).toBe("UTC");
    expect(resolveTimeZone("Europe/Paris", "Australia/Perth")).toBe("Europe/Paris");
  });

  it("serverTimeZone takes TZ (a POSIX leading colon dropped), else the zone Node runs in", () => {
    const processZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    expect(serverTimeZone("Australia/Sydney")).toBe("Australia/Sydney");
    expect(serverTimeZone(":Australia/Sydney")).toBe("Australia/Sydney");
    expect(serverTimeZone(undefined)).toBe(processZone);
    expect(serverTimeZone("")).toBe(processZone);
    expect(serverTimeZone("Not/AZone")).toBe(processZone);
  });

  it("householdDay throws a clear error for an invalid now", () => {
    expect(() => householdDay(new Date("not a date"), "UTC")).toThrow(/householdDay needs a valid Date/);
  });

  it("dueEntries takes Date objects as their UTC date", () => {
    const ctx = { today: "2026-10-24", defaultReminderDays: "30,14,7,1" };
    expect(dueEntries({ kind: "tenancy", leaseEnd: new Date("2026-11-03T00:00:00Z") }, ctx)).toEqual([
      {
        field: "leaseEnd",
        date: "2026-11-03",
        daysLeft: 10,
        state: "due-soon",
        label: "Lease ends 3 Nov",
        labelParts: { key: "leaseEnds", date: "2026-11-03", today: "2026-10-24" },
      },
    ]);
    expect(dueEntries({ kind: "tenancy", leaseEnd: new Date("invalid") }, ctx)).toEqual([]);
  });

  it("householdDay follows the zone across midnight, including daylight saving", () => {
    // 13:30 UTC is 00:30 the next day in Sydney under daylight saving (UTC+11)...
    expect(householdDay(new Date("2026-10-24T13:30:00Z"), "Australia/Sydney")).toBe("2026-10-25");
    // ...but only 23:30 in winter (UTC+10).
    expect(householdDay(new Date("2026-06-24T13:30:00Z"), "Australia/Sydney")).toBe("2026-06-24");
  });

  it("isDue is only due soon or overdue", () => {
    const entry = (state: DueEntry["state"]): DueEntry => ({
      field: "endDate",
      date: "2026-10-24",
      daysLeft: 0,
      state,
      label: "",
      labelParts: { key: "needsNewEndDate" },
    });
    expect(isDue(entry("due-soon"))).toBe(true);
    expect(isDue(entry("overdue"))).toBe(true);
    for (const state of ["later", "ended", "lapsed", "needs-new-end-date"] as const) {
      expect(isDue(entry(state))).toBe(false);
    }
  });

  it("an auto-renewing Contract's end date is never Due", () => {
    const record = (endDate: string): DueRecord => ({
      kind: "contract",
      endDate,
      noticePeriodDays: null,
      renewalType: "AUTO_RENEW",
      status: "ACTIVE",
    });
    const ctx = { today: "2026-10-24", defaultReminderDays: "30,14,7,1" };
    for (const endDate of ["2026-10-24", "2026-10-29", "2026-10-04"]) {
      expect(dueEntries(record(endDate), ctx).some(isDue)).toBe(false);
    }
  });
});

describe("noticeDeadline", () => {
  const contract = { endDate: "2027-01-10", noticePeriodDays: 30, renewalType: "AUTO_RENEW" };

  it("is the end date minus the notice period, across a year boundary and whether or not it has passed", () => {
    expect(noticeDeadline(contract)).toBe("2026-12-11");
    expect(noticeDeadline({ ...contract, endDate: new Date("2020-03-01T00:00:00Z"), noticePeriodDays: 1 })).toBe("2020-02-29");
  });

  it("is null with no end date or notice period, and for a fixed-term Contract", () => {
    expect(noticeDeadline({ ...contract, endDate: null })).toBeNull();
    expect(noticeDeadline({ ...contract, noticePeriodDays: null })).toBeNull();
    expect(noticeDeadline({ ...contract, noticePeriodDays: 0 })).toBeNull();
    expect(noticeDeadline({ ...contract, renewalType: "FIXED_TERM" })).toBeNull();
  });
});
