import { BackLink } from "@/components/BackLink";
import { buttonClass, sectionHeadingClass } from "@/lib/ui";
import Link from "next/link";
import { Banner } from "@/components/ui/Banner";
import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { itemCutoverReadiness } from "@/lib/items/cutoverReadiness";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { auth } from "@/lib/auth";
import { canWrite } from "@/lib/readOnly";
import { isModuleEnabled } from "@/lib/modules/enablement";
import { getUserPreferences } from "@/lib/userPreferences";
import { formatDate } from "@/lib/utils";
import { DocumentUploadForm } from "@/components/DocumentUploadForm";
import { addItemDocumentAction } from "@/lib/actions/items";
import { recordMetadata, detailTitle } from "@/lib/recordTitles";
import { DocFallbackBanner } from "@/components/DocFallbackBanner";
import { DocumentList } from "@/components/DocumentList";
import { Home, Pencil, Trash2 } from "lucide-react";
import { archiveItem, confirmItemExtraction, deleteItem, restoreItem, reviewItemExtraction, unarchiveItem } from "@/lib/actions/items";
import { ArchiveButton } from "@/components/ArchiveButton";
import { ArchivedNotice } from "@/components/ArchivedNotice";
import { AddEndDateCard } from "@/components/EndDateNote";
import { ConfirmForm } from "@/components/ConfirmForm";
import { DetailField as Detail } from "@/components/DetailField";
import { DetailOverflowMenu } from "@/components/DetailOverflowMenu";
import { DetailStatusBanner } from "@/components/DetailStatusBanner";
import { ExpiryBadge } from "@/components/ExpiryBadge";
import { ExtractionReviewPanel } from "@/components/ExtractionReviewPanel";
import { ProductDocumentUploadForm } from "@/components/ProductDocumentUploadForm";
import { RecordMeta } from "@/components/RecordMeta";
import { RecordPhoto } from "@/components/RecordPhoto";
import { RememberRecentRecord } from "@/components/RememberRecentRecord";
import { ReminderHealthCard } from "@/components/ReminderHealthCard";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import { bannerRepeatsBadge, headlineEntry } from "@/lib/dueRecords";
import { getHouseholdMemberCount } from "@/lib/household";
import { cardClass, menuItemClass, proseClass } from "@/lib/ui";
import { formatCurrency } from "@/lib/utils";
import { INVENTORY_ITEM_CATEGORY_LABELS } from "@/lib/validation/inventory";
import { itemView } from "@/lib/views/itemView";

const CATEGORY_LABEL = new Map(Object.entries(INVENTORY_ITEM_CATEGORY_LABELS));

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordMetadata("item", id, detailTitle("item"), "Item");
}

export default async function ItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ docFallback?: string }>;
}) {
  // #380 — open once Items are switched on; before that, only as the hidden preview.
  const canonical = await itemsAreCanonical();
  if (!canonical && (process.env.ITEMS_PREVIEW !== "1" || !(await itemCutoverReadiness()).ready)) redirect("/products");
  const { id } = await params;
  const { docFallback } = await searchParams;
  if (canonical) return <ItemDetail id={id} docFallback={docFallback} />;
  const item = await prisma.item.findUnique({ where: { id }, include: { warranty: true, legacyInventories: true, documents: { where: { deletedAt: null }, orderBy: { uploadedAt: "desc" } } } });
  if (!item || item.deletedAt) notFound();
  const [session, inventoryEnabled, { dateFormat }] = await Promise.all([auth(), isModuleEnabled("INVENTORY"), getUserPreferences()]);
  // #445 review: an inventory-only Item can only be edited, or take a new
  // Document, through the INVENTORY module; a Product-backed one always can.
  const writable = canWrite(session) && (Boolean(item.legacyProductId) || (inventoryEnabled && item.legacyInventories.length > 0));
  return <div className="mx-auto max-w-3xl space-y-6 p-6">
    <BackLink href="/items" label="Items" />
    <header className="flex items-start justify-between gap-4"><div><h1 className="text-2xl font-medium">{item.description}</h1>{item.manufacturer && <p className="text-muted">{item.manufacturer}</p>}</div>{writable && <Link href={`/items/${id}/edit`} className={buttonClass("secondary")}>Edit</Link>}</header>
    <DocFallbackBanner docFallback={docFallback} />
    {item.mergeConflictFields && <Banner tone="warning">This item combines {item.legacyInventories.length} inventory record{item.legacyInventories.length === 1 ? "" : "s"} with a warranty record. Some source fields differ; review the details before public cutover.</Banner>}
    {item.warranty && <section><h2 className={sectionHeadingClass()}>Warranty</h2><p>{item.warranty.endDate ? `Ends ${formatDate(item.warranty.endDate, dateFormat)}` : "No end date recorded"}</p></section>}
    <section className="space-y-3"><h2 className={sectionHeadingClass()}>Documents</h2>{item.documents.length === 0 ? <p className="text-muted">None yet.</p> : <ul className="mt-2 space-y-2">
      {item.documents.map((doc) => <li key={doc.id}><a className="underline" href={`/api/items/documents/${doc.id}`}>{doc.filename}</a>{doc.isImportant && <span className="ml-2 text-sm">★</span>}</li>)}
    </ul>}{writable && <DocumentUploadForm action={addItemDocumentAction.bind(null, id)} />}</section>
  </div>;
}

