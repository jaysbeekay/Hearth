// #675 — the Contract detail view: everything /contracts/[id] shows, decided
// in one place. The page renders the result and makes no database calls.
//
// It also owns the Covers notice (#456, #487): what saving a Contract changed
// for its Vehicle. The save works out the change and puts it on the redirect
// (`coverSnapshot` and the functions after it); the view reads it back and
// returns the notice, so the page never sees the parameters' format.

import { createHmac, timingSafeEqual } from "crypto";
import { renewalRefusal } from "@/lib/commands/contracts";
import { termCostChange } from "@/lib/contractTerms";
import { coveredDateMessage, coveredFieldOf, isCovering, resumedDateMessage, type VehicleCover } from "@/lib/covers";
import { getPendingExtractionReview } from "@/lib/documents/extractionReview";
import { getTrashedVersionLinks } from "@/lib/documents/trashedVersionLinks";
import { noticeDeadline, type DueContext } from "@/lib/duePolicy";
import { headlineEntry } from "@/lib/dueRecords";
import { loadDueRecord, loadVehicleCovers } from "@/lib/loadDueRecords";
import { getEnabledModuleKeys } from "@/lib/modules/enablement";
import { prisma } from "@/lib/prisma";
import { getUserPreferences } from "@/lib/userPreferences";
import { formatDate } from "@/lib/utils";
import { LIVE_DOCUMENTS, reminderCards, snoozeState } from "@/lib/views/shared";

type CoverableField = VehicleCover["field"];

interface CoverTarget {
  vehicleId: string;
  field: CoverableField;
}

/** What the page says about a Vehicle date after a save, with the Vehicle to link to. */
export interface CoverNotice {
  vehicleId: string;
  label: string;
  message: string;
}

/** Reads a `<vehicleId>:<field>` value off the redirect after a save. */
function parseTarget(value: string | string[] | undefined): CoverTarget | null {
  // Given twice in the address it arrives as a list, which names nothing.
  if (typeof value !== "string" || !value) return null;
  const [vehicleId, field] = value.split(":");
  if (!vehicleId || (field !== "regoExpiry" && field !== "insuranceExpiry")) return null;
  return { vehicleId, field };
}

/**
 * #1028 — the proof that a save of this Contract stopped it Covering this
 * Vehicle date. The `?resumed=` value may name a Vehicle the Contract is no
 * longer linked to, so the page can't check it against the Contract; without
 * this, any Vehicle's id typed into the address showed that Vehicle's label
 * and date. Signed with the sign-in secret, under its own `resumed:` label.
 * Null when the server has no such secret: no notice then.
 */
function resumedProof(contractId: string, target: CoverTarget): string | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  return createHmac("sha256", secret).update(`resumed:${contractId}:${target.vehicleId}:${target.field}`).digest("hex");
}

/** Reads a `?resumed=` value, `<vehicleId>:<field>:<proof>`, and checks its proof was made for this Contract. */
function parseResumed(contractId: string, value: string | string[] | undefined): CoverTarget | null {
  const target = parseTarget(value);
  const expected = target && resumedProof(contractId, target);
  if (!target || !expected || typeof value !== "string") return null;
  const parts = value.split(":");
  if (parts.length !== 3) return null;
  const given = Buffer.from(parts[2]);
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted) ? target : null;
}

/** The dates a Vehicle's Contracts Cover right now. */
async function coveredFields(vehicleId: string): Promise<Set<CoverableField>> {
  const loaded = await loadVehicleCovers(vehicleId);
  return new Set(loaded?.covers.map((c) => c.field));
}

/** Before an edit: which Vehicle the Contract is linked to and what its Contracts Cover. */
export async function coverSnapshot(contractId: string) {
  const contract = await prisma.contract.findUnique({ where: { id: contractId }, select: { vehicleId: true } });
  return { contractId, ...(await vehicleCoverSnapshot(contract?.vehicleId)) };
}

/** Before a save that may link a Vehicle: what that Vehicle's Contracts Cover now. */
export async function vehicleCoverSnapshot(vehicleId: string | null | undefined) {
  const id = vehicleId ?? null;
  return { vehicleId: id, fields: id ? await coveredFields(id) : new Set<CoverableField>() };
}

