import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { RecordNotFoundError, RecordValidationError, writeKeepingUpdatedAt } from "@/lib/commands/shared";
import { assertModuleEnabled } from "@/lib/modules/enablement";
import { dayToDate } from "@/lib/notifications/reminderSchedule";
import { addDays, daysBetween, type CalendarDay } from "@/lib/duePolicy";
import { MAX_SNOOZE_DAYS, snoozeKey, type SnoozeKind } from "@/lib/snooze";
import { assertLegacyRecordsLive } from "@/lib/items/canonical";
import { syncLegacyProduct } from "@/lib/items/syncLegacyItem";

// #354 — Snooze and Unsnooze, for a Contract, Warranty or Vehicle. A Snooze
// isn't an edit to the record: it leaves `updatedAt` (and so any open edit
// form's stale check) and `updatedById` alone, and records who Snoozed it
// in `snoozedById` instead.

const NOT_FOUND: Record<SnoozeKind, string> = { contract: "Contract", warranty: "Warranty", vehicle: "Vehicle" };

function listPath(kind: SnoozeKind) {
  switch (kind) {
    case "contract":
      return "/contracts";
    case "warranty":
      return "/products";
    case "vehicle":
      return "/vehicles";
  }
}

function revalidate(kind: SnoozeKind, id: string) {
  revalidatePath(`${listPath(kind)}/${id}`);
  revalidatePath(listPath(kind));
  revalidatePath("/dashboard");
  revalidatePath("/calendar");
}

type SnoozeData = { snoozedUntil: Date | null; snoozedFor: string | null; snoozedById: string | null };

// Reads the live record's Snooze key and writes `data` without moving
// `updatedAt` (writeKeepingUpdatedAt). A record in Trash counts as not found,
// and the key is of the dates the write lands on, never ones a concurrent
// edit just replaced.
type Snoozable = { updatedAt: Date; deletedAt: Date | null };

function writeSnoozeWith<Row extends Snoozable>(
  kind: SnoozeKind,
  read: () => Promise<Row | null>,
  keyOf: (row: Row) => string,
  write: (updatedAt: Date, data: SnoozeData & { updatedAt: Date }) => Promise<{ count: number }>,
  data: (key: string) => SnoozeData,
) {
  return writeKeepingUpdatedAt(
    async () => {
      const row = await read();
      if (!row || row.deletedAt) throw new RecordNotFoundError(NOT_FOUND[kind]);
      return row;
    },
    (row) => write(row.updatedAt, { ...data(keyOf(row)), updatedAt: row.updatedAt }),
  );
}

async function writeSnooze(kind: SnoozeKind, id: string, data: (key: string) => SnoozeData) {
  switch (kind) {
    case "contract":
      return writeSnoozeWith(
        kind,
        () => prisma.contract.findUnique({ where: { id } }),
        (row) => snoozeKey({ kind, ...row }),
        (updatedAt, next) => prisma.contract.updateMany({ where: { id, updatedAt, deletedAt: null }, data: next }),
        data,
      );
    case "warranty":
      // Once Items are switched on, the Snooze is the Item's Warranty's (commands/items.ts).
      await assertLegacyRecordsLive();
      return writeSnoozeWith(
        kind,
        () => prisma.product.findUnique({ where: { id } }),
        (row) => snoozeKey({ kind, ...row }),
        (updatedAt, next) => prisma.product.updateMany({ where: { id, updatedAt, deletedAt: null }, data: next }),
        data,
      );
    case "vehicle":
      await assertModuleEnabled("VEHICLES");
      return writeSnoozeWith(
        kind,
        () => prisma.vehicle.findUnique({ where: { id } }),
        (row) => snoozeKey({ kind, ...row }),
        (updatedAt, next) => prisma.vehicle.updateMany({ where: { id, updatedAt, deletedAt: null }, data: next }),
        data,
      );
  }
}

// #380 — the staged Warranty carries its Product's Snooze. Best-effort, like
// the other staged mirrors: the Snooze itself is already saved, and the
// backfill repairs a mirror that failed (docs/item-migration-stage.md).
async function mirrorSnooze(kind: SnoozeKind, id: string) {
  if (kind !== "warranty") return;
  try {
    await prisma.$transaction((tx) => syncLegacyProduct(tx, id));
  } catch (error) {
    console.error("[items] couldn't mirror the Snooze of Warranty %s", id, error);
  }
}

/** A Snooze ends tomorrow at the earliest and runs for a year at most. */
export function assertSnoozeLength(today: CalendarDay, until: CalendarDay) {
  const days = daysBetween(today, until);
  if (days < 1) throw new RecordValidationError("Choose a day after today.");
  if (days > MAX_SNOOZE_DAYS) {
    throw new RecordValidationError(`A snooze can run for a year at most (until ${addDays(today, MAX_SNOOZE_DAYS)}).`);
  }
}

/** Snoozes the record until `until`, the day it comes back (tomorrow at the earliest). */
export async function snoozeRecordCommand(
  kind: SnoozeKind,
  id: string,
  until: CalendarDay,
  today: CalendarDay,
  actorId: string,
) {
  assertSnoozeLength(today, until);
  await writeSnooze(kind, id, (key) => ({ snoozedUntil: dayToDate(until), snoozedFor: key, snoozedById: actorId }));
  await mirrorSnooze(kind, id);
  revalidate(kind, id);
}

export async function unsnoozeRecordCommand(kind: SnoozeKind, id: string) {
  await writeSnooze(kind, id, () => ({ snoozedUntil: null, snoozedFor: null, snoozedById: null }));
  await mirrorSnooze(kind, id);
  revalidate(kind, id);
}
