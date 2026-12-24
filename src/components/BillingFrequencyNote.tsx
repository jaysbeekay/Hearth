import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { buttonClass } from "@/lib/ui";

/**
 * #937 — under a Billing frequency left at Not set beside a cost, on the
 * Contract review card. Only a note: it never blocks saving. Give the select
 * the same `id` as its aria-describedby.
 */
export function BillingFrequencyNote({ id }: { id: string }) {
  return (
    <p id={id} className="mt-1 text-xs text-muted">
      Without a billing frequency, this cost isn&apos;t counted in Spending.
    </p>
  );
}

/** On a saved Contract whose cost has no billing frequency. */
export function AddBillingFrequencyCard({ editHref, canWrite }: { editHref: string; canWrite: boolean }) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm">
        There&apos;s no billing frequency, so this cost isn&apos;t counted in Spending or the dashboard&apos;s monthly
        total.
      </p>
      {canWrite && (
        <Link href={editHref} className={buttonClass("secondary")}>
          Add billing frequency
        </Link>
      )}
    </Card>
  );
}
