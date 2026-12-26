import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { env, isAppUrlConfigured } from "@/lib/env";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { calendarKindLabel, getCalendarEvents, getNextCalendarEvent, MAX_UPCOMING_DAYS } from "@/lib/calendarEvents";
import { getDueContext } from "@/lib/appSettings";
import { addDays, daysBetween, type CalendarDay } from "@/lib/duePolicy";
import { formatDate, ROLE_DESCRIPTIONS, ROLE_LABELS } from "@/lib/utils";
import { longMonthName, shortMonthName } from "@/lib/dateParts";
import { getUserPreferences } from "@/lib/userPreferences";
import { ExpiryBadge } from "@/components/ExpiryBadge";
import { CalendarSubscribeButton } from "@/components/CalendarSubscribeButton";
import { ListPageHeader } from "@/components/ListPageHeader";
import type { CalendarEvent } from "@/lib/calendarEvents";
import { cardClass, chipClass, emptyStateClass, inlineLinkClass, pillClass } from "@/lib/ui";
import { BellOff } from "lucide-react";
import { PageShell } from "@/components/ui/PageShell";
import { WelcomeBanner } from "@/components/WelcomeBanner";

export const metadata: Metadata = { title: "Upcoming" };

// #288 — horizon chips answering "what's coming up in the next N days".
// #402 — Upcoming runs from the household's today to today + horizon, with
// no history: anything Overdue is in Needs attention instead.
const HORIZONS = [30, 60, 90] as const;
const DEFAULT_HORIZON = 30;
// #819 — with the longer ranges that only an empty range's link to the next event opens.
const ALL_HORIZONS = [...HORIZONS, 180, 365, 730, 1825, 3650, MAX_UPCOMING_DAYS] as const;

// Month names are English whatever the Region, from the shared month table
// rather than the runtime's locale data (#422). Keys are "YYYY-MM".

/** "October 2026". */
function monthLabel(key: string) {
  return `${longMonthName(Number(key.slice(5, 7)))} ${key.slice(0, 4)}`;
}

/** "Oct", for a calendar day. */
function dayMonth(day: CalendarDay) {
  return shortMonthName(Number(day.slice(5, 7)));
}

export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ horizon?: string; welcome?: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const [enabledModules, { dateFormat }, { horizon: horizonParam, welcome }, user] = await Promise.all([
    getEnabledModuleKeys(),
    getUserPreferences(),
    searchParams,
    prisma.user.findUnique({ where: { id: session.user.id }, select: { icalTokenHash: true } }),
  ]);
  const parsedHorizon = Number(horizonParam);
  const horizon = ALL_HORIZONS.find((h) => h === parsedHorizon) ?? DEFAULT_HORIZON;
  // #819 — a longer range gets a chip only while it's in use.
  const horizons = ALL_HORIZONS.filter((h) => h === horizon || HORIZONS.some((usual) => usual === h));

  // #372 — set by the redirect after accepting an invite.
  const memberCount = welcome === "1" ? await prisma.user.count() : 0;
  const role = session.user.role;
  const roleDescription = new Map(Object.entries(ROLE_DESCRIPTIONS)).get(role);
  const youCan = roleDescription
    ? `You ${roleDescription.charAt(0).toLowerCase()}${roleDescription.slice(1)}`
    : "";

  const due = await getDueContext();
  const events = await getCalendarEvents(enabledModules, due, addDays(due.today, horizon));

  // #819 — an empty range names what comes next and links to the range that shows it.
  const next = events.length === 0 ? await getNextCalendarEvent(enabledModules, due) : null;
  const daysToNext = next ? daysBetween(due.today, next.date) : 0;
  const nextHorizon = ALL_HORIZONS.find((h) => h >= daysToNext) ?? MAX_UPCOMING_DAYS;

  // Group by year-month
  const grouped = new Map<string, CalendarEvent[]>();
  for (const event of events) {
    const key = event.date.slice(0, 7);
    const existing = grouped.get(key) ?? [];
    existing.push(event);
    grouped.set(key, existing);
  }

  const months = [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b));

  return (
    <PageShell width="list">
      {welcome === "1" && (
        <WelcomeBanner
          userId={session.user.id}
          roleLabel={new Map(Object.entries(ROLE_LABELS)).get(role) ?? role}
          roleDescription={youCan}
          memberCount={memberCount}
        />
      )}
      <ListPageHeader
        title="Upcoming"
        description="What's coming up across contracts, warranties, vehicles, trips and properties, from today to the horizon you pick. Anything overdue is in Needs attention on the dashboard."
      >
        <CalendarSubscribeButton hasToken={Boolean(user?.icalTokenHash)} appUrl={isAppUrlConfigured() ? env.appUrl : null} />
      </ListPageHeader>

      <div className="flex flex-wrap gap-2">
        {horizons.map((h) => (
          <Link
            key={h}
            href={`/calendar?horizon=${h}`}
            aria-current={horizon === h ? "true" : undefined}
            className={chipClass(horizon === h)}
          >
            {h} days
          </Link>
        ))}
      </div>

      {months.length === 0 ? (
        <div className={emptyStateClass("space-y-1")}>
          <p>Nothing coming up in the next {horizon} days.</p>
          {next && (
            <p>
              Next is {next.title} on {formatDate(`${next.date}T00:00:00.000Z`, dateFormat)}.{" "}
              <Link href={`/calendar?horizon=${nextHorizon}`} className={inlineLinkClass}>
                Show the next {nextHorizon} days
              </Link>
            </p>
          )}
        </div>
      ) : (
        months.map(([key, monthEvents]) => (
          <section key={key}>
            <h2 className="mb-3 text-sm font-medium text-muted">
              {monthLabel(key)}
            </h2>
            <div className="space-y-2">
              {monthEvents.map((event) => (
                <Link
                  key={event.id}
                  href={event.href}
                  className={cardClass(
                    { interactive: true },
                    // With bigger text in the iPhone app the badges go under the title (#815).
                    event.snoozedUntil ? "flex items-start gap-3 opacity-70 text-scaled:flex-wrap" : "flex items-start gap-3 text-scaled:flex-wrap",
                  )}
                >
                  <div className="mt-0.5 w-10 shrink-0 text-center">
                    <p className="text-xs text-muted">
                      {dayMonth(event.date)}
                    </p>
                    <p className="text-xl font-medium leading-none">{Number(event.date.slice(8, 10))}</p>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{event.title}</p>
                    {event.subtitle && (
                      <p className="truncate text-sm text-muted">{event.subtitle}</p>
                    )}
                    {event.endDate && event.endDate !== event.date && (
                      <p className="text-xs text-muted">until {formatDate(event.endDate, dateFormat)}</p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5 text-scaled:max-w-full text-scaled:basis-full text-scaled:[&>span]:whitespace-normal">
                    <span className="text-xs text-muted">
                      {calendarKindLabel(event.kind)}
                    </span>
                    {event.entry && <ExpiryBadge entry={event.entry} />}
                    {/* #354 — still on the timeline, but someone has said "remind me later". */}
                    {event.snoozedUntil && (
                      <span className={pillClass("plain")}>
                        <BellOff size={16} aria-hidden />
                        Snoozed until {formatDate(`${event.snoozedUntil}T00:00:00.000Z`, dateFormat)}
                      </span>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          </section>
        ))
      )}
    </PageShell>
  );
}
