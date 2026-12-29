// #384/#674/#994 — the lists' `?due=` filters, their chip counts, Search's
// same filters and each list card's badge show what the Due record loader
// says. The dashboard, Search suggestions, Upcoming, iCal, Reminders, MCP and
// the Assistant read the loader itself (tests/unit/load-due-records.test.ts);
// the lists and Search take the loader's ids (src/lib/listDue.ts).
import { beforeAll, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { getDueContext } from "@/lib/appSettings";
import { addDays, type DueContext, type DueState } from "@/lib/duePolicy";
import { bannerEntries, contractDue, headlineEntry, warrantyDue } from "@/lib/dueRecords";
import { loadDueRecords, type LoadedDueRecord } from "@/lib/loadDueRecords";
import { getCalendarEvents } from "@/lib/calendarEvents";
import { attentionRows, buildDueEntryItems } from "@/lib/needsAttention";
import { loadDueSelection, type DueSelection } from "@/lib/listDue";

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "test-user" } })) }));

const db = setupTestDb({ resetBetweenTests: false });
const { GET } = await import("@/app/api/search/route");

let ctx: DueContext;
let loaded: LoadedDueRecord[];
let selection: DueSelection;

/** A stored calendar date `days` from the household's today. */
function day(days: number): Date {
  return new Date(`${addDays(ctx.today, days)}T00:00:00.000Z`);
}

type ContractFixture = {
  title: string;
  endIn: number | null;
  renewalType?: "MANUAL_RENEWAL" | "FIXED_TERM" | "AUTO_RENEW";
  noticePeriodDays?: number;
  reminderDaysBefore?: string;
  status?: "ACTIVE" | "CANCELLED";
  trashed?: boolean;
  /** The most pressing state, or null for "not a Due record at all". */
  state: DueState | null;
};

const CONTRACTS: ContractFixture[] = [
  { title: "Manual, past end", endIn: -3, state: "overdue" },
  { title: "Manual, ends today", endIn: 0, state: "due-soon" },
  { title: "Manual, inside its own 60-day window", endIn: 50, reminderDaysBefore: "60", state: "due-soon" },
  { title: "Manual, outside the default window", endIn: 50, state: "later" },
  { title: "Fixed term, past end", endIn: -3, renewalType: "FIXED_TERM", state: "ended" },
  { title: "Auto-renew, past end", endIn: -3, renewalType: "AUTO_RENEW", state: "needs-new-end-date" },
  { title: "Auto-renew, notice soon", endIn: 40, renewalType: "AUTO_RENEW", noticePeriodDays: 30, state: "due-soon" },
  { title: "Auto-renew, ends soon", endIn: 5, renewalType: "AUTO_RENEW", state: "later" },
  { title: "Cancelled, ends soon", endIn: 5, status: "CANCELLED", state: null },
  { title: "In Trash, ends soon", endIn: 5, trashed: true, state: null },
  // Loaded with no entries until Cost review (ADR 0005); no list filter picks it.
  { title: "Auto-renew, no end date", endIn: null, renewalType: "AUTO_RENEW", state: null },
];

const WARRANTIES: { description: string; endIn: number; state: DueState }[] = [
  { description: "Lapsed warranty", endIn: -1, state: "lapsed" },
  { description: "Warranty ending soon", endIn: 10, state: "due-soon" },
  { description: "Warranty ending later", endIn: 100, state: "later" },
];

