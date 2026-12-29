import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Pencil, Trash2 } from "lucide-react";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import { prisma } from "@/lib/prisma";
import { formatCurrency } from "@/lib/utils";
import { ConfirmForm } from "@/components/ConfirmForm";
import { DetailOverflowMenu } from "@/components/DetailOverflowMenu";
import { deletePortfolio } from "@/lib/actions/wealth";
import { auth } from "@/lib/auth";
import { canWrite as sessionCanWrite } from "@/lib/readOnly";
import { BackLink } from "@/components/BackLink";
import { Card } from "@/components/ui/Card";
import { buttonClass, emptyStateClass, menuItemClass } from "@/lib/ui";
import { PageShell } from "@/components/ui/PageShell";

export const metadata: Metadata = { title: "Portfolios" };

export default async function PortfoliosPage() {
  await requireModuleEnabled("WEALTH");
  const canWrite = sessionCanWrite(await auth());

  const portfolios = await prisma.portfolio.findMany({
    include: { holdings: { include: { _count: { select: { trades: { where: { deletedAt: null } } } } } } },
    orderBy: { name: "asc" },
  });

  return (
    <PageShell width="list" data-focus-list>
      <div className="flex items-center justify-between text-scaled:flex-wrap text-scaled:gap-2">
        <div>
          <BackLink href="/wealth" label="Wealth" />
          <h1 className="mt-1 text-2xl font-medium">Portfolios</h1>
        </div>
        {canWrite && (
          <Link
            href="/wealth/portfolios/new"
            className={buttonClass("primary")}
            data-focus-list-fallback
          >
            <Plus size={16} />
            Add portfolio
          </Link>
        )}
      </div>

      {portfolios.length === 0 ? (
        <p className={emptyStateClass()}>
          No portfolios yet.
        </p>
      ) : (
        <div className="space-y-3">
          {portfolios.map((p) => (
            <Card key={p.id} data-focus-row>
              <div className="flex items-start justify-between gap-4">
                <Link href={`/wealth/portfolios/${p.id}`} className="min-w-0">
                  <p className="font-medium hover:text-accent">{p.name}</p>
                  {p.description && <p className="text-sm text-muted">{p.description}</p>}
                  <p className="mt-1 text-sm text-muted">
                    {p.holdings.length} holding{p.holdings.length !== 1 ? "s" : ""} · {p.currency}
                  </p>
                </Link>
                <div className="flex items-center gap-2">
                  {canWrite && (
                    <>
                      <Link
                        href={`/wealth/portfolios/${p.id}/edit`}
                        className={buttonClass("secondary")}
                      >
                        <Pencil size={16} />
                        Edit
                      </Link>
                      <DetailOverflowMenu label={`More actions for ${p.name}`}>
                        <ConfirmForm
                          removesRow
                          action={deletePortfolio.bind(null, p.id)}
                          confirmText={`Delete "${p.name}" and all its holdings and trades? This cannot be undone.`}
                          actionLabel={`Delete "${p.name}"`}
                          className={menuItemClass({ destructive: true })}
                          offline={{ entity: "portfolio", entityId: p.id, label: `Delete portfolio: ${p.name}` }}
                        >
                          <Trash2 size={16} />
                          Delete
                        </ConfirmForm>
                      </DetailOverflowMenu>
                    </>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </PageShell>
  );
}
