import { prisma } from "@/lib/prisma";
import { formatDate } from "@/lib/utils";
import { TRADE_TYPE_LABELS } from "@/lib/validation/wealth";
import type { SearchTextKind } from "@/lib/documents/documentText";

// #581 — the records an Inbox Document can be filed onto, for the Inbox's
// picker: the record's parent (a Vehicle, Property, Trip or Holding), then
// the records under it, newest first. Only live records under live parents,
// which is what the Document command accepts. Callers check sign-in and the
// kind's module.

export interface InboxFileTargetGroup {
  /** The parent the records belong to, e.g. the Vehicle. */
  label: string;
  records: { id: string; label: string }[];
}

interface Row {
  id: string;
  parentId: string;
  parentLabel: string;
  parts: (string | null)[];
}

const live = { deletedAt: null };
// #355 — late paperwork still files to an Archived record, so it stays in
// the picker, labelled.
const archivedLabel = (parent: { label: string; archivedAt: Date | null }) =>
  parent.archivedAt ? `${parent.label} (archived)` : parent.label;

async function loadRows(kind: SearchTextKind, day: (d: Date | null) => string | null): Promise<Row[]> {
  switch (kind) {
    case "VEHICLE_ITEM": {
      const items = await prisma.vehicleItem.findMany({
        where: { ...live, vehicle: live },
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        select: { id: true, title: true, date: true, vehicleId: true, vehicle: { select: { label: true, archivedAt: true } } },
      });
      return items.map((i) => ({ id: i.id, parentId: i.vehicleId, parentLabel: archivedLabel(i.vehicle), parts: [i.title, day(i.date)] }));
    }
    case "HOME_ITEM": {
      const items = await prisma.homeItem.findMany({
        where: { ...live, property: live },
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        select: { id: true, title: true, date: true, propertyId: true, property: { select: { label: true, archivedAt: true } } },
      });
      return items.map((i) => ({ id: i.id, parentId: i.propertyId, parentLabel: archivedLabel(i.property), parts: [i.title, day(i.date)] }));
    }
    case "RENTAL_STATEMENT": {
      const statements = await prisma.rentalStatement.findMany({
        where: { ...live, property: live },
        orderBy: [{ statementDate: "desc" }, { periodStart: "desc" }, { createdAt: "desc" }],
        select: {
          id: true,
          statementDate: true,
          periodStart: true,
          propertyId: true,
          property: { select: { label: true, archivedAt: true } },
        },
      });
      return statements.map((s) => ({
        id: s.id,
        parentId: s.propertyId,
        parentLabel: archivedLabel(s.property),
        parts: ["Rental statement", day(s.statementDate ?? s.periodStart)],
      }));
    }
    case "TRIP_SEGMENT": {
      const segments = await prisma.tripSegment.findMany({
        where: { ...live, trip: live },
        orderBy: [{ startDate: "desc" }, { createdAt: "desc" }],
        select: { id: true, title: true, startDate: true, tripId: true, trip: { select: { title: true } } },
      });
      return segments.map((s) => ({ id: s.id, parentId: s.tripId, parentLabel: s.trip.title, parts: [s.title, day(s.startDate)] }));
    }
    case "TRADE": {
      const trades = await prisma.trade.findMany({
        where: live,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        select: {
          id: true,
          type: true,
          date: true,
          units: true,
          holdingId: true,
          holding: { select: { ticker: true, portfolio: { select: { name: true } } } },
        },
      });
      return trades.map((t) => ({
        id: t.id,
        parentId: t.holdingId,
        parentLabel: `${t.holding.ticker} · ${t.holding.portfolio.name}`,
        parts: [TRADE_TYPE_LABELS[t.type] ?? "Trade", day(t.date), `${t.units} ${t.units === 1 ? "unit" : "units"}`],
      }));
    }
  }
}

export async function loadInboxFileTargets(kind: SearchTextKind, dateFormat?: string | null): Promise<InboxFileTargetGroup[]> {
  const rows = await loadRows(kind, (d) => (d ? formatDate(d, dateFormat) : null));
  const groups = new Map<string, InboxFileTargetGroup>();
  for (const row of rows) {
    const group = groups.get(row.parentId) ?? { label: row.parentLabel, records: [] };
    group.records.push({ id: row.id, label: row.parts.filter(Boolean).join(" · ") });
    groups.set(row.parentId, group);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}
