import { describe, expect, it } from "vitest";
import { formatRecentParam, parseRecentParam, pushRecent, RECENT_LIMIT } from "@/lib/recentRecords";
import { attentionSuggestions, orderRecent } from "@/lib/searchSuggestions";
import type { AttentionItem } from "@/lib/needsAttention";
import type { SearchResult } from "@/app/api/search/route";

// #366 — what Search shows before anything is typed.
describe("recent records", () => {
  it("puts the latest first, without a duplicate, and keeps five", () => {
    let list = parseRecentParam("");
    for (const id of ["a", "b", "c", "d", "e", "f"]) list = pushRecent(list, { kind: "contract", id });
    expect(list.map((r) => r.id)).toEqual(["f", "e", "d", "c", "b"]);
    list = pushRecent(list, { kind: "contract", id: "c" });
    expect(list.map((r) => r.id)).toEqual(["c", "f", "e", "d", "b"]);
    expect(list).toHaveLength(RECENT_LIMIT);
  });

  it("keeps the same id under a different kind apart", () => {
    const list = pushRecent([{ kind: "contract", id: "x" }], { kind: "warranty", id: "x" });
    expect(list).toHaveLength(2);
  });

  it("round-trips the recent= parameter and ignores anything malformed", () => {
    const list = [
      { kind: "contract" as const, id: "c1" },
      { kind: "vehicle" as const, id: "v1" },
    ];
    expect(parseRecentParam(formatRecentParam(list))).toEqual(list);
    expect(parseRecentParam("user:u1,contract:../etc,contract,trip:t1,trip:t1")).toEqual([{ kind: "trip", id: "t1" }]);
    expect(parseRecentParam("contract:1,contract:2,contract:3,contract:4,contract:5,contract:6")).toHaveLength(RECENT_LIMIT);
  });
});

describe("search suggestions", () => {
  it("orders found records as viewed and drops ones not found", () => {
    const found: SearchResult[] = [
      { id: "w1", title: "Fridge", href: "/products/w1", group: "warranty" },
      { id: "c1", title: "Car insurance", href: "/contracts/c1", group: "contract" },
    ];
    const ordered = orderRecent(
      [
        { kind: "contract", id: "c1" },
        { kind: "contract", id: "gone" },
        { kind: "warranty", id: "w1" },
      ],
      found,
    );
    expect(ordered.map((r) => r.title)).toEqual(["Car insurance", "Fridge"]);
  });

  it("lists a page once when it was remembered under two kinds or two ids", () => {
    const found: SearchResult[] = [
      { id: "i1", title: "Fridge", href: "/items/i1", group: "warranty" },
      { id: "i1", title: "Fridge", href: "/items/i1", group: "inventory" },
      { id: "p1", title: "Fridge", href: "/items/i1", group: "warranty" },
      { id: "i2", title: "Sofa", href: "/items/i2", group: "inventory" },
    ];
    const ordered = orderRecent(
      [
        { kind: "inventory", id: "i1" },
        { kind: "inventory", id: "i2" },
        { kind: "warranty", id: "i1" },
        { kind: "warranty", id: "p1" },
      ],
      found,
    );
    expect(ordered.map((r) => [r.group, r.href])).toEqual([
      ["inventory", "/items/i1"],
      ["inventory", "/items/i2"],
    ]);
  });

  it("takes the first three Due rows and says when each is due", () => {
    const entry = {
      field: "endDate",
      date: "2026-10-30",
      daysLeft: -3,
      state: "overdue",
      label: "Expired 3 days ago",
      labelParts: { key: "expiredAgo", days: 3 },
    } as unknown as AttentionItem["entry"];
    const items: AttentionItem[] = ["a", "b", "c", "d"].map((id) => ({
      id,
      kind: "contract",
      group: "due",
      title: `Contract ${id}`,
      subtitle: id === "a" ? "Acme" : undefined,
      entry,
      href: `/contracts/${id}`,
    }));
    const suggestions = attentionSuggestions({ due: items, housekeeping: [] }, { dateFormat: "DD/MM/YYYY" });
    expect(suggestions.map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(suggestions[0].subtitle).toMatch(/^Expired 3 days ago · Acme$/);
    expect(suggestions[1].subtitle).toBe("Expired 3 days ago");
  });

  // #520 review — the top three of the queue, so housekeeping fills in when
  // fewer than three things are due.
  it("fills up with housekeeping after the Due rows", () => {
    const row = (id: string, group: "due" | "housekeeping"): AttentionItem => ({
      id,
      kind: "contract",
      group,
      title: `Contract ${id}`,
      subtitle: group === "housekeeping" ? "Some auto-filled details haven't been confirmed yet." : undefined,
      href: `/contracts/${id}`,
    });
    const suggestions = attentionSuggestions(
      { due: [row("due-1", "due")], housekeeping: [row("tidy-1", "housekeeping"), row("tidy-2", "housekeeping"), row("tidy-3", "housekeeping")] },
      { dateFormat: "DD/MM/YYYY" },
    );
    expect(suggestions.map((s) => s.id)).toEqual(["due-1", "tidy-1", "tidy-2"]);
    expect(suggestions[1].subtitle).toBe("Some auto-filled details haven't been confirmed yet.");
  });
});
