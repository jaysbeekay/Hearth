import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { after } from "next/server";
import { Pencil, Trash2, Plus } from "lucide-react";
import { addDocumentAction } from "@/lib/actions/documents";
import { formatCurrency, formatDate, formatNumber, mixedCurrencyOptions } from "@/lib/utils";
import { deleteHolding, deleteTrade, restoreTrade } from "@/lib/actions/wealth";
import { DocumentList } from "@/components/DocumentList";
import { ConfirmForm } from "@/components/ConfirmForm";
import { DetailOverflowMenu } from "@/components/DetailOverflowMenu";
import { AddDocumentButton } from "@/components/AddDocumentButton";
import { ASSET_CLASS_LABELS, TRADE_TYPE_LABELS, COST_METHOD_LABELS } from "@/lib/validation/wealth";
import { getUserPreferences } from "@/lib/userPreferences";
import { getHouseholdCurrency } from "@/lib/appSettings";
import { holdingView } from "@/lib/views/holdingView";
import { auth } from "@/lib/auth";
import { canWrite as sessionCanWrite } from "@/lib/readOnly";
import { BackLink } from "@/components/BackLink";
import { Card } from "@/components/ui/Card";
import { Pill } from "@/components/ui/Pill";
import { cardClass, buttonClass, emptyStateClass, menuItemClass, sectionHeadingClass } from "@/lib/ui";
import { PageShell } from "@/components/ui/PageShell";

export const metadata: Metadata = { title: "Holding" };

interface SvgChartProps {
  points: { date: Date; value: number }[];
  currency: string;
  dateFormat?: string;
  region?: string;
  householdCurrency: string;
}