type CoverSnapshot = Awaited<ReturnType<typeof vehicleCoverSnapshot>>;
type VehicleCovers = Awaited<ReturnType<typeof loadVehicleCovers>>;
/** Looks a Vehicle's Covers up; the view's own reads each Vehicle once. */
type CoversOf = (vehicleId: string) => Promise<VehicleCovers>;

/**
 * After a save (#487 review): the first date this Contract now Covers that no
 * Contract Covered before, as a `?covered=` value, or null.
 */
export async function gainedCover(before: CoverSnapshot, contractId: string): Promise<string | null> {
  if (!before.vehicleId) return null;
  const loaded = await loadVehicleCovers(before.vehicleId);
  const gained = loaded?.covers.find((c) => c.contract.id === contractId && !before.fields.has(c.field));
  return gained ? `${before.vehicleId}:${gained.field}` : null;
}

/** After an edit: the first date the Vehicle stopped having a cover for, as a `?resumed=` value. */
export async function lostCover(before: Awaited<ReturnType<typeof coverSnapshot>>): Promise<string | null> {
  if (!before.vehicleId || before.fields.size === 0) return null;
  const now = await coveredFields(before.vehicleId);
  for (const field of before.fields) {
    if (now.has(field)) continue;
    const proof = resumedProof(before.contractId, { vehicleId: before.vehicleId, field });
    return proof && `${before.vehicleId}:${field}:${proof}`;
  }
  return null;
}

/**
 * The notice for a Vehicle date this Contract now Covers in place of a
 * different date of the Vehicle's own, or null when there's nothing to say
 * (it no longer Covers it, the dates match, or the Vehicle had none).
 */
async function coveredNotice(contractId: string, target: CoverTarget | null, coversOf: CoversOf): Promise<CoverNotice | null> {
  const loaded = target && (await coversOf(target.vehicleId));
  if (!loaded || loaded.vehicle.deletedAt) return null;
  const cover = loaded.covers.find((c) => c.field === target.field && c.contract.id === contractId);
  if (!cover) return null;
  const { dateFormat } = await getUserPreferences();
  const own = loaded.vehicle[target.field];
  const message = coveredDateMessage(
    target.field,
    own,
    cover.date,
    own ? formatDate(own, dateFormat) : null,
    formatDate(cover.date, dateFormat),
  );
  return message ? { vehicleId: loaded.vehicle.id, label: loaded.vehicle.label, message } : null;
}

/**
 * The notice for a Vehicle date no Contract Covers now, so the Vehicle's own
 * date applies again, or null when it is still Covered (or the Vehicle is gone).
 */
async function resumedNotice(target: CoverTarget | null, context: DueContext, coversOf: CoversOf): Promise<CoverNotice | null> {
  const loaded = target && (await coversOf(target.vehicleId));
  if (!loaded || loaded.vehicle.deletedAt) return null;
  if (loaded.covers.some((c) => c.field === target.field)) return null;
  const { dateFormat } = await getUserPreferences();
  const own = loaded.vehicle[target.field];
  return {
    vehicleId: loaded.vehicle.id,
    label: loaded.vehicle.label,
    message: resumedDateMessage(target.field, own, context.today, own ? formatDate(own, dateFormat) : null),
  };
}

export interface ContractViewOptions {
  /** The member looking, whose own channels the Reminder card reports. */
  userId?: string;
  /** The `?covered=` and `?resumed=` values a save put on its redirect. */
  covered?: string | string[];
  resumed?: string | string[];
  context?: DueContext;
}

