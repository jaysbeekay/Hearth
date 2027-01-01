import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import PDFDocument from "pdfkit";
import { stringify } from "csv-stringify/sync";
import { formatDate, formatCurrency } from "@/lib/utils";
import { getUserPreferences } from "@/lib/userPreferences";
import { sanitizeCsvRow } from "@/lib/csvSafety";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { ownedItemRows } from "@/lib/items/warrantyRows";
import { INVENTORY_ITEM_CATEGORY_LABELS } from "@/lib/validation/inventory";

// An Item's category and place, which a Warranty never had.
const CATEGORY_LABELS = new Map<string, string>(Object.entries(INVENTORY_ITEM_CATEGORY_LABELS));
const categoryLabel = (category: string | null): string => (category ? (CATEGORY_LABELS.get(category) ?? category) : "");
const orDash = (text: string | null): string => (text ? text : "—");

export async function GET(request: NextRequest) {
  const session = await auth();
  if (!session?.user) return new NextResponse("Unauthorized", { status: 401 });

  const format = request.nextUrl.searchParams.get("format") ?? "csv";

  // #380 — once Items are switched on, this is the Items list's export:
  // every Item still owned, with or without a Warranty.
  const itemsOn = await itemsAreCanonical();
  const [items, { dateFormat, region }] = await Promise.all([itemsOn ? ownedItemRows() : null, getUserPreferences()]);
  const products = items ?? (await prisma.product.findMany({ where: { deletedAt: null }, orderBy: { warrantyEndDate: "asc" } }));
  const itemsById = new Map(items?.map((item) => [item.id, item]));
  const name = itemsOn ? "items" : "products";

  if (format === "pdf") {
    const doc = new PDFDocument({ margin: 40, size: "A4" });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        doc.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
        doc.on("end", () => controller.close());
        doc.on("error", (error) => controller.error(error));
      },
    });

    doc.fontSize(18).text(itemsOn ? "Items Export" : "Warranties Export", { align: "center" });
    doc.moveDown(0.5);
    doc.fontSize(9).fillColor("#666").text(`Generated ${new Date().toLocaleDateString("en-AU")}`, { align: "center" });
    doc.moveDown();

    for (const p of products) {
      doc.fontSize(11).fillColor("#000").text(p.description);
      doc.fontSize(9).fillColor("#444")
        .text(`Brand: ${p.manufacturer ?? "—"}   Model: ${p.model ?? "—"}   Vendor: ${p.vendor ?? "—"}`)
        .text(`Purchased: ${formatDate(p.purchaseDate, dateFormat)}   Warranty ends: ${formatDate(p.warrantyEndDate, dateFormat)}`)
        .text(`Price: ${formatCurrency(p.price, p.currency, undefined, region)}`);
      if (p.serialNumber) doc.text(`Serial: ${p.serialNumber}`);
      const item = itemsById.get(p.id);
      if (item) doc.text(`Category: ${orDash(categoryLabel(item.category))}   Location: ${orDash(item.location)}`);
      doc.moveDown(0.5);
    }

    doc.end();
    return new NextResponse(stream, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${name}.pdf"`,
      },
    });
  }

  const rows = products.map((p) => [
    p.description,
    p.manufacturer ?? "",
    p.model ?? "",
    p.vendor ?? "",
    formatDate(p.purchaseDate, dateFormat),
    formatDate(p.warrantyEndDate, dateFormat),
    p.price ?? "",
    p.currency,
    p.serialNumber ?? "",
    ...(items ? [categoryLabel(itemsById.get(p.id)?.category ?? null), itemsById.get(p.id)?.location ?? ""] : []),
  ]);

  const csv = stringify([
    ["Description", "Brand", "Model", "Vendor", "Purchase Date", "Warranty End", "Price", "Currency", "Serial Number", ...(items ? ["Category", "Location"] : [])],
    ...rows.map(sanitizeCsvRow),
  ]);

  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}.csv"`,
    },
  });
}
