import type { Metadata } from "next";
import Link from "next/link";
import { Upload } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { TripCard } from "@/components/TripCard";
import { AddEntryPicker } from "@/components/AddEntryPicker";
import { OnboardingChecklist } from "@/components/OnboardingChecklist";
import { formatCurrency, formatDate } from "@/lib/utils";
import { getCalendarEvents, MAX_UPCOMING_DAYS } from "@/lib/calendarEvents";
import { monthlySpend } from "@/lib/spend";
import { getUserPreferences } from "@/lib/userPreferences";
import { refreshFxRates, getFxRateMap } from "@/lib/fx";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { auth } from "@/lib/auth";
import { activeChannels, memberReach } from "@/lib/notifications/channels";
import { addDays, calendarDayOf } from "@/lib/duePolicy";
import { loadDueRecords, type LoadedDueRecord } from "@/lib/loadDueRecords";
import { getCurrentReminderFailures } from "@/lib/notifications/logs";
import { getDocumentStats } from "@/lib/documents/stats";
import {
  attentionRows,
  buildDueEntryItems,
  buildReminderNudgeItem,
  buildExtractionReviewItems,
  buildReminderFailureItems,
  buildInboxItem,
  buildMissingDetailsItems,
  groupAttentionItems,
} from "@/lib/needsAttention";
import {
  contractMissingParts,
  contractRules,
  productMissingParts,
  productRules,
  VEHICLE_MISSING_SELECT,
  vehicleRules,
} from "@/lib/recordFilters";
import { NeedsAttentionQueue } from "@/components/NeedsAttentionQueue";
import { TakePhotoButton } from "@/components/TakePhotoButton";
import { canWrite as sessionCanWrite } from "@/lib/readOnly";
import { buttonClass, sectionHeadingClass } from "@/lib/ui";
import { PageShell } from "@/components/ui/PageShell";
import { uploadHref } from "@/lib/uploadOrigin";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage() {
  const [enabledModules, { preferredCurrency, region, dateFormat }, session, activeReminderChannels] =
    await Promise.all([
      getEnabledModuleKeys(),
      getUserPreferences(),
      auth(),
      activeChannels(),
    ]);
  // #800 — whether Reminders reach this member, as the health cards say.
  const { state: reminderState } = await memberReach(activeReminderChannels, session?.user.id);
  // Someone who turned their own off isn't asked to turn them on.
  const nudgeReminders = reminderState === "others-only" || reminderState === "not-set-up";

  const [{ context: due, records: dueRecords }, contracts, products, vehiclesMissingDetails, trips, memberCount, documentStats] =
    await Promise.all([
      // The household's today and every Due record, from the one module that
      // loads them (#674): each Due row below comes from the Due policy (ADR 0002).
      loadDueRecords(),
      // Every live record, for the counts, Spending and Housekeeping.
      prisma.contract.findMany({ where: { deletedAt: null }, orderBy: { endDate: "asc" } }),
      prisma.product.findMany({ where: { deletedAt: null }, orderBy: { warrantyEndDate: "asc" } }),
      enabledModules.has("VEHICLES")
        ? prisma.vehicle.findMany({ where: vehicleRules.missingDetails.where, select: VEHICLE_MISSING_SELECT })
        : [],
      enabledModules.has("TRAVEL")
        ? prisma.trip.findMany({
            where: { deletedAt: null },
            orderBy: { startDate: "asc" },
            include: { _count: { select: { segments: { where: { deletedAt: null } } } } },
          })
        : [],
      prisma.user.count(),
      getDocumentStats(enabledModules),
    ]);

  // #387 — the Reminder log is keyed by date, so a failure for a date that
  // has since moved or passed is history, as is one a later send replaced;
  // only current ones need attention.
  const dueRecordsOf = (ownerType: LoadedDueRecord["ownerType"]) =>
    new Map(dueRecords.filter((r) => r.ownerType === ownerType).map((r) => [r.id, r.record]));
  const currentFailedReminderLogs = await getCurrentReminderFailures(
    {
      CONTRACT: dueRecordsOf("CONTRACT"),
      PRODUCT: dueRecordsOf("PRODUCT"),
      VEHICLE: dueRecordsOf("VEHICLE"),
      TENANCY: dueRecordsOf("TENANCY"),
    },
    due,
  );
  const dueRows = attentionRows(dueRecords);

  const active = contracts.filter((c) => c.status === "ACTIVE");

  const activeCurrencies = [...new Set(active.map((c) => c.currency))];
  const fxPairs = activeCurrencies.map((from) => ({ from, to: preferredCurrency }));
  await refreshFxRates(fxPairs);
  const rateMap = await getFxRateMap(fxPairs);

  // The same figure spend_summary gives MCP and the Assistant (#394).
  const { total: monthlySpendTotal, unconvertedCurrencies } = monthlySpend(active, preferredCurrency, rateMap);
  if (unconvertedCurrencies.length > 0) {
    console.warn(
      `[dashboard] Monthly spend excludes contracts billed in ${unconvertedCurrencies.join(", ")} — FX rate(s) to ${preferredCurrency} unavailable.`,
    );
  }

  // #395 — Missing key details, counted with the same rules the lists use
  // (src/lib/recordFilters.ts), so each count is the length of the list its
  // row opens. A cost with no billing frequency (#303, which would otherwise
  // add $0 to the monthly estimate) is part of a Contract's key details.
  const missingDetails = {
    contracts: contracts.filter(contractRules.missingDetails.matches).length,
    warranties: products.filter(productRules.missingDetails.matches).length,
    vehicles: vehiclesMissingDetails.filter(vehicleRules.missingDetails.matches).length,
  };

  // #356/#357 — the dashboard leads with what needs doing: dated items
  // (Due) first, then records to tidy (Housekeeping), each with its next
  // action already decided (#170). Cancelled Contracts have no Due entries.
  const attention = groupAttentionItems([
    ...buildDueEntryItems(dueRows, due),
    ...buildReminderFailureItems(
      currentFailedReminderLogs,
      dueRows.contracts,
      dueRows.products,
      dueRows.vehicles,
      dueRows.tenancies,
    ),
    ...buildExtractionReviewItems(contracts, products),
    ...buildInboxItem(documentStats.inboxCount),
    ...buildMissingDetailsItems(missingDetails, {
      contracts: contracts.flatMap(contractMissingParts),
      warranties: products.flatMap(productMissingParts),
    }),
    // #793 — every member: anyone can turn on notifications for their own device.
    ...(nudgeReminders ? [buildReminderNudgeItem({ onlyOthers: reminderState === "others-only" })] : []),
  ]);

  // Trips are never Due: this is the next 30 days of the household's calendar.
  const tripsUntil = addDays(due.today, 30);
  const upcomingTrips = trips.filter((t) => {
    const start = calendarDayOf(t.startDate);
    return start != null && start >= due.today && start <= tripsUntil;
  });

  const isEmpty = contracts.length === 0 && products.length === 0;
  // #943 — an empty Due list names what comes next, as an empty Upcoming does,
  // but never a Snoozed record: Snoozing is asking not to hear about it yet.
  const nextEvent =
    attention.due.length === 0
      ? (await getCalendarEvents(enabledModules, due, addDays(due.today, MAX_UPCOMING_DAYS))).find((event) => !event.snoozedUntil)
      : null;

  const canWrite = sessionCanWrite(session);

  return (
    <PageShell width="list">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-medium">Dashboard</h1>
          <p className="text-sm text-muted">
            What&apos;s due, what it costs, and what needs attention.
          </p>
        </div>
        {/* Read-only members can't add or upload, so they get none of these (#400). */}
        {canWrite && (
          <div className="flex flex-wrap items-center gap-2">
            <TakePhotoButton />
            <Link href={uploadHref("/dashboard")} className={`${buttonClass("secondary")} gap-2`}>
              <Upload size={16} />
              {/* Shortened on phones so it fits beside Take photo and Add. */}
              <span>
                Upload<span className="hidden sm:inline"> a document</span>
              </span>
            </Link>
            <AddEntryPicker enabledModules={[...enabledModules]} />
          </div>
        )}
      </div>

      {!canWrite && <p className="text-sm text-muted">You have read-only access.</p>}

      {isEmpty && !canWrite ? (
        <p className="text-sm text-muted">Nothing has been added yet.</p>
      ) : isEmpty ? (
        <OnboardingChecklist
          enabledModules={[...enabledModules]}
          memberCount={memberCount}
          remindersConfigured={reminderState === "on"}
          remindersOff={reminderState === "off"}
        />
      ) : (
        <p className="text-sm text-muted">
          <Link href="/contracts?status=ACTIVE" className="text-foreground hover:underline">
            {active.length} active {active.length === 1 ? "contract" : "contracts"}
          </Link>
          {" · "}
          <Link href="/products" className="text-foreground hover:underline">
            {products.length} {products.length === 1 ? "warranty" : "warranties"}
          </Link>
          {" · "}
          <Link href="/spend" className="text-foreground hover:underline">
            about {formatCurrency(monthlySpendTotal, preferredCurrency, undefined, region)} a month
          </Link>
          {unconvertedCurrencies.length > 0 && (
            <> (excludes {unconvertedCurrencies.join(", ")}: no exchange rate right now)</>
          )}
        </p>
      )}

      <section className="space-y-3">
        <h2 className={sectionHeadingClass()}>Needs attention</h2>
        <NeedsAttentionQueue
          due={attention.due}
          housekeeping={attention.housekeeping}
          canWrite={canWrite}
          next={
            nextEvent && {
              title: nextEvent.title,
              href: nextEvent.href,
              date: formatDate(`${nextEvent.date}T00:00:00.000Z`, dateFormat),
            }
          }
        />
      </section>

      {enabledModules.has("TRAVEL") && upcomingTrips.length > 0 && (
        <section className="space-y-3">
          <h2 className={sectionHeadingClass()}>Upcoming trips</h2>
          <div className="grid gap-3 md:grid-cols-2">
            {upcomingTrips.map((trip) => (
              <TripCard key={trip.id} trip={trip} />
            ))}
          </div>
        </section>
      )}
    </PageShell>
  );
}
