import Link from "next/link";
import { TrendingUp, TrendingDown, Minus } from "lucide-react";
import { formatCurrency, formatNumber, mixedCurrencyOptions } from "@/lib/utils";
import { ASSET_CLASS_LABELS } from "@/lib/validation/wealth";
import type { HoldingValue } from "@/lib/wealth";
import { Pill } from "@/components/ui/Pill";
import { cardClass } from "@/lib/ui";

interface Props {
  holding: HoldingValue;
  portfolioId: string;
  region?: string;
  householdCurrency: string;
}

export function HoldingCard({ holding, portfolioId, region, householdCurrency }: Props) {
  const isPositive = (holding.gainLoss ?? 0) >= 0;
  const { gainLoss } = holding;
  const hasGainLoss = gainLoss != null;
  // Gain/loss is in the portfolio's currency; when the price is in another,
  // show the value in the portfolio's currency too, so the two compare.
  const showPortfolioValue = holding.currency !== holding.costCurrency;

  return (
    <Link
      href={`/wealth/portfolios/${portfolioId}/holdings/${holding.holdingId}`}
      className={cardClass({ interactive: true }, "block")}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium truncate">{holding.ticker}</p>
          {holding.name && (
            <p className="text-xs text-muted truncate">{holding.name}</p>
          )}
        </div>
        <Pill tone="plain">
          {ASSET_CLASS_LABELS[holding.assetClass] ?? holding.assetClass}
        </Pill>
      </div>

      {/* #403 — min-w-0 lets the grid cells shrink (they default to min-width:auto);
          formatted amounts join the code with a no-break space, so the dd's also
          need flex-wrap/wrap-anywhere to break instead of overflowing the card. */}
      <dl className="mt-3 grid grid-cols-2 gap-3">
        <div className="min-w-0">
          <dt className="text-xs text-muted">Units</dt>
          <dd className="text-sm font-medium">{formatNumber(holding.unitsHeld, region)}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted">Current price</dt>
          <dd className="flex flex-wrap items-center gap-1 text-sm font-medium wrap-anywhere">
            {holding.currentPrice != null
              ? formatCurrency(holding.currentPrice, holding.currency, undefined, region, mixedCurrencyOptions(holding.currency, householdCurrency))
              : <span className="text-muted">No price</span>}
            {holding.changePct != null && (
              <span className={`text-xs ${holding.changePct >= 0 ? "text-success" : "text-danger"}`}>
                {holding.changePct >= 0 ? "+" : ""}{holding.changePct.toFixed(2)}%
              </span>
            )}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted">Market value</dt>
          <dd className="text-sm font-medium wrap-anywhere">
            {holding.currentValue != null ? formatCurrency(holding.currentValue, holding.currency, undefined, region, mixedCurrencyOptions(holding.currency, householdCurrency)) : "—"}
          </dd>
          {showPortfolioValue && holding.portfolioValue != null && (
            <dd className="text-xs text-muted">
              {formatCurrency(holding.portfolioValue, holding.costCurrency, undefined, region, mixedCurrencyOptions(holding.costCurrency, householdCurrency))}
            </dd>
          )}
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted">Gain / loss</dt>
          <dd className={`flex flex-wrap items-center gap-0.5 text-sm font-medium wrap-anywhere ${hasGainLoss ? (isPositive ? "text-success" : "text-danger") : "text-muted"}`}>
            {gainLoss != null ? (
              <>
                {isPositive ? <TrendingUp size={16} /> : <TrendingDown size={16} />}
                {isPositive ? "+" : ""}
                {formatCurrency(gainLoss, holding.costCurrency, undefined, region, mixedCurrencyOptions(holding.costCurrency, householdCurrency))}
                {holding.gainLossPct != null && (
                  <span className="ml-1 text-xs">
                    ({isPositive ? "+" : ""}{holding.gainLossPct.toFixed(1)}%)
                  </span>
                )}
              </>
            ) : holding.unpricedReason === "NO_FX" ? (
              <span>No exchange rate</span>
            ) : (
              <><Minus size={16} />—</>
            )}
          </dd>
        </div>
      </dl>
    </Link>
  );
}
