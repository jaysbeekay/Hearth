import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { computeSegmentDistance } from "@/lib/integrations/flightDistance";
import { refreshFlightStatus } from "@/lib/integrations/flightStatus";
import { fetchAndStorePriceHistory, refreshPricesForTickers } from "@/lib/prices";
import { refreshFxRates } from "@/lib/fx";
import { holdingView, unitsAtTime } from "@/lib/views/holdingView";
import { inTravelOrder, tripView } from "@/lib/views/tripView";

// #675 — the Trip and Holding detail views, against a real migrated
// database. The outbound lookups (flight status and distance, prices, FX)
// are stubbed: the views are tested on what is stored.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/integrations/flightStatus", async (original) => ({
  ...(await original<typeof import("@/lib/integrations/flightStatus")>()),
  refreshFlightStatus: vi.fn(),
}));
vi.mock("@/lib/integrations/flightDistance", () => ({ computeSegmentDistance: vi.fn(async () => null) }));
vi.mock("@/lib/prices", async (original) => ({
  ...(await original<typeof import("@/lib/prices")>()),
  refreshPricesForTickers: vi.fn(async () => undefined),
  fetchAndStorePriceHistory: vi.fn(async () => undefined),
}));
vi.mock("@/lib/fx", async (original) => ({
  ...(await original<typeof import("@/lib/fx")>()),
  refreshFxRates: vi.fn(async () => undefined),
}));

const db = setupTestDb();
let createdById: string;
const day = (d: string) => new Date(`${d}T00:00:00Z`);
const HOUR = 60 * 60 * 1000;

beforeEach(async () => {
  vi.clearAllMocks();
  createdById = (await createTestUser({ name: "Alex" })).id;
  await setModuleEnabled("TRAVEL", true);
  await setModuleEnabled("WEALTH", true);
});

afterEach(() => {
  vi.useRealTimers();
});

/** A fixed clock for the flight tracking window (48 hours before departure to 3 hours after). */
const NOW = new Date("2030-12-31T23:30:00Z");
function fixClock() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
}

function trip(data: Record<string, unknown> = {}) {
  return db.prisma.trip.create({
    data: { title: "Japan", createdById, ...data } as Parameters<typeof db.prisma.trip.create>[0]["data"],
  });
}

function segment(tripId: string, data: Record<string, unknown> = {}) {
  return db.prisma.tripSegment.create({
    data: { tripId, type: "ACTIVITY", title: "Segment", ...data } as Parameters<typeof db.prisma.tripSegment.create>[0]["data"],
  });
}

