// #674 — what the MCP server and the Assistant report for a household with a
// record in every Due situation: the same Due entries as Needs attention, and
// each record's Due entries and state rather than a count of days.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { setupTestDb } from "../helpers/testDb";
import { HOUSEHOLD_NOW, seedDueHousehold } from "../helpers/dueHousehold";
import { getContract, queryProducts, queryVehicles, upcomingRenewals, whatsDue } from "@/lib/domainQueries";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

setupTestDb({ resetBetweenTests: false });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(HOUSEHOLD_NOW);
  await seedDueHousehold();
}, 120_000);

afterAll(() => {
  vi.useRealTimers();
});

describe("whats_due", () => {
  it("lists every Due entry in the horizon, soonest first", async () => {
    const due = await whatsDue(30);
    expect(due.map((d) => [d.kind, d.id, d.title, d.field, d.date, d.daysLeft, d.state].join(" | "))).toEqual([
      "vehicle | ute | Ute | regoExpiry | 2026-10-20 | -12 | overdue",
      "contract | expired | Expired plan | endDate | 2026-10-29 | -3 | overdue",
      "vehicle | car | Car | regoExpiry | 2026-10-30 | -2 | overdue",
      "contract | phone | Phone plan | endDate | 2026-11-10 | 9 | due-soon",
      "contract | review | Scanned plan | endDate | 2026-11-14 | 13 | due-soon",
      "warranty | fridge | Fridge | warrantyEndDate | 2026-11-20 | 19 | due-soon",
      "contract | gym | Gym | noticeDeadline | 2026-11-20 | 19 | due-soon",
      "contract | flat-lease | Flat lease | endDate | 2026-11-25 | 24 | due-soon",
      "tenancy | unit | Unit | leaseEnd | 2026-11-28 | 27 | due-soon",
    ]);
  });
});

describe("list_products and list_vehicles", () => {
  const dates = (due: { field: string; date: string; daysLeft: number; state: string }[]) =>
    due.map((e) => `${e.field} ${e.date} ${e.daysLeft} ${e.state}`);

  it("give a Warranty's Due entry and state, in the household's day", async () => {
    const products = new Map((await queryProducts()).map((p) => [p.id, p]));
    expect([...products.keys()].sort()).toEqual(["fridge", "kettle", "tv"]);
    expect(products.get("fridge")).toMatchObject({ state: "due-soon", warrantyEndDate: "2026-11-20T00:00:00.000Z" });
    expect(dates(products.get("fridge")!.due)).toEqual(["warrantyEndDate 2026-11-20 19 due-soon"]);
    expect(products.get("tv")!.state).toBe("lapsed");
    expect(products.get("kettle")).toMatchObject({ state: null, due: [] });
    expect(products.get("fridge")).not.toHaveProperty("daysUntilWarrantyEnd");
    expect(products.get("fridge")).not.toHaveProperty("reminderDaysBefore");
  });

  it("give a Vehicle's Due entries and state, leaving a Covered date to its Contract", async () => {
    const vehicles = new Map((await queryVehicles()).map((v) => [v.id, v]));
    expect([...vehicles.keys()].sort()).toEqual(["bike", "car", "ute"]);
    const car = vehicles.get("car")!;
    expect(car).toMatchObject({
      state: "overdue",
      needsAttention: true,
      insuranceExpiry: "2026-11-15T00:00:00.000Z",
      insuranceCoveredBy: { contractId: "car-policy", title: "Car policy" },
      regoCoveredBy: null,
    });
    // The countdown for the Covered date is on the Contract it names.
    const policy = await getContract(car.insuranceCoveredBy!.contractId);
    expect(dates(policy!.due)).toEqual(["endDate 2026-11-15 14 later"]);
    expect(dates(car.due)).toEqual(["regoExpiry 2026-10-30 -2 overdue", "nextServiceDue 2026-12-25 54 later"]);
    expect(dates(vehicles.get("ute")!.due)).toEqual(["regoExpiry 2026-10-20 -12 overdue"]);
    expect(vehicles.get("bike")).toMatchObject({ state: null, due: [], needsAttention: false });
    expect(Object.keys(car).filter((key) => key.startsWith("daysUntil"))).toEqual([]);
    expect((await queryVehicles(true)).map((v) => v.id).sort()).toEqual(["car", "ute"]);
  });
});

describe("upcoming_renewals", () => {
  it("lists the Contracts dated in the horizon, soonest first, with only the shared Contract fields", async () => {
    const renewals = await upcomingRenewals(30);
    expect(renewals.map((c) => `${c.id} | ${c.state} | ${c.due.map((e) => e.field).join()}`)).toEqual([
      "expired | overdue | endDate",
      "phone | due-soon | endDate",
      "review | due-soon | endDate",
      "car-policy | later | endDate",
      "notice-passed | later | endDate",
      "gym | due-soon | noticeDeadline",
      "flat-lease | due-soon | endDate",
    ]);
    // Never the whole row: it holds columns a language model shouldn't be given.
    const phone = await getContract("phone");
    const { documents, previousTerms, ...shared } = phone!;
    expect([documents, previousTerms]).toEqual([[], []]);
    expect(renewals.find((c) => c.id === "phone")).toEqual(shared);
  });
});
