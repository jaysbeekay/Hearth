import { prisma } from "@/lib/prisma";
import { getPendingExtractionReview, type PendingReviewField } from "@/lib/documents/extractionReview";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { itemRules } from "@/lib/recordFilters";

export interface QuickCheckRecord {
  kind: "CONTRACT" | "PRODUCT" | "ITEM";
  id: string;
  title: string;
  subtitle?: string;
  href: string;
  /** The record's updatedAt when this was read, so a newer edit isn't overwritten. */
  version: string;
  fields: PendingReviewField[];
}

const NEWEST_FIRST = { createdAt: "desc" } as const;

/**
 * Every record saved with auto-filled details nobody has checked yet, for
 * the Quick check screen (#358): Contracts, then Warranties. Once Items are
 * switched on (#380) the Warranties give way to Items, with or without a
 * Warranty, since any Item can be scanned in; an Archived Item is left out,
 * as it is from Needs attention.
 */
export async function quickCheckRecords(): Promise<QuickCheckRecord[]> {
  const contracts = await prisma.contract.findMany({
    where: { extractionPending: true, deletedAt: null },
    orderBy: NEWEST_FIRST,
    select: { id: true, title: true, provider: true, updatedAt: true },
  });
  const contractRecords = contracts.map(async (c) => ({
    kind: "CONTRACT" as const,
    id: c.id,
    title: c.title,
    subtitle: c.provider,
    href: `/contracts/${c.id}`,
    version: c.updatedAt.toISOString(),
    fields: await getPendingExtractionReview("CONTRACT", c.id),
  }));
  const select = { id: true, description: true, manufacturer: true, updatedAt: true } as const;
  const items = await itemsAreCanonical();
  const rows = items
    ? await prisma.item.findMany({ where: itemRules.review.where, orderBy: NEWEST_FIRST, select })
    : await prisma.product.findMany({ where: { extractionPending: true, deletedAt: null }, orderBy: NEWEST_FIRST, select });
  const kind = items ? ("ITEM" as const) : ("PRODUCT" as const);
  const rowRecords = rows.map(async (row) => ({
    kind,
    id: row.id,
    title: row.description,
    subtitle: row.manufacturer ?? undefined,
    href: `${items ? "/items" : "/products"}/${row.id}`,
    version: row.updatedAt.toISOString(),
    fields: await getPendingExtractionReview(kind, row.id),
  }));
  return Promise.all([...contractRecords, ...rowRecords]);
}
