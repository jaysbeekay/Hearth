import { redirectToItems } from "@/lib/items/legacyRoutes";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil, Trash2 } from "lucide-react";
import { prisma } from "@/lib/prisma";
import { addDocumentAction } from "@/lib/actions/documents";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import { deleteInventoryItem, restoreInventoryItem } from "@/lib/actions/inventory";
import { ConfirmForm } from "@/components/ConfirmForm";
import { DetailOverflowMenu } from "@/components/DetailOverflowMenu";
import { DocumentUploadForm } from "@/components/DocumentUploadForm";
import { DocumentList } from "@/components/DocumentList";
import { getTrashedVersionLinks } from "@/lib/documents/trashedVersionLinks";
import { RecordMeta } from "@/components/RecordMeta";
import { formatCurrency, formatDate } from "@/lib/utils";
import { getUserPreferences } from "@/lib/userPreferences";
import { getHouseholdMemberCount } from "@/lib/household";
import { auth } from "@/lib/auth";
import { canWrite as sessionCanWrite } from "@/lib/readOnly";
import { BackLink } from "@/components/BackLink";
import { Card } from "@/components/ui/Card";
import { buttonClass, menuItemClass, sectionHeadingClass, proseClass } from "@/lib/ui";
import { PageShell } from "@/components/ui/PageShell";
import { RememberRecentRecord } from "@/components/RememberRecentRecord";

export const metadata: Metadata = { title: "Item" };

const CATEGORY_LABELS: Record<string, string> = {
  APPLIANCE: "Appliance",
  ELECTRONICS: "Electronics",
  FURNITURE: "Furniture",
  TOOL: "Tool",
  CLOTHING: "Clothing",
  SPORTING: "Sporting",
  BOOK: "Book",
  MEDIA: "Media",
  OTHER: "Other",
};

export default async function InventoryItemPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // #380 — once Items are switched on, this page is the Item's.
  await redirectToItems("INVENTORY_ITEM", { id });
  await requireModuleEnabled("INVENTORY");

  const canWrite = sessionCanWrite(await auth());
  const [item, { dateFormat, region }, memberCount] = await Promise.all([
    prisma.inventoryItem.findUnique({
      where: { id },
      include: {
        createdBy: true,
        updatedBy: true,
        documents: { where: { deletedAt: null }, orderBy: { uploadedAt: "desc" } },
      },
    }),
    getUserPreferences(),
    getHouseholdMemberCount(),
  ]);
  if (!item || item.deletedAt) notFound();
  const trashedLinks = await getTrashedVersionLinks("INVENTORY_ITEM", [item.id]);

  return (
    <PageShell width="detail">
      <RememberRecentRecord kind="inventory" id={id} />
      <div>
        <BackLink href="/inventory" label="Inventory" />
      </div>

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-muted">{CATEGORY_LABELS[item.category] ?? item.category}</p>
          <h1 className="text-2xl font-medium">{item.label}</h1>
          {(item.brand || item.model) && (
            <p className="text-muted">{[item.brand, item.model].filter(Boolean).join(" · ")}</p>
          )}
        </div>
        <div className="flex gap-2">
          {canWrite && (
            <>
              <Link
                href={`/inventory/${id}/edit`}
                className={buttonClass("secondary")}
              >
                <Pencil size={16} />
                Edit
              </Link>
              <DetailOverflowMenu>
                <ConfirmForm
                  action={deleteInventoryItem.bind(null, id)}
                  undo={{ action: restoreInventoryItem.bind(null, id), href: `/inventory/${id}` }}
                  confirmText="Delete this item? Its documents are kept, and you can restore it within 30 days from Household settings → Recently deleted."
                  className={menuItemClass({ destructive: true })}
                  offline={{ entity: "inventoryItem", entityId: id, label: `Delete item: ${item.label}` }}
                >
                  <Trash2 size={16} />
                  Delete
                </ConfirmForm>
              </DetailOverflowMenu>
            </>
          )}
        </div>
      </div>

      <Card as="section">
        <dl className="grid grid-cols-2 gap-4 text-sm">
          {item.serialNumber && (
            <div className="min-w-0">
              <dt className="text-xs text-muted">Serial number</dt>
              <dd className="font-medium font-mono break-words">{item.serialNumber}</dd>
            </div>
          )}
          {item.location && (
            <div className="min-w-0">
              <dt className="text-xs text-muted">Location</dt>
              <dd className="font-medium break-words">{item.location}</dd>
            </div>
          )}
          {item.purchaseDate && (
            <div className="min-w-0">
              <dt className="text-xs text-muted">Purchased</dt>
              <dd className="font-medium break-words">{formatDate(item.purchaseDate, dateFormat)}</dd>
            </div>
          )}
          {item.purchasePrice != null && (
            <div className="min-w-0">
              <dt className="text-xs text-muted">Purchase price</dt>
              <dd className="font-medium break-words">{formatCurrency(item.purchasePrice, item.currency, undefined, region)}</dd>
            </div>
          )}
          {(item.warrantyRegistered || item.warrantyExtended || item.warrantyProductId) && (
            <div className="min-w-0">
              <dt className="text-xs text-muted">Warranty status</dt>
              <dd className="font-medium break-words">
                {[item.warrantyRegistered && "Registered", item.warrantyExtended && "Extended"]
                  .filter(Boolean)
                  .join(" · ") || "Linked warranty"}
              </dd>
            </div>
          )}
        </dl>
        {item.notes && (
          <p className={proseClass("mt-4 whitespace-pre-wrap")}>{item.notes}</p>
        )}
      </Card>

      <Card as="section" data-focus-list>
        <h2 className={sectionHeadingClass("mb-3")} data-focus-list-fallback>
          Documents
        </h2>
        <DocumentList kind="INVENTORY_ITEM" ownerId={item.id} ownerName={item.label} documents={item.documents} trashedLinks={trashedLinks.get(item.id)} />
        {canWrite && (
          <div className="mt-4 border-t border-border pt-4">
            <DocumentUploadForm action={addDocumentAction.bind(null, "INVENTORY_ITEM", id)} />
          </div>
        )}
      </Card>

      <RecordMeta
        createdByName={item.createdBy.name}
        creatorRemoved={item.creatorRemoved}
        createdAt={item.createdAt}
        updatedAt={item.updatedAt}
        updatedByName={item.updatedBy?.name}
        memberCount={memberCount}
      />
    </PageShell>
  );
}
