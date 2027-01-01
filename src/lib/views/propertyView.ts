// #675 — the Property detail view: everything /home/[id] shows, decided in
// one place. The page renders the result and makes no database calls.
//
// A Property is not a Due record itself: its current Tenancy's lease end is.
// The view finds that Tenancy and reads its Due record from the Due loader
// (#674), so the lease banner and the Reminder card follow the same record
// Reminders and Needs attention do.

import { getDueContext } from "@/lib/appSettings";
import { isCoveringTenancy } from "@/lib/covers";
import { getTrashedVersionLinks } from "@/lib/documents/trashedVersionLinks";
import type { DueContext } from "@/lib/duePolicy";
import { loadPropertyTenancy } from "@/lib/loadDueRecords";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import { prisma } from "@/lib/prisma";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { itemWarrantyRows, type LinkedWarrantyRow } from "@/lib/items/warrantyRows";
import { LIVE_DOCUMENTS, newestFirst, reminderCards } from "@/lib/views/shared";

// The Warranties linked to the Property: once Items are switched on (#380),
// its Items with a Warranty that the household still has, linking to the Item.
async function linkedWarranties(propertyId: string): Promise<LinkedWarrantyRow[]> {
  if (!(await itemsAreCanonical())) {
    return prisma.product.findMany({ where: { propertyId, deletedAt: null }, orderBy: { description: "asc" } });
  }
  const rows = await itemWarrantyRows({ propertyId, archivedAt: null });
  return rows
    .map((row) => ({ ...row, href: `/items/${row.id}` }))
    .sort((a, b) => a.description.localeCompare(b.description));
}

/**
 * The Property's detail view, or null when it doesn't exist or is in Trash.
 * Redirects when the Home module is off.
 */
export async function propertyView(id: string, options: { userId?: string; context?: DueContext } = {}) {
  await requireModuleEnabled("HOME");
  const context = options.context ?? (await getDueContext());
  const [found, contracts, products, lease] = await Promise.all([
    prisma.property.findFirst({
      where: { id, deletedAt: null },
      include: {
        createdBy: { select: { name: true } },
        updatedBy: { select: { name: true } },
        items: { where: { deletedAt: null }, include: { documents: LIVE_DOCUMENTS } },
        valuations: { where: { deletedAt: null }, orderBy: { valuedAt: "desc" } },
      },
    }),
    prisma.contract.findMany({ where: { propertyId: id, deletedAt: null }, orderBy: { title: "asc" } }),
    linkedWarranties(id),
    // The current Tenancy's lease end, while it has one. An Archived
    // Property has no current Tenancy (#355), so it has no banner or card.
    loadPropertyTenancy(id, { context }),
  ]);
  if (!found) return null;
  const { createdBy, updatedBy, items, valuations, ...property } = found;

  const [[leaseCard = null], trashedLinks] = await Promise.all([
    lease ? reminderCards(lease, context, options.userId) : [],
    getTrashedVersionLinks(
      "HOME_ITEM",
      items.map((item) => item.id),
    ),
  ]);
  // #457 — a lease end its linked Contract Covers is the Contract's to remind
  // about. Once a fixed-term Covering Contract has ended, the lease end is
  // the Tenancy's again (it has its own entry), so no Contract is named.
  const tenancy = lease?.row.tenancy;
  const covers = tenancy && lease.entries.length === 0 && isCoveringTenancy(tenancy.contract, tenancy.leaseEnd);
  const covering = covers ? tenancy.contract : null;

  return {
    property,
    /** The household's today and default thresholds, for the linked records' cards. */
    context,
    /** The current Tenancy, while it has a lease end, for the banner's links and the test Reminder. */
    tenancyId: tenancy?.id ?? null,
    /** The lease end's Due entries, for its banner. None while a Contract Covers it and hasn't ended. */
    leaseEntries: lease?.entries ?? [],
    /** The Contract whose Reminders stand in for the lease end's, while one does. */
    leaseCoveredBy: covering ? { id: covering.id, title: covering.title } : null,
    /** The lease end's Reminder card; null without a Due entry. */
    leaseCard,
    /** Contracts and Warranties linked to the Property that aren't in Trash. */
    contracts,
    products,
    /** Maintenance records, newest first, each with its live Documents. */
    maintenanceRecords: newestFirst(items),
    /** Valuations not in Trash, newest first. */
    valuations,
    trashedLinks,
    createdByName: createdBy.name,
    updatedByName: updatedBy?.name ?? null,
  };
}

export type PropertyView = NonNullable<Awaited<ReturnType<typeof propertyView>>>;
