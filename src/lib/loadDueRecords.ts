// #674 — the one place that loads the household's Due records (ADR 0002).
//
// Every server caller that needs to know what is Due (the Reminder
// scheduler, Reminder health, the test Reminder, the dashboard and Search's
// suggestions, Upcoming, iCal, MCP and the Assistant, and in later steps
// Search and the lists) asks this module instead of writing its own query.
// It owns everything that used to be repeated per caller: the rough query,
// the Covers relations, picking a Property's current Tenancy, the module
// gates (Vehicles, Home), the Trash and Archived filters, and turning each
// row into a Due record for the policy.
//
// The queries only narrow. The Due policy decides: a candidate can come back
// with no Due entries (a Contract with no end date, a Vehicle with no dates
// inside its window), and callers filter on `entries`. Contracts are not
// narrowed by end date, so a Contract whose only Due entry has no end date
// behind it (a Cost review, ADR 0005) is never dropped here. Nor are Vehicles
// by their own dates: one with none is Overdue once the fixed-term Contract
// that Covered it has ended.
//
// Server-only: it reads the database. The pure Due record builders it uses
// stay in dueRecords.ts, which the list cards import on the client.

import type { Contract, Product, Prisma, Vehicle } from "@/generated/prisma/client";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { getDueContext } from "@/lib/appSettings";
import { COVERING_CONTRACTS, vehicleCovers } from "@/lib/covers";
import { dueEntries, type DueContext, type DueEntry } from "@/lib/duePolicy";
import {
  currentTenancy,
  LIVE_TENANCY_AGREEMENTS,
  TENANCY_AGREEMENT_SELECT,
  tenancyDueRecord,
  vehicleDueRecord,
} from "@/lib/dueRecords";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import type { PlannedRecord } from "@/lib/notifications/reminderSchedule";
import { prisma } from "@/lib/prisma";

export type DueRecordKind = "contract" | "warranty" | "vehicle" | "tenancy";

/** How many Documents not in Trash the record has, for Needs attention's "no document" badge. */
const DOCUMENT_COUNT = { select: { documents: { where: { deletedAt: null } } } } as const;
type DocumentCount = { _count: { documents: number } };

/** The rows behind each kind of Due record. One fixed shape per kind; callers can't pick their own. */
export type DueContractRow = Contract & DocumentCount;
export type DueWarrantyRow = Product & DocumentCount;
export type DueVehicleRow = Vehicle & { contracts: Prisma.ContractGetPayload<{ select: typeof COVERING_CONTRACTS.select }>[] };
export type DueTenancyRow = Prisma.RentalAgreementGetPayload<{ select: typeof TENANCY_AGREEMENT_SELECT }>;
export interface DueTenancy {
  propertyId: string;
  propertyLabel: string;
  tenancy: DueTenancyRow;
}

interface Loaded<K extends DueRecordKind, O extends string, R> {
  kind: K;
  /** The Reminder log's owner type for this record. */
  ownerType: O;
  /** The owner id the Reminder log uses (a Tenancy's id, not its Property's). */
  id: string;
  row: R;
  /** What the Due policy and the Reminder schedule read, Snooze and Needs review included. */
  record: PlannedRecord;
  /** The record's Due entries for the loaded context, most pressing first. */
  entries: DueEntry[];
}

// A Warranty's owner is a Product until the Items switch-over (#380) and an
// Item after it: the id is then the Item's, the Reminder log's owner type is
// ITEM, and the row is the Item with its Warranty's fields under the names a
// Product had, so readers take either.
export type LoadedDueRecord =
  | Loaded<"contract", "CONTRACT", DueContractRow>
  | Loaded<"warranty", "PRODUCT" | "ITEM", DueWarrantyRow>
  | Loaded<"vehicle", "VEHICLE", DueVehicleRow>
  | Loaded<"tenancy", "TENANCY", DueTenancy>;

export interface DueRecords {
  context: DueContext;
  records: LoadedDueRecord[];
}

export interface LoadDueRecordsOptions {
  /** The household's today and default thresholds. Defaults to `getDueContext()`; tests pass their own. */
  context?: DueContext;
  /** Only these kinds. Defaults to every kind. */
  kinds?: readonly DueRecordKind[];
}

const ALL_KINDS: readonly DueRecordKind[] = ["contract", "warranty", "vehicle", "tenancy"];

const RENTED_PROPERTY_SELECT = {
  id: true,
  label: true,
  isRented: true,
  archivedAt: true,
  rentalAgreements: LIVE_TENANCY_AGREEMENTS,
} as const satisfies Prisma.PropertySelect;

function contractRecord(row: DueContractRow, ctx: DueContext): LoadedDueRecord {
  const record: PlannedRecord = { kind: "contract", ...row };
  return { kind: "contract", ownerType: "CONTRACT", id: row.id, row, record, entries: dueEntries(record, ctx) };
}

