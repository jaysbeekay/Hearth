import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { readOnlyApiResponse } from "@/lib/readOnly";
import { prisma } from "@/lib/prisma";
import { RecordNotFoundError, RecordValidationError, StaleEditError } from "@/lib/commands/shared";
import { TenancyContractLinkError } from "@/lib/commands/home";
import { DuplicateHoldingError } from "@/lib/commands/wealth";
import { isModuleEnabled, ModuleDisabledError } from "@/lib/modules/enablement";
import { ItemsNotCanonicalError, ItemsSwitchingError, itemsAreCanonical } from "@/lib/items/canonical";
import { saveFileToInboxFallback } from "@/lib/documents/inboxFallback";
import { ENTITY_SYNC_CONFIGS, normalizeSyncOperation, parseSyncFormValues, type EntitySyncConfig } from "@/app/api/sync/entityHandlers";
import {
  assertRequestWithinUploadBudget,
  UploadRejectedError,
} from "@/lib/uploadValidation";

interface SyncOperation {
  id: string;
  ownerId?: string; // the user who queued it (#424)
  entity: string;
  operation: "create" | "update" | "delete";
  entityId?: string;
  parentId?: string; // parent record ID (e.g. vehicleId for vehicleItem)
  formValues?: Record<string, string>;
  baseUpdatedAt?: string;
  kind?: string; // Document kind, for the `document` entity (#396)
}

// Matches the client's own queue drain size (OfflineSyncManager); a request
// carrying more than this isn't something the app produces.
const MAX_SYNC_OPERATIONS = 200;

const QUEUED_BY_ANOTHER_USER = "This change was queued by a different account and wasn't synced.";

interface SyncResult {
  id: string;
  success: boolean;
  error?: string;
}

export async function POST(request: NextRequest) {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const readOnly = readOnlyApiResponse(session);
  if (readOnly) return readOnly;

  // Always multipart: the client sends a JSON "operations" field alongside
  // any staged file parts, keyed "file:<opId>:<fieldName>" (see
  // OfflineSyncManager.tsx) — files can't ride along in a JSON body.
  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  let operations: SyncOperation[];
  try {
    operations = JSON.parse(String(formData.get("operations") ?? "[]"));
  } catch {
    return NextResponse.json({ error: "Invalid operations JSON" }, { status: 400 });
  }
  if (!Array.isArray(operations)) {
    return NextResponse.json({ error: "operations must be an array" }, { status: 400 });
  }

  // /api/sync is the one endpoint that carries many files in a single body —
  // a queue of offline edits replayed at once. The per-file cap doesn't bound
  // that total (#165).
  const allFiles = [...formData.values()].filter((v): v is File => v instanceof File);
  try {
    assertRequestWithinUploadBudget(allFiles);
  } catch (error) {
    if (error instanceof UploadRejectedError) {
      return NextResponse.json({ error: error.message }, { status: 413 });
    }
    throw error;
  }

  // Bounds the work one request can queue up, independent of file size.
  if (operations.length > MAX_SYNC_OPERATIONS) {
    return NextResponse.json(
      {
        error: `Too many queued changes in one request (max ${MAX_SYNC_OPERATIONS}). ` +
          "They'll sync in smaller batches.",
      },
      { status: 413 },
    );
  }

  const results: SyncResult[] = [];

  for (const op of operations) {
    // #424 — a change queued by someone else on a shared device is never
    // replayed under this session. Ops queued before #424 carry no owner.
    if (op.ownerId !== undefined && op.ownerId !== session.user.id) {
      results.push({ id: op.id, success: false, error: QUEUED_BY_ANOTHER_USER });
      continue;
    }
    const claim = await claimOperation(session.user.id, op.id);
    if (!claim.ok) {
      results.push({ id: op.id, success: claim.success, error: claim.error });
      continue;
    }

    try {
      const files = filesForOp(formData, op.id);
      await processOperation(op, session.user.id, files);
      await settleOperation(session.user.id, op.id, { success: true });
      results.push({ id: op.id, success: true });
    } catch (err) {
      const error = err instanceof Error ? err.message : "Unknown error";
      // Nothing was saved, so this isn't an answer to keep: the claim is
      // dropped, and the change goes through when it is sent again corrected
      // (#1173), or after records have moved to Items (#380).
      if (err instanceof NothingSavedError) {
        await prisma.syncOperationReceipt.deleteMany({ where: { userId: session.user.id, opId: op.id, success: null } });
        results.push({ id: op.id, success: false, error });
        continue;
      }
      await settleOperation(session.user.id, op.id, { success: false, error });
      results.push({ id: op.id, success: false, error });
    }
  }

  return NextResponse.json({ results });
}

// A claim stuck at success: null past this age is treated as abandoned (the
// process that took it crashed or was killed mid-request) rather than
// genuinely in flight, so a later request for the same opId isn't blocked
// forever. Comfortably above how long a single operation should ever take.
const CLAIM_STALE_MS = 2 * 60_000;

type ClaimResult =
  | { ok: true }
  | { ok: false; success: boolean; error?: string };

