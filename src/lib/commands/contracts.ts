import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { capAmount } from "@/lib/currencies";
import { removeOwnerDocumentFiles } from "@/lib/commands/documents";
import { clearNotificationLogs } from "@/lib/notifications/logs";
import {
  updateUnlessStale,
  assertNotStale,
  RecordNotFoundError,
  RecordValidationError,
  deleteFromTrash,
  writeKeepingUpdatedAt,
  type PurgeOptions,
  type UpdateOptions,
} from "@/lib/commands/shared";
import { assertLinksLive, newLinks } from "@/lib/commands/links";
import type { ClearablePatch } from "@/lib/validation/fullFormUpdate";
import type { ContractInput } from "@/lib/validation/contract";
import { logExtractionConfirmed } from "@/lib/documents/extractionAudit";
import type { Contract, Prisma } from "@/generated/prisma/client";
import { pickTermDocument } from "@/lib/contractTerms";
import { calendarDayOf, costReviewApplies, type CalendarDay } from "@/lib/duePolicy";
import { dayToDate } from "@/lib/notifications/reminderSchedule";

// Record commands for Contracts (ADR 0003). Every write to `contract` goes
// through here: server actions (the edit form, Renew, Cancel / Reactivate,
// Confirm details, the Assistant), extraction review, the offline sync handler,
// import and Trash retention. Callers own sign-in, role checks and Zod
// parsing; these own the write, file cleanup and revalidation.
//
// A Contract in Trash is read-only until it's restored: an update, a status
// change or a Confirm details on one is refused as not found, as its page
// already 404s. Delete, restore and permanent delete still work on it.
//
// A create or update that links a Property or Vehicle is refused unless
// that record is live and its module is on (links.ts), checked in the
// write's transaction. A link the Contract already has is kept as it is.

/** Extraction bookkeeping a create or update can set alongside the input. */
export interface ContractExtractionFields {
  extractionPending?: boolean;
  extractionConfirmedAt?: Date | null;
}

export type ContractPatch = ClearablePatch<ContractInput> & ContractExtractionFields;

/** The fields a field-level extraction review can correct (#331). */
export type ContractReviewCorrections = ClearablePatch<
  Pick<ContractInput, "title" | "provider" | "cost" | "billingFrequency" | "startDate" | "endDate">
>;

type ContractClient = Pick<Prisma.TransactionClient, "contract">;

async function findContract(id: string, client: ContractClient = prisma) {
  const contract = await client.contract.findUnique({ where: { id } });
  if (!contract) throw new RecordNotFoundError("Contract");
  return contract;
}

// For writes to a Contract: one in Trash counts as not found.
async function findLiveContract(id: string, client: ContractClient = prisma) {
  const contract = await findContract(id, client);
  if (contract.deletedAt) throw new RecordNotFoundError("Contract");
  return contract;
}

// A Covering Contract supplies its Vehicle's rego or insurance date (#456), so
// any change to a Contract can change what the Vehicle pages show.
function revalidateVehicles() {
  revalidatePath("/vehicles");
  revalidatePath("/vehicles/[id]", "page");
}

function revalidateContract(id: string) {
  revalidatePath("/contracts");
  revalidatePath(`/contracts/${id}`);
  revalidatePath("/dashboard");
  revalidateVehicles();
}

// A patch that moves either date mustn't leave the end date before the
// start date. The edit form's schema checks its own pair; a partial patch
// (extraction review) is checked against the dates already saved.
function assertDateOrder(existing: { startDate: Date | null; endDate: Date | null }, patch: ContractPatch) {
  if (patch.startDate === undefined && patch.endDate === undefined) return;
  const startDate = patch.startDate === undefined ? existing.startDate : patch.startDate;
  const endDate = patch.endDate === undefined ? existing.endDate : patch.endDate;
  if (startDate && endDate && endDate < startDate) {
    throw new RecordValidationError("End date can't be before the start date.");
  }
}