function warrantyRecord(row: DueWarrantyRow, ctx: DueContext): LoadedDueRecord {
  const record: PlannedRecord = { kind: "warranty", ...row };
  return { kind: "warranty", ownerType: "PRODUCT", id: row.id, row, record, entries: dueEntries(record, ctx) };
}

const ITEM_WARRANTY_INCLUDE = { warranty: true, _count: DOCUMENT_COUNT } as const satisfies Prisma.ItemInclude;
type ItemWithWarranty = Prisma.ItemGetPayload<{ include: typeof ITEM_WARRANTY_INCLUDE }>;

// An Item with a Warranty, as a Warranty's Due record (#380). The Snooze
// and thresholds live on the Warranty row; the rest is the Item's. An
// Archived Item is never Due: what the Due policy and the Reminder schedule
// read (`record`) then has no end date, so it has no Due entries and gets
// no Reminders, test Reminders included. Its row keeps the date.
function itemWarrantyRecord(item: ItemWithWarranty, ctx: DueContext): LoadedDueRecord[] {
  const { warranty, ...rest } = item;
  if (!warranty) return [];
  const row: DueWarrantyRow = {
    ...rest,
    warrantyEndDate: warranty.endDate,
    reminderDaysBefore: warranty.reminderDaysBefore,
    snoozedUntil: warranty.snoozedUntil,
    snoozedFor: warranty.snoozedFor,
    snoozedById: warranty.snoozedById,
  };
  const record: PlannedRecord = { kind: "warranty", ...row, warrantyEndDate: item.archivedAt ? null : row.warrantyEndDate };
  return [{ kind: "warranty", ownerType: "ITEM", id: row.id, row, record, entries: dueEntries(record, ctx) }];
}

/** Every owner type a loaded Due record's Reminder log can have. Leaving one out fails to compile. */
const DUE_OWNER_TYPE_SET: Record<LoadedDueRecord["ownerType"], true> = { CONTRACT: true, PRODUCT: true, ITEM: true, VEHICLE: true, TENANCY: true };
export const DUE_OWNER_TYPES = Object.keys(DUE_OWNER_TYPE_SET) as LoadedDueRecord["ownerType"][];

function vehicleRecord(row: DueVehicleRow, ctx: DueContext): LoadedDueRecord {
  const record: PlannedRecord = vehicleDueRecord(row);
  return { kind: "vehicle", ownerType: "VEHICLE", id: row.id, row, record, entries: dueEntries(record, ctx) };
}

function tenancyRecord(row: DueTenancy, ctx: DueContext): Extract<LoadedDueRecord, { kind: "tenancy" }> {
  const record: PlannedRecord = tenancyDueRecord(row.tenancy);
  return { kind: "tenancy", ownerType: "TENANCY", id: row.tenancy.id, row, record, entries: dueEntries(record, ctx) };
}

/** Each rented Property's current Tenancy that has a lease end; history and Archived Properties never count. */
async function currentTenancies(where: Prisma.PropertyWhereInput): Promise<DueTenancy[]> {
  const properties = await prisma.property.findMany({
    where: { ...where, deletedAt: null, archivedAt: null, isRented: true },
    select: RENTED_PROPERTY_SELECT,
  });
  return properties.flatMap((property) => {
    const tenancy = currentTenancy(property);
    return tenancy?.leaseEnd ? [{ propertyId: property.id, propertyLabel: property.label, tenancy }] : [];
  });
}

/**
 * Every Due record in the household: Contracts that aren't Cancelled,
 * Warranties with an end date (a Product's, or an Item's once Items are
 * switched on, #380), Vehicles, and each rented
 * Property's current Tenancy. Nothing in Trash; no Archived Vehicle,
 * Property or (once Items are switched on) Item; no Vehicles while the Vehicles module is off, and no Tenancies
 * while Home is off.
 */
export async function loadDueRecords(options: LoadDueRecordsOptions = {}): Promise<DueRecords> {
  const kinds = new Set(options.kinds ?? ALL_KINDS);
  const [context, modules, items] = await Promise.all([
    options.context ?? getDueContext(),
    getEnabledModuleKeys(),
    itemsAreCanonical(),
  ]);

  const [contracts, products, itemWarranties, vehicles, tenancies] = await Promise.all([
    kinds.has("contract")
      ? prisma.contract.findMany({
          where: { deletedAt: null, status: { not: "CANCELLED" } },
          include: { _count: DOCUMENT_COUNT },
          orderBy: { endDate: "asc" },
        })
      : [],
    kinds.has("warranty") && !items
      ? prisma.product.findMany({
          where: { deletedAt: null, warrantyEndDate: { not: null } },
          include: { _count: DOCUMENT_COUNT },
          orderBy: { warrantyEndDate: "asc" },
        })
      : [],
    kinds.has("warranty") && items
      ? prisma.item.findMany({
          where: { deletedAt: null, archivedAt: null, warranty: { endDate: { not: null } } },
          include: ITEM_WARRANTY_INCLUDE,
          orderBy: { warranty: { endDate: "asc" } },
        })
      : [],
    kinds.has("vehicle") && modules.has("VEHICLES")
      ? prisma.vehicle.findMany({
          where: { deletedAt: null, archivedAt: null },
          include: { contracts: COVERING_CONTRACTS },
          orderBy: { createdAt: "desc" },
        })
      : [],
    kinds.has("tenancy") && modules.has("HOME") ? currentTenancies({}) : [],
  ]);

  return {
    context,
    records: [
      ...contracts.map((row) => contractRecord(row, context)),
      ...products.map((row) => warrantyRecord(row, context)),
      ...itemWarranties.flatMap((row) => itemWarrantyRecord(row, context)),
      ...vehicles.map((row) => vehicleRecord(row, context)),
      ...tenancies.map((row) => tenancyRecord(row, context)),
    ],
  };
}

