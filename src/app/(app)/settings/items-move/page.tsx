import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ITEMS_SWITCHING_SETTING, itemsAreCanonical, switchingHoldIsFresh } from "@/lib/items/canonical";
import { getUserPreferences } from "@/lib/userPreferences";
import { formatTimestamp } from "@/lib/utils";
import { MoveToItemsForm } from "@/components/MoveToItemsForm";
import { BackLink } from "@/components/BackLink";
import { SETTINGS_ROUTES, settingsBackLink } from "@/lib/routeLabels";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import { inlineLinkClass, sectionHeadingClass } from "@/lib/ui";

export const metadata: Metadata = { title: SETTINGS_ROUTES.itemsMove.label };

// #380: where an admin moves the household's Warranties and Inventory items to Items.
export default async function ItemsMovePage() {
  const session = await auth();
  if (session?.user.role !== "ADMIN") redirect("/settings");

  const [moved, hold, warranties, inventoryItems, lastBackup, { dateFormat, displayTimeZone }] = await Promise.all([
    itemsAreCanonical(),
    prisma.appSetting.findUnique({ where: { key: ITEMS_SWITCHING_SETTING }, select: { value: true } }),
    prisma.product.count(),
    prisma.inventoryItem.count(),
    prisma.backupLog.findFirst({ where: { status: "SUCCESS" }, orderBy: { startedAt: "desc" }, select: { startedAt: true } }),
    getUserPreferences(),
  ]);

  return (
    <PageShell width="form">
      <BackLink {...settingsBackLink(SETTINGS_ROUTES.itemsMove)} />
      <h1 className="text-2xl font-medium">{SETTINGS_ROUTES.itemsMove.label}</h1>

      {moved ? (
        <Card as="section">
          <p className="text-sm">
            Your records have moved. Warranties and inventory are now one list of{" "}
            <Link href="/items" className={inlineLinkClass}>
              items
            </Link>
            .
          </p>
        </Card>
      ) : (
        <>
          <Card as="section" className="space-y-3">
            <h2 className={sectionHeadingClass()}>What this does</h2>
            <p className="text-sm">
              Warranties and inventory become one list of items. A warranty and the inventory record linked to it become a
              single item, with their documents, reminders and history. Nothing is deleted: the old records are kept,
              unused, in the database.
            </p>
            <ul className="space-y-1 text-sm">
              <li>Warranties to move: {warranties}</li>
              <li>Inventory records to move: {inventoryItems}</li>
              <li>
                Last successful backup:{" "}
                {lastBackup ? formatTimestamp(lastBackup.startedAt, dateFormat, displayTimeZone) : "none recorded"}
              </li>
            </ul>
          </Card>

          <Card as="section" className="space-y-3">
            <h2 className={sectionHeadingClass()}>Before you start</h2>
            <ul className="list-disc space-y-1 pl-5 text-sm">
              <li>
                This can&apos;t be undone from inside Hearth. The only way back is to restore a backup taken before it, so{" "}
                <Link href={SETTINGS_ROUTES.backups.href} className={inlineLinkClass}>
                  take one now
                </Link>
                .
              </li>
              <li>
                Run it while nobody else is using Hearth. New changes to warranties and inventory are refused while it runs,
                and if one that was already under way lands during the move, the move stops and you run it again.
              </li>
              <li>If anything doesn&apos;t add up, the move stops, changes nothing and tells you why.</li>
            </ul>
            {switchingHoldIsFresh(hold?.value, new Date()) ? (
              <p className="text-sm text-warning">
                A move is running, or one stopped part-way in the last 15 minutes. Reload this page in a few minutes to see
                whether it finished.
              </p>
            ) : (
              <MoveToItemsForm />
            )}
          </Card>
        </>
      )}
    </PageShell>
  );
}
