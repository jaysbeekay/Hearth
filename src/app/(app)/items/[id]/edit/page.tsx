import { BackLink } from "@/components/BackLink";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { redirectIfReadOnly } from "@/lib/readOnly";
import { prisma } from "@/lib/prisma";
import { isModuleEnabled } from "@/lib/modules/enablement";
import { itemCutoverReadiness } from "@/lib/items/cutoverReadiness";
import { updateCatalogItem } from "@/lib/actions/inventory";
import { InventoryItemForm } from "@/components/InventoryItemForm";
import { inTrashLabel } from "@/lib/trashWording";
import { recordMetadata } from "@/lib/recordTitles";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { updateItem } from "@/lib/actions/items";
import { ProductForm } from "@/components/ProductForm";
import { getReminderConfig } from "@/lib/appSettings";
import { propertyLinkTargets } from "@/lib/linkTargets";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordMetadata("item", id, (name) => `Edit ${name}`, "Edit item");
}

// #380 — once Items are switched on: the Item and its Warranty on one form.
async function EditItem({ id }: { id: string }) {
  redirectIfReadOnly(await auth(), `/items/${id}`);
  const [item, homeEnabled, { defaultDays }] = await Promise.all([
    prisma.item.findUnique({ where: { id }, include: { warranty: true } }),
    isModuleEnabled("HOME"),
    getReminderConfig(),
  ]);
  if (!item || item.deletedAt) notFound();
  const { warranty } = item;
  // Only what the form shows goes to the browser.
  const record = {
    id: item.id, description: item.description, manufacturer: item.manufacturer, model: item.model, vendor: item.vendor,
    serialNumber: item.serialNumber, barcode: item.barcode, purchaseDate: item.purchaseDate, price: item.price,
    currency: item.currency, notes: item.notes, propertyId: item.propertyId, updatedAt: item.updatedAt,
    warrantyEndDate: warranty?.endDate ?? null, reminderDaysBefore: warranty?.reminderDaysBefore ?? null,
  };
  const properties = homeEnabled ? await propertyLinkTargets(item.propertyId) : [];
  return (
    <PageShell width="form">
      <BackLink href={`/items/${id}`} label={item.description} />
      <div>
        <h1 className="text-2xl font-medium">Edit item</h1>
        <p className="text-sm text-muted">{item.description}</p>
      </div>
      <Card>
        <ProductForm
          cancelHref={`/items/${id}`}
          defaultReminderDays={defaultDays}
          action={updateItem.bind(null, id)}
          product={record}
          item={{
            category: item.category,
            location: item.location,
            hasWarranty: Boolean(warranty),
            warrantyRegistered: warranty?.registered ?? false,
            warrantyExtended: warranty?.extended ?? false,
          }}
          properties={properties}
          homeEnabled={homeEnabled}
        />
      </Card>
    </PageShell>
  );
}

export default async function EditItemPage({ params }: { params: Promise<{ id: string }> }) {
  if (await itemsAreCanonical()) return <EditItem id={(await params).id} />;
  if (process.env.ITEMS_PREVIEW !== "1" || !(await itemCutoverReadiness()).ready) redirect("/products");
  const { id } = await params;
  redirectIfReadOnly(await auth(), `/items/${id}`);
  const item = await prisma.item.findUnique({ where: { id }, include: { legacyInventories: true } });
  if (!item || item.deletedAt) notFound();
  const inventory = await prisma.inventoryItem.findMany({ where: { id: { in: item.legacyInventories.map((source) => source.inventoryItemId) } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }] });
  if (!inventory.length || !(await isModuleEnabled("INVENTORY"))) {
    if (item.legacyProductId) redirect(`/products/${item.legacyProductId}/edit`);
    notFound();
  }
  const source = inventory[0];
  const products = (await prisma.product.findMany({ where: source.warrantyProductId
    ? { OR: [{ deletedAt: null }, { id: source.warrantyProductId }] }
    : { deletedAt: null }, select: { id: true, description: true, deletedAt: true }, orderBy: { description: "asc" } }))
    .map((product) => ({ id: product.id, description: product.deletedAt ? inTrashLabel(product.description) : product.description }));
  return <div className="max-w-xl space-y-6">
    <BackLink href={`/items/${id}`} label={item.description} />
    <header><h1 className="text-2xl font-medium">Edit item</h1>{inventory.length > 1 && <p className="text-sm text-muted">This item combines {inventory.length} inventory records. Edits apply to the oldest linked record; review its merge conflicts after saving.</p>}</header>
    <InventoryItemForm action={updateCatalogItem.bind(null, source.id)} cancelHref={`/items/${id}`} item={source} products={products} itemRoute />
    {item.legacyProductId && <Link className="text-sm underline" href={`/products/${item.legacyProductId}/edit`}>Edit warranty details</Link>}
  </div>;
}
