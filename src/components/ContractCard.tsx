import Link from "next/link";
import type { ContractModel } from "@/generated/prisma/models";
import { ExpiryBadge } from "@/components/ExpiryBadge";
import { contractDue, headlineEntry, type DueContext } from "@/lib/dueRecords";
import { isCovering } from "@/lib/covers";
import {
  CATEGORY_LABELS,
  formatCurrency,
  formatDate,
} from "@/lib/utils";
import { cardClass } from "@/lib/ui";
import { formatCostPerPeriod } from "@/lib/contractTerms";
import { labelNamesDate } from "@/lib/dueLabel";

export function ContractCard({
  contract,
  due,
  dateFormat,
  region,
  missing,
}: {
  contract: ContractModel & { _count?: { documents: number }; vehicle?: { label: string } | null };
  /** #384 — the household's today and default thresholds, for the Due policy. */
  due: DueContext;
  dateFormat?: string;
  region?: string;
  /** #395 — which key details are missing, shown when the list is filtered to them. */
  missing?: string[];
}) {
  const entry = headlineEntry(contractDue(contract, due));
  const cancelled = contract.status === "CANCELLED";
  const categoryLabel = CATEGORY_LABELS[contract.category] ?? contract.category;
  // #944 — the badge already reads "Expires 1 Mar 2027" or "No end date", so the line below doesn't repeat it.
  const badgeSaysIt = !cancelled && (entry ? entry.field === "endDate" && labelNamesDate(entry) : !contract.endDate);
  const endLine = badgeSaysIt ? null : contract.endDate ? `Ends ${formatDate(contract.endDate, dateFormat)}` : "No end date";

  return (
    <Link
      href={`/contracts/${contract.id}`}
      className={cardClass({ interactive: true }, "block min-w-0")}
    >
      <div className="flex items-start justify-between gap-3">
        {/* #403 — two clamped lines in a fixed-height slot (min-h-10 = 2 × the
            text-sm line box) so long categories read in full and every card's
            header stays the same height. */}
        <p className="line-clamp-2 min-h-10 min-w-0 text-sm text-muted" title={categoryLabel}>
          {categoryLabel}
        </p>
        <ExpiryBadge entry={entry} cancelled={cancelled} />
      </div>
      {/* #944 — below the badge, not beside it, so the title has the card's full width. */}
      <p className="line-clamp-2 font-medium" title={contract.title}>
        {contract.title}
      </p>
      <p className="truncate text-sm text-muted">{contract.provider}</p>

      {(endLine || contract.cost != null) && (
        <div className="mt-3 flex items-center justify-between gap-3 text-sm text-muted text-scaled:flex-wrap">
          {endLine && <span className="min-w-0 truncate">{endLine}</span>}
          {contract.cost != null && (
            <span className="ml-auto shrink-0 whitespace-nowrap">
              {formatCostPerPeriod(formatCurrency(contract.cost, contract.currency, undefined, region), contract.billingFrequency)}
            </span>
          )}
        </div>
      )}

      {contract.vehicle && isCovering(contract) && (
        <p className="mt-1 truncate text-xs text-muted">Covers {contract.vehicle.label}</p>
      )}

      {missing && missing.length > 0 && (
        <p className="mt-1 text-xs font-medium text-muted">{missing.join(" · ")}</p>
      )}

      {contract._count != null && contract._count.documents > 0 && (
        <p className="mt-1 text-xs text-muted">
          {contract._count.documents} {contract._count.documents === 1 ? "doc" : "docs"}
        </p>
      )}
    </Link>
  );
}