function PerformanceChart({ points, currency, dateFormat, region, householdCurrency }: SvgChartProps) {
  if (points.length < 2) return null;

  const W = 600;
  const H = 160;
  const PAD = { top: 12, right: 8, bottom: 28, left: 56 };
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;

  const minT = points[0].date.getTime();
  const maxT = points[points.length - 1].date.getTime();
  const values = points.map((p) => p.value);
  const minV = Math.min(...values);
  const maxV = Math.max(...values);
  const vRange = maxV - minV || 1;

  function px(p: { date: Date; value: number }) {
    return {
      x: PAD.left + ((p.date.getTime() - minT) / (maxT - minT)) * innerW,
      y: PAD.top + innerH - ((p.value - minV) / vRange) * innerH,
    };
  }

  const coords = points.map(px);
  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");

  // area fill — close path along bottom
  const areaPath =
    `M ${coords[0].x.toFixed(1)},${(PAD.top + innerH).toFixed(1)} ` +
    coords.map((c) => `L ${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ") +
    ` L ${coords[coords.length - 1].x.toFixed(1)},${(PAD.top + innerH).toFixed(1)} Z`;

  const lastPoint = points[points.length - 1];
  const firstPoint = points[0];
  const isPositive = lastPoint.value >= firstPoint.value;
  const lineColor = isPositive ? "var(--color-success)" : "var(--color-danger)";

  // Y-axis labels (4 ticks)
  const yTicks = [0, 0.33, 0.67, 1].map((f) => ({
    value: minV + f * vRange,
    y: PAD.top + innerH - f * innerH,
  }));

  // X-axis labels (first + last + any year boundary in between)
  const xLabels: { label: string; x: number }[] = [];
  xLabels.push({ label: formatDate(firstPoint.date, dateFormat).slice(0, 7), x: PAD.left });
  xLabels.push({
    label: formatDate(lastPoint.date, dateFormat).slice(0, 7),
    x: PAD.left + innerW,
  });

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full"
      style={{ height: H, overflow: "visible" }}
      aria-label="Portfolio value over time"
    >
      <defs>
        <linearGradient id="areaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={lineColor} stopOpacity="0.18" />
          <stop offset="100%" stopColor={lineColor} stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {/* grid lines */}
      {yTicks.map((t, i) => (
        <line
          key={i}
          x1={PAD.left}
          y1={t.y}
          x2={PAD.left + innerW}
          y2={t.y}
          stroke="currentColor"
          strokeOpacity="0.08"
          strokeWidth="1"
        />
      ))}

      {/* area fill */}
      <path d={areaPath} fill="url(#areaGrad)" />

      {/* price line */}
      <polyline
        points={polyline}
        fill="none"
        stroke={lineColor}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />

      {/* end-point dot */}
      <circle
        cx={coords[coords.length - 1].x}
        cy={coords[coords.length - 1].y}
        r="3"
        fill={lineColor}
      />

      {/* y-axis labels */}
      {yTicks.map((t, i) => (
        <text
          key={i}
          x={PAD.left - 6}
          y={t.y + 4}
          textAnchor="end"
          fontSize="10"
          fill="currentColor"
          fillOpacity="0.45"
        >
          {formatCurrency(t.value, currency, 0, region, mixedCurrencyOptions(currency, householdCurrency))}
        </text>
      ))}

      {/* x-axis labels */}
      {xLabels.map((l, i) => (
        <text
          key={i}
          x={l.x}
          y={H - 6}
          textAnchor={i === 0 ? "start" : "end"}
          fontSize="10"
          fill="currentColor"
          fillOpacity="0.45"
        >
          {l.label}
        </text>
      ))}
    </svg>
  );
}

export default async function HoldingPage({
  params,
}: {
  params: Promise<{ id: string; hId: string }>;
}) {
  const { id: portfolioId, hId: holdingId } = await params;
  const canWrite = sessionCanWrite(await auth());

  // #675 — the view decides what the page shows; the page only renders it.
  const [view, { dateFormat, region }, householdCurrency] = await Promise.all([
    holdingView(portfolioId, holdingId),
    getUserPreferences(),
    getHouseholdCurrency(),
  ]);
  if (!view) notFound();
  const {
    holding,
    trashedLinks,
    priceEntry,
    crypto,
    currency,
    costCurrency,
    units,
    cost,
    todaysRate,
    currentPrice,
    currentValue,
    gainLoss,
    gainLossPct,
    unpricedReason,
    tracksHistory,
    chartPoints,
    chartStartsLate,
    tradesDesc,
  } = view;
  if (view.backfillHistory) after(view.backfillHistory);

  return (
    <PageShell width="detail">
      <div>
        <BackLink href={`/wealth/portfolios/${portfolioId}`} label={holding.portfolio.name} />
        <div className="mt-1 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-medium">{holding.ticker}</h1>
            {holding.name && <p className="text-sm text-muted">{holding.name}</p>}
            <p className="mt-0.5 text-xs text-muted">{ASSET_CLASS_LABELS[holding.assetClass] ?? holding.assetClass}{holding.exchange ? ` · ${holding.exchange}` : ""}</p>
          </div>
          <div className="flex items-center gap-2">
            {canWrite && (
              <>
                <Link
                  href={`/wealth/portfolios/${portfolioId}/holdings/${holdingId}/edit`}
                  className={buttonClass("secondary")}
                >
                  <Pencil size={16} />
                  Edit
                </Link>
                {/* #406 — destructive actions live in the ⋮ menu, as on other record pages. */}
                <DetailOverflowMenu>
                  <ConfirmForm
                    action={deleteHolding.bind(null, portfolioId, holdingId)}
                    confirmText={`Delete ${holding.ticker} and all its trades? This cannot be undone.`}
                    actionLabel={`Delete ${holding.ticker}`}
                    className={menuItemClass({ destructive: true })}
                  >
                    <Trash2 size={16} />
                    Delete
                  </ConfirmForm>
                </DetailOverflowMenu>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Position summary */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Card>
          <p className="text-xs text-muted">Units held</p>
          <p className="mt-1 text-xl font-medium">
            {formatNumber(units, region)}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Current price</p>
          <p className="mt-1 text-xl font-medium">
            {currentPrice != null ? formatCurrency(currentPrice, currency, undefined, region, mixedCurrencyOptions(currency, householdCurrency)) : <span className="text-muted">No price</span>}
          </p>
          {currentPrice != null && priceEntry?.changePct != null && (
            <p className={`text-xs ${priceEntry.changePct >= 0 ? "text-success" : "text-danger"}`}>
              {priceEntry.changePct >= 0 ? "+" : ""}{priceEntry.changePct.toFixed(2)}% today
            </p>
          )}
        </Card>
        <Card>
          <p className="text-xs text-muted">Market value</p>
          <p className="mt-1 text-xl font-medium">
            {currentValue != null ? formatCurrency(currentValue, currency, undefined, region, mixedCurrencyOptions(currency, householdCurrency)) : "—"}
          </p>
        </Card>
        <Card>
          <p className="text-xs text-muted">Unrealised gain/loss</p>
          <p className={`mt-1 text-xl font-medium ${gainLoss == null ? "" : gainLoss >= 0 ? "text-success" : "text-danger"}`}>
            {gainLoss != null
              ? `${gainLoss >= 0 ? "+" : ""}${formatCurrency(gainLoss, costCurrency, undefined, region, mixedCurrencyOptions(costCurrency, householdCurrency))}`
              : unpricedReason === "NO_FX"
                ? <span className="text-muted">No exchange rate</span>
                : "—"}
          </p>
          {gainLossPct != null && (
            <p className={`text-xs ${gainLossPct >= 0 ? "text-success" : "text-danger"}`}>
              ({gainLossPct >= 0 ? "+" : ""}{gainLossPct.toFixed(1)}%)
            </p>
          )}
        </Card>
      </div>

      <dl className={cardClass({}, "grid grid-cols-2 gap-4 sm:grid-cols-3")}>
        <div className="min-w-0">
          <dt className="text-xs text-muted">
            Cost basis <span className="text-muted">({COST_METHOD_LABELS[holding.portfolio.costMethod]})</span>
          </dt>
          <dd className="text-sm font-medium break-words">{cost != null ? formatCurrency(cost, costCurrency, undefined, region, mixedCurrencyOptions(costCurrency, householdCurrency)) : <span className="text-muted">No exchange rate</span>}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted">Avg cost / unit</dt>
          <dd className="text-sm font-medium break-words">
            {units > 0 && cost != null && cost > 0 ? formatCurrency(cost / units, costCurrency, undefined, region, mixedCurrencyOptions(costCurrency, householdCurrency)) : "—"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted">Trades</dt>
          <dd className="text-sm font-medium">{holding.trades.length}</dd>
        </div>
      </dl>
      {todaysRate && (
        <p className="text-xs text-muted">Cost uses today&apos;s exchange rate for trades with no FX rate entered.</p>
      )}

      {/* Performance chart */}
      {chartPoints.length >= 2 && (
        <Card as="section">
          <h2 className={sectionHeadingClass("mb-4")}>Performance since first purchase</h2>
          <PerformanceChart points={chartPoints} currency={currency} dateFormat={dateFormat} region={region} householdCurrency={householdCurrency} />
          {chartStartsLate && (
            <p className="mt-2 text-xs text-muted">Chart shows prices from {formatDate(chartPoints[0].date, dateFormat)}.</p>
          )}
        </Card>
      )}
      {chartPoints.length < 2 && tracksHistory && holding.trades.length > 0 && units > 0 && (
        <p className="text-sm text-muted">No price history yet. It is fetched in the background; refresh in a moment to see the chart.</p>
      )}

      {/* Trade history */}
      <section className="space-y-3" data-focus-list>
        <div className="flex items-center justify-between">
          <h2 className={sectionHeadingClass()}>Trade history</h2>
          {canWrite && (
            <Link
              href={`/wealth/portfolios/${portfolioId}/holdings/${holdingId}/trades/new`}
              className={buttonClass("secondary")}
            >
              <Plus size={16} />
              Add trade
            </Link>
          )}
        </div>

        {tradesDesc.length === 0 ? (
          <p className={emptyStateClass()}>
            No trades yet.
          </p>
        ) : (
          <div className="space-y-3">
            {tradesDesc.map((trade) => {
              // A crypto Trade's stored close came from Yahoo before #404
              // (another asset's price), so it isn't shown.
              const marketClose = crypto ? null : trade.marketPriceOnDate;
              const slippage =
                marketClose != null
                  ? ((trade.pricePerUnit - marketClose) / marketClose) * 100
                  : null;

              return (
                <Card key={trade.id} data-focus-row>
                  <div className="flex items-start justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <Pill tone="plain">
                        {TRADE_TYPE_LABELS[trade.type] ?? trade.type}
                      </Pill>
                      <div>
                        <p className="text-sm font-medium">
                          {formatNumber(trade.units, region)} units @ {formatCurrency(trade.pricePerUnit, trade.currency, undefined, region, mixedCurrencyOptions(trade.currency, householdCurrency))}
                        </p>
                        <p className="text-xs text-muted">
                          {formatDate(trade.date, dateFormat)}
                          {trade.fees != null && ` · fees ${formatCurrency(trade.fees, trade.currency, undefined, region, mixedCurrencyOptions(trade.currency, householdCurrency))}`}
                        </p>
                        {marketClose != null && (
                          <p className="mt-0.5 text-xs text-muted">
                            Market close {formatDate(trade.date, dateFormat)}: {formatCurrency(marketClose, trade.currency, undefined, region, mixedCurrencyOptions(trade.currency, householdCurrency))}
                            {slippage != null && (
                              <span className={`ml-1 ${Math.abs(slippage) < 0.5 ? "text-muted" : slippage > 0 ? "text-danger" : "text-success"}`}>
                                ({slippage > 0 ? "+" : ""}{slippage.toFixed(2)}% vs close)
                              </span>
                            )}
                          </p>
                        )}
                        {trade.notes && <p className="mt-1 text-xs text-foreground">{trade.notes}</p>}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {canWrite && (
                        <>
                          <Link
                            href={`/wealth/portfolios/${portfolioId}/holdings/${holdingId}/trades/${trade.id}/edit`}
                            className={buttonClass("secondary", { icon: true })}
                            title="Edit trade"
                          >
                            <Pencil size={16} />
                          </Link>
                          <DetailOverflowMenu label={`More actions for trade ${formatDate(trade.date, dateFormat)}`}>
                            <ConfirmForm
                              removesRow
                              action={deleteTrade.bind(null, holdingId, trade.id)}
                              undo={{ action: restoreTrade.bind(null, trade.id) }}
                              offline={{
                                entity: "trade",
                                entityId: trade.id,
                                parentId: holdingId,
                                label: `Delete trade: ${holding.ticker} ${formatDate(trade.date, dateFormat)}`,
                              }}
                              confirmText="Delete this trade? Its documents are kept, and you can restore it within 30 days from Household settings → Recently deleted."
                              className={menuItemClass({ destructive: true })}
                            >
                              <Trash2 size={16} />
                              Delete
                            </ConfirmForm>
                          </DetailOverflowMenu>
                        </>
                      )}
                    </div>
                  </div>

                  {(canWrite || trade.documents.length > 0) && (
                    <div className="mt-3 space-y-2 border-t border-border pt-3">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-medium">Documents</h3>
                        {canWrite && (
                          <AddDocumentButton
                            action={addDocumentAction.bind(null, "TRADE", trade.id)}
                            recordName={`trade ${formatDate(trade.date, dateFormat)}`}
                          />
                        )}
                      </div>
                      {trade.documents.length > 0 && (
                        <DocumentList
                          kind="TRADE"
                          ownerId={trade.id}
                          ownerName={`trade ${formatDate(trade.date, dateFormat)}`}
                          documents={trade.documents}
                          trashedLinks={trashedLinks.get(trade.id)}
                        />
                      )}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </PageShell>
  );
}
