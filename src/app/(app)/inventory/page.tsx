import { redirectToItems } from "@/lib/items/legacyRoutes";
import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import { getUserPreferences } from "@/lib/userPreferences";
import { InventoryListClient } from "@/components/InventoryListClient";
import { canWrite as sessionCanWrite } from "@/lib/readOnly";
import { MODULE_REGISTRY } from "@/lib/modules/registry";

export const metadata: Metadata = { title: MODULE_REGISTRY.INVENTORY.label };

export default async function InventoryPage() {
  // #380 — once Items are switched on, this page is the Item's.
  await redirectToItems("INVENTORY_ITEM");
  await requireModuleEnabled("INVENTORY");

  const [items, { dateFormat, region }, session] = await Promise.all([
    prisma.inventoryItem.findMany({
      where: { deletedAt: null },
      include: { _count: { select: { documents: true } } },
      orderBy: { createdAt: "desc" },
    }),
    getUserPreferences(),
    auth(),
  ]);

  return (
    <InventoryListClient
      items={items}
      dateFormat={dateFormat}
      region={region}
      canWrite={sessionCanWrite(session)}
    />
  );
}
