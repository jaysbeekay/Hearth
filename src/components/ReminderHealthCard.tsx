import Link from "next/link";
import { BellOff, BellRing, AlertTriangle, CheckCircle2, ChevronDown } from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import { Timestamp } from "@/components/Timestamp";
import { TestConnectionButton } from "@/components/TestConnectionButton";
import { UnlessOnForThisPhone } from "@/components/OnForThisPhone";
import { WriteOnly } from "@/components/CanWriteProvider";
import { sendTestReminder, type TestReminderTarget } from "@/lib/actions/reminders";
import type { ReminderHealth } from "@/lib/notifications/health";
import { Card } from "@/components/ui/Card";
import {
  channelLabel,
  channelSummary,
  NOTIFICATIONS_OFF,
  reminderSummary,
  TURN_ON_REMINDERS,
  type ReminderTone,
} from "@/lib/notifications/reminderSummary";
import { describeThresholds } from "@/lib/notifications/thresholds";
import { inlineLinkClass, sectionHeadingClass, tapAreaClass } from "@/lib/ui";

/** One dated thing a card reports on: a record's single date, or one of a Vehicle's three. */
export interface ReminderHealthEntry {
  /**
   * Shown before the line when a card covers several dates ("Registration"),
   * and then required: it's each row's key. A single-date card leaves it out.
   */
  label?: string;
  health: ReminderHealth;
  /** #352 — the record whose real reminder "Send test reminder" sends. */
  testTarget?: TestReminderTarget;
}

const TONE_TEXT = new Map<ReminderTone, string>([
  ["neutral", "text-foreground"],
  ["warning", "text-warning"],
  ["danger", "text-danger"],
]);

function HealthGrid({ health, dateFormat }: { health: ReminderHealth; dateFormat?: string | null }) {
  // #806 — the card's line already says why no Reminder can go out, and
  // thresholds beside "Enabled: No" read as a contradiction.
  const canGoOut = health.enabled || health.onHold || health.snoozedUntil != null;
  return (
    <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
      {canGoOut && (
        <div className="min-w-0">
          <dt className="text-xs text-muted">Enabled</dt>
          <dd className="text-sm font-medium">
            {/* #387 — a record that Needs review holds its Reminders until it's confirmed. */}
            {health.onHold
              ? "On hold until reviewed"
              : health.snoozedUntil
                ? `Snoozed until ${formatDate(health.snoozedUntil, dateFormat)}`
                : "Yes"}
          </dd>
        </div>
      )}
      <div className="min-w-0">
        <dt className="text-xs text-muted">Next reminder</dt>
        <dd className="text-sm font-medium">
          {health.nextReminder?.kind === "next-check"
            ? "On the next check"
            : health.nextReminder
              ? formatDate(health.nextReminder.date, dateFormat)
              : "—"}
        </dd>
      </div>
      {canGoOut && (
        <div className="min-w-0">
          <dt className="text-xs text-muted">Reminds you</dt>
          <dd className="text-sm font-medium">
            {health.thresholds.length > 0 ? `${describeThresholds(health.thresholds)} before` : "—"}
          </dd>
        </div>
      )}
      <div className="min-w-0">
        <dt className="text-xs text-muted">Last sent</dt>
        <dd className="text-sm font-medium">
          {health.lastSent ? (
            <>
              <Timestamp value={health.lastSent.sentAt} /> ({channelLabel(health.lastSent.channel)})
            </>
          ) : (
            "Never"
          )}
        </dd>
      </div>
      {health.lastFailure && (
        <div className="col-span-2 min-w-0 md:col-span-3">
          <dt className="text-xs text-danger">Last failure</dt>
          <dd className="text-sm font-medium text-danger">
            <Timestamp value={health.lastFailure.sentAt} /> via {channelLabel(health.lastFailure.channel)}
            {health.lastFailure.error ? ` — ${health.lastFailure.error}` : ""}
          </dd>
        </div>
      )}
    </dl>
  );
}

