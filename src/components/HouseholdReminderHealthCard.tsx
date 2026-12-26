import Link from "next/link";
import { BellRing, AlertTriangle, CheckCircle2 } from "lucide-react";
import { Timestamp } from "@/components/Timestamp";
import type { HouseholdReminderHealth } from "@/lib/notifications/health";
import { Card } from "@/components/ui/Card";
import { bannerClass, inlineLinkClass, sectionHeadingClass } from "@/lib/ui";
import { UnlessOnForThisPhone } from "@/components/OnForThisPhone";
import { channelSummary, NOTIFICATIONS_OFF, ONLY_THIS_PHONE, TURN_ON_REMINDERS } from "@/lib/notifications/reminderSummary";

function pushSummary({ total, failing }: HouseholdReminderHealth["pushDevices"]) {
  const devices = `${total} ${total === 1 ? "device" : "devices"}`;
  return failing > 0 ? `${devices}, ${failing} failing` : devices;
}

// Household-wide rollup of the per-record ReminderHealthCard signals (#292)
// — confirms "reminders are actually working" from one place, and surfaces
// which soon-to-expire records have no working path to a delivered
// reminder, without opening each one individually.
export function HouseholdReminderHealthCard({
  health,
  appUrlConfigured = true,
  onSetupPage = false,
}: {
  health: HouseholdReminderHealth;
  /** #352 — without APP_URL, reminders can't link back to the record. */
  appUrlConfigured?: boolean;
  /** On the Turn on reminders page, which needs no link to itself (#809). */
  onSetupPage?: boolean;
}) {
  return (
    <Card as="section" className="space-y-4">
      <div>
        <h2 className={sectionHeadingClass("flex items-center gap-2")}>
          <BellRing size={16} className="text-muted" aria-hidden />
          Reminders
        </h2>
        <p className="mt-0.5 text-xs text-muted">
          Whether the household&apos;s reminders are getting through.
        </p>
      </div>

      <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
        <div className="min-w-0">
          <dt className="text-xs text-muted">Delivery channel</dt>
          <dd className="text-sm font-medium">{channelSummary(health.channels)}</dd>
        </div>
        {health.pushDevices.total > 0 && (
          <div className="min-w-0">
            <dt className="text-xs text-muted">Push</dt>
            <dd className={`text-sm font-medium ${health.pushDevices.failing > 0 ? "text-danger" : ""}`}>
              {pushSummary(health.pushDevices)}
            </dd>
          </div>
        )}
        <div className="min-w-0">
          <dt className="text-xs text-muted">Status</dt>
          <dd className="flex items-center gap-1.5 text-sm font-medium">
            {health.deliveryReady ? (
              <>
                <CheckCircle2 size={16} className="text-success" aria-hidden />
                Ready
              </>
            ) : (
              <>
                <AlertTriangle size={16} className="text-muted" aria-hidden />
                Not configured
              </>
            )}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted">Last activity</dt>
          <dd className="text-sm font-medium">
            {health.lastActivityAt ? <Timestamp value={health.lastActivityAt} /> : "Never"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted">Sent (30 days)</dt>
          <dd className="text-sm font-medium">{health.recentSent}</dd>
        </div>
        <div className="min-w-0">
          <dt className="text-xs text-muted">Failed (30 days)</dt>
          <dd className={`text-sm font-medium ${health.recentFailed > 0 ? "text-danger" : ""}`}>
            {health.recentFailed}
          </dd>
        </div>
      </dl>

      {health.deliveryReady && !appUrlConfigured && (
        <p className={bannerClass("neutral", "flex items-start gap-2")}>
          <AlertTriangle size={16} className="mt-1 shrink-0" aria-hidden />
          Reminders can&apos;t link to the record they&apos;re about until the server&apos;s
          APP_URL is set to the address you open Hearth on.
        </p>
      )}

      {health.memberState === "others-only" && (
        <UnlessOnForThisPhone className="block text-sm" label={`${ONLY_THIS_PHONE}.`} offLabel={NOTIFICATIONS_OFF}>
          <p className={bannerClass("neutral", "flex items-start gap-2")}>
            <AlertTriangle size={16} className="mt-1 shrink-0" aria-hidden />
            Other members get reminders, but you don&apos;t yet. Turn on notifications on this device,
            or reminder emails if email is set up.
          </p>
        </UnlessOnForThisPhone>
      )}

      {!health.deliveryReady ? (
        <p className={bannerClass("neutral", "flex items-start gap-2")}>
          <AlertTriangle size={16} className="mt-1 shrink-0" aria-hidden />
          <span>
            Reminders can&apos;t be delivered yet. Turn on notifications on a device, or set up
            email.
            {!onSetupPage && (
              <>
                {" "}
                <Link href={TURN_ON_REMINDERS.href} className={inlineLinkClass}>
                  {TURN_ON_REMINDERS.label}
                </Link>
              </>
            )}
          </span>
        </p>
      ) : health.uncovered.length > 0 ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">
            {health.uncovered.length} record{health.uncovered.length === 1 ? "" : "s"} due within
            90 days {health.uncovered.length === 1 ? "has" : "have"} no working reminder coverage:
          </p>
          <ul className="space-y-1 pointer-coarse:space-y-0">
            {health.uncovered.map((item, i) => (
              <li key={i} className="flex items-center justify-between gap-2 text-sm text-scaled:flex-wrap">
                <Link href={item.href} className="min-w-0 truncate text-accent hover:underline pointer-coarse:py-3">
                  {item.title}
                </Link>
                <span className="shrink-0 text-xs text-muted">{item.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-sm text-success">
          <CheckCircle2 size={16} aria-hidden />
          Every record due within 90 days has working reminder coverage.
        </p>
      )}
    </Card>
  );
}
