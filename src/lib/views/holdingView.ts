// #675 — the Holding detail view: everything
// /wealth/portfolios/[id]/holdings/[hId] shows, decided in one place. The
// page renders the result and makes no database calls.
//
// Cost basis is worked out from the Trades on every view, never stored
// (src/lib/wealth.ts); the view only gathers what that needs.

import { getFxRateMap, refreshFxRates } from "@/lib/fx";
import { getTrashedVersionLinks } from "@/lib/documents/trashedVersionLinks";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import { isCryptoHolding, priceCacheKey } from "@/lib/priceSource";
import { fetchAndStorePriceHistory, getPriceHistory, getPriceMap, refreshPricesForTickers } from "@/lib/prices";
import { prisma } from "@/lib/prisma";
import { LIVE_DOCUMENTS } from "@/lib/views/shared";
import { costUsesTodaysRate, holdingUnitsAndCostIn, valueHolding } from "@/lib/wealth";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Running units held at or before a given timestamp. Trades must be sorted ascending by date. */
export function unitsAtTime(sortedTrades: { type: string; units: number; date: Date }[], atMs: number): number {
  let units = 0;
  for (const t of sortedTrades) {
    if (t.date.getTime() > atMs) break;
    if (t.type === "BUY") units += t.units;
    else if (t.type === "SELL") units = Math.max(0, units - t.units);
    else if (t.type === "SPLIT") units += t.units;
  }
  return units;
}

/**
 * The Holding's detail view, or null when it doesn't exist or isn't in the
 * Portfolio the address names. Redirects when the Wealth module is off.
 */
export async function holdingView(portfolioId: string, holdingId: string) {
  await requireModuleEnabled("WEALTH");
  const holding = await prisma.holding.findUnique({
    where: { id: holdingId },
    include: {
      portfolio: true,
      trades: { where: { deletedAt: null }, include: { documents: LIVE_DOCUMENTS }, orderBy: { date: "asc" } },
    },
  });
  if (!holding || holding.portfolioId !== portfolioId) return null;

  const trashedLinks = await getTrashedVersionLinks(
    "TRADE",
    holding.trades.map((t) => t.id),
  );

  await refreshPricesForTickers([holding]).catch(() => {});
  const priceMap = await getPriceMap([holding]);
  const priceEntry = priceMap.get(priceCacheKey(holding));
  const crypto = isCryptoHolding(holding);

  const sortedTrades = [...holding.trades].sort((a, b) => a.date.getTime() - b.date.getTime());

  // Price and value are in the price feed's currency; cost basis and
  // gain/loss in the portfolio's, converting each Trade's currency (#404).
  const currency = priceEntry?.currency ?? holding.portfolio.currency;
  const costCurrency = holding.portfolio.currency;
  // Only a BUY's price goes into cost (see holdingUnitsAndCostIn).
  const buyCurrencies = sortedTrades.filter((t) => t.type === "BUY").map((t) => t.currency);
  const fxPairs = [currency, ...buyCurrencies].map((from) => ({ from, to: costCurrency }));
  await refreshFxRates(fxPairs).catch(() => {});
  const rateMap = await getFxRateMap(fxPairs);
  const { units, cost } = holdingUnitsAndCostIn(sortedTrades, holding.portfolio.costMethod, costCurrency, rateMap);
  const valuation = valueHolding({
    units,
    cost,
    price: priceEntry?.price,
    priceCurrency: currency,
    portfolioCurrency: costCurrency,
    rateMap,
  });

  // Crypto has no stored history (isCryptoHolding); any rows stored for its
  // ticker came from Yahoo before #404 and are another asset's prices.
  const earliestTrade = sortedTrades.at(0);
  const historyFrom = earliestTrade && !crypto ? earliestTrade.date : null;
  const priceHistory = historyFrom ? await getPriceHistory(holding.ticker, historyFrom) : [];

  // Chart points: for each stored price day, units held × price.
  const chartPoints = priceHistory
    .map((pt) => ({ date: pt.date, value: unitsAtTime(sortedTrades, pt.date.getTime()) * pt.price }))
    .filter((pt) => pt.value > 0);
  const { ticker, exchange, assetClass } = holding;

  return {
    holding,
    trashedLinks,
    /** The price feed's entry for the Holding, when it has one. */
    priceEntry,
    crypto,
    /** The currency of the price and value; cost basis and gain/loss are in `costCurrency`. */
    currency,
    costCurrency,
    units,
    cost,
    /** A BUY in another currency was converted at today's rate, so the cost basis moves with it. */
    todaysRate: cost != null && costUsesTodaysRate(sortedTrades, costCurrency),
    ...valuation,
    /** The Holding keeps a price history: it has a Trade and isn't crypto. */
    tracksHistory: historyFrom != null,
    chartPoints,
    // Stored prices can start later than the first Trade: history older than
    // MAX_HISTORY_DAYS, a ticker Yahoo lists from a later date, or a backfill
    // still running.
    chartStartsLate:
      earliestTrade != null &&
      chartPoints.length >= 2 &&
      chartPoints[0].date.getTime() - earliestTrade.date.getTime() > WEEK_MS,
    /** Trades not in Trash, newest first, each with its live Documents. */
    tradesDesc: [...holding.trades].sort((a, b) => b.date.getTime() - a.date.getTime()),
    /**
     * #432 — fetches the price history still missing. The page runs it after
     * the response is sent, so a slow or hung Yahoo request never holds it
     * up. Null when the Holding keeps no history.
     */
    backfillHistory: historyFrom ? () => fetchAndStorePriceHistory(ticker, { exchange, assetClass }, historyFrom) : null,
  };
}

export type HoldingView = NonNullable<Awaited<ReturnType<typeof holdingView>>>;
