// #675 — the Vehicle detail view: everything /vehicles/[id] shows, decided
// in one place. The page renders the result and makes no database calls.
//
// Built on the Due loader (#674), so the page, Reminders and Needs attention
// read the same Due record: the Covers (#456), the Archived rule (#355) and
// Snooze (#354) are not worked out again here.

import type { DueContext } from "@/lib/duePolicy";
import { vehicleCovers, type VehicleCover } from "@/lib/covers";
import { getTrashedVersionLinks } from "@/lib/documents/trashedVersionLinks";
import { loadDueRecord } from "@/lib/loadDueRecords";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import { prisma } from "@/lib/prisma";
import { LIVE_DOCUMENTS, newestFirst, reminderCards, snoozeState } from "@/lib/views/shared";

type CoverableField = VehicleCover["field"];

/** A date as the page shows it, and who supplies it. */
export interface EffectiveDate {
  /** The Covering Contract's end date while one Covers it, else the Vehicle's own. */
  date: Date | null;
  /** The Contract that Covers it, if one does. */
  coveredBy: { id: string; title: string } | null;
  /** The Vehicle's own typed-in date stands, so a Contract could take it over. */
  ownDateOnly: boolean;
}

function effectiveDate(own: Date | null, cover: VehicleCover | undefined): EffectiveDate {
  return {
    date: cover?.date ?? own,
    coveredBy: cover ? { id: cover.contract.id, title: cover.contract.title } : null,
    ownDateOnly: !cover && own != null,
  };
}

/**
 * The Vehicle's detail view, or null when it doesn't exist or is in Trash.
 * Redirects when the Vehicles module is off.
 */
export async function vehicleView(id: string, options: { userId?: string; context?: DueContext } = {}) {
  await requireModuleEnabled("VEHICLES");
  const { context, record: loaded } = await loadDueRecord({ kind: "vehicle", id }, { context: options.context });
  if (loaded?.kind !== "vehicle") return null;

  const [detail, contracts, cards] = await Promise.all([
    prisma.vehicle.findUnique({
      where: { id },
      select: {
        createdBy: { select: { name: true } },
        updatedBy: { select: { name: true } },
        snoozedBy: { select: { name: true } },
        items: { where: { deletedAt: null }, include: { documents: LIVE_DOCUMENTS } },
      },
    }),
    prisma.contract.findMany({ where: { vehicleId: id, deletedAt: null }, orderBy: { title: "asc" } }),
    reminderCards(loaded, context, options.userId),
  ]);
  // Deleted between the two reads.
  if (!detail) return null;

  const { contracts: covering, ...vehicle } = loaded.row;
  const covers = vehicleCovers(covering);
  const coverOf = (field: CoverableField) => covers.find((c) => c.field === field);
  return {
    vehicle,
    /** The household's today and default thresholds, for the linked Contracts' cards. */
    context,
    /** The Vehicle's Due entries, for its banner. An Archived Vehicle has none. */
    entries: loaded.entries,
    /** Null when there is nothing to Snooze. */
    snooze: snoozeState(loaded, context, detail.snoozedBy),
    regoExpiry: effectiveDate(vehicle.regoExpiry, coverOf("regoExpiry")),
    insuranceExpiry: effectiveDate(vehicle.insuranceExpiry, coverOf("insuranceExpiry")),
    /** More than one Contract Covers the same date; the one ending last sets it. */
    severalCoverOneDate: covers.some((c) => c.count > 1),
    /** One Reminder card per Due entry, in the page's order. */
    reminderCards: cards,
    /** Every Contract linked to the Vehicle that isn't in Trash, by title. */
    contracts,
    /** Service records, newest first, each with its live Documents. */
    serviceRecords: newestFirst(detail.items),
    trashedLinks: await getTrashedVersionLinks(
      "VEHICLE_ITEM",
      detail.items.map((item) => item.id),
    ),
    createdByName: detail.createdBy.name,
    updatedByName: detail.updatedBy?.name ?? null,
  };
}

export type VehicleView = NonNullable<Awaited<ReturnType<typeof vehicleView>>>;
