// #675 — the Tenancy view: everything /home/[id]/rental shows for a
// Property's Tenancies and rental statements. The page renders the result
// and makes no database calls.

import { getTrashedVersionLinks } from "@/lib/documents/trashedVersionLinks";
import { currentTenancy } from "@/lib/dueRecords";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import { prisma } from "@/lib/prisma";
import { LIVE_DOCUMENTS } from "@/lib/views/shared";

/**
 * A Property's Tenancy view, or null when the Property doesn't exist or is
 * in Trash. Redirects when the Home module is off.
 */
export async function tenancyView(propertyId: string) {
  await requireModuleEnabled("HOME");
  const [found, linkableContracts] = await Promise.all([
    prisma.property.findFirst({
      where: { id: propertyId, deletedAt: null },
      include: {
        rentalAgreements: { where: { deletedAt: null }, include: { contract: true }, orderBy: { createdAt: "desc" } },
        rentalStatements: {
          where: { deletedAt: null },
          include: { documents: LIVE_DOCUMENTS },
          orderBy: { periodStart: "desc" },
        },
      },
    }),
    prisma.contract.findMany({
      // A Contract links to one Tenancy at most, and one in Trash can't be
      // linked (linkTenancyContractCommand refuses both). One still held by
      // a Tenancy in Trash is listed but disabled, so it's clear why it
      // can't be picked (#427).
      where: {
        category: "RENTAL",
        deletedAt: null,
        OR: [{ rentalAgreement: null }, { rentalAgreement: { deletedAt: { not: null } } }],
      },
      select: { id: true, title: true, provider: true, rentalAgreement: { select: { id: true } } },
      orderBy: { title: "asc" },
    }),
  ]);
  if (!found) return null;
  const { rentalAgreements: agreements, rentalStatements: statements, ...property } = found;

  return {
    property,
    /** Every Tenancy not in Trash, newest entered first, with its linked Contract. */
    agreements,
    /** The Property's current Tenancy; the others are history. */
    currentTenancyId: currentTenancy({ ...property, rentalAgreements: agreements })?.id ?? null,
    /** Rental statements not in Trash, latest period first, each with its live Documents. */
    statements,
    /** Rental Contracts a Tenancy could be linked to. */
    linkableContracts,
    trashedLinks: await getTrashedVersionLinks(
      "RENTAL_STATEMENT",
      statements.map((statement) => statement.id),
    ),
  };
}

export type TenancyView = NonNullable<Awaited<ReturnType<typeof tenancyView>>>;
