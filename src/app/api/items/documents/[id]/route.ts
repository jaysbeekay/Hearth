import { NextRequest, NextResponse } from "next/server";
import { contentDisposition, INLINE_PARAM } from "@/lib/documents/inlineView";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readItemDocument } from "@/lib/storage";
import { itemCutoverReadiness } from "@/lib/items/cutoverReadiness";
import { itemsAreCanonical } from "@/lib/items/canonical";

// Staged Item Documents use their own route until the shared Document command
// and /api/documents/[id] switch from Product/InventoryItem to Item.
type Params = { params: Promise<{ id: string }> };

/** The Document and its headers, or the 401/404 to send instead. GET and HEAD share it. */
async function resolve(request: NextRequest, { params }: Params) {
  const session = await auth();
  if (!session?.user) return { ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) } as const;
  if (!(await itemsAreCanonical()) && (process.env.ITEMS_PREVIEW !== "1" || !(await itemCutoverReadiness()).ready)) {
    return { ok: false, response: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
  }
  const { id } = await params;
  const doc = await prisma.itemDocument.findUnique({ where: { id }, include: { item: true } });
  if (!doc || doc.deletedAt || doc.item.deletedAt) {
    return { ok: false, response: NextResponse.json({ error: "Not found" }, { status: 404 }) } as const;
  }
  // The preview frames a PDF with ?inline=1, as on /api/documents/[id].
  const inline = request.nextUrl.searchParams.get(INLINE_PARAM) === "1";
  const headers = {
    "Content-Type": doc.mimeType,
    "Content-Disposition": contentDisposition(doc.mimeType, doc.filename, inline),
    "Content-Length": String(doc.size),
  };
  return { ok: true, doc, headers } as const;
}

export async function GET(request: NextRequest, context: Params) {
  const found = await resolve(request, context);
  if (!found.ok) return found.response;
  const buffer = await readItemDocument(found.doc.itemId, found.doc.storedName);
  return new NextResponse(buffer, { headers: found.headers });
}

// The preview asks with HEAD before it frames the file. Without this, Next
// answers HEAD by running GET, reading the whole file.
export async function HEAD(request: NextRequest, context: Params) {
  const found = await resolve(request, context);
  if (!found.ok) return new NextResponse(null, { status: found.response.status });
  return new NextResponse(null, { headers: found.headers });
}
