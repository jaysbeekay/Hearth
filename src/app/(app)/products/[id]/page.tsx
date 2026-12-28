import { redirectToItems } from "@/lib/items/legacyRoutes";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil, Trash2, Home, Package } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { addDocumentAction } from "@/lib/actions/documents";
import { documentFileHref } from "@/lib/documents/kinds";
import {
  deleteProduct,
  confirmProductExtraction,
  reviewProductExtraction,
  restoreProduct,
} from "@/lib/actions/products";
import { getPendingExtractionReview } from "@/lib/documents/extractionReview";
import { ExpiryBadge } from "@/components/ExpiryBadge";
import { ConfirmForm } from "@/components/ConfirmForm";
import { DetailOverflowMenu } from "@/components/DetailOverflowMenu";
import { DetailStatusBanner } from "@/components/DetailStatusBanner";
import { activeSnoozeUntil } from "@/lib/snooze";
import { ExtractionReviewPanel } from "@/components/ExtractionReviewPanel";
import { DetailField as Detail } from "@/components/DetailField";
import { ProductDocumentUploadForm } from "@/components/ProductDocumentUploadForm";
import { DocumentList } from "@/components/DocumentList";
import { getTrashedVersionLinks } from "@/lib/documents/trashedVersionLinks";
import { RecordMeta } from "@/components/RecordMeta";
import { RecordPhoto } from "@/components/RecordPhoto";
import { AddEndDateCard } from "@/components/EndDateNote";
import { ReminderHealthCard } from "@/components/ReminderHealthCard";
import { getReminderHealth } from "@/lib/notifications/health";
import { DocFallbackBanner } from "@/components/DocFallbackBanner";
import { formatCurrency, formatDate } from "@/lib/utils";
import { getDueContext } from "@/lib/appSettings";
import { bannerRepeatsBadge, headlineEntry, warrantyDue } from "@/lib/dueRecords";
import { getUserPreferences } from "@/lib/userPreferences";
import { getHouseholdMemberCount } from "@/lib/household";
import { auth } from "@/lib/auth";
import { canWrite as sessionCanWrite } from "@/lib/readOnly";
import { BackLink } from "@/components/BackLink";
import { Card } from "@/components/ui/Card";
import { buttonClass, menuItemClass, cardClass, sectionHeadingClass, proseClass } from "@/lib/ui";
import { PageShell } from "@/components/ui/PageShell";
import { RememberRecentRecord } from "@/components/RememberRecentRecord";
import { recordMetadata, detailTitle } from "@/lib/recordTitles";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordMetadata("product", id, detailTitle("product"), "Warranty");
}

