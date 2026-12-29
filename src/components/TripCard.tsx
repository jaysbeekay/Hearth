import Link from "next/link";
import type { TripModel } from "@/generated/prisma/models";
import { formatDate } from "@/lib/utils";
import { cardClass } from "@/lib/ui";

export function TripCard({
  trip,
  dateFormat,
}: {
  trip: TripModel & { _count?: { segments: number } };
  dateFormat?: string;
}) {
  return (
    <Link
      href={`/travel/${trip.id}`}
      className={cardClass({ interactive: true }, "block min-w-0")}
    >
      <div className="min-w-0">
        <p className="truncate text-sm text-muted">{trip.destination || "No destination set"}</p>
        <p className="truncate font-medium">{trip.title}</p>
      </div>

      {/* #774: wraps between values, never inside one, with a gap between them. */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm text-muted">
        <span>
          {trip.startDate || trip.endDate ? (
            <>
              <span className="whitespace-nowrap">{formatDate(trip.startDate, dateFormat)}</span>
              {" – "}
              <span className="whitespace-nowrap">{formatDate(trip.endDate, dateFormat)}</span>
            </>
          ) : (
            "No dates set"
          )}
        </span>
        {trip._count != null && (
          <span className="whitespace-nowrap">
            {trip._count.segments} {trip._count.segments === 1 ? "segment" : "segments"}
          </span>
        )}
      </div>
    </Link>
  );
}
