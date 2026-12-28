import { RecordValidationError } from "@/lib/commands/shared";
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

/**
 * A Product or Inventory item write refused because Items are the
 * household's records now. After the switch-over the old tables are kept
 * only as they were: a write there would not reach the Item, and its mirror
 * would overwrite or retire the Item the household has edited since. A
 * RecordValidationError, so a form or toast shows its message like any
 * other refused write.
 */
export class LegacyRecordsRetiredError extends RecordValidationError {
  constructor() {
    super("This record has moved to your items. Open it from there.");
    this.name = "LegacyRecordsRetiredError";
  }
}

// Set while the switch-over copies the records across, with the time it
// started. Product and Inventory item writes wait it out, so nothing changes
// under the copy. A switch-over that died leaves it behind: after this long
// it no longer holds anything.
export const ITEMS_SWITCHING_SETTING = "items.switching";
export const ITEMS_SWITCHING_HOLD_MS = 15 * 60 * 1000;

/** A Product or Inventory item write refused while the switch-over is copying. */
export class ItemsSwitchingError extends RecordValidationError {
  constructor() {
    super("Your records are being moved to items. Try again in a few minutes.");
    this.name = "ItemsSwitchingError";
  }
}

export async function assertLegacyRecordsLive(now: Date = new Date()): Promise<void> {
  const rows = await prisma.appSetting.findMany({ where: { key: { in: [ITEMS_CANONICAL_SETTING, ITEMS_SWITCHING_SETTING] } }, select: { key: true, value: true } });
  const value = (key: string) => rows.find((row) => row.key === key)?.value;
  if (value(ITEMS_CANONICAL_SETTING) === "1") throw new LegacyRecordsRetiredError();
  const started = Date.parse(value(ITEMS_SWITCHING_SETTING) ?? "");
  if (Number.isFinite(started) && now.getTime() - started < ITEMS_SWITCHING_HOLD_MS) throw new ItemsSwitchingError();
}
