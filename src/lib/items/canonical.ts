import { prisma } from "@/lib/prisma";

// #380 — the one switch of the Items switch-over. While it is off (the
// default), Products and Inventory items are the household's records and the
// Item tables are only their staged mirror: writing an Item directly would
// be undone by the next mirror or backfill. Once it is on, Items are the
// records. Nothing turns it on yet; the switch-over does, in the same step
// that hands the Reminder history across (warrantyHistory.ts), and only with
// the owner's sign-off.
export const ITEMS_CANONICAL_SETTING = "items.canonical";

// Read straight from the table, not through getAppSetting, which answers a
// failed read with its fallback. A failed read here must fail its caller:
// taking it for "off" after the switch-over would load Products as the
// household's Warranties again and send their Reminders a second time.
export async function itemsAreCanonical(): Promise<boolean> {
  const row = await prisma.appSetting.findUnique({ where: { key: ITEMS_CANONICAL_SETTING }, select: { value: true } });
  return row?.value === "1";
}

/** An Item write refused because Items aren't the household's records yet. */
export class ItemsNotCanonicalError extends Error {
  constructor() {
    super("Items aren't switched on yet.");
    this.name = "ItemsNotCanonicalError";
  }
}

export async function assertItemsCanonical(): Promise<void> {
  if (!(await itemsAreCanonical())) throw new ItemsNotCanonicalError();
}