describe("tripView", () => {
  it("returns the Trip and its live segments in travel order, with live Documents", async () => {
    const t = await trip({ updatedById: createdById });
    await segment(t.id, { title: "Undated" });
    const late = await segment(t.id, { title: "Late", startDate: day("2030-03-02") });
    await segment(t.id, { title: "Early", startDate: day("2030-03-01") });
    await segment(t.id, { title: "Gone", startDate: day("2030-02-01"), deletedAt: new Date() });
    const file = { filename: "a.pdf", mimeType: "application/pdf", size: 1, tripSegmentId: late.id };
    await db.prisma.tripSegmentDocument.create({ data: { ...file, storedName: "a", extractedText: "secret text" } });
    await db.prisma.tripSegmentDocument.create({ data: { ...file, storedName: "b", deletedAt: new Date() } });

    const view = await tripView(t.id, { canWrite: true });

    expect(view?.trip.title).toBe("Japan");
    expect(view?.segments.map((s) => s.title)).toEqual(["Early", "Late", "Undated"]);
    const documents = view?.segments[1].documents ?? [];
    expect(documents.map((d) => d.storedName)).toEqual(["a"]);
    expect(documents[0]).not.toHaveProperty("extractedText");
    expect(view?.createdByName).toBe("Alex");
    expect(view?.updatedByName).toBe("Alex");
    expect(refreshFlightStatus).not.toHaveBeenCalled();
    expect(computeSegmentDistance).not.toHaveBeenCalled();
  });

  it("refreshes a stale flight inside its tracking window and shows the refreshed segment", async () => {
    fixClock();
    const t = await trip();
    const flight = await segment(t.id, { type: "FLIGHT", title: "QF1", flightNumber: "QF1", startDate: new Date(NOW.getTime() + 2 * HOUR) });
    const past = await segment(t.id, { type: "FLIGHT", title: "QF2", flightNumber: "QF2", startDate: new Date(NOW.getTime() - 100 * HOUR) });
    vi.mocked(refreshFlightStatus).mockImplementation(async (id: string) => {
      // The refresh also fills in the airports; the distance waits for the next view, as before.
      await db.prisma.tripSegment.update({
        where: { id },
        data: { flightStatus: "active", flightStatusAt: new Date(), departureIata: "SYD", arrivalIata: "JNB" },
      });
    });

    const view = await tripView(t.id, { canWrite: true });

    expect(vi.mocked(refreshFlightStatus).mock.calls).toEqual([[flight.id]]);
    expect(view?.segments.map((s) => [s.id, s.flightStatus])).toEqual([
      [past.id, null],
      [flight.id, "active"],
    ]);
    expect(computeSegmentDistance).not.toHaveBeenCalled();
  });

  it("looks up the distance of a flight with both airports and none stored, without waiting for it", async () => {
    const t = await trip();
    const needs = await segment(t.id, { type: "FLIGHT", departureIata: "SYD", arrivalIata: "JNB" });
    await segment(t.id, { type: "FLIGHT", departureIata: "SYD", arrivalIata: "JNB", distanceKm: 11000 });
    await segment(t.id, { type: "FLIGHT", departureIata: "SYD" });
    // A lookup that never settles must not hold the page up.
    vi.mocked(computeSegmentDistance).mockReturnValueOnce(new Promise(() => {}));

    await expect(tripView(t.id, { canWrite: true })).resolves.not.toBeNull();
    expect(vi.mocked(computeSegmentDistance).mock.calls).toEqual([[needs.id]]);
  });

  it("still shows the Trip when the distance lookup fails", async () => {
    const t = await trip();
    await segment(t.id, { type: "FLIGHT", departureIata: "SYD", arrivalIata: "JNB" });
    vi.mocked(computeSegmentDistance).mockRejectedValueOnce(new Error("lookup failed"));
    await expect(tripView(t.id, { canWrite: true })).resolves.not.toBeNull();
  });

  it("writes nothing for a read-only viewer: no status refresh and no distance lookup", async () => {
    fixClock();
    const t = await trip();
    await segment(t.id, {
      type: "FLIGHT",
      flightNumber: "QF1",
      startDate: new Date(NOW.getTime() + 2 * HOUR),
      departureIata: "SYD",
      arrivalIata: "JNB",
    });
    const view = await tripView(t.id, { canWrite: false });
    expect(view?.segments).toHaveLength(1);
    expect(refreshFlightStatus).not.toHaveBeenCalled();
    expect(computeSegmentDistance).not.toHaveBeenCalled();
  });

  it("returns null for a Trip that doesn't exist or is in Trash", async () => {
    const trashed = await trip({ deletedAt: new Date() });
    await expect(tripView("no-such-id", { canWrite: true })).resolves.toBeNull();
    await expect(tripView(trashed.id, { canWrite: true })).resolves.toBeNull();
  });

  it("redirects while the Travel module is off", async () => {
    const t = await trip();
    await setModuleEnabled("TRAVEL", false);
    await expect(tripView(t.id, { canWrite: true })).rejects.toThrow("redirect:/dashboard");
  });
});

describe("inTravelOrder", () => {
  it("keeps segments with no start last, in the order given, and leaves the input alone", () => {
    const rows = [{ id: "a", startDate: null }, { id: "b", startDate: day("2030-02-01") }, { id: "c", startDate: null }, { id: "d", startDate: day("2030-01-01") }];
    expect(inTravelOrder(rows).map((r) => r.id)).toEqual(["d", "b", "a", "c"]);
    expect(rows[0].id).toBe("a");
  });
});

