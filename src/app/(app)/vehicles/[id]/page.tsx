import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil, Trash2, Plus, Wrench, Tag, RotateCw, Zap, Receipt } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { addDocumentAction } from "@/lib/actions/documents";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import {
  archiveVehicle,
  deleteVehicle,
  deleteVehicleItem,
  restoreVehicle,
  restoreVehicleItem,
  unarchiveVehicle,
} from "@/lib/actions/vehicles";
import { ArchiveButton } from "@/components/ArchiveButton";
import { ArchivedNotice } from "@/components/ArchivedNotice";
import { ConfirmForm } from "@/components/ConfirmForm";
import { DetailField as Detail } from "@/components/DetailField";
import { DetailOverflowMenu } from "@/components/DetailOverflowMenu";
import { AddDocumentButton } from "@/components/AddDocumentButton";
import { DocumentList } from "@/components/DocumentList";
import { getTrashedVersionLinks } from "@/lib/documents/trashedVersionLinks";
import { RecordMeta } from "@/components/RecordMeta";
import { ContractCard } from "@/components/ContractCard";
import { ReminderHealthCard } from "@/components/ReminderHealthCard";
import { getReminderHealth } from "@/lib/notifications/health";
import { VEHICLE_ITEM_TYPE_LABELS, formatCurrency, formatDate } from "@/lib/utils";
import { getUserPreferences } from "@/lib/userPreferences";
import { getHouseholdMemberCount } from "@/lib/household";
import { getDueContext } from "@/lib/appSettings";
import { vehicleDue, vehicleDueRecord } from "@/lib/dueRecords";
import { withVehicleCovers } from "@/lib/covers";
import { DetailStatusBanner } from "@/components/DetailStatusBanner";
import { activeSnoozeUntil } from "@/lib/snooze";
import { auth } from "@/lib/auth";
import { canWrite as sessionCanWrite } from "@/lib/readOnly";
import { BackLink } from "@/components/BackLink";
import { Card } from "@/components/ui/Card";
import { buttonClass, menuItemClass, emptyStateClass, inlineLinkClass, sectionHeadingClass, proseClass } from "@/lib/ui";
import { PageShell } from "@/components/ui/PageShell";
import { RememberRecentRecord } from "@/components/RememberRecentRecord";
import { recordMetadata, detailTitle } from "@/lib/recordTitles";

const ITEM_ICONS: Record<string, LucideIcon> = {
  SERVICE: Wrench,
  REPAIR: Wrench,
  ROADWORTHY: RotateCw,
  MODIFICATION: Zap,
  PURCHASE: Receipt,
  OTHER: Tag,
};


export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordMetadata("vehicle", id, detailTitle("vehicle"), "Vehicle");
}

