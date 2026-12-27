// #380 — the Item detail view: everything /items/[id] shows once Items are
// switched on, decided in one place. The page renders the result and makes
// no database calls of its own.
//
// Built on the Due loader (#674), so the page, Reminders and Needs attention
// read the same Due record: an Item with no Warranty, or an Archived one,
// has no Due entries, no Snooze and no Reminders card.

import type { DueContext, DueEntry } from "@/lib/duePolicy";
import { getPendingExtractionReview } from "@/lib/documents/extractionReview";
import { loadDueRecord } from "@/lib/loadDueRecords";
import { isModuleEnabled } from "@/lib/modules/enablement";
import { prisma } from "@/lib/prisma";
import { LIVE_DOCUMENTS, reminderCards, snoozeState } from "@/lib/views/shared";

const nameOf = async (userId: string | null) =>
  userId ? ((await prisma.user.findUnique({ where: { id: userId }, select: { name: true } }))?.name ?? null) : null;

/** The Item's detail view, or null when it doesn't exist or is in Trash. */
export async function itemView(id: string, options: { userId?: string; context?: DueContext } = {}) {
  const [item, { context, record: loaded }, homeEnabled] = await Promise.all([
    prisma.item.findFirst({
      where: { id, deletedAt: null },
      include: { warranty: { include: { snoozedBy: { select: { name: true } } } }, documents: LIVE_DOCUMENTS },
    }),
    loadDueRecord({ kind: "warranty", id }, { context: options.context }),
    isModuleEnabled("HOME"),
  ]);
  if (!item) return null;

  const [cards, pendingReview, property, createdByName, updatedByName] = await Promise.all([
    loaded ? reminderCards(loaded, context, options.userId) : [],
    item.extractionPending ? getPendingExtractionReview("ITEM", id) : [],
    // #1030 — a module that is off shows none of its records here.
    homeEnabled && item.propertyId
      ? prisma.property.findFirst({ where: { id: item.propertyId, deletedAt: null }, select: { id: true, label: true } })
      : null,
    nameOf(item.createdById),
    nameOf(item.updatedById),
  ]);

  const { warranty, documents, ...rest } = item;
  const entries: DueEntry[] = loaded?.entries ?? [];
  return {
    item: rest,
    warranty,
    /** Documents not in Trash, newest first. */
    documents,
    /** The picture at the top of the page: the newest photo that is an image. */
    photo: documents.find((doc) => doc.kind === "PHOTO" && doc.mimeType.startsWith("image/")) ?? null,
    /** The Warranty's Due entries; none without a Warranty or once Archived. */
    entries,
    /** Null when there is nothing to Snooze and no Snooze to end. */
    snooze: loaded ? snoozeState(loaded, context, warranty?.snoozedBy ?? null) : null,
    /** The Reminders card's health, when the Warranty has a date to remind about. */
    reminderHealth: cards.at(0)?.health ?? null,
    /** Scanned fields still waiting for the field-by-field review. */
    pendingReview,
    /** Scanned details wait for "Confirm details", with no field left to review one by one. */
    needsConfirm: item.extractionPending && pendingReview.length === 0,
    hasDetails: [
      rest.manufacturer,
      rest.model,
      rest.vendor,
      rest.serialNumber,
      rest.barcode,
      rest.purchaseDate,
      rest.price,
      rest.category,
      rest.location,
      warranty?.endDate,
    ].some((value) => value != null && String(value).trim() !== ""),
    property,
    createdByName,
    updatedByName,
  };
}

export type ItemView = NonNullable<Awaited<ReturnType<typeof itemView>>>;