/** The Contract's detail view, or null when it doesn't exist or is in Trash. */
export async function contractView(id: string, options: ContractViewOptions = {}) {
  const [{ context, record: loaded }, modules] = await Promise.all([
    loadDueRecord({ kind: "contract", id }, { context: options.context }),
    getEnabledModuleKeys(),
  ]);
  if (loaded?.kind !== "contract") return null;

  const detail = await prisma.contract.findFirst({
    where: { id, deletedAt: null },
    select: {
      documents: LIVE_DOCUMENTS,
      createdBy: { select: { name: true } },
      updatedBy: { select: { name: true } },
      snoozedBy: { select: { name: true } },
      lastCostReviewBy: { select: { name: true } },
      property: { select: { id: true, label: true } },
      vehicle: { select: { id: true, label: true } },
      rentalAgreement: { include: { property: { select: { label: true } } } },
      // #353 — earlier Terms, newest first.
      terms: {
        orderBy: { createdAt: "desc" },
        include: { document: { select: { id: true, filename: true, mimeType: true, size: true, deletedAt: true } } },
      },
    },
  });
  // Deleted between the two reads.
  if (!detail) return null;
  const { createdBy, updatedBy, snoozedBy, rentalAgreement, ...relations } = detail;
  // #1028 — a module that is off shows none of its records here: no linked
  // Vehicle or Property, no Tenancy, and no notice about a Vehicle's dates.
  const vehiclesOn = modules.has("VEHICLES");
  const homeOn = modules.has("HOME");
  const contract = {
    ...loaded.row,
    ...relations,
    vehicle: vehiclesOn ? relations.vehicle : null,
    property: homeOn ? relations.property : null,
  };

  const cancelled = contract.status === "CANCELLED";
  // #456 - what this Contract does for its Vehicle: whether it Covers a date,
  // and, once it has stopped (cancelled, or just unlinked or re-categorised),
  // which of the Vehicle's own dates applies again.
  const coverField = coveredFieldOf(contract.category);
  const resumedTarget =
    cancelled && contract.vehicleId && coverField
      ? { vehicleId: contract.vehicleId, field: coverField }
      : parseResumed(id, options.resumed);

  const lookups = new Map<string, Promise<VehicleCovers>>();
  const coversOf: CoversOf = (vehicleId) => {
    const lookup = lookups.get(vehicleId) ?? loadVehicleCovers(vehicleId);
    lookups.set(vehicleId, lookup);
    return lookup;
  };
  const [pendingReview, vehicleCovers, covered, resumed, cards, trashedLinks] = await Promise.all([
    contract.extractionPending ? getPendingExtractionReview("CONTRACT", id) : [],
    contract.vehicle ? coversOf(contract.vehicle.id) : null,
    // #487 review - a Contract that has just started Covering a date the
    // Vehicle had its own value for says which date it replaced.
    coveredNotice(id, vehiclesOn ? parseTarget(options.covered) : null, coversOf),
    resumedNotice(vehiclesOn ? resumedTarget : null, context, coversOf),
    reminderCards(loaded, context, options.userId),
    getTrashedVersionLinks("CONTRACT", [id]),
  ]);
  const covers = vehicleCovers?.covers.find((c) => c.contract.id === id) ?? null;

  return {
    contract,
    cancelled,
    /** The Contract's Due entries, for its banner. A Cancelled Contract has none. */
    entries: loaded.entries,
    /** #384 — the entry the badge shows: the notice deadline while it's ahead (#351), then the end date. */
    headline: headlineEntry(loaded.entries),
    /** Null when there is nothing to Snooze. */
    snooze: snoozeState(loaded, context, snoozedBy),
    /** The notice deadline as a date, for the Notice period field. */
    noticeDeadline: noticeDeadline(contract),
    // #353 — a fixed-term Contract is meant to end, a Cancelled one is marked
    // active first, and one with no end date has no Term to continue from, so
    // none of them offers Renew (the same rule the command applies).
    canRenew: renewalRefusal(contract) === null,
    /** How the cost changed from the Term before, if it did. */
    costChange: termCostChange(contract, contract.terms.at(0)),
    /** Scanned fields still waiting for a member's review. */
    pendingReview,
    /** The Reminder card, or null when the Contract has no Due entry. */
    reminderCard: cards.at(0) ?? null,
    /** The Vehicle date this Contract Covers, if it does. */
    coversField: covers?.field ?? null,
    /** It could Cover its Vehicle's date, but a Contract ending later does. */
    outrankedCover: !covers && contract.vehicle != null && isCovering(contract),
    /** The Tenancy this rental Contract belongs to, unless it is in Trash. */
    tenancy: homeOn && contract.category === "RENTAL" && rentalAgreement && !rentalAgreement.deletedAt ? rentalAgreement : null,
    /** After a save: the Vehicle date this Contract took over. */
    coveredNotice: covered,
    /** The Vehicle date that applies again now this Contract no longer Covers it. */
    resumedNotice: resumed,
    trashedLinks: trashedLinks.get(id),
    createdByName: createdBy.name,
    updatedByName: updatedBy?.name ?? null,
  };
}

export type ContractView = NonNullable<Awaited<ReturnType<typeof contractView>>>;
