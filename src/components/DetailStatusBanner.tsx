import Link from "next/link";
import { AlertTriangle, AlertCircle, CalendarClock, Upload, RotateCw } from "lucide-react";
import { TestConnectionButton } from "@/components/TestConnectionButton";
import { WriteOnly } from "@/components/CanWriteProvider";
import { bannerEntries, type DueEntry } from "@/lib/dueRecords";
import { statusTone } from "@/lib/statusTone";
import type { ActionState } from "@/lib/actions/auth";
import { DueLabelText } from "@/components/DueLabelText";
import { SnoozeButton, SnoozedNotice } from "@/components/SnoozeButton";
import type { SnoozeKind } from "@/lib/snooze";
import { buttonClass, bannerClass } from "@/lib/ui";

const actionClass = buttonClass("secondary");

// The policy's label (in the viewer's date format, #422), plus how many days
// are left while there are some. A date that needs replacing says what
// happened; its button says what to do.
function Message({ entry, newEndDateMessage }: { entry: DueEntry; newEndDateMessage?: string }) {
  if (entry.state === "needs-new-end-date" && newEndDateMessage) return <>{newEndDateMessage}</>;
  if (entry.state !== "needs-new-end-date" && entry.daysLeft > 0) {
    return (
      <>
        <DueLabelText entry={entry} /> ({entry.daysLeft} day{entry.daysLeft === 1 ? "" : "s"} left).
      </>
    );
  }
  return (
    <>
      <DueLabelText entry={entry} />.
    </>
  );
}

// A prominent status/action area at the top of a detail page for each of
// the record's Due entries that needs acting on (#176), so the next step
// (renew, upload the missing document, or set the new end date) is visible
// right away. #384 — the entries, their states and labels come from the
// Due policy, and their colour from statusTone (#412): danger once overdue,
// warning while due soon, neutral for a date that has passed and needs a
// new one (Housekeeping) and for Needs review. Later, Ended and
// Lapsed entries show only as the badge. The needsReview row (#200) is
// independent of dates, so both render side by side when both apply.
export function DetailStatusBanner({
  entries,
  hasDocuments,
  documentsHref,
  editHref,
  renewHref = editHref,
  newEndDateHref = editHref,
  renewLabel,
  secondaryAction,
  newEndDateLabel = "Set the new end date",
  newEndDateMessage,
  needsReview,
  snooze,
  costReviewActions,
}: {
  /** The record's Due entries, as the Due policy returns them. */
  entries: DueEntry[];
  hasDocuments: boolean;
  documentsHref: string;
  editHref: string;
  /** Where Renew goes, when it isn't the edit form — a Contract's Renew form (#353). */
  renewHref?: string;
  /** Where the new-end-date action goes, when it isn't the edit form. */
  newEndDateHref?: string;
  /** The renew action on a Due row; absent when there's nothing to renew, such as a fixed-term Contract. */
  renewLabel?: string;
  /** Shown beside Renew/Upload on a Due row — e.g. contract "Mark as cancelled" (#370). */
  secondaryAction?: React.ReactNode;
  /** The action on a row whose date has passed and needs replacing. */
  newEndDateLabel?: string;
  /** That row's text in place of the policy's label, so it doesn't repeat the button. */
  newEndDateMessage?: string;
  /** #243 — the two answers to a Cost review row, in place of Renew: Still needed, and Mark as cancelled. */
  costReviewActions?: React.ReactNode;
  /** Set when extractionPending is true — some critical fields were auto-filled and haven't been confirmed yet. */
  needsReview?: { onConfirm: () => Promise<ActionState> };
  /**
   * #354 — the record, for Snooze on its first Due row. While it's Snoozed
   * (`until` set), one Snoozed notice stands in for its date rows.
   */
  snooze?: { kind: SnoozeKind; recordId: string; title: string; until: string | null; byName?: string | null };
}) {
  const snoozedUntil = snooze?.until ?? null;
  const shown = snoozedUntil ? [] : bannerEntries(entries);
  const snoozeOn = shown.find((entry) => entry.state !== "needs-new-end-date");
  if (shown.length === 0 && !needsReview && !snoozedUntil) return null;

  return (
    <div className="space-y-2">
      {snooze && snoozedUntil && (
        <SnoozedNotice kind={snooze.kind} recordId={snooze.recordId} until={snoozedUntil} byName={snooze.byName} />
      )}
      {shown.map((entry) => {
        const housekeeping = entry.state === "needs-new-end-date";
        const Icon = housekeeping ? CalendarClock : AlertTriangle;
        return (
          <div
            key={entry.field}
            className={bannerClass(statusTone(entry.state), "flex flex-wrap items-center justify-between gap-3")}
          >
            <p className="flex items-center gap-2 text-sm font-medium">
              <Icon size={16} className="shrink-0" aria-hidden />
              <span>
                <Message entry={entry} newEndDateMessage={newEndDateMessage} />
              </span>
            </p>
            {/* #400 — read-only members see the status, not the actions. */}
            <WriteOnly>
              <div className="flex flex-wrap items-center gap-2">
                {housekeeping ? (
                  <Link href={newEndDateHref} className={actionClass}>
                    <CalendarClock size={16} />
                    {newEndDateLabel}
                  </Link>
                ) : (
                  <>
                    {snooze && entry === snoozeOn && (
                      <SnoozeButton kind={snooze.kind} recordId={snooze.recordId} title={snooze.title} />
                    )}
                    {entry.field === "costReview" ? (
                      costReviewActions
                    ) : (
                      <>
                        {secondaryAction}
                        {!renewLabel ? null : hasDocuments ? (
                          <Link href={renewHref} className={actionClass}>
                            <RotateCw size={16} />
                            {renewLabel}
                          </Link>
                        ) : (
                          <Link href={documentsHref} className={actionClass}>
                            <Upload size={16} />
                            Upload document
                          </Link>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            </WriteOnly>
          </div>
        );
      })}
      {needsReview && (
        <div
          className={bannerClass(statusTone("needs-review"), "flex flex-wrap items-center justify-between gap-3")}
        >
          <p className="flex items-center gap-2 text-sm font-medium">
            <AlertCircle size={16} className="shrink-0" aria-hidden />
            Needs review. Some details were filled in automatically and haven&apos;t been confirmed
            yet. Reminders are on hold until then.
          </p>
          <WriteOnly>
            <TestConnectionButton action={needsReview.onConfirm} label="Confirm details" />
          </WriteOnly>
        </div>
      )}
    </div>
  );
}
