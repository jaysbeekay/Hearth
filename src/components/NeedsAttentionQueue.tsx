import { Fragment } from "react";
import Link from "next/link";
import { AlertCircle, Ban } from "lucide-react";
import { setContractStatus } from "@/lib/actions/contracts";
import { StillNeededButton } from "@/components/StillNeededButton";
import { ConfirmForm } from "@/components/ConfirmForm";
import { ExpiryBadge } from "@/components/ExpiryBadge";
import { UnlessOnForThisPhone } from "@/components/OnForThisPhone";
import { StatusPill } from "@/components/StatusPill";
import { DismissibleRow } from "@/components/DismissibleRow";
import { SnoozeButton } from "@/components/SnoozeButton";
import type { AttentionItem } from "@/lib/needsAttention";
import { ONLY_THIS_PHONE } from "@/lib/notifications/reminderSummary";
import { contractStatusConfirm } from "@/lib/contractStatusConfirm";
import { Card } from "@/components/ui/Card";
import { buttonClass, emptyStateClass, inlineLinkClass, tapAreaClass } from "@/lib/ui";

// Same key NotificationNudgeBanner used, so a household that already
// dismissed that banner doesn't see the equivalent queue row reappear.
const REMINDER_NUDGE_DISMISS_KEY = "hearth:notification-nudge-dismissed";

// Everything in the household that needs acting on, split into what's Due
// (a Due entry inside its due-soon window or overdue, most pressing first)
// and Housekeeping (records to
// tidy and setup gaps) so a deadline is never buried under tidying (#357).
export function NeedsAttentionQueue({
  due,
  housekeeping,
  canWrite = true,
  next,
}: {
  due: AttentionItem[];
  housekeeping: AttentionItem[];
  /** False for a READONLY member: rows stay links to the record, without their action buttons (#400). */
  canWrite?: boolean;
  /** #943 — the first dated entry ahead, shown while nothing is Due. */
  next?: { title: string; href: string; date: string } | null;
}) {
  return (
    <div className="space-y-6">
      <section className="space-y-2" aria-labelledby="attention-due" data-focus-list>
        <h3 id="attention-due" className="text-sm font-medium">
          Due <span className="font-normal text-muted">({due.length})</span>
        </h3>
        {due.length === 0 ? (
          <div className={emptyStateClass("space-y-1")}>
            <p>Nothing due.</p>
            {next && (
              <p>
                Next is{" "}
                <Link href={next.href} className={inlineLinkClass}>
                  {next.title}
                </Link>{" "}
                on {next.date}.
              </p>
            )}
          </div>
        ) : (
          <AttentionList items={due} canWrite={canWrite} />
        )}
      </section>

      {housekeeping.length > 0 && (
        <section className="space-y-2" aria-labelledby="attention-housekeeping" data-focus-list>
          <h3 id="attention-housekeeping" className="text-sm font-medium">
            To update <span className="font-normal text-muted">({housekeeping.length})</span>
          </h3>
          <AttentionList items={housekeeping} canWrite={canWrite} />
        </section>
      )}
    </div>
  );
}

function AttentionList({ items, canWrite }: { items: AttentionItem[]; canWrite: boolean }) {
  return (
    <ul className="space-y-2">
      {items.map((item) => {
        const badge = (
          <>
            <AlertCircle size={16} aria-hidden />
            {item.badge}
          </>
        );
        const row = (
          <Card as="li" data-focus-row className="flex flex-wrap items-center gap-3 md:flex-nowrap">
            <Link href={item.href} className={`min-w-0 flex-1 hover:underline ${tapAreaClass}`}>
              <p className="truncate text-sm font-medium">
                {item.id === "system-reminders-member" ? (
                  <UnlessOnForThisPhone label={ONLY_THIS_PHONE} offLabel={item.title}>{item.title}</UnlessOnForThisPhone>
                ) : (
                  item.title
                )}
              </p>
              {item.subtitle && (
                <p className="text-xs break-words text-muted">{item.subtitle}</p>
              )}
            </Link>

            {/* Zero-content, full-width flex item: forces the badge and
                action buttons below onto a new line on narrow screens,
                without touching Link's own min-w-0/truncate sizing — wrapping
                Icon+Link in a flex div to carry that basis-full instead grows
                the whole row past the viewport, since it breaks the
                min-content chain truncate relies on to shrink. Collapses to
                nothing at md, where the row is single-line anyway. */}
            <div className="basis-full md:hidden" aria-hidden />

            {item.entry && <ExpiryBadge entry={item.entry} />}
            {item.noDocument && (
              <StatusPill status="housekeeping">No document</StatusPill>
            )}
            {item.badge && (
              // #412 — Housekeeping (Needs review, Not configured, Reminder
              // failed) is neutral, as on the detail banner: colour is kept
              // for Overdue and Due soon.
              <StatusPill status={item.badge === "Needs review" ? "needs-review" : "housekeeping"}>
                {item.id === "system-reminders" || item.id === "system-reminders-member" ? (
                  <UnlessOnForThisPhone>{badge}</UnlessOnForThisPhone>
                ) : (
                  badge
                )}
              </StatusPill>
            )}

            {(canWrite || item.forEveryone) && (
              // #897: on a phone the buttons wrap when they don't fit on one line.
              <div className="flex flex-wrap items-center gap-2 md:shrink-0">
                {item.cancelContractId && (
                  <ConfirmForm
                    action={setContractStatus.bind(null, item.cancelContractId, "CANCELLED")}
                    {...contractStatusConfirm(false)}
                    ariaLabel={`Mark cancelled: ${item.title}`}
                    className={buttonClass("secondary")}
                  >
                    {/* The longer label (#938) fits a phone's row without its icon. */}
                    <Ban size={16} className="hidden sm:block" />
                    Mark cancelled
                  </ConfirmForm>
                )}
                {item.snooze && (
                  <SnoozeButton kind={item.snooze.kind} recordId={item.snooze.recordId} title={item.title} />
                )}
                {item.stillNeededContractId && (
                  <StillNeededButton contractId={item.stillNeededContractId} title={item.title} />
                )}
                {item.action && (
                  <Link
                    href={item.action.href}
                    className={buttonClass("secondary")}
                  >
                    {item.action.label}
                  </Link>
                )}
              </div>
            )}
          </Card>
        );

        if (item.id === "system-reminders") {
          return (
            <DismissibleRow key={item.id} dismissKey={REMINDER_NUDGE_DISMISS_KEY}>
              {row}
            </DismissibleRow>
          );
        }
        // A plain fragment, not a <div> — <ul> can only contain <li> directly,
        // and a wrapping element here would break that.
        return <Fragment key={`${item.kind}-${item.id}`}>{row}</Fragment>;
      })}
    </ul>
  );
}
