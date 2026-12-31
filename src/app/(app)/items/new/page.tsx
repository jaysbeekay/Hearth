import { getUserPreferences } from "@/lib/userPreferences";
import { BackLink } from "@/components/BackLink";
import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { redirectIfReadOnly } from "@/lib/readOnly";
import { prisma } from "@/lib/prisma";
import { requireModuleEnabled } from "@/lib/modules/enablement";
import { itemCutoverReadiness } from "@/lib/items/cutoverReadiness";
import { createCatalogItem } from "@/lib/actions/inventory";
import { InventoryItemForm } from "@/components/InventoryItemForm";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { createItem } from "@/lib/actions/items";
import { ProductForm } from "@/components/ProductForm";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { getReminderConfig, isBarcodeLookupConfigured } from "@/lib/appSettings";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Add item" };

// #380 — once Items are switched on: one form for anything the household
// owns, with or without a Warranty. `?warranty=1` starts with the Warranty
// section on, for "Add a warranty".
async function NewItem({ withWarranty, startScanning }: { withWarranty: boolean; startScanning: boolean }) {
  redirectIfReadOnly(await auth(), "/items");
  const [{ preferredCurrency }, enabledModules, barcodeLookupEnabled, { defaultDays }] = await Promise.all([
    getUserPreferences(),
    getEnabledModuleKeys(),
    isBarcodeLookupConfigured(),
    getReminderConfig(),
  ]);
  const homeEnabled = enabledModules.has("HOME");
  const properties = homeEnabled
    ? await prisma.property.findMany({ where: { deletedAt: null, archivedAt: null }, select: { id: true, label: true }, orderBy: { label: "asc" } })
    : [];
  return (
    <PageShell width="form">
      <BackLink href="/items" label="Items" />
      <div>
        <h1 className="text-2xl font-medium">Add item</h1>
        <p className="mt-1 text-xs text-muted">Something you own. Add its warranty now or later.</p>
      </div>
      <Card>
        <ProductForm
          cancelHref="/items"
          defaultReminderDays={defaultDays}
          action={createItem}
          item={{ category: null, location: null, hasWarranty: withWarranty, warrantyRegistered: false, warrantyExtended: false }}
          defaultCurrency={preferredCurrency}
          properties={properties}
          homeEnabled={homeEnabled}
          barcodeLookupEnabled={barcodeLookupEnabled}
          startScanning={startScanning}
        />
      </Card>
    </PageShell>
  );
}

export default async function NewItemPage({ searchParams }: { searchParams: Promise<{ warranty?: string; scan?: string }> }) {
  const { warranty, scan } = await searchParams;
  if (await itemsAreCanonical()) return <NewItem withWarranty={warranty === "1"} startScanning={scan === "1"} />;
  if (process.env.ITEMS_PREVIEW !== "1" || !(await itemCutoverReadiness()).ready) redirect("/products");
  await requireModuleEnabled("INVENTORY");
  redirectIfReadOnly(await auth(), "/items");
  const products = await prisma.product.findMany({ where: { deletedAt: null }, select: { id: true, description: true }, orderBy: { description: "asc" } });
  return <div className="max-w-xl space-y-6">
    <BackLink href="/items" label="Items" />
    <header><h1 className="text-2xl font-medium">Add item</h1></header>
    <InventoryItemForm defaultCurrency={(await getUserPreferences()).preferredCurrency} action={createCatalogItem} cancelHref="/items" products={products} itemRoute />
    <p className="text-sm text-muted">Need a warranty record first? <Link href="/products/new" className="underline">Add a warranty</Link>.</p>
  </div>;
}