// The reminder-health block on contract, warranty, tenancy and vehicle
// detail pages — answers "will this actually remind me" and "did the last
// attempt work", not just "is a date set" (#201). #360: one line per date,
// with the household's delivery set-up said once; the full read-out and
// "Send test reminder" open on click.
export function ReminderHealthCard({
  title = "Reminders",
  health,
  testTarget,
  entries: givenEntries,
  noticePeriodHref,
  dateFormat,
}: {
  title?: string;
  /** A single-date card's health; or pass `entries` for several dates. */
  health?: ReminderHealth;
  testTarget?: TestReminderTarget;
  entries?: ReminderHealthEntry[];
  /** #806 — a Contract's notice period field, linked when that's what is missing. */
  noticePeriodHref?: string;
  dateFormat?: string | null;
}) {
  const entries = givenEntries ?? (health ? [{ health, testTarget }] : []);
  if (entries.length === 0) return null;
  // Every entry shares the same channels: those that reach this member (#800).
  const { channels, deliveryReady, memberState } = entries[0].health;
  const onlyOthers = memberState === "others-only";
  // They turned reminder emails off themselves, so that's no warning (#800).
  const off = memberState === "off";
  const anyEnabled = entries.some((e) => e.health.enabled);

  return (
    <Card>
      {/* #516 review — the heading and lines sit outside <summary>, which
          may only hold phrasing content; "Details" alone is the toggle. */}
      <div className="min-w-0 space-y-1">
        <h2 className={sectionHeadingClass("flex items-center gap-2")}>
          {anyEnabled ? (
            <BellRing size={16} className="text-muted" aria-hidden />
          ) : (
            <BellOff size={16} className="text-muted" aria-hidden />
          )}
          {title}
        </h2>
        {!deliveryReady && !off && (
          <UnlessOnForThisPhone className="text-sm" offLabel={NOTIFICATIONS_OFF}>
            <p className="flex items-center gap-1.5 text-sm text-warning">
              <AlertTriangle size={16} className="shrink-0" aria-hidden />
              <span>
                {onlyOthers ? "Other members get reminders, but you don't yet." : "Reminders can't be delivered yet."}{" "}
                <Link href={TURN_ON_REMINDERS.href} className={inlineLinkClass}>
                  {TURN_ON_REMINDERS.label}
                </Link>
              </span>
            </p>
          </UnlessOnForThisPhone>
        )}
        <ul className="space-y-0.5">
          {entries.map((entry) => {
            const { tone, text, addNoticePeriod } = reminderSummary(entry.health, dateFormat);
            return (
              <li key={entry.label ?? "only"} className={cn("text-sm", TONE_TEXT.get(tone))}>
                {entry.label && <span className="font-medium">{entry.label}: </span>}
                {text}
                {noticePeriodHref && addNoticePeriod && (
                  <WriteOnly>
                    {" "}
                    <Link href={noticePeriodHref} className={inlineLinkClass}>
                      Add notice period
                    </Link>
                  </WriteOnly>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <details className="group mt-2">
        <summary className={cn("inline-flex cursor-pointer list-none items-center gap-1 text-xs text-muted hover:text-foreground [&::-webkit-details-marker]:hidden", tapAreaClass)}>
          Details
          <ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden />
        </summary>

        <div className="mt-4 space-y-4 border-t border-border pt-4">
          <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <div className="min-w-0">
              <dt className="text-xs text-muted">Delivery channel</dt>
              <dd className="text-sm font-medium">
                {deliveryReady ? (
                  channelSummary(channels)
                ) : (
                  <UnlessOnForThisPhone label="This phone" offLabel="This phone">
                    {onlyOthers || off ? "None for you" : channelSummary(channels)}
                  </UnlessOnForThisPhone>
                )}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-xs text-muted">Delivery status</dt>
              <dd className="flex items-center gap-1.5 text-sm font-medium">
                {deliveryReady ? (
                  <>
                    <CheckCircle2 size={16} className="text-success" aria-hidden />
                    Ready
                  </>
                ) : off ? (
                  <UnlessOnForThisPhone>Off for you</UnlessOnForThisPhone>
                ) : (
                  <UnlessOnForThisPhone>
                    <AlertTriangle size={16} className="text-muted" aria-hidden />
                    {onlyOthers ? "Not set up for you" : "Not configured"}
                  </UnlessOnForThisPhone>
                )}
              </dd>
            </div>
          </dl>
          {entries.map((entry) => (
            <section key={entry.label ?? "only"} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {entry.label ? <h3 className="text-sm font-medium">{entry.label}</h3> : <span />}
                {/* #400 — sending one is a write, so read-only members see only the read-out. */}
                <WriteOnly>
                  <TestConnectionButton
                    action={
                      entry.testTarget ? sendTestReminder.bind(null, entry.testTarget) : () => sendTestReminder()
                    }
                    label={entry.label ? `Send test reminder for ${entry.label}` : "Send test reminder"}
                  />
                </WriteOnly>
              </div>
              <HealthGrid health={entry.health} dateFormat={dateFormat} />
            </section>
          ))}
        </div>
      </details>
    </Card>
  );
}