export default async function VehicleDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireModuleEnabled("VEHICLES");

  const { id } = await params;
  const session = await auth();
  const canWrite = sessionCanWrite(session);
  const [vehicle, { dateFormat, region }, linkedContracts, memberCount, due] = await Promise.all([
    prisma.vehicle.findUnique({
      where: { id },
      include: {
        createdBy: true,
        updatedBy: true,
        snoozedBy: { select: { name: true } },
        items: {
          where: { deletedAt: null },
          include: { documents: { where: { deletedAt: null }, orderBy: { uploadedAt: "desc" }, omit: { extractedText: true } } },
        },
      },
    }),
    getUserPreferences(),
    prisma.contract.findMany({ where: { vehicleId: id, deletedAt: null }, orderBy: { title: "asc" } }),
    getHouseholdMemberCount(),
    getDueContext(),
  ]);
  if (!vehicle || vehicle.deletedAt) notFound();

  // #456 - a date a Covering Contract supplies shows as that Contract's end
  // date and is the Contract's to remind about, so the Vehicle has no
  // Reminder health or Due row of its own for it.
  const withCovers = withVehicleCovers({ ...vehicle, contracts: linkedContracts });
  const coverFor = (field: "regoExpiry" | "insuranceExpiry") => withCovers.covers.find((c) => c.field === field);
  const regoCover = coverFor("regoExpiry");
  const insuranceCover = coverFor("insuranceExpiry");
  const dueRow = vehicleDueRecord({ ...vehicle, contracts: linkedContracts });
  // The hint for a typed-in date no Contract Covers: said once, naming the
  // right thing for each date, and a link to the pre-linked form for writers.
  const hintFor = (field: "regoExpiry" | "insuranceExpiry") =>
    withCovers.coveredFields.includes(field) ||
    !(field === "regoExpiry" ? vehicle.regoExpiry : vehicle.insuranceExpiry)
      ? null
      : field;
  const hintInsurance = hintFor("insuranceExpiry");
  const hintRego = hintFor("regoExpiry");
  const newContract = (category: string) => `/contracts/new?vehicleId=${vehicle.id}&category=${category}`;

  const healthFor = (field: "regoExpiry" | "insuranceExpiry" | "nextServiceDue", date: Date | null) =>
    // An Archived Vehicle has no Reminders to report on (#355); a Covered date
    // is the Contract's to remind about (#456).
    date && !vehicle.archivedAt && !withCovers.coveredFields.includes(field)
      ? getReminderHealth({ ownerType: "VEHICLE", ownerId: vehicle.id, field, record: dueRow, userId: session?.user.id })
      : null;
  const [regoHealth, insuranceHealth, serviceHealth] = await Promise.all([
    healthFor("regoExpiry", vehicle.regoExpiry),
    healthFor("insuranceExpiry", vehicle.insuranceExpiry),
    healthFor("nextServiceDue", vehicle.nextServiceDue),
  ]);

  const trashedLinks = await getTrashedVersionLinks(
    "VEHICLE_ITEM",
    vehicle.items.map((i) => i.id),
  );
  const items = [...vehicle.items].sort((a, b) => {
    if (!a.date && !b.date) return 0;
    if (!a.date) return 1;
    if (!b.date) return -1;
    return b.date.getTime() - a.date.getTime();
  });

  return (
    <PageShell width="detail">
      <RememberRecentRecord kind="vehicle" id={id} />
      <div>
        <BackLink href="/vehicles" label="Vehicles" />
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium">{vehicle.label}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <>
              <Link
                href={`/vehicles/${vehicle.id}/edit`}
                className={buttonClass("secondary")}
              >
                <Pencil size={16} />
                Edit
              </Link>
              <DetailOverflowMenu>
                {!vehicle.archivedAt && (
                  <ArchiveButton
                    mode="archive"
                    noun="vehicle"
                    action={archiveVehicle.bind(null, vehicle.id)}
                    undo={unarchiveVehicle.bind(null, vehicle.id)}
                    className={menuItemClass()}
                  />
                )}
                <ConfirmForm
                  action={deleteVehicle.bind(null, vehicle.id)}
                  undo={{ action: restoreVehicle.bind(null, vehicle.id), href: `/vehicles/${vehicle.id}` }}
                  confirmText="Delete this vehicle? Its service records and documents are kept, and you can restore it within 30 days from Household settings → Recently deleted."
                  className={menuItemClass({ destructive: true })}
                  offline={{ entity: "vehicle", entityId: vehicle.id, label: `Delete vehicle: ${vehicle.label}` }}
                >
                  <Trash2 size={16} />
                  Delete
                </ConfirmForm>
              </DetailOverflowMenu>
            </>
          )}
        </div>
      </div>

      {vehicle.archivedAt && (
        <ArchivedNotice
          archivedAt={vehicle.archivedAt}
          dateFormat={dateFormat}
          effect="Reminders and Needs attention no longer include its registration, insurance or service dates."
          activeContracts={linkedContracts.filter((c) => c.status === "ACTIVE")}
        >
          {canWrite && (
            <ArchiveButton
              mode="restore"
              noun="vehicle"
              action={unarchiveVehicle.bind(null, vehicle.id)}
              className={buttonClass("secondary")}
            />
          )}
        </ArchivedNotice>
      )}

      {/* #384 — one row per Due entry (rego, insurance, service), each with
          its own state from the Due policy. An Archived Vehicle has none. */}
      <DetailStatusBanner
        entries={vehicleDue({ ...vehicle, contracts: linkedContracts }, due)}
        hasDocuments
        documentsHref={`/vehicles/${vehicle.id}`}
        editHref={`/vehicles/${vehicle.id}/edit`}
        renewLabel="Update dates"
        snooze={
          vehicle.archivedAt
            ? undefined
            : {
                kind: "vehicle",
                recordId: vehicle.id,
                title: vehicle.label,
                until: activeSnoozeUntil(dueRow, due.today),
                byName: vehicle.snoozedBy?.name,
              }
        }
      />

      <Card>
        <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
          {vehicle.make && <Detail label="Make" value={vehicle.make} />}
          {vehicle.model && <Detail label="Model" value={vehicle.model} />}
          {vehicle.year && <Detail label="Year" value={String(vehicle.year)} />}
          {vehicle.licensePlate && (
            <Detail label="Licence plate" value={vehicle.licensePlate} copyable />
          )}
          {withCovers.regoExpiry && (
            <Detail
              label="Registration expires"
              value={formatDate(withCovers.regoExpiry, dateFormat)}
              note={regoCover ? `From ${regoCover.contract.title} →` : undefined}
              noteHref={regoCover ? `/contracts/${regoCover.contract.id}` : undefined}
            />
          )}
          {withCovers.insuranceExpiry && (
            <Detail
              label="Insurance expires"
              value={formatDate(withCovers.insuranceExpiry, dateFormat)}
              note={insuranceCover ? `From ${insuranceCover.contract.title} →` : undefined}
              noteHref={insuranceCover ? `/contracts/${insuranceCover.contract.id}` : undefined}
            />
          )}
          {vehicle.nextServiceDue && (
            <Detail label="Next service due" value={formatDate(vehicle.nextServiceDue, dateFormat)} />
          )}
          {vehicle.vin && <Detail label="VIN" value={vehicle.vin} copyable />}
          {vehicle.colour && <Detail label="Colour" value={vehicle.colour} />}
        </dl>
        {(hintInsurance || hintRego) && (
          <p className="mt-4 text-xs text-muted">
            Add{" "}
            {hintInsurance && (canWrite ? (
              <Link href={newContract("CAR_INSURANCE")} className={inlineLinkClass}>
                the insurance policy
              </Link>
            ) : (
              "the insurance policy"
            ))}
            {hintInsurance && hintRego && " or "}
            {hintRego && (canWrite ? (
              <Link href={newContract("REGISTRATION")} className={inlineLinkClass}>
                the registration
              </Link>
            ) : (
              "the registration"
            ))}{" "}
            as a contract to track cost and documents.
          </p>
        )}
        {withCovers.covers.some((c) => c.count > 1) && (
          <p className="mt-2 text-xs text-muted">
            More than one contract covers the same date: the one ending last sets it, and the others keep their own reminders.
          </p>
        )}
        {vehicle.notes && (
          <p className={proseClass("mt-4 whitespace-pre-wrap")}>{vehicle.notes}</p>
        )}
      </Card>

      {/* #360 — one card for all three dates. */}
      <ReminderHealthCard
        dateFormat={dateFormat}
        entries={[
          regoHealth && {
            label: "Registration",
            health: regoHealth,
            testTarget: { kind: "vehicle", id: vehicle.id, field: "regoExpiry" } as const,
          },
          insuranceHealth && {
            label: "Insurance",
            health: insuranceHealth,
            testTarget: { kind: "vehicle", id: vehicle.id, field: "insuranceExpiry" } as const,
          },
          serviceHealth && {
            label: "Service",
            health: serviceHealth,
            testTarget: { kind: "vehicle", id: vehicle.id, field: "nextServiceDue" } as const,
          },
        ].filter((entry) => !!entry)}
      />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className={sectionHeadingClass()}>Contracts and warranties linked to this vehicle</h2>
          {canWrite && (
            <div className="flex flex-wrap items-center gap-2">
              {/* #456 - shortcuts for the two things a contract can Cover; each
                  goes away once a Covering Contract is in place. */}
              {!insuranceCover && (
                <Link
                  href={`/contracts/new?vehicleId=${vehicle.id}&category=CAR_INSURANCE`}
                  className={buttonClass("secondary")}
                >
                  <Plus size={16} />
                  Add insurance
                </Link>
              )}
              {!regoCover && (
                <Link
                  href={`/contracts/new?vehicleId=${vehicle.id}&category=REGISTRATION`}
                  className={buttonClass("secondary")}
                >
                  <Plus size={16} />
                  Add registration
                </Link>
              )}
              <Link
                href={`/contracts/new?vehicleId=${vehicle.id}`}
                className={buttonClass("secondary")}
              >
                <Plus size={16} />
                Add contract
              </Link>
            </div>
          )}
        </div>
        {linkedContracts.length === 0 ? (
          <p className={emptyStateClass()}>
            No contracts or warranties linked yet.
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {linkedContracts.map((contract) => (
              <ContractCard key={contract.id} contract={contract} due={due} dateFormat={dateFormat} region={region} />
            ))}
          </div>
        )}
      </div>

      <div className="space-y-3" data-focus-list>
        <div className="flex items-center justify-between">
          <h2 className={sectionHeadingClass()}>Service records</h2>
          {canWrite && (
            <Link
              href={`/vehicles/${vehicle.id}/items/new`}
              className={buttonClass("secondary")}
            >
              <Plus size={16} />
              Add service record
            </Link>
          )}
        </div>

        {items.length === 0 ? (
          <p className={emptyStateClass()}>
            No service records yet. Add a service, repair or roadworthy to start tracking.
          </p>
        ) : (
          <div className="space-y-3">
            {items.map((item) => {
              const Icon = ITEM_ICONS[item.type] ?? Tag;
              return (
                <Card key={item.id} data-focus-row>
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="flex min-w-0 items-start gap-3">
                      <Icon size={20} className="mt-0.5 shrink-0 text-muted" />
                      <div className="min-w-0">
                        <p className="text-sm text-muted">
                          {VEHICLE_ITEM_TYPE_LABELS[item.type] ?? item.type}
                        </p>
                        <p className="font-medium">{item.title}</p>
                        {item.provider && (
                          <p className="text-sm text-muted">{item.provider}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {canWrite && (
                        <>
                          <Link
                            href={`/vehicles/${vehicle.id}/items/${item.id}/edit`}
                            className={buttonClass("secondary")}
                          >
                            <Pencil size={16} />
                            Edit
                          </Link>
                          <DetailOverflowMenu label={`More actions for ${item.title}`}>
                            <ConfirmForm
                              removesRow
                              action={deleteVehicleItem.bind(null, vehicle.id, item.id)}
                              undo={{ action: restoreVehicleItem.bind(null, item.id) }}
                              confirmText={`Delete "${item.title}"? Its documents are kept, and you can restore it within 30 days from Household settings → Recently deleted.`}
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
                    <Detail label="Date" value={formatDate(item.date, dateFormat)} />
                    <Detail
                      label="Cost"
                      value={item.cost != null ? formatCurrency(item.cost, item.currency, undefined, region) : "—"}
                    />
                  </dl>

                  {item.notes && (
                    <p className={proseClass("mt-4 whitespace-pre-wrap")}>
                      {item.notes}
                    </p>
                  )}

                  {(canWrite || item.documents.length > 0) && (
                    <div className="mt-4 space-y-2 border-t border-border pt-4">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-medium">Documents</h3>
                        {canWrite && <AddDocumentButton action={addDocumentAction.bind(null, "VEHICLE_ITEM", item.id)} recordName={item.title} />}
                      </div>
                      {item.documents.length > 0 && (
                        <DocumentList kind="VEHICLE_ITEM" ownerId={item.id} ownerName={item.title} documents={item.documents} trashedLinks={trashedLinks.get(item.id)} />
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
        createdByName={vehicle.createdBy.name}
        creatorRemoved={vehicle.creatorRemoved}
        updatedByName={vehicle.updatedBy?.name}
        createdAt={vehicle.createdAt}
        updatedAt={vehicle.updatedAt}
        memberCount={memberCount}
      />
    </PageShell>
  );
}
