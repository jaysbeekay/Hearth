import { itemsAreCanonical } from "@/lib/items/canonical";
import type { Metadata } from "next";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { getDocumentStats } from "@/lib/documents/stats";
import { findDocumentsByHashBatch, type DocumentKind } from "@/lib/documents/documentQueries";
import { DOCUMENT_KIND_MODULE } from "@/lib/documents/kinds";
import { SEARCH_TEXT_KINDS } from "@/lib/documents/documentText";
import { InboxReviewClient, type DuplicateMatch } from "@/components/InboxReviewClient";
import { pendingImportCount } from "@/lib/mcp/imports";
import { DocumentsTabs, DocumentsUploadActions } from "@/components/DocumentsTabs";
import { DOCUMENTS_TABS } from "@/lib/routeLabels";
import { auth } from "@/lib/auth";
import { canWrite as sessionCanWrite } from "@/lib/readOnly";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { getUserPreferences } from "@/lib/userPreferences";
import { PageShell } from "@/components/ui/PageShell";
import { tapAreaClass } from "@/lib/ui";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Inbox" };

// #252 — was an unbounded `findMany` with no `take`; every inbox document
// ever saved loaded on every page view regardless of how many were
// actually being reviewed right now.
const PAGE_SIZE = 25;

// Only these three kinds are ones the inbox can natively file into (matches
// classifyInboxDocument's boundary), so only they get a real link + an
// "attach as new version" action — a duplicate match in any other domain is
// still shown, just without an inline action (#206).
// An Item's Documents ("ITEM") only match once Items are switched on (#380),
// when they stand in for the Warranty's and the Inventory item's.
const OWNER_HREF: Partial<Record<DocumentKind | "ITEM", (ownerId: string) => string>> = {
  CONTRACT: (id) => `/contracts/${id}`,
  PRODUCT: (id) => `/products/${id}`,
  INVENTORY_ITEM: (id) => `/inventory/${id}`,
  ITEM: (id) => `/items/${id}`,
};

export default async function InboxPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const { page: pageParam } = await searchParams;
  const page = Math.max(0, Number(pageParam) || 0);
  const session = await auth();
  const canWrite = sessionCanWrite(session);

  const [rows, enabledModules, itemsOn] = await Promise.all([
    prisma.inboxDocument.findMany({
      orderBy: { uploadedAt: "desc" },
      skip: page * PAGE_SIZE,
      take: PAGE_SIZE + 1, // +1 to detect a next page without a separate count()
    }),
    getEnabledModuleKeys(),
    itemsAreCanonical(),
  ]);
  const [properties, vehicles] = await Promise.all([
    enabledModules.has("HOME")
      ? prisma.property.findMany({ where: { deletedAt: null }, select: { id: true, label: true, archivedAt: true } })
      : [],
    enabledModules.has("VEHICLES")
      ? prisma.vehicle.findMany({ where: { deletedAt: null }, select: { id: true, label: true, archivedAt: true } })
      : [],
  ]);
  // #355 — late paperwork (a sale receipt, a final invoice) still files to an
  // Archived record, so it stays in the picker, labelled.
  const withArchivedLabel = (rows: { id: string; label: string; archivedAt: Date | null }[]) =>
    rows.map((row) => ({ id: row.id, label: row.archivedAt ? `${row.label} (archived)` : row.label }));
  const hasMore = rows.length > PAGE_SIZE;
  const docs = rows.slice(0, PAGE_SIZE);

  const stats = await getDocumentStats(enabledModules);
  const filedCount = stats.total - stats.inboxCount;

  // Live-recomputed rather than trusting a stored reference — the matched
  // document may have been deleted since this row's status was set (#206).
  // Batched across every duplicate on this page in one pass per table
  // (9 queries total) instead of one findDocumentsByHash call per row.
  const duplicateHashes = docs
    .filter((d) => d.status === "POSSIBLE_DUPLICATE" && d.sha256)
    .map((d) => d.sha256!);
  const matchesByHash = await findDocumentsByHashBatch(duplicateHashes);

  const duplicatesByDoc = new Map<string, DuplicateMatch[]>();
  for (const doc of docs) {
    if (doc.status !== "POSSIBLE_DUPLICATE" || !doc.sha256) continue;
    const matches = matchesByHash.get(doc.sha256) ?? [];
    duplicatesByDoc.set(
      doc.id,
      matches.map((m) => ({
        kind: m.kind,
        filename: m.filename,
        ownerHref: m.ownerId && OWNER_HREF[m.kind] ? OWNER_HREF[m.kind]!(m.ownerId) : null,
        ownerId: m.ownerId,
        docId: m.id,
      })),
    );
  }

  // #581 — the kinds whose module is switched on (or that have none).
  const enabledKinds = new Set(
    Object.entries(DOCUMENT_KIND_MODULE)
      .filter(([, moduleKey]) => !moduleKey || enabledModules.has(moduleKey))
      .map(([kind]) => kind),
  );
  const importsCount = await pendingImportCount();
  const { preferredCurrency } = await getUserPreferences();

  return (
    <PageShell width="list">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-medium">Documents</h1>
          <p className="text-sm text-muted">
            Documents saved without picking a destination yet. Classify each one, or discard it.
          </p>
        </div>
        {canWrite && <DocumentsUploadActions from={DOCUMENTS_TABS.inbox.href} />}
      </div>

      <DocumentsTabs
        active="inbox"
        inboxCount={stats.inboxCount}
        filedCount={filedCount}
        allCount={stats.total}
        importsCount={importsCount}
      />

      <InboxReviewClient
        defaultCurrency={preferredCurrency}
        docs={docs.map((d) => ({
          id: d.id,
          filename: d.filename,
          size: d.size,
          mimeType: d.mimeType,
          uploadedAt: d.uploadedAt.toISOString(),
          downloadHref: `/api/documents/inbox/${d.id}`,
          fromAddress: d.fromAddress,
          guessedType: d.guessedType,
          status: d.status,
          duplicateOf: duplicatesByDoc.get(d.id) ?? [],
        }))}
        inventoryEnabled={itemsOn || enabledModules.has("INVENTORY")}
        fileOntoKinds={SEARCH_TEXT_KINDS.filter((kind) => enabledKinds.has(kind))}
        properties={withArchivedLabel(properties)}
        vehicles={withArchivedLabel(vehicles)}
        homeEnabled={enabledModules.has("HOME")}
        vehiclesEnabled={enabledModules.has("VEHICLES")}
      />

      {(page > 0 || hasMore) && (
        <div className="flex items-center justify-between border-t border-border pt-4">
          {page > 0 ? (
            <Link href={`/documents/inbox?page=${page - 1}`} className={cn("inline-flex items-center gap-1 text-sm text-accent hover:underline", tapAreaClass)}>
              <ChevronLeft size={16} aria-hidden />
              Newer
            </Link>
          ) : (
            <span />
          )}
          {hasMore && (
            <Link href={`/documents/inbox?page=${page + 1}`} className={cn("inline-flex items-center gap-1 text-sm text-accent hover:underline", tapAreaClass)}>
              Older
              <ChevronRight size={16} aria-hidden />
            </Link>
          )}
        </div>
      )}
    </PageShell>
  );
}