interface ContractWrite {
  // The patch, or a function that works it out inside the transaction.
  // It's given the Contract as this transaction read it.
  patch: ContractPatch | ((tx: Prisma.TransactionClient, existing: Contract) => Promise<ContractPatch>);
  // More writes that must land with the patch or not at all.
  alsoInTransaction?: (tx: Prisma.TransactionClient) => Promise<unknown>;
}

/** #458 — a Contract can't be given the Warranty Category any more; one that has it keeps it. */
export class WarrantyCategoryRetiredError extends RecordValidationError {
  constructor() {
    super("Add this as a warranty, not a contract.");
    this.name = "WarrantyCategoryRetiredError";
  }
}

// The one write behind every update: refuses a missing or trashed Contract,
// a stale edit and an end date before the start date, then runs
// `alsoInTransaction` (extraction review's bookkeeping) in the same
// transaction, so everything lands or nothing does.
//
// Every read and write in here, including the `patch` function and
// `alsoInTransaction`, must use `tx`, never the global `prisma`: the libsql
// adapter runs one transaction at a time, so a query on `prisma` would wait
// for this transaction to finish while it waits for that query (a deadlock).
async function writeContract(id: string, actorId: string, options: UpdateOptions, write: ContractWrite) {
  await prisma.$transaction(async (tx) => {
    const existing = await findLiveContract(id, tx);
    // Stale first, so a stale offline replay is reported as stale rather
    // than as a link it no longer means to set, and before a `patch`
    // function writes anything (Renew's Term row).
    assertNotStale(existing, options.baseUpdatedAt);
    const patch = typeof write.patch === "function" ? await write.patch(tx, existing) : write.patch;
    assertDateOrder(existing, patch);
    if (patch.category === "WARRANTY" && existing.category !== "WARRANTY") throw new WarrantyCategoryRetiredError();
    // An Assistant change, a review or a renewal needn't name the currency, so
    // the saved one counts. Schemas do this for a whole record (capAmounts).
    const amount = patch.cost == null ? {} : { cost: capAmount(patch.cost, patch.currency ?? existing.currency) };
    // In the transaction, so a move to Trash can't land between check and write (#447).
    await assertLinksLive(newLinks(patch, existing), tx);
    // A date change needs no Reminder-log reset: the log is keyed by date (ADR 0003).
    await updateUnlessStale(options.baseUpdatedAt, (guard) =>
      tx.contract.updateMany({ where: { id, ...guard }, data: { ...patch, ...amount, updatedById: actorId } }),
    );
    if (write.alsoInTransaction) await write.alsoInTransaction(tx);
  });
  revalidateContract(id);
}

export async function createContractCommand(
  input: ContractInput,
  actorId: string,
  extra?: ContractExtractionFields,
  // Runs in the create's transaction (the MCP import approval links its
  // proposal here, #529); throwing rolls the new record back.
  alsoInTransaction?: (tx: Prisma.TransactionClient, created: { id: string }) => Promise<unknown>,
) {
  if (input.category === "WARRANTY") throw new WarrantyCategoryRetiredError();
  const contract = await prisma.$transaction(async (tx) => {
    await assertLinksLive(input, tx);
    const created = await tx.contract.create({ data: { ...input, ...extra, createdById: actorId } });
    if (alsoInTransaction) await alsoInTransaction(tx, created);
    return created;
  });
  revalidatePath("/contracts");
  revalidatePath("/dashboard");
  revalidateVehicles();
  return contract;
}

// Partial patch: keys left out (or undefined) are not written, and a `null`
// clears the field. A full edit form sends fullFormUpdate()'s patch, where
// every field it submitted blank is `null` (#413); Cancel / Reactivate sends
// just `{ status }`.
export async function updateContractCommand(
  id: string,
  patch: ContractPatch,
  actorId: string,
  options: UpdateOptions = {},
) {
  await writeContract(id, actorId, options, { patch });
  return { id };
}