async function portfolio(data: Record<string, unknown> = {}) {
  return db.prisma.portfolio.create({
    data: { name: "Shares", createdById, currency: "AUD", ...data } as Parameters<typeof db.prisma.portfolio.create>[0]["data"],
  });
}

function trade(holdingId: string, data: Record<string, unknown>) {
  return db.prisma.trade.create({
    data: { holdingId, type: "BUY", units: 10, pricePerUnit: 5, currency: "AUD", ...data } as Parameters<
      typeof db.prisma.trade.create
    >[0]["data"],
  });
}

describe("holdingView", () => {
  it("returns units, cost, value, the chart and Trades newest first with live Documents", async () => {
    const p = await portfolio();
    const h = await db.prisma.holding.create({ data: { portfolioId: p.id, ticker: "VAS.AX" } });
    const first = await trade(h.id, { date: day("2026-01-10") });
    await trade(h.id, { date: day("2026-03-10"), units: 5, pricePerUnit: 8 });
    await trade(h.id, { date: day("2026-02-10"), units: 100, deletedAt: new Date() });
    const file = { filename: "a.pdf", mimeType: "application/pdf", size: 1, tradeId: first.id };
    await db.prisma.tradeDocument.create({ data: { ...file, storedName: "a", extractedText: "secret text" } });
    await db.prisma.tradeDocument.create({ data: { ...file, storedName: "b", deletedAt: new Date() } });
    await db.prisma.priceCache.create({ data: { ticker: "VAS.AX", price: 10, currency: "AUD", changePct: 1.5, source: "yahoo", cachedAt: new Date() } });
    for (const [date, close] of [["2026-01-05", 4], ["2026-01-12", 6], ["2026-03-12", 9]] as const) {
      await db.prisma.priceHistory.create({ data: { ticker: "VAS.AX", date: day(date), close, source: "yahoo" } });
    }

    const view = await holdingView(p.id, h.id);

    expect(view?.holding.ticker).toBe("VAS.AX");
    expect([view?.units, view?.cost, view?.currency, view?.costCurrency]).toEqual([15, 90, "AUD", "AUD"]);
    expect([view?.currentPrice, view?.currentValue, view?.gainLoss]).toEqual([10, 150, 60]);
    expect(view?.priceEntry?.changePct).toBe(1.5);
    expect(view?.todaysRate).toBe(false);
    expect(view?.crypto).toBe(false);
    expect(view?.tracksHistory).toBe(true);
    // Units held on each stored day times that day's price; days before the first Trade are left out.
    expect(view?.chartPoints).toEqual([
      { date: day("2026-01-12"), value: 60 },
      { date: day("2026-03-12"), value: 135 },
    ]);
    expect(view?.chartStartsLate).toBe(false);
    expect(view?.tradesDesc.map((t) => t.date)).toEqual([day("2026-03-10"), day("2026-01-10")]);
    const documents = view?.tradesDesc[1].documents ?? [];
    expect(documents.map((d) => d.storedName)).toEqual(["a"]);
    expect(documents[0]).not.toHaveProperty("extractedText");
    expect(refreshPricesForTickers).toHaveBeenCalledTimes(1);
    expect(refreshFxRates).toHaveBeenCalledTimes(1);

    // The history backfill is handed to the page to run after the response.
    expect(fetchAndStorePriceHistory).not.toHaveBeenCalled();
    await view?.backfillHistory?.();
    expect(fetchAndStorePriceHistory).toHaveBeenCalledWith("VAS.AX", { exchange: null, assetClass: "SHARE" }, day("2026-01-10"));
  });

  it("says when the chart starts more than a week after the first Trade", async () => {
    const p = await portfolio();
    const h = await db.prisma.holding.create({ data: { portfolioId: p.id, ticker: "LATE" } });
    await trade(h.id, { date: day("2026-01-01") });
    for (const date of ["2026-01-20", "2026-01-21"]) {
      await db.prisma.priceHistory.create({ data: { ticker: "LATE", date: day(date), close: 5, source: "yahoo" } });
    }
    expect((await holdingView(p.id, h.id))?.chartStartsLate).toBe(true);
  });

  it("still shows the page when the price and FX refreshes fail, with no value and no gain", async () => {
    const p = await portfolio();
    const h = await db.prisma.holding.create({ data: { portfolioId: p.id, ticker: "NOPRICE" } });
    await trade(h.id, { date: day("2026-01-10") });
    vi.mocked(refreshPricesForTickers).mockRejectedValueOnce(new Error("Yahoo is down"));
    vi.mocked(refreshFxRates).mockRejectedValueOnce(new Error("FX is down"));

    const view = await holdingView(p.id, h.id);

    expect([view?.units, view?.cost]).toEqual([10, 50]);
    expect([view?.currentPrice, view?.currentValue, view?.gainLoss]).toEqual([null, null, null]);
    expect(view?.chartPoints).toEqual([]);
  });

  it("keeps no price history for crypto, or for a Holding with no Trades", async () => {
    const p = await portfolio();
    const coin = await db.prisma.holding.create({ data: { portfolioId: p.id, ticker: "BTC", assetClass: "CRYPTO" } });
    await trade(coin.id, { date: day("2026-01-10") });
    await db.prisma.priceHistory.create({ data: { ticker: "BTC", date: day("2026-01-12"), close: 99, source: "yahoo" } });
    const empty = await db.prisma.holding.create({ data: { portfolioId: p.id, ticker: "EMPTY" } });

    for (const h of [coin, empty]) {
      const view = await holdingView(p.id, h.id);
      expect([view?.tracksHistory, view?.chartPoints, view?.backfillHistory]).toEqual([false, [], null]);
    }
    expect((await holdingView(p.id, coin.id))?.crypto).toBe(true);
    expect((await holdingView(p.id, empty.id))?.tradesDesc).toEqual([]);
  });

  it("returns null for a Holding that doesn't exist or belongs to another Portfolio", async () => {
    const p = await portfolio();
    const other = await portfolio({ name: "Other" });
    const h = await db.prisma.holding.create({ data: { portfolioId: p.id, ticker: "VAS.AX" } });
    await expect(holdingView(p.id, "no-such-id")).resolves.toBeNull();
    await expect(holdingView(other.id, h.id)).resolves.toBeNull();
  });

  it("redirects while the Wealth module is off", async () => {
    const p = await portfolio();
    const h = await db.prisma.holding.create({ data: { portfolioId: p.id, ticker: "VAS.AX" } });
    await setModuleEnabled("WEALTH", false);
    await expect(holdingView(p.id, h.id)).rejects.toThrow("redirect:/dashboard");
  });
});

