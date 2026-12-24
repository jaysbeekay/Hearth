import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { buttonClass } from "@/lib/ui";

/**
 * #789 — under an End date field left blank: Reminders count back from that
 * date. Only a note, since some records really have no known end date. Give
 * the input the same `id` as its aria-describedby.
 */
export function EndDateNote({ id }: { id: string }) {
  return (
    <p id={id} className="mt-1 text-xs text-muted">
      Without an end date, Hearth can&apos;t remind you.
    </p>
  );
}

/** #806 — whether an auto-renewing Contract lacks the notice period its Reminders need. */
export function lacksNoticePeriod(renewalType: string | null | undefined, days: string | number | null | undefined): boolean {
  return renewalType === "AUTO_RENEW" && !(Number(days) > 0);
}

/**
 * #806 — under the Notice period field, while `lacksNoticePeriod`. The notice
 * deadline counts back from the end date, so with that missing too it asks for
 * both, in place of the EndDateNote. Only a note: it never blocks saving.
 */
export function NoticePeriodNote({ id, needsEndDate }: { id: string; needsEndDate: boolean }) {
  return (
    <p id={id} className="mt-1 text-xs text-muted">
      This contract renews automatically, so Hearth reminds you before the notice deadline, not the end date. Add{" "}
      {needsEndDate ? "an end date and a notice period" : "a notice period"} to get reminders.
    </p>
  );
}

/** On a saved record with no end date, in place of its Reminders card. */
export function AddEndDateCard({ editHref, canWrite }: { editHref: string; canWrite: boolean }) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm">There&apos;s no end date, so Hearth can&apos;t remind you about this.</p>
      {canWrite && (
        <Link href={editHref} className={buttonClass("secondary")}>
          Add end date
        </Link>
      )}
    </Card>
  );
}

/** #937 — whether a cost is entered with no billing frequency, so Spending can't count it. */
export function lacksBillingFrequency(cost: string, billingFrequency: string): boolean {
  return cost.trim() !== "" && billingFrequency === "";
}

export const NO_BILLING_FREQUENCY_NOTE =
  "This cost won't count toward the dashboard's monthly total or Spending until a billing frequency is set.";

/**
 * #937 — under a Billing frequency left blank beside a cost, on the upload
 * review cards. Saving stays allowed. Give the select the same `id` as its
 * aria-describedby.
 */
export function BillingFrequencyNote({ id }: { id: string }) {
  return (
    <p id={id} className="mt-1 text-xs text-muted">
      {NO_BILLING_FREQUENCY_NOTE}
    </p>
  );
}

/** #937 — on a saved Contract with a cost but no billing frequency, which Spending can't count. */
export function AddBillingFrequencyCard({ editHref, canWrite }: { editHref: string; canWrite: boolean }) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm">
        There&apos;s no billing frequency, so this cost isn&apos;t counted in the monthly total or Spending.
      </p>
      {canWrite && (
        <Link href={editHref} className={buttonClass("secondary")}>
          Add billing frequency
        </Link>
      )}
    </Card>
  );
}
