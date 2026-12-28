import { redirectToItems } from "@/lib/items/legacyRoutes";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getReminderConfig } from "@/lib/appSettings";
import { updateProduct } from "@/lib/actions/products";
import { ProductForm } from "@/components/ProductForm";
import { isModuleEnabled } from "@/lib/modules/enablement";
import { auth } from "@/lib/auth";
import { redirectIfReadOnly } from "@/lib/readOnly";
import { BackLink } from "@/components/BackLink";
import { Card } from "@/components/ui/Card";
import { PageShell } from "@/components/ui/PageShell";
import { propertyLinkTargets } from "@/lib/linkTargets";
import { recordMetadata } from "@/lib/recordTitles";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return recordMetadata("product", id, (name) => `Edit ${name}`, "Edit warranty");
}

export default async function EditProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // #380 — once Items are switched on, this page is the Item's.
  await redirectToItems("PRODUCT", { id, suffix: "/edit" });
  redirectIfReadOnly(await auth(), `/products/${id}`);
  const [product, homeEnabled, { defaultDays }] = await Promise.all([
    prisma.product.findUnique({ where: { id } }),
    isModuleEnabled("HOME"),
    getReminderConfig(),
  ]);
  if (!product || product.deletedAt) notFound();

  const properties = homeEnabled ? await propertyLinkTargets(product.propertyId) : [];

  const boundAction = updateProduct.bind(null, product.id);

  return (
    <PageShell width="form">
      <BackLink href={`/products/${product.id}`} label={product.description} />
      <div>
        <h1 className="text-2xl font-medium">Edit warranty</h1>
        <p className="text-sm text-muted">{product.description}</p>
      </div>
      <Card>
        <ProductForm cancelHref={`/products/${product.id}`}
          defaultReminderDays={defaultDays}
          action={boundAction}
          product={product}
          properties={properties}
          homeEnabled={homeEnabled}
        />
      </Card>
    </PageShell>
  );
}
