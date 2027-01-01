import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil, Trash2, Plus, Plane, BedDouble, Ticket } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { addDocumentAction } from "@/lib/actions/documents";
import {
  deleteTrip,
  deleteTripSegment,
  refreshFlightStatusAction,
  restoreTrip,
  restoreTripSegment,
} from "@/lib/actions/trips";
import { ConfirmForm } from "@/components/ConfirmForm";
import { DetailField as Detail } from "@/components/DetailField";
import { DetailOverflowMenu } from "@/components/DetailOverflowMenu";
import { AddDocumentButton } from "@/components/AddDocumentButton";
import { DocumentList } from "@/components/DocumentList";
import { RecordMeta } from "@/components/RecordMeta";
import { TRIP_SEGMENT_TYPE_LABELS, formatCurrency, formatDate, formatTimestamp, formatDistance } from "@/lib/utils";
import { getUserPreferences } from "@/lib/userPreferences";
import { getHouseholdMemberCount } from "@/lib/household";
import { FLIGHT_STATUS_LABELS, flightStatusTone } from "@/lib/integrations/flightStatus";
import { tripView } from "@/lib/views/tripView";
import { FlightRefreshForm } from "@/components/FlightRefreshForm";
import { auth } from "@/lib/auth";
import { canWrite as sessionCanWrite } from "@/lib/readOnly";
import { BackLink } from "@/components/BackLink";
import { Card } from "@/components/ui/Card";
import { buttonClass, menuItemClass, emptyStateClass, cardClass, sectionHeadingClass, proseClass } from "@/lib/ui";
import { Pill } from "@/components/ui/Pill";
import { PageShell } from "@/components/ui/PageShell";
import { RememberRecentRecord } from "@/components/RememberRecentRecord";
import { recordMetadata, detailTitle } from "@/lib/recordTitles";

const SEGMENT_ICONS: Record<string, LucideIcon> = {
  FLIGHT: Plane,
  LODGING: BedDouble,
  ACTIVITY: Ticket,
};


export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordMetadata("trip", id, detailTitle("trip"), "Trip");
}