// Confirm details (#200) and field-level extraction review (#331): applies
// the reviewer's corrections (none for a plain confirm), clears Needs review
// and marks every pending extraction review field reviewed, atomically.
//
// `corrections` can be a function of the names of the fields still pending,
// read in the same transaction, so a field that turns pending after the
// caller looked can't be marked reviewed without its correction being
// considered. It may throw RecordValidationError to refuse the review.
export async function confirmContractExtractionCommand(
  id: string,
  corrections: ContractReviewCorrections | ((pendingFieldNames: ReadonlySet<string>) => ContractReviewCorrections),
  actorId: string,
  // The record's updatedAt when the reviewer loaded it: refused if it has
  // changed since, so a review can't overwrite someone else's newer edit.
  options: UpdateOptions = {},
) {
  const reviewedAt = new Date();
  const pendingWhere = { ownerType: "CONTRACT" as const, ownerId: id, reviewedAt: null };
  let reviewedFieldNames: string[] = [];
  let wasAwaitingReview = false;
  await writeContract(id, actorId, options, {
    patch: async (tx) => {
      const pending = await tx.extractionReviewField.findMany({ where: pendingWhere, select: { fieldName: true } });
      reviewedFieldNames = pending.map((f) => f.fieldName);
      wasAwaitingReview = pending.length > 0;
      const reviewed = typeof corrections === "function" ? corrections(new Set(reviewedFieldNames)) : corrections;
      return { ...reviewed, extractionPending: false, extractionConfirmedAt: reviewedAt };
    },
    alsoInTransaction: (tx) =>
      tx.extractionReviewField.updateMany({ where: pendingWhere, data: { reviewedAt, reviewedById: actorId } }),
  });
  // Who confirmed it is audit detail for admins (Settings > Security log),
  // not something the record page shows. Only a confirmation that reviewed
  // pending fields is logged, so re-confirming can't flood the log and no
  // entry has an empty field list. Logging is best-effort: it runs after the
  // confirmation has committed and never throws (see logExtractionConfirmed).
  if (wasAwaitingReview) await logExtractionConfirmed({ ownerType: "CONTRACT", ownerId: id, actorId, fieldNames: reviewedFieldNames });
  return { id };
}

/** The next Term's values, from the Renew form (contractRenewalSchema). */
export interface ContractRenewal {
  startDate?: Date | null;
  endDate: Date;
  cost?: number | null;
  /**
   * The Document that was the paperwork for the Term being kept: an id from
   * termDocumentCandidates, null for none, or left out to let
   * pickTermDocument choose (policies first, then the newest).
   */
  termDocumentId?: string | null;
}

/**
 * The live Documents on a Contract that no earlier Term has: the ones that
 * could be the paperwork for the Term being kept when it's renewed.
 */
export async function termDocumentCandidates(id: string, client: Pick<Prisma.TransactionClient, "document"> = prisma) {
  return client.document.findMany({
    where: { contractId: id, deletedAt: null, contractTerms: { none: {} } },
    select: { id: true, filename: true, category: true, uploadedAt: true },
    orderBy: { uploadedAt: "desc" },
  });
}

/** Why a Contract can't be renewed, or null when it can. The Renew page and the command both ask. */
export function renewalRefusal(contract: Pick<Contract, "status" | "renewalType" | "endDate">): string | null {
  if (contract.status === "CANCELLED") return "A cancelled contract can't be renewed. Mark it as active first.";
  if (contract.renewalType === "FIXED_TERM") return "A fixed-term contract ends rather than renews.";
  if (!contract.endDate) return "Set the contract's end date before renewing it.";
  return null;
}