describe("unitsAtTime", () => {
  it("counts buys, sells (never below zero) and splits up to the given time", () => {
    const trades = [
      { type: "BUY", units: 10, date: day("2026-01-01") },
      { type: "SELL", units: 15, date: day("2026-02-01") },
      { type: "BUY", units: 4, date: day("2026-03-01") },
      { type: "SPLIT", units: 4, date: day("2026-04-01") },
    ];
    const at = (d: string) => unitsAtTime(trades, day(d).getTime());
    expect([at("2025-12-31"), at("2026-01-01"), at("2026-02-01"), at("2026-03-15"), at("2026-04-01")]).toEqual([0, 10, 0, 4, 8]);
  });
});

describe("the Trip and Holding pages", () => {
  it.each([
    ["src/app/(app)/travel/[id]/page.tsx", /tripView\(/],
    ["src/app/(app)/wealth/portfolios/[id]/holdings/[hId]/page.tsx", /holdingView\(/],
  ])("%s renders its view and reads nothing from the database itself", (file, view) => {
    const page = readFileSync(path.join(process.cwd(), file), "utf8");
    expect(page).toMatch(view);
    expect(page).not.toMatch(/@\/lib\/prisma|requireModuleEnabled|refreshFlightStatus\(|refreshPricesForTickers|getTrashedVersionLinks/);
  });

  it("the Holding page runs the price history backfill after the response", () => {
    const page = readFileSync(path.join(process.cwd(), "src/app/(app)/wealth/portfolios/[id]/holdings/[hId]/page.tsx"), "utf8");
    expect(page).toMatch(/after\(view\.backfillHistory\)/);
  });
});
