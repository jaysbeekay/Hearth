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

/** #806 — under the Notice period field, while `lacksNoticePeriod`. Only a note: it never blocks saving. */
export function NoticePeriodNote({ id }: { id: string }) {
  return (
    <p id={id} className="mt-1 text-xs text-muted">
      This contract renews automatically, so Hearth reminds you before the notice deadline, not the end date. Add a
      notice period to get reminders.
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