beforeAll(async () => {
  ctx = await getDueContext();
  const { id: createdById } = await createTestUser();
  await setModuleEnabled("VEHICLES", true);
  for (const c of CONTRACTS) {
    await db.prisma.contract.create({
      data: {
        title: c.title,
        category: "OTHER",
        provider: "Provider",
        createdById,
        endDate: c.endIn == null ? null : day(c.endIn),
        renewalType: c.renewalType ?? "MANUAL_RENEWAL",
        noticePeriodDays: c.noticePeriodDays ?? null,
        reminderDaysBefore: c.reminderDaysBefore ?? null,
        status: c.status ?? "ACTIVE",
        deletedAt: c.trashed ? new Date() : null,
      },
    });
  }
  for (const w of WARRANTIES) {
    await db.prisma.product.create({ data: { description: w.description, createdById, warrantyEndDate: day(w.endIn) } });
  }
  await db.prisma.vehicle.create({
    data: { label: "Car", createdById, regoExpiry: day(-2), insuranceExpiry: day(200), nextServiceDue: day(5) },
  });
  // Its past rego is Covered by an active registration Contract, so it is
  // never overdue on the list or in Search.
  const covered = await db.prisma.vehicle.create({ data: { label: "Covered car", createdById, regoExpiry: day(-2) } });
  await db.prisma.contract.create({
    data: {
      title: "Covered car rego",
      category: "REGISTRATION",
      provider: "Roads",
      createdById,
      vehicleId: covered.id,
      endDate: day(200),
      renewalType: "MANUAL_RENEWAL",
    },
  });
  await db.prisma.vehicle.create({
    data: { label: "Sold car", createdById, regoExpiry: day(-2), nextServiceDue: day(5), archivedAt: new Date() },
  });
  // No dates of its own: Overdue only because the fixed-term insurance that
  // Covered it has ended. A date-range query on the Vehicle never finds it.
  const lapsedCover = await db.prisma.vehicle.create({ data: { label: "Car with ended cover", createdById } });
  await db.prisma.contract.create({
    data: {
      title: "Ended car insurance",
      category: "CAR_INSURANCE",
      provider: "Insurer",
      createdById,
      vehicleId: lapsedCover.id,
      endDate: day(-2),
      renewalType: "FIXED_TERM",
    },
  });
  ({ records: loaded } = await loadDueRecords({ context: ctx }));
  selection = await loadDueSelection(["contract", "warranty", "vehicle"], ctx);
}, 120_000);

const nameOf = (r: LoadedDueRecord) =>
  r.kind === "contract" ? r.row.title : r.kind === "warranty" ? r.row.description : r.kind === "vehicle" ? r.row.label : r.id;

/** The loaded records of a kind with an entry in `state`, by name. */
function loadedWith(kind: LoadedDueRecord["kind"], state: DueState): string[] {
  return loaded
    .filter((r) => r.kind === kind && r.entries.some((e) => e.state === state))
    .map(nameOf)
    .sort();
}

async function searchTitles(group: string, due: "soon" | "overdue" | "lapsed"): Promise<string[]> {
  const res = await GET(new NextRequest(`http://localhost/api/search?due=${due}`));
  const body = (await res.json()) as { groups: Record<string, { title: string }[]> };
  return (body.groups[group] ?? []).map((r) => r.title).sort();
}

describe("the loader is the reference", () => {
  it("gives each fixture the state it should have, and leaves out Cancelled, Trash and Archived", () => {
    for (const c of CONTRACTS) {
      const record = loaded.find((r) => r.kind === "contract" && r.row.title === c.title);
      expect(record ? (headlineEntry(record.entries)?.state ?? null) : null, c.title).toBe(c.state);
      // The detail page's banner shows only what needs acting on.
      const bannerExpected = c.state && ["overdue", "due-soon", "needs-new-end-date"].includes(c.state) ? [c.state] : [];
      expect(bannerEntries(record?.entries ?? []).map((e) => e.state), c.title).toEqual(bannerExpected);
    }
    for (const w of WARRANTIES) {
      const record = loaded.find((r) => r.kind === "warranty" && r.row.description === w.description);
      expect(headlineEntry(record!.entries)?.state, w.description).toBe(w.state);
    }
    const vehicles = loaded.filter((r) => r.kind === "vehicle").sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    expect(vehicles.map(nameOf)).toEqual(["Car", "Car with ended cover", "Covered car"]);
    expect(vehicles[1].entries.map((e) => [e.field, e.state])).toEqual([["insuranceExpiry", "overdue"]]);
    expect(vehicles[2].entries).toEqual([]);
    expect(vehicles[0].entries.map((e) => [e.field, e.state])).toEqual([
      ["regoExpiry", "overdue"],
      ["nextServiceDue", "due-soon"],
      ["insuranceExpiry", "later"],
    ]);
    expect(bannerEntries(vehicles[0].entries).map((e) => e.field)).toEqual(["regoExpiry", "nextServiceDue"]);
  });
});

