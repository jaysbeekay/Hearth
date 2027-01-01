import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { redirectIfReadOnly } from "@/lib/readOnly";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import { addParent, isAddParentKind, type AddParentKind } from "@/lib/addChoices";
import { BackLink } from "@/components/BackLink";
import { PageShell } from "@/components/ui/PageShell";
import { Card } from "@/components/ui/Card";
import { buttonClass, cardClass } from "@/lib/ui";

export const metadata: Metadata = { title: "Add" };

const live = { deletedAt: null, archivedAt: null };

// The records a nested one can be filed under, by name.
async function parentsOf(kind: AddParentKind): Promise<{ id: string; label: string }[]> {
  if (kind === "repair") return prisma.property.findMany({ where: live, select: { id: true, label: true }, orderBy: { label: "asc" } });
  if (kind === "service") return prisma.vehicle.findMany({ where: live, select: { id: true, label: true }, orderBy: { label: "asc" } });
  const trips = await prisma.trip.findMany({ where: { deletedAt: null }, select: { id: true, title: true }, orderBy: { startDate: "desc" } });
  return trips.map((trip) => ({ id: trip.id, label: trip.title }));
}

// #204 — a nested record needs a parent, so the Add sheet's choice for one
// lands here: pick the parent and go on to the form. With one parent there
// is nothing to pick, and with none this says what to add first.
export default async function AddUnderParentPage({ params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const config = addParent(kind);
  if (!config || !isAddParentKind(kind)) notFound();
  await requireModuleEnabled(config.module);
  redirectIfReadOnly(await auth(), "/dashboard");

  const parents = await parentsOf(kind);
  if (parents.length === 1) redirect(config.formHref(parents[0].id));

  return (
    <PageShell width="form">
      <BackLink href="/dashboard" label="Dashboard" />
      <div>
        <h1 className="text-2xl font-medium">{config.title}</h1>
        {parents.length > 0 && <p className="mt-1 text-sm text-muted">Which {config.parent} is it for?</p>}
      </div>
      {parents.length === 0 ? (
        <Card className="space-y-3">
          <p className="text-sm text-muted">
            You have no {config.parents} in use. Add the {config.parent} first, then add this from its page.
          </p>
          <Link href={config.newParentHref} className={buttonClass("primary")}>
            Add a {config.parent}
          </Link>
        </Card>
      ) : (
        <ul className="space-y-2">
          {parents.map((parent) => (
            <li key={parent.id}>
              <Link href={config.formHref(parent.id)} className={cardClass({ interactive: true }, "block text-sm font-medium")}>
                {parent.label}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}