// #380 — the Item's page once Items are switched on: the Warranty page's
// parts, for a thing the household owns with or without a Warranty.
async function ItemDetail({ id, docFallback }: { id: string; docFallback?: string }) {
  const session = await auth();
  const writable = canWrite(session);
  const [view, { dateFormat, region }, memberCount] = await Promise.all([
    itemView(id, { userId: session?.user.id }),
    getUserPreferences(),
    getHouseholdMemberCount(),
  ]);
  if (!view) notFound();
  const { item, warranty, documents, entries } = view;
  const editHref = `/items/${id}/edit`;
  const headline = headlineEntry(entries);

  return (
    <PageShell width="detail">
      <RememberRecentRecord kind={warranty ? "warranty" : "inventory"} id={id} />
      <div>
        <BackLink href="/items" label="Items" />
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted">{item.manufacturer ?? item.vendor ?? "Item"}</p>
          <h1 className="text-2xl font-medium">{item.description}</h1>
          {item.vendor && <p className="text-muted">{item.vendor}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* #405 — no badge while the banner below says the same thing. */}
          {warranty && !item.archivedAt && !bannerRepeatsBadge(headline, entries) && (
            <ExpiryBadge entry={headline} empty="No warranty end date" />
          )}
          {writable && (
            <>
              <Link href={editHref} className={buttonClass("secondary")}>
                <Pencil size={16} />
                Edit
              </Link>
              <DetailOverflowMenu>
                {!item.archivedAt && (
                  <ArchiveButton
                    mode="archive"
                    noun="item"
                    action={archiveItem.bind(null, id)}
                    undo={unarchiveItem.bind(null, id)}
                    className={menuItemClass()}
                  />
                )}
                <ConfirmForm
                  action={deleteItem.bind(null, id)}
                  undo={{ action: restoreItem.bind(null, id), href: `/items/${id}` }}
                  confirmText="Delete this item? Its documents are kept, and you can restore it within 30 days from Household settings → Recently deleted."
                  className={menuItemClass({ destructive: true })}
                  offline={{ entity: "item", entityId: id, label: `Delete item: ${item.description}` }}
                >
                  <Trash2 size={16} />
                  Delete
                </ConfirmForm>
              </DetailOverflowMenu>
            </>
          )}
        </div>
      </div>

      {item.archivedAt && (
        <ArchivedNotice
          archivedAt={item.archivedAt}
          dateFormat={dateFormat}
          effect="Reminders and Needs attention no longer include it."
        >
          {writable && (
            <ArchiveButton mode="restore" noun="item" action={unarchiveItem.bind(null, id)} className={buttonClass("secondary")} />
          )}
        </ArchivedNotice>
      )}

      {view.photo && <RecordPhoto src={`/api/items/documents/${view.photo.id}`} alt={item.description} />}

      <DocFallbackBanner docFallback={docFallback} />

      <DetailStatusBanner
        entries={entries}
        hasDocuments={documents.length > 0}
        documentsHref="#documents"
        editHref={editHref}
        renewLabel="Review warranty"
        snooze={
          view.snooze
            ? { kind: "warranty", recordId: id, title: item.description, until: view.snooze.until, byName: view.snooze.byName }
            : undefined
        }
        needsReview={view.needsConfirm && !item.archivedAt ? { onConfirm: confirmItemExtraction.bind(null, id) } : undefined}
      />

      {/* An Archived Item needs nothing, as on Quick check. */}
      {view.pendingReview.length > 0 && !item.archivedAt && (
        <ExtractionReviewPanel fields={view.pendingReview} action={reviewItemExtraction.bind(null, id)} />
      )}

      {/* #405 — empty fields aren't shown, so a card with none of them isn't either. */}
      {view.hasDetails && (
        <Card>
          <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <Detail label="Brand" value={item.manufacturer ?? "—"} />
            <Detail label="Model" value={item.model ?? "—"} />
            <Detail label="Vendor / retailer" value={item.vendor ?? "—"} />
            <Detail label="Serial number" value={item.serialNumber ?? "—"} copyable />
            <Detail label="Barcode" value={item.barcode ?? "—"} copyable />
            <Detail label="Category" value={item.category ? (CATEGORY_LABEL.get(item.category) ?? item.category) : "—"} />
            <Detail label="Location" value={item.location ?? "—"} />
            <Detail label="Purchase date" value={formatDate(item.purchaseDate, dateFormat)} />
            <Detail
              label="Price"
              value={item.price != null ? formatCurrency(item.price, item.currency, undefined, region) : "—"}
            />
            {warranty && <Detail label="Warranty end date" value={formatDate(warranty.endDate, dateFormat)} />}
            {warranty?.registered && <Detail label="Warranty registered" value="Yes" />}
            {warranty?.extended && <Detail label="Extended warranty" value="Yes" />}
          </dl>
        </Card>
      )}

      {view.reminderHealth && (
        <ReminderHealthCard health={view.reminderHealth} dateFormat={dateFormat} testTarget={{ kind: "warranty", id }} />
      )}
      {warranty && !warranty.endDate && !item.archivedAt && (
        <AddEndDateCard editHref={`${editHref}#warrantyEndDate`} canWrite={writable} />
      )}

      {view.property && (
        <Card>
          <h2 className={sectionHeadingClass("mb-3")}>Linked to</h2>
          <Link href={`/home/${view.property.id}`} className={cardClass({ interactive: true }, "flex items-center gap-3")}>
            <Home size={16} className="text-muted" />
            <span>
              <span className="block text-sm font-medium">{view.property.label}</span>
              <span className="block text-xs text-muted">Property</span>
            </span>
          </Link>
        </Card>
      )}

      {item.notes && (
        <Card>
          <h2 className={sectionHeadingClass("mb-2")}>Notes</h2>
          <p className={proseClass("whitespace-pre-wrap")}>{item.notes}</p>
        </Card>
      )}

      <Card id="documents" className="scroll-mt-20" data-focus-list>
        <h2 className={sectionHeadingClass("mb-3")} data-focus-list-fallback>
          Documents
        </h2>
        <DocumentList kind="ITEM" ownerId={id} ownerName={item.description} documents={documents} trashedLinks={view.trashedLinks} />
        {writable && (
          <div className="mt-4 border-t border-border pt-4">
            <ProductDocumentUploadForm action={addItemDocumentAction.bind(null, id)} />
          </div>
        )}
      </Card>

      <RecordMeta
        createdByName={view.createdByName ?? ""}
        creatorRemoved={item.creatorRemoved || view.createdByName == null}
        updatedByName={view.updatedByName}
        createdAt={item.createdAt}
        updatedAt={item.updatedAt}
        memberCount={memberCount}
      />
    </PageShell>
  );
}
