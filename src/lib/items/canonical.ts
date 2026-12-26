import { getAppSetting } from "@/lib/appSettings";

// #380 — the one switch of the Items switch-over. While it is off (the
// default), Products and Inventory items are the household's records and the
// Item tables are only their staged mirror: writing an Item directly would
// be undone by the next mirror or backfill. Once it is on, Items are the
// records. Nothing turns it on yet; the switch-over does, in the same step
// that hands the Reminder history across (warrantyHistory.ts), and only with
// the owner's sign-off.
export const ITEMS_CANONICAL_SETTING = "items.canonical";

export async function itemsAreCanonical(): Promise<boolean> {
  return (await getAppSetting(ITEMS_CANONICAL_SETTING)) === "1";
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