// #353 — Renew: keeps the current Term as history and makes the given one
// current. In one transaction it copies the Contract's current dates, cost,
// currency and billing frequency into a ContractTerm row, then writes the
// new dates and cost onto the Contract, so a failed or stale renewal leaves
// neither. Every Term is added by a person through here; nothing renews a
// Contract automatically. Moving the end date restarts its Reminders on its
// own, since the Reminder log is keyed by date (ADR 0003).
//
// The Term row's Document is the one the Renew form names (it defaults to
// pickTermDocument's choice). Renewing comes before the new Term's own
// Document is attached, so that one is never a candidate.
//
// Only an active, renewable Contract with an end date can be renewed (see
// renewalRefusal), and the new end date must be after the current one: a
// renewal that moves the end date back is an edit, not a new Term.
export async function renewContractCommand(
  id: string,
  renewal: ContractRenewal,
  actorId: string,
  options: UpdateOptions = {},
) {
  let termId = "";
  await writeContract(id, actorId, options, {
    patch: async (tx, current) => {
      const refusal = renewalRefusal(current);
      if (refusal) throw new RecordValidationError(refusal);
      if (current.endDate && renewal.endDate.getTime() <= current.endDate.getTime()) {
        throw new RecordValidationError("The new end date must be after the current one.");
      }
      const candidates = await termDocumentCandidates(id, tx);
      let documentId: string | null;
      if (renewal.termDocumentId === undefined) {
        documentId = pickTermDocument(candidates);
      } else if (renewal.termDocumentId === null) {
        documentId = null;
      } else {
        const chosen = renewal.termDocumentId;
        if (!candidates.some((doc) => doc.id === chosen)) {
          throw new RecordValidationError("That document can't be linked to the term being kept.");
        }
        documentId = chosen;
      }
      const term = await tx.contractTerm.create({
        data: {
          contractId: id,
          startDate: current.startDate,
          endDate: current.endDate,
          cost: current.cost,
          currency: current.currency,
          billingFrequency: current.billingFrequency,
          documentId,
        },
      });
      termId = term.id;
      return {
        startDate: renewal.startDate ?? null,
        endDate: renewal.endDate,
        cost: renewal.cost ?? null,
      };
    },
  });
  return { id, termId };
}

// #287 — soft-delete: moves the contract to Trash instead of removing it.
// Files and the DB row stay intact so restoreContractCommand can bring it
// back exactly as it was; permanentlyDeleteContractCommand (reachable only
// from Trash) does the actual cleanup this used to do unconditionally.
// #243 — "Still needed" answers a Contract's Cost review (ADR 0005): it
// records the household day and who answered, and the next Cost review counts
// from there. Like a Snooze it isn't an edit, so `updatedAt` and
// `updatedById` stay as they are (writeKeepingUpdatedAt). Only a Contract
// that can have a Cost review takes the answer, whatever the household's
// setting: one that is Cancelled, doesn't auto-renew, has no cost or has a
// notice deadline is refused.
export async function markContractStillNeededCommand(id: string, today: CalendarDay, actorId: string): Promise<boolean> {
  const before = await writeKeepingUpdatedAt(
    async () => {
      const contract = await findLiveContract(id);
      if (!costReviewApplies({ kind: "contract", ...contract })) {
        throw new RecordValidationError("This contract has no cost review.");
      }
      return contract;
    },
    // Still needed doesn't move updatedAt, so the last review is part of the
    // condition too: someone else's answer in between is read again.
    ({ updatedAt, lastCostReviewAt, lastCostReviewById }) =>
      prisma.contract.updateMany({
        where: { id, updatedAt, deletedAt: null, lastCostReviewAt, lastCostReviewById },
        data: {
          lastCostReviewAt: dayToDate(today),
          lastCostReviewById: actorId,
          // Answered again the same day by the same member: the review to go
          // back to is still the one from before their first answer.
          ...(answeredToday({ lastCostReviewAt, lastCostReviewById }, today, actorId)
            ? {}
            : { costReviewBeforeAt: lastCostReviewAt, costReviewBeforeById: lastCostReviewById }),
          updatedAt,
        },
      }),
  );
  revalidateContract(id);
  revalidatePath("/calendar");
  return !answeredToday(before, today, actorId);
}

