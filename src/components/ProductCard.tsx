import Link from "next/link";
import type { ProductModel } from "@/generated/prisma/models";
import { ExpiryBadge } from "@/components/ExpiryBadge";
import { formatCurrency, formatDate } from "@/lib/utils";
import { headlineEntry, warrantyDue, type DueContext } from "@/lib/dueRecords";
import { labelNamesDate } from "@/lib/dueLabel";
import { cardClass } from "@/lib/ui";

export function ProductCard({
  product,
  due,
  dateFormat,
  region,
  missing,
  href,
  noEndDate = "No warranty end date",
}: {
  product: ProductModel & { _count?: { documents: number } };
  /** #384 — the household's today and default thresholds, for the Due policy. */
  due: DueContext;
  dateFormat?: string;
  region?: string;
  /** #395 — which key details are missing, shown when the list is filtered to them. */
  missing?: string[];
  /** #380 — an Item's own page, and what to say when it has no Warranty. */
  href?: string;
  noEndDate?: string;
}) {
  const entry = headlineEntry(warrantyDue(product, due));
  // #944 — the badge already reads "Ends 14 Nov 2028" or "No warranty end date", so the line below doesn't repeat it.
  const badgeSaysIt = entry ? labelNamesDate(entry) : !product.warrantyEndDate;

  return (
    <Link
      href={href ?? `/products/${product.id}`}
      className={cardClass({ interactive: true }, "block min-w-0")}
    >
      <div className="flex items-start justify-between gap-3 text-scaled:flex-wrap">
        <p className="min-w-0 truncate text-sm text-muted">
          {product.manufacturer ?? product.vendor ?? (href ? "Item" : "Warranty")}
        </p>
        <ExpiryBadge entry={entry} empty={noEndDate} />
      </div>
      {/* #944 — below the badge, not beside it, so the description has the card's full width. */}
      <p className="line-clamp-2 font-medium" title={product.description}>
        {product.description}
      </p>
      {product.serialNumber && <p className="truncate text-sm text-muted">S/N: {product.serialNumber}</p>}

      {/* #774: wraps between values, never inside one, with a gap between them. */}
      {(!badgeSaysIt || product.price != null) && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted">
          {!badgeSaysIt && (
            <span>
              {product.warrantyEndDate ? (
                <>
                  Warranty ends <span className="whitespace-nowrap">{formatDate(product.warrantyEndDate, dateFormat)}</span>
                </>
              ) : (
                noEndDate
              )}
            </span>
          )}
          {product.price != null && (
            <span className="ml-auto whitespace-nowrap">{formatCurrency(product.price, product.currency, undefined, region)}</span>
          )}
        </div>
      )}

      {missing && missing.length > 0 && (
        <p className="mt-1 text-xs font-medium text-muted">{missing.join(" · ")}</p>
      )}

      {product._count != null && product._count.documents > 0 && (
        <p className="mt-1 text-xs text-muted">
          {product._count.documents} {product._count.documents === 1 ? "doc" : "docs"}
        </p>
      )}
    </Link>
  );
}
