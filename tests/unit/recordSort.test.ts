import { describe, expect, it } from "vitest";
import {
  badgeStatesEndDate,
  contractCostSortKey,
  nextSort,
  sortAnnouncement,
  sortRows,
  type SortKeys,
} from "@/lib/recordSort";

function row(id: string, keys: Partial<SortKeys>) {
  return { id, keys: { name: id, provider: null, ends: null, cost: null, ...keys } };
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("sortRows", () => {
  const rows = [
    row("b", { provider: "Zeta", ends: new Date("2027-03-01"), cost: 50 }),
    row("a", { provider: "alpha", ends: null, cost: 10 }),
    row("c", { provider: "", ends: new Date("2026-12-31"), cost: null }),
  ];

  it("keeps the server's order when nothing is sorted, and never mutates the input", () => {
    expect(ids(sortRows(rows, null))).toEqual(["b", "a", "c"]);
    sortRows(rows, { column: "name", direction: "descending" });
    expect(ids(rows)).toEqual(["b", "a", "c"]);
  });

  it("sorts names case-insensitively and numerically", () => {
    const named = [row("Item 10", {}), row("item 2", {}), row("Apple", {})];
    expect(ids(sortRows(named, { column: "name", direction: "ascending" }))).toEqual(["Apple", "item 2", "Item 10"]);
    expect(ids(sortRows(named, { column: "name", direction: "descending" }))).toEqual(["Item 10", "item 2", "Apple"]);
  });

  it("puts missing values last in both directions, blank providers included", () => {
    expect(ids(sortRows(rows, { column: "provider", direction: "ascending" }))).toEqual(["a", "b", "c"]);
    expect(ids(sortRows(rows, { column: "provider", direction: "descending" }))).toEqual(["b", "a", "c"]);
    expect(ids(sortRows(rows, { column: "ends", direction: "ascending" }))).toEqual(["c", "b", "a"]);
    expect(ids(sortRows(rows, { column: "ends", direction: "descending" }))).toEqual(["b", "c", "a"]);
    expect(ids(sortRows(rows, { column: "cost", direction: "descending" }))).toEqual(["b", "a", "c"]);
  });

  it("keeps ties in the order they came in", () => {
    const tied = [row("x", { cost: 5 }), row("y", { cost: 5 }), row("z", { cost: 1 })];
    expect(ids(sortRows(tied, { column: "cost", direction: "ascending" }))).toEqual(["z", "x", "y"]);
    expect(ids(sortRows(tied, { column: "cost", direction: "descending" }))).toEqual(["x", "y", "z"]);
  });

  it("sorts end dates across a year boundary by the date, not the text", () => {
    const dated = [row("jan", { ends: new Date("2027-01-02") }), row("dec", { ends: new Date("2026-12-30") })];
    expect(ids(sortRows(dated, { column: "ends", direction: "ascending" }))).toEqual(["dec", "jan"]);
  });
});

describe("nextSort", () => {
  it("starts a column ascending, flips it on a second click, and resets on a new column", () => {
    const first = nextSort(null, "ends");
    expect(first).toEqual({ column: "ends", direction: "ascending" });
    const second = nextSort(first, "ends");
    expect(second).toEqual({ column: "ends", direction: "descending" });
    expect(nextSort(second, "ends")).toEqual({ column: "ends", direction: "ascending" });
    expect(nextSort(second, "cost")).toEqual({ column: "cost", direction: "ascending" });
  });
});

describe("sortAnnouncement", () => {
  const labels = { name: "Contract", provider: "Provider", ends: "Ends", cost: "Cost" };
  it("names the column and direction, and says nothing before a sort", () => {
    expect(sortAnnouncement(null, labels)).toBe("");
    expect(sortAnnouncement({ column: "ends", direction: "descending" }, labels)).toBe("Sorted by Ends, descending");
  });
});

describe("contractCostSortKey", () => {
  it("compares recurring costs by their monthly amount", () => {
    expect(contractCostSortKey(600, "ANNUALLY")).toBe(50);
    expect(contractCostSortKey(100, "MONTHLY")).toBe(100);
    expect(contractCostSortKey(30, "QUARTERLY")).toBe(10);
    expect(contractCostSortKey(12, "WEEKLY")).toBe(52);
  });

  it("uses the amount for a one-off or unscheduled cost, and null for no cost", () => {
    expect(contractCostSortKey(5000, "ONE_OFF")).toBe(5000);
    expect(contractCostSortKey(75, null)).toBe(75);
    expect(contractCostSortKey(0, "MONTHLY")).toBe(0);
    expect(contractCostSortKey(null, "MONTHLY")).toBeNull();
  });
});

describe("badgeStatesEndDate", () => {
  const today = "2026-12-24";
  it("is true when the end date's own badge names the date", () => {
    expect(badgeStatesEndDate({ field: "endDate", labelParts: { key: "renews", date: "2027-01-14", today } }, "endDate")).toBe(true);
    expect(
      badgeStatesEndDate({ field: "warrantyEndDate", labelParts: { key: "lapsed", date: "2026-07-07", today } }, "warrantyEndDate"),
    ).toBe(true);
  });

  it("is false for a count of days, a chore, or another date", () => {
    expect(badgeStatesEndDate({ field: "endDate", labelParts: { key: "expiredAgo", days: 4 } }, "endDate")).toBe(false);
    expect(badgeStatesEndDate({ field: "endDate", labelParts: { key: "needsNewEndDate" } }, "endDate")).toBe(false);
    expect(
      badgeStatesEndDate({ field: "noticeDeadline", labelParts: { key: "cancelBy", date: "2027-01-01", today } }, "endDate"),
    ).toBe(false);
  });
});