export default async function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ docFallback?: string }>;
}) {
  const { id } = await params;
  // #380 — once Items are switched on, this page is the Item's.
  await redirectToItems("PRODUCT", { id });
  const session = await auth();
  const canWrite = sessionCanWrite(session);
  const { docFallback } = await searchParams;
  const [found, { dateFormat, region }, memberCount, due, modules] = await Promise.all([
    prisma.product.findUnique({
      where: { id },
      include: {
        documents: { where: { deletedAt: null }, orderBy: { uploadedAt: "desc" } },
        createdBy: true,
        updatedBy: true,
        snoozedBy: { select: { name: true } },
        property: true,
        warrantyForItems: { where: { deletedAt: null }, select: { id: true, label: true } },
      },
    }),
    getUserPreferences(),
    getHouseholdMemberCount(),
    getDueContext(),
    getEnabledModuleKeys(),
  ]);
  if (!found || found.deletedAt) notFound();
  // #1030 — a module that is off shows none of its records here.
  const product = {
    ...found,
    property: modules.has("HOME") ? found.property : null,
    warrantyForItems: modules.has("INVENTORY") ? found.warrantyForItems : [],
  };
  const trashedLinks = await getTrashedVersionLinks("PRODUCT", [product.id]);

  const hasDetails = [
    product.manufacturer,
    product.model,
    product.vendor,
    product.serialNumber,
    product.barcode,
    product.purchaseDate,
    product.warrantyEndDate,
    product.price,
  ].some((v) => v != null && String(v).trim() !== "");
  const pendingReview = product.extractionPending
    ? await getPendingExtractionReview("PRODUCT", product.id)
    : [];

  // #384 — from the Due policy: due soon, later, or Lapsed (never Expired).
  const dueEntries = warrantyDue(product, due);
  const snoozedUntil = activeSnoozeUntil({ kind: "warranty", ...product }, due.today);
  const boundUpload = addDocumentAction.bind(null, "PRODUCT", product.id);
  const reminderHealth = await getReminderHealth({
    ownerType: "PRODUCT",
    ownerId: product.id,
    record: { kind: "warranty", ...product },
    userId: session?.user.id,
  });
  const photo = product.documents.find(
    (doc) => doc.kind === "PHOTO" && doc.mimeType.startsWith("image/"),
  );

  return (
    <PageShell width="detail">
      <RememberRecentRecord kind="warranty" id={id} />
      <div>
        <BackLink href="/products" label="Warranties" />
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted">
            {product.manufacturer ?? product.vendor ?? "Warranty"}
          </p>
          <h1 className="text-2xl font-medium">{product.description}</h1>
          {product.vendor && <p className="text-muted">{product.vendor}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* #405 — no badge while the banner below says the same thing. */}
          {!bannerRepeatsBadge(headlineEntry(dueEntries), dueEntries) && (
            <ExpiryBadge entry={headlineEntry(dueEntries)} empty="No warranty end date" />
          )}
          {canWrite && (
            <>
              <Link
                href={`/products/${product.id}/edit`}
                className={buttonClass("secondary")}
              >
                <Pencil size={16} />
                Edit
              </Link>
              <DetailOverflowMenu>
                <ConfirmForm
                  action={deleteProduct.bind(null, product.id)}
                  undo={{ action: restoreProduct.bind(null, product.id), href: `/products/${product.id}` }}
                  confirmText="Delete this warranty? Its documents are kept, and you can restore it within 30 days from Household settings → Recently deleted."
                  className={menuItemClass({ destructive: true })}
                  offline={{ entity: "product", entityId: product.id, label: `Delete warranty: ${product.description}` }}
                >
                  <Trash2 size={16} />
                  Delete
                </ConfirmForm>
              </DetailOverflowMenu>
            </>
          )}
        </div>
      </div>

      {photo && <RecordPhoto src={documentFileHref(photo.id)} alt={product.description} />}

      <DocFallbackBanner docFallback={docFallback} />

      <DetailStatusBanner
        entries={dueEntries}
        hasDocuments={product.documents.length > 0}
        documentsHref="#documents"
        editHref={`/products/${product.id}/edit`}
        renewLabel="Review warranty"
        snooze={{
          kind: "warranty",
          recordId: product.id,
          title: product.description,
          until: snoozedUntil,
          byName: product.snoozedBy?.name,
        }}
        needsReview={
          product.extractionPending && pendingReview.length === 0
            ? { onConfirm: confirmProductExtraction.bind(null, product.id) }
            : undefined
        }
      />

      {pendingReview.length > 0 && (
        <ExtractionReviewPanel fields={pendingReview} action={reviewProductExtraction.bind(null, product.id)} />
      )}

      {/* #405 — empty fields aren't shown, so a card with none of them isn't either. */}
      {hasDetails && (
        <Card>
          <dl className="grid grid-cols-2 gap-4 md:grid-cols-3">
            <Detail label="Brand" value={product.manufacturer ?? "—"} />
            <Detail label="Model" value={product.model ?? "—"} />
            <Detail label="Vendor / retailer" value={product.vendor ?? "—"} />
            <Detail label="Serial number" value={product.serialNumber ?? "—"} copyable />
            <Detail label="Barcode" value={product.barcode ?? "—"} copyable />
            <Detail label="Purchase date" value={formatDate(product.purchaseDate, dateFormat)} />
            <Detail label="Warranty end date" value={formatDate(product.warrantyEndDate, dateFormat)} />
            <Detail
              label="Price"
              value={product.price != null ? formatCurrency(product.price, product.currency, undefined, region) : "—"}
            />
          </dl>
        </Card>
      )}

      {product.warrantyEndDate ? (
        <ReminderHealthCard
          health={reminderHealth}
          dateFormat={dateFormat}
          testTarget={{ kind: "warranty", id: product.id }}
        />
      ) : (
        <AddEndDateCard editHref={`/products/${product.id}/edit#warrantyEndDate`} canWrite={canWrite} />
      )}

      {(product.property || product.warrantyForItems.length > 0) && (
        <Card>
          <h2 className={sectionHeadingClass("mb-3")}>Linked to</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {product.property && (
              <Link
                href={`/home/${product.property.id}`}
                className={cardClass({ interactive: true }, "flex items-center gap-3")}
              >
                <Home size={16} className="text-muted" />
                <span>
                  <span className="block text-sm font-medium">{product.property.label}</span>
                  <span className="block text-xs text-muted">Property</span>
                </span>
              </Link>
            )}
            {product.warrantyForItems.map((invItem) => (
              <Link
                key={invItem.id}
                href={`/inventory/${invItem.id}`}
                className={cardClass({ interactive: true }, "flex items-center gap-3")}
              >
                <Package size={16} className="text-muted" />
                <span>
                  <span className="block text-sm font-medium">{invItem.label}</span>
                  <span className="block text-xs text-muted">Item with this warranty</span>
                </span>
              </Link>
            ))}
          </div>
        </Card>
      )}

      {product.notes && (
        <Card>
          <h2 className={sectionHeadingClass("mb-2")}>Notes</h2>
          <p className={proseClass("whitespace-pre-wrap")}>{product.notes}</p>
        </Card>
      )}

      <Card id="documents" className="scroll-mt-20" data-focus-list>
        <h2 className={sectionHeadingClass("mb-3")} data-focus-list-fallback>
          Documents
        </h2>
        <DocumentList kind="PRODUCT" ownerId={product.id} ownerName={product.description} documents={product.documents} trashedLinks={trashedLinks.get(product.id)} />
        {canWrite && (
          <div className="mt-4 border-t border-border pt-4">
            <ProductDocumentUploadForm action={boundUpload} />
          </div>
        )}
      </Card>

      <RecordMeta
        createdByName={product.createdBy.name}
        creatorRemoved={product.creatorRemoved}
        updatedByName={product.updatedBy?.name}
        createdAt={product.createdAt}
        updatedAt={product.updatedAt}
        memberCount={memberCount}
      />
    </PageShell>
  );
}