export default async function TripDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const canWrite = sessionCanWrite(await auth());
  // #675 — the view decides what the page shows; the page only renders it.
  const [view, { dateFormat, displayTimeZone, region }, memberCount] = await Promise.all([
    tripView(id, { canWrite }),
    getUserPreferences(),
    getHouseholdMemberCount(),
  ]);
  if (!view) notFound();
  const { trip, segments: displaySegments, trashedLinks } = view;

  return (
    <PageShell width="detail">
      <RememberRecentRecord kind="trip" id={id} />
      <div>
        <BackLink href="/travel" label="Travel" />
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted">{trip.destination || "No destination set"}</p>
          <h1 className="text-2xl font-medium">{trip.title}</h1>
          <p className="text-muted">
            {trip.startDate || trip.endDate
              ? `${formatDate(trip.startDate, dateFormat)} – ${formatDate(trip.endDate, dateFormat)}`
              : "No dates set"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <>
              <Link
                href={`/travel/${trip.id}/edit`}
                className={buttonClass("secondary")}
              >
                <Pencil size={16} />
                Edit
              </Link>
              <DetailOverflowMenu>
                <ConfirmForm
                  action={deleteTrip.bind(null, trip.id)}
                  undo={{ action: restoreTrip.bind(null, trip.id), href: `/travel/${trip.id}` }}
                  confirmText="Delete this trip? Its segments and documents are kept, and you can restore it within 30 days from Household settings → Recently deleted."
                  className={menuItemClass({ destructive: true })}
                  offline={{ entity: "trip", entityId: trip.id, label: `Delete trip: ${trip.title}` }}
                >
                  <Trash2 size={16} />
                  Delete
                </ConfirmForm>
              </DetailOverflowMenu>
            </>
          )}
        </div>
      </div>

      {trip.notes && (
        <Card>
          <h2 className={sectionHeadingClass("mb-2")}>Notes</h2>
          <p className={proseClass("whitespace-pre-wrap")}>{trip.notes}</p>
        </Card>
      )}

      <div className="space-y-3" data-focus-list>
        <div className="flex items-center justify-between">
          <h2 className={sectionHeadingClass()}>Itinerary</h2>
          {canWrite && (
            <Link
              href={`/travel/${trip.id}/segments/new`}
              className={buttonClass("secondary")}
            >
              <Plus size={16} />
              Add segment
            </Link>
          )}
        </div>

        {displaySegments.length === 0 ? (
          <p className={emptyStateClass()}>
            No segments yet. Add one to build the itinerary.
          </p>
        ) : (
          <div className="space-y-3">
            {displaySegments.map((segment) => {
              const Icon = SEGMENT_ICONS[segment.type] ?? Ticket;
              return (
                <Card key={segment.id} data-focus-row>
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex min-w-0 items-start gap-3">
                      <Icon size={20} className="mt-0.5 shrink-0 text-muted" />
                      <div className="min-w-0">
                        <p className="text-sm text-muted">
                          {TRIP_SEGMENT_TYPE_LABELS[segment.type] ?? segment.type}
                        </p>
                        <p className="font-medium">{segment.title}</p>
                        {segment.provider && (
                          <p className="text-sm text-muted">{segment.provider}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {canWrite && (
                        <>
                          <Link
                            href={`/travel/${trip.id}/segments/${segment.id}/edit`}
                            className={buttonClass("secondary")}
                          >
                            <Pencil size={16} />
                            Edit
                          </Link>
                          <DetailOverflowMenu label={`More actions for ${segment.title}`}>
                            <ConfirmForm
                              removesRow
                              action={deleteTripSegment.bind(null, trip.id, segment.id)}
                              undo={{ action: restoreTripSegment.bind(null, segment.id) }}
                              offline={{
                                entity: "tripSegment",
                                entityId: segment.id,
                                parentId: trip.id,
                                label: `Delete segment: ${segment.title}`,
                              }}
                              confirmText={`Delete "${segment.title}"? Its documents are kept, and you can restore it within 30 days from Household settings → Recently deleted.`}
                              className={menuItemClass({ destructive: true })}
                            >
                              <Trash2 size={16} />
                              Delete
                            </ConfirmForm>
                          </DetailOverflowMenu>
                        </>
                      )}
                    </div>
                  </div>

                  <dl className="mt-4 grid grid-cols-2 gap-4 md:grid-cols-3">
                    <Detail label="Confirmation code" value={segment.confirmationCode ?? "—"} copyable />
                    <Detail label="Start" value={formatDate(segment.startDate, dateFormat)} />
                    <Detail label="End" value={formatDate(segment.endDate, dateFormat)} />
                    <Detail label="Location" value={segment.location ?? "—"} />
                    <Detail
                      label="Cost"
                      value={
                        segment.cost != null ? formatCurrency(segment.cost, segment.currency, undefined, region) : "—"
                      }
                    />
                    {segment.type === "FLIGHT" && segment.flightNumber && (
                      <Detail label="Flight" value={segment.flightNumber} copyable />
                    )}
                    {segment.type === "FLIGHT" &&
                      segment.departureIata &&
                      segment.arrivalIata && (
                        <Detail
                          label="Route"
                          value={`${segment.departureIata} → ${segment.arrivalIata}`}
                        />
                      )}
                    {segment.type === "FLIGHT" && segment.distanceKm != null && (
                      <Detail label="Distance" value={formatDistance(segment.distanceKm)} />
                    )}
                  </dl>

                  {segment.type === "FLIGHT" && segment.flightStatus && (
                    <div className={cardClass({}, "mt-4 space-y-3")}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Pill tone={flightStatusTone(segment.flightStatus)}>
                            {FLIGHT_STATUS_LABELS[segment.flightStatus] ?? segment.flightStatus}
                          </Pill>
                          {segment.flightStatusAt && (
                            <span className="text-xs text-muted">
                              Updated {formatTimestamp(segment.flightStatusAt, dateFormat, displayTimeZone)}
                            </span>
                          )}
                        </div>
                        {canWrite && (
                          <FlightRefreshForm
                            action={refreshFlightStatusAction.bind(null, segment.id, id)}
                          />
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                        {segment.depTerminal && (
                          <FlightDetail label="Dep terminal" value={segment.depTerminal} />
                        )}
                        {segment.depGate && (
                          <FlightDetail label="Dep gate" value={segment.depGate} />
                        )}
                        {segment.arrTerminal && (
                          <FlightDetail label="Arr terminal" value={segment.arrTerminal} />
                        )}
                        {segment.arrGate && (
                          <FlightDetail label="Arr gate" value={segment.arrGate} />
                        )}
                        {segment.estimatedDep && (
                          <FlightDetail
                            label="Est. departure"
                            value={formatDateTime(segment.estimatedDep)}
                          />
                        )}
                        {segment.estimatedArr && (
                          <FlightDetail
                            label="Est. arrival"
                            value={formatDateTime(segment.estimatedArr)}
                          />
                        )}
                        {segment.actualDep && (
                          <FlightDetail
                            label="Actual departure"
                            value={formatDateTime(segment.actualDep)}
                          />
                        )}
                        {segment.actualArr && (
                          <FlightDetail
                            label="Actual arrival"
                            value={formatDateTime(segment.actualArr)}
                          />
                        )}
                      </div>
                    </div>
                  )}

                  {segment.type === "FLIGHT" && segment.flightNumber && !segment.flightStatus && (
                    <div className={cardClass({}, "mt-4 flex items-center justify-between")}>
                      <p className="text-xs text-muted">No flight status data yet.</p>
                      {canWrite && (
                        <FlightRefreshForm
                          action={refreshFlightStatusAction.bind(null, segment.id, id)}
                        />
                      )}
                    </div>
                  )}

                  {segment.notes && (
                    <p className={proseClass("mt-4 whitespace-pre-wrap")}>
                      {segment.notes}
                    </p>
                  )}

                  {(canWrite || segment.documents.length > 0) && (
                    <div className="mt-4 space-y-2 border-t border-border pt-4">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-medium">Documents</h3>
                        {canWrite && <AddDocumentButton action={addDocumentAction.bind(null, "TRIP_SEGMENT", segment.id)} recordName={segment.title} />}
                      </div>
                      {segment.documents.length > 0 && (
                        <DocumentList
                          kind="TRIP_SEGMENT"
                          ownerId={segment.id}
                          ownerName={segment.title}
                          trashedLinks={trashedLinks.get(segment.id)}
                          documents={segment.documents}
                        />
                      )}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )}
      </div>

      <RecordMeta
        createdByName={view.createdByName}
        creatorRemoved={trip.creatorRemoved}
        updatedByName={view.updatedByName}
        createdAt={trip.createdAt}
        updatedAt={trip.updatedAt}
        memberCount={memberCount}
      />
    </PageShell>
  );
}

const FlightDetail = Detail;

function formatDateTime(date: Date | null | undefined): string {
  if (!date) return "—";
  return new Date(date).toLocaleString(undefined, {
    dateStyle: "short",
    timeStyle: "short",
  });
}