// #249 — claims (userId, opId) via the unique index before executing, so two
// requests racing on the same operation (a genuine concurrent retry, not
// just a later one) can't both run the mutation: the loser's insert fails
// the unique constraint and it waits on the winner's outcome instead.
async function claimOperation(userId: string, opId: string): Promise<ClaimResult> {
  try {
    await prisma.syncOperationReceipt.create({ data: { userId, opId, success: null } });
    return { ok: true };
  } catch {
    // Unique constraint hit — a receipt already exists, from an earlier
    // request (replay) or one racing concurrently right now.
  }

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const receipt = await prisma.syncOperationReceipt.findUnique({
      where: { userId_opId: { userId, opId } },
    });
    if (!receipt) break; // deleted between the failed create and this read — try claiming again below
    if (receipt.success !== null) {
      return { ok: false, success: receipt.success, error: receipt.error ?? undefined };
    }
    if (Date.now() - receipt.createdAt.getTime() > CLAIM_STALE_MS) {
      // Abandoned claim: take it over rather than wait on a request that's
      // never coming back.
      const reclaimed = await prisma.syncOperationReceipt.updateMany({
        where: { id: receipt.id, success: null },
        data: { createdAt: new Date() },
      });
      if (reclaimed.count === 1) return { ok: true };
      continue; // someone else reclaimed it first — re-check its outcome
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  return {
    ok: false,
    success: false,
    error: "This change is already being synced elsewhere. Try again shortly.",
  };
}

async function settleOperation(
  userId: string,
  opId: string,
  outcome: { success: boolean; error?: string },
): Promise<void> {
  await prisma.syncOperationReceipt.update({
    where: { userId_opId: { userId, opId } },
    data: { success: outcome.success, error: outcome.error ?? null },
  });
}

function filesForOp(formData: FormData, opId: string): { fieldName: string; file: File }[] {
  const files: { fieldName: string; file: File }[] = [];
  const prefix = `file:${opId}:`;
  for (const [key, value] of formData.entries()) {
    if (key.startsWith(prefix) && value instanceof File) {
      files.push({ fieldName: key.slice(prefix.length), file: value });
    }
  }
  return files;
}

const FILE_HELD_AFTER_SAVE = "Saved, but its file wasn't attached because your records were being moved to items. Add the file again.";

// A change refused before any of it was saved.
class NothingSavedError extends Error {}

// What the handlers and record commands throw to refuse a write. Any other
// error (the database failing, say) may have come after the write landed, so
// its answer is kept and the change can't be applied twice (#249).
const REFUSALS = [
  RecordValidationError,
  RecordNotFoundError,
  StaleEditError,
  ModuleDisabledError,
  ItemsNotCanonicalError,
  TenancyContractLinkError,
  DuplicateHoldingError,
];

async function processOperation(
  queued: SyncOperation,
  userId: string,
  files: { fieldName: string; file: File }[],
): Promise<void> {
  const op = normalizeSyncOperation(queued);
  const config = ENTITY_SYNC_CONFIGS[op.entity];
  if (!config) throw new Error(`Unsupported entity: ${op.entity}`);
  let recordId: string | null;
  try {
    recordId = await writeRecord(op, config, userId);
  } catch (error) {
    if (REFUSALS.some((refusal) => error instanceof refusal)) throw new NothingSavedError((error as Error).message);
    throw error;
  }
  if (recordId) await attachFiles(op.entity, config, recordId, userId, files);
}

// Applies the change itself. Returns the record its files go to, or null for a delete.
async function writeRecord(op: SyncOperation, config: EntitySyncConfig, userId: string): Promise<string | null> {
  // #380 — once Items are switched on, an Inventory item is an Item, and Items are always on.
  const gated = !(config.itemsReplaceModule && (await itemsAreCanonical()));
  if (gated && config.requiresModule && !(await isModuleEnabled(config.requiresModule))) {
    throw new ModuleDisabledError(config.requiresModule);
  }

  const ctx = { userId, parentId: op.parentId, baseUpdatedAt: op.baseUpdatedAt, kind: op.kind, formValues: op.formValues };

  if (op.operation === "delete") {
    if (!op.entityId) throw new Error("Missing record to delete");
    if (!config.remove) throw new Error(`${op.entity} can't be deleted offline`);
    await config.remove(op.entityId, ctx);
    return null;
  }

  if (!config.schema) throw new Error(`${op.entity} doesn't support this offline`);

  // The operation is whatever the request said, so the default is reachable.
  switch (op.operation) {
    case "create":
      if (!config.create) throw new Error(`${op.entity} can't be created offline`);
      return (await config.create(parseSyncFormValues(config, "create", op.formValues), ctx)).id;
    case "update":
      if (!op.entityId) throw new Error("Missing record to update");
      if (!config.update) throw new Error(`${op.entity} can't be edited offline`);
      await config.update(op.entityId, parseSyncFormValues(config, "update", op.formValues), ctx);
      return op.entityId;
    default:
      throw new Error(`Unsupported operation: ${op.operation as string}`);
  }
}

async function attachFiles(
  entity: string,
  config: EntitySyncConfig,
  recordId: string,
  userId: string,
  files: { fieldName: string; file: File }[],
): Promise<void> {
  if (files.length > 0 && config.saveFile) {
    for (const { fieldName, file } of files) {
      try {
        await config.saveFile(recordId, file, fieldName);
      } catch (error) {
        if (!(error instanceof ItemsSwitchingError)) throw error;
        // The record is already saved. Were this left as "held", the claim
        // would be dropped and the same change sent again, adding the record
        // twice. The file goes to the Inbox, as it does when a form's own
        // attach fails, and the change counts as saved. Only if the Inbox
        // can't take it either is the change reported as failed.
        console.error(`[sync] ${entity} ${recordId} was saved, but its file was refused while records were being moved to items`);
        if (!(await saveFileToInboxFallback(file, userId))) throw new Error(FILE_HELD_AFTER_SAVE);
      }
    }
  }
}
