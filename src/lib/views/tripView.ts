// #675 — the Trip detail view: everything /travel/[id] shows, decided in
// one place. The page renders the result and makes no database calls.
//
// Trips are never Due, so there is no Due record here: the view loads the
// Trip, keeps its flight segments' status fresh, and returns the segments in
// travel order with their live Documents.

import { getTrashedVersionLinks } from "@/lib/documents/trashedVersionLinks";
import { computeSegmentDistance } from "@/lib/integrations/flightDistance";
import { refreshFlightStatus, shouldAutoRefresh } from "@/lib/integrations/flightStatus";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import { prisma } from "@/lib/prisma";
import { LIVE_DOCUMENTS } from "@/lib/views/shared";

/** Segments in travel order: earliest start first; ones with no start last, in the order given. */
export function inTravelOrder<T extends { startDate: Date | null }>(segments: readonly T[]): T[] {
  return [...segments].sort((a, b) => {
    if (!a.startDate && !b.startDate) return 0;
    if (!a.startDate) return 1;
    if (!b.startDate) return -1;
    return a.startDate.getTime() - b.startDate.getTime();
  });
}

const liveSegments = (tripId: string) =>
  prisma.tripSegment.findMany({
    where: { tripId, deletedAt: null },
    include: { documents: LIVE_DOCUMENTS },
  });

/**
 * The Trip's detail view, or null when it doesn't exist or is in Trash.
 * Redirects when the Travel module is off.
 *
 * `canWrite` says whether the member looking may write: refreshing a flight's
 * status or distance writes the segment, so a read-only viewer sees them as
 * last refreshed (#400).
 */
export async function tripView(id: string, options: { canWrite: boolean }) {
  await requireModuleEnabled("TRAVEL");
  const [trip, loaded] = await Promise.all([
    prisma.trip.findFirst({
      where: { id, deletedAt: null },
      include: { createdBy: { select: { name: true } }, updatedBy: { select: { name: true } } },
    }),
    liveSegments(id),
  ]);
  if (!trip) return null;

  // Stale flight status inside the tracking window is refreshed before the
  // page shows it, then the segments are read again.
  const stale = options.canWrite ? loaded.filter((segment) => shouldAutoRefresh(segment)) : [];
  await Promise.all(stale.map((segment) => refreshFlightStatus(segment.id)));
  const segments = inTravelOrder(stale.length > 0 ? await liveSegments(id) : loaded);

  // #13 — a flight with both airports known and no distance yet gets one
  // lookup, going by the segments as first read. Not awaited (#326 review): each lookup can take 10 seconds, so
  // the distance shows on the next view instead of holding up this one.
  const needsDistance = loaded.filter(
    (s) => options.canWrite && s.type === "FLIGHT" && s.distanceKm == null && Boolean(s.departureIata) && Boolean(s.arrivalIata),
  );
  void Promise.all(needsDistance.map((segment) => computeSegmentDistance(segment.id))).catch(() => {});

  const { createdBy, updatedBy, ...rest } = trip;
  return {
    trip: rest,
    /** Segments not in Trash, in travel order, each with its live Documents. */
    segments,
    trashedLinks: await getTrashedVersionLinks(
      "TRIP_SEGMENT",
      segments.map((segment) => segment.id),
    ),
    createdByName: createdBy.name,
    updatedByName: updatedBy?.name ?? null,
  };
}

export type TripView = NonNullable<Awaited<ReturnType<typeof tripView>>>;