/** Whether a Contract's last Cost review is `actorId`'s own answer of today. */
function answeredToday(
  contract: Pick<Contract, "lastCostReviewAt" | "lastCostReviewById">,
  today: CalendarDay,
  actorId: string,
): boolean {
  return calendarDayOf(contract.lastCostReviewAt) === today && contract.lastCostReviewById === actorId;
}

/**
 * Takes back a Still needed answer (#243): puts the Contract's last Cost
 * review back to what it was before, as kept on the Contract when the answer
 * was written, never from anything the browser sends. Only the member who
 * answered can, and only on the day they did, so it can't touch an older
 * review or someone else's answer. A reviewer who has since been removed is
 * left out. An answer that another member's Undo brought back can't be undone
 * in turn: only one earlier review is kept, and it is gone by then (#1095).
 */
export async function undoContractStillNeededCommand(id: string, today: CalendarDay, actorId: string) {
  await writeKeepingUpdatedAt(
    async () => {
      const contract = await findLiveContract(id);
      // An answer another member's Undo brought back: what came before it is no longer kept (#1095).
      const broughtBack = answeredToday(
        { lastCostReviewAt: contract.costReviewBeforeAt, lastCostReviewById: contract.costReviewBeforeById },
        today,
        actorId,
      );
      if (!answeredToday(contract, today, actorId) || broughtBack) {
        throw new RecordValidationError("That review can't be undone any more.");
      }
      const byId = contract.costReviewBeforeById;
      const reviewer = byId ? await prisma.user.findUnique({ where: { id: byId }, select: { id: true } }) : null;
      return { ...contract, reviewerId: reviewer?.id ?? null };
    },
    ({ updatedAt, costReviewBeforeAt, reviewerId }) => {
      // Another member's answer of today comes back. The review before it was
      // replaced when this one was made, so it is kept as its own "before":
      // that marks it as one that can't be undone, instead of undoing to nothing.
      const keptToday = calendarDayOf(costReviewBeforeAt) === today;
      return prisma.contract.updateMany({
        where: { id, updatedAt, deletedAt: null, lastCostReviewAt: dayToDate(today), lastCostReviewById: actorId },
        data: {
          lastCostReviewAt: costReviewBeforeAt,
          lastCostReviewById: costReviewBeforeAt ? reviewerId : null,
          costReviewBeforeAt: keptToday ? costReviewBeforeAt : null,
          costReviewBeforeById: keptToday ? reviewerId : null,
          updatedAt,
        },
      });
    },
  );
  revalidateContract(id);
  revalidatePath("/calendar");
}

export async function deleteContractCommand(id: string) {
  await findContract(id);
  await prisma.contract.update({ where: { id }, data: { deletedAt: new Date() } });
  revalidatePath("/contracts");
  revalidatePath("/dashboard");
  revalidateVehicles();
  revalidatePath("/settings/trash");
}

export async function restoreContractCommand(id: string) {
  await findContract(id);
  await prisma.contract.update({ where: { id }, data: { deletedAt: null } });
  revalidateContract(id);
  revalidatePath("/settings/trash");
}

export async function permanentlyDeleteContractCommand(id: string) {
  await purgeContract(id);
  revalidatePath("/settings/trash");
}

// The row-and-files part of a permanent delete, with no revalidation, so
// Trash retention (src/lib/trash.ts) can call it from a page render. Only a
// Contract in Trash is deleted (deleteFromTrash, #534).
export async function purgeContract(id: string, options: PurgeOptions = {}) {
  await deleteFromTrash(
    "Contract",
    options,
    (inTrash) => prisma.contract.deleteMany({ where: { id, ...inTrash } }),
    () => prisma.contract.findUnique({ where: { id }, select: { deletedAt: true } }),
  );
  // Files first, straight after the row: if clearing the log below throws,
  // the files mustn't be left orphaned with no row pointing at them (#413).
  await removeOwnerDocumentFiles("CONTRACT", id);
  // NotificationLog is polymorphic across owners (#201), so it doesn't
  // cascade with the row; clear it explicitly.
  await clearNotificationLogs("CONTRACT", id);
}
