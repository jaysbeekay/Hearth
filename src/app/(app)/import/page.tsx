import { itemsAreCanonical } from "@/lib/items/canonical";
import type { Metadata } from "next";
import { auth } from "@/lib/auth";
import { redirectIfReadOnly } from "@/lib/readOnly";
import { prisma } from "@/lib/prisma";
import { ImportClient } from "@/components/ImportClient";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { BackLink } from "@/components/BackLink";
import { uploadBackLink } from "@/lib/uploadOrigin";
import { getUserPreferences } from "@/lib/userPreferences";
import { PageShell } from "@/components/ui/PageShell";

export const metadata: Metadata = { title: "Upload documents" };

export default async function ImportPage({ searchParams }: { searchParams: Promise<{ from?: string | string[] }> }) {
  // Read-only members can't save documents (the save actions reject them),
  // so send them to Documents instead of a queue that can only fail.
  redirectIfReadOnly(await auth(), "/documents");

  const { from } = await searchParams;
  const [enabledModules, { preferredCurrency }, itemsOn] = await Promise.all([getEnabledModuleKeys(), getUserPreferences(), itemsAreCanonical()]);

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

  return (
    <PageShell width="detail">
      <BackLink {...uploadBackLink(from)} />
      <div>
        <h1 className="text-2xl font-medium">Upload documents</h1>
        <p className="text-sm text-muted">
          Add one document or many. Hearth scans each one, then you check its details and save
          it.
        </p>
      </div>
      <ImportClient defaultCurrency={preferredCurrency} enabledModules={[...enabledModules, ...(itemsOn ? ["INVENTORY"] : [])]} properties={withArchivedLabel(properties)} vehicles={withArchivedLabel(vehicles)} />
    </PageShell>
  );
}