/**
 * One record by kind and id, for a page or action about that record. Null
 * when it doesn't exist, is in Trash, or its module is off. Unlike
 * `loadDueRecords` it returns a Cancelled Contract or an Archived Vehicle,
 * which simply has no Due entries. Once Items are switched on, a Warranty's
 * id is its Item's: an Item with no Warranty comes back null, and an Archived
 * Item has no Due entries. A Tenancy counts only while it is its
 * Property's current one with a lease end; an older lease is history and
 * comes back null.
 */
export async function loadDueRecord(
  owner: { kind: DueRecordKind; id: string },
  options: Pick<LoadDueRecordsOptions, "context"> = {},
): Promise<{ context: DueContext; record: LoadedDueRecord | null }> {
  const [context, modules] = await Promise.all([options.context ?? getDueContext(), getEnabledModuleKeys()]);
  const found = async (): Promise<LoadedDueRecord | null> => {
    switch (owner.kind) {
      case "contract": {
        const row = await prisma.contract.findFirst({
          where: { id: owner.id, deletedAt: null },
          include: { _count: DOCUMENT_COUNT },
        });
        return row && contractRecord(row, context);
      }
      case "warranty": {
        if (await itemsAreCanonical()) {
          const item = await prisma.item.findFirst({ where: { id: owner.id, deletedAt: null }, include: ITEM_WARRANTY_INCLUDE });
          return (item && itemWarrantyRecord(item, context)[0]) ?? null;
        }
        const row = await prisma.product.findFirst({
          where: { id: owner.id, deletedAt: null },
          include: { _count: DOCUMENT_COUNT },
        });
        return row && warrantyRecord(row, context);
      }
      case "vehicle": {
        if (!modules.has("VEHICLES")) return null;
        const row = await prisma.vehicle.findFirst({
          where: { id: owner.id, deletedAt: null },
          include: { contracts: COVERING_CONTRACTS },
        });
        return row && vehicleRecord(row, context);
      }
      case "tenancy": {
        if (!modules.has("HOME")) return null;
        const agreement = await prisma.rentalAgreement.findFirst({
          where: { id: owner.id, deletedAt: null },
          select: { propertyId: true },
        });
        if (!agreement) return null;
        const [current] = await currentTenancies({ id: agreement.propertyId });
        return current?.tenancy.id === owner.id ? tenancyRecord(current, context) : null;
      }
    }
  };
  return { context, record: await found() };
}

/**
 * A Property's current Tenancy as a Due record, for the Property's page
 * (#675). Null when the Property has none with a lease end, is Archived or
 * in Trash, or the Home module is off.
 */
export async function loadPropertyTenancy(
  propertyId: string,
  options: Pick<LoadDueRecordsOptions, "context"> = {},
): Promise<Extract<LoadedDueRecord, { kind: "tenancy" }> | null> {
  const [context, modules] = await Promise.all([options.context ?? getDueContext(), getEnabledModuleKeys()]);
  if (!modules.has("HOME")) return null;
  const [current] = await currentTenancies({ id: propertyId });
  return current ? tenancyRecord(current, context) : null;
}

/**
 * A Vehicle's own dates and the dates its Contracts Cover, for what a
 * Contract's page says about its Vehicle (#675). Unlike a Due record it comes
 * back whatever the Vehicle's state: in Trash (`deletedAt` says so), Archived,
 * or with the Vehicles module off. Null when there is no such Vehicle.
 */
export async function loadVehicleCovers(vehicleId: string) {
  const row = await prisma.vehicle.findUnique({
    where: { id: vehicleId },
    select: { id: true, label: true, deletedAt: true, regoExpiry: true, insuranceExpiry: true, contracts: COVERING_CONTRACTS },
  });
  if (!row) return null;
  const { contracts, ...vehicle } = row;
  return { vehicle, covers: vehicleCovers(contracts) };
}