describe("the loader's readers", () => {
  it("dashboard groups the loader's states: Due entries as Due, a passed auto-renew end date as Housekeeping", () => {
    const items = buildDueEntryItems(attentionRows(loaded), ctx).filter((i) => i.kind === "contract");
    const titlesIn = (group: string) => items.filter((i) => i.group === group).map((i) => i.title).sort();
    const want = (states: DueState[]) =>
      CONTRACTS.filter((c) => c.state && states.includes(c.state)).map((c) => c.title).sort();
    expect(titlesIn("due")).toEqual(want(["due-soon", "overdue"]));
    expect(titlesIn("housekeeping")).toEqual(want(["needs-new-end-date"]));
  });

  it("Upcoming shows only what's ahead, in the loader's state, and never Cancelled or binned Contracts", async () => {
    const events = await getCalendarEvents(new Set(["VEHICLES"]), ctx, addDays(ctx.today, 90));
    const contractEvents = events.filter((e) => e.kind === "contract" && e.entry);
    for (const event of contractEvents) {
      expect(event.entry!.state, event.title).toBe(CONTRACTS.find((c) => c.title === event.title)!.state);
    }
    expect(contractEvents.map((e) => e.title).sort()).toEqual(
      CONTRACTS.filter((c) => c.state === "due-soon" || c.state === "later").map((c) => c.title).sort(),
    );
    expect(events.every((e) => e.date >= ctx.today)).toBe(true);
    expect(events.some((e) => e.title === "Cancelled, ends soon" || e.title === "In Trash, ends soon")).toBe(false);
  });
});

describe("Contracts list, its counts and Search agree with the loader", () => {
  it("selects the same Contracts for ?due=soon and ?due=overdue", async () => {
    for (const due of ["soon", "overdue"] as const) {
      const expected = loadedWith("contract", due === "soon" ? "due-soon" : "overdue");
      const rows = await db.prisma.contract.findMany();
      expect(rows.filter(selection.matches("contract", due)).map((r) => r.title).sort(), due).toEqual(expected);
      expect(await searchTitles("Contracts", due), due).toEqual(expected);
      expect(expected.length, due).toBeGreaterThan(0);
    }
    // Only Warranties lapse.
    expect(selection.ids("contract", "lapsed")).toEqual([]);
    expect(await searchTitles("Contracts", "lapsed")).toEqual([]);
  });

  it("shows the loader's headline state on each card", async () => {
    const rows = await db.prisma.contract.findMany({ where: { deletedAt: null } });
    for (const row of rows) {
      const record = loaded.find((r) => r.kind === "contract" && r.row.title === row.title);
      expect(headlineEntry(contractDue(row, ctx))?.state ?? null, row.title).toBe(
        record ? (headlineEntry(record.entries)?.state ?? null) : null,
      );
    }
  });
});

describe("Warranties list, its counts and Search agree with the loader", () => {
  it("selects the same Warranties for ?due=soon and ?due=lapsed, and none for ?due=overdue", async () => {
    for (const [due, state] of [["soon", "due-soon"], ["lapsed", "lapsed"]] as const) {
      const expected = loadedWith("warranty", state);
      const rows = await db.prisma.product.findMany();
      expect(rows.filter(selection.matches("warranty", due)).map((r) => r.description).sort(), due).toEqual(expected);
      expect(expected.length, due).toBe(1);
      expect(await searchTitles("Warranties", due), due).toEqual(expected);
    }
    // A Lapsed Warranty is never overdue; the Lapsed chip is `?due=lapsed`.
    expect(selection.ids("warranty", "overdue")).toEqual([]);
    expect(await searchTitles("Warranties", "overdue")).toEqual([]);
    for (const row of await db.prisma.product.findMany()) {
      const record = loaded.find((r) => r.kind === "warranty" && r.row.description === row.description)!;
      expect(headlineEntry(warrantyDue(row, ctx))?.state, row.description).toBe(headlineEntry(record.entries)?.state);
    }
  });
});

describe("Vehicle filters and Search agree with the loader", () => {
  it("selects the live Vehicles, not the Archived or Covered one, for ?due=soon and ?due=overdue", async () => {
    for (const [due, names] of [["soon", ["Car"]], ["overdue", ["Car", "Car with ended cover"]]] as const) {
      const expected = loadedWith("vehicle", due === "soon" ? "due-soon" : "overdue");
      const rows = await db.prisma.vehicle.findMany();
      expect(rows.filter(selection.matches("vehicle", due)).map((r) => r.label).sort(), due).toEqual(expected);
      expect(await searchTitles("Vehicles", due), due).toEqual(expected);
      expect(expected, due).toEqual(names);
    }
  });

  it("selects no Vehicle while the Vehicles module is off", async () => {
    await setModuleEnabled("VEHICLES", false);
    try {
      const off = await loadDueSelection(["vehicle"], ctx);
      expect(off.ids("vehicle", "overdue")).toEqual([]);
      expect(await searchTitles("Vehicles", "overdue")).toEqual([]);
    } finally {
      await setModuleEnabled("VEHICLES", true);
    }
  });
});
