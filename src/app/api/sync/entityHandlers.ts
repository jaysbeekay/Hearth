import type { ZodObject } from "zod";
import type { ModuleKey } from "@/lib/modules/registry";
import { contractSchema } from "@/lib/validation/contract";
import { productSchema } from "@/lib/validation/product";
import { vehicleSchema, vehicleItemSchema } from "@/lib/validation/vehicles";
import { tripSchema, tripSegmentSchema } from "@/lib/validation/travel";
import {
  propertySchema,
  homeItemSchema,
  rentalAgreementSchema,
  rentalStatementSchema,
} from "@/lib/validation/home";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import {
  portfolioSchema,
  holdingSchema,
  tradeSchema,
  propertyValuationSchema,
} from "@/lib/validation/wealth";
import { createContractCommand, updateContractCommand, deleteContractCommand } from "@/lib/commands/contracts";
import { createProductCommand, updateProductCommand, deleteProductCommand } from "@/lib/commands/products";
import {
  createVehicleCommand,
  updateVehicleCommand,
  deleteVehicleCommand,
  createServiceRecordCommand,
  updateServiceRecordCommand,
} from "@/lib/commands/vehicles";
import {
  createTripCommand,
  updateTripCommand,
  deleteTripCommand,
  createTripSegmentCommand,
  updateTripSegmentCommand,
  deleteTripSegmentCommand,
} from "@/lib/commands/trips";
import {
  createPropertyCommand,
  updatePropertyCommand,
  deletePropertyCommand,
  createMaintenanceRecordCommand,
  updateMaintenanceRecordCommand,
  createTenancyCommand,
  updateTenancyCommand,
  deleteTenancyCommand,
  createRentalStatementCommand,
  updateRentalStatementCommand,
  deleteRentalStatementCommand,
  createPropertyValuationCommand,
  deletePropertyValuationCommand,
} from "@/lib/commands/home";
import {
  createPortfolioCommand,
  updatePortfolioCommand,
  permanentlyDeletePortfolioCommand,
  createHoldingCommand,
  updateHoldingCommand,
  createTradeCommand,
  updateTradeCommand,
  deleteTradeCommand,
} from "@/lib/commands/wealth";
import {
  createInventoryItemCommand,
  deleteInventoryItemCommand,
  updateInventoryItemCommand,
} from "@/lib/commands/inventory";
import { fullFormUpdate } from "@/lib/validation/fullFormUpdate";
import { addItemDocumentCommand } from "@/lib/commands/itemDocuments";
import { createItemCommand, deleteItemCommand, updateItemCommand } from "@/lib/commands/items";
import { itemFormPatch } from "@/lib/items/itemFormPatch";
import { itemSchema, itemUncappedSchema } from "@/lib/validation/item";
import {
  formToContractInput,
  formToProductInput,
  formToItemInput,
  formToVehicleInput,
  formToVehicleItemInput,
  formToTripInput,
  formToTripSegmentInput,
  formToPropertyInput,
  formToHomeItemInput,
  formToRentalAgreementInput,
  formToRentalStatementInput,
  formToInventoryItemInput,
  formToPortfolioInput,
  formToHoldingInput,
  formToTradeInput,
  formToPropertyValuationInput,
} from "@/lib/formMappers";
import { ProductDocumentKind } from "@/generated/prisma/enums";
import { MAX_UPLOAD_BYTES } from "@/lib/storage";
import {
  addDocumentCommand,
  deleteDocumentCommand,
  findDocument,
  findDocumentAnyKind,
} from "@/lib/commands/documents";
import { RecordValidationError } from "@/lib/commands/shared";
import { extractionFieldsFromForm } from "@/lib/documents/extractionConfirmation";
import { logExtractionConfirmedFromForm } from "@/lib/documents/extractionAudit";
import { saveExtractionReviewFieldsFromForm, type ExtractionReviewOwnerType } from "@/lib/documents/extractionReview";
import { isOwnedDocumentKind, LEGACY_DOCUMENT_SYNC_ENTITIES } from "@/lib/documents/kinds";
import { itemsAreCanonical } from "@/lib/items/canonical";
import {
  addItemDocumentFromLegacy,
  createItemFromInventory,
  createItemFromWarranty,
  deleteItemDocumentFromLegacy,
  deleteItemFromLegacy,
  updateItemFromInventory,
  updateItemFromWarranty,
} from "@/lib/items/legacySync";

export interface SyncContext {
  userId: string;
  parentId?: string;
  baseUpdatedAt?: string;
  // The `document` entity only: which Document kind entityId is (#396).
  kind?: string;
  // A create's or update's own form values, for the scan-review fields
  // (#1114), which aren't part of the record's schema.
  formValues?: Record<string, string>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface EntitySyncConfig<T = any> {
  // Omitted for delete-only entities (the `document` entity below) — the
  // sync route never validates formValues for a "delete" op, so no schema
  // is needed there.
  schema?: ZodObject;
  // The same FormData -> schema-input mapper the online server action uses
  // (src/lib/formMappers.ts), so a queued op gets the action's checkbox
  // handling ("on" -> true, absent -> false) and its fallbacks (currency
  // "AUD", assetClass "SHARE", ...) instead of parsing raw strings (#413).
  input?: (formData: FormData) => unknown;
  // An update's patch when it isn't simply fullFormUpdate of the parsed
  // input: the online action's own rule for what the form did and didn't send.
  patch?: (data: T, formData: FormData) => unknown;
  // An update's schema when it differs from `schema` for what the form sent.
  editSchema?: (formValues: Record<string, string>) => ZodObject | undefined;
  requiresModule?: ModuleKey;
  // The module no longer gates this entity once Items are switched on
  // (#380): what it queued is applied to an Item, and Items are always on.
  itemsReplaceModule?: true;
  // Omitted for delete-only entities — an offline "create" for one of those
  // is rejected as unsupported (there's no such flow: documents are only
  // ever attached as part of their parent record's own create/update).
  create?: (data: T, ctx: SyncContext) => Promise<{ id: string }>;
  // Entities with no online "edit" flow (e.g. PropertyValuation, and the
  // document entity) omit update — an offline "update" op for them is
  // rejected as unsupported.
  update?: (id: string, data: T, ctx: SyncContext) => Promise<void>;
  // `id` is the record's own id (a document's id for the document entity);
  // ctx.parentId carries the owning record's id where the live action needs
  // it for the ownership/scoping check (e.g. a document's contractId).
  remove?: (id: string, ctx: SyncContext) => Promise<void>;
  // Only present for entities whose create/update form can carry a file —
  // goes through the same Document command the live server action uses.
  saveFile?: (entityId: string, file: File, fieldName: string) => Promise<void>;
}

function defineEntity<T>(config: EntitySyncConfig<T>): EntitySyncConfig<T> {
  return config;
}

function requireParentId(ctx: SyncContext): string {
  if (!ctx.parentId) throw new Error("Missing parent record");
  return ctx.parentId;
}

// #1114 — what a scan filled in, and whether the save reviewed it. These are
// the online actions' own steps (src/lib/actions/contracts.ts and the like):
// the first goes with the record's write, the second follows it.
function scanFields({ formValues = {} }: SyncContext) {
  return extractionFieldsFromForm(toFormData(formValues));
}

async function saveScanReview(ownerType: ExtractionReviewOwnerType, ownerId: string, { userId, formValues = {} }: SyncContext) {
  const formData = toFormData(formValues);
  await saveExtractionReviewFieldsFromForm(ownerType, ownerId, userId, formData);
  await logExtractionConfirmedFromForm(ownerType, ownerId, userId, formData);
}

function validateFile(file: File) {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("File is too large (15MB max).");
}

function toFormData(values: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(values)) formData.append(key, value);
  return formData;
}

// Validates an offline create/update's formValues against the entity's
// schema. An update is the edit form's full submission, so every field it
// sent blank becomes `null` and clears, as in the online action (#413).
export function parseSyncFormValues(
  config: EntitySyncConfig,
  operation: "create" | "update",
  formValues: Record<string, string> = {},
) {
  if (!config.schema) throw new Error("This record type doesn't support this offline");
  const schema = (operation === "update" && config.editSchema?.(formValues)) || config.schema;
  const parsed = schema.safeParse(config.input ? config.input(toFormData(formValues)) : formValues);
  if (!parsed.success) throw new RecordValidationError(parsed.error.issues[0]?.message ?? "Invalid data");
  if (operation !== "update") return parsed.data;
  return config.patch ? config.patch(parsed.data, toFormData(formValues)) : fullFormUpdate(config.schema, parsed.data, formValues);
}

export const ENTITY_SYNC_CONFIGS: Record<string, EntitySyncConfig> = {
  // ── Contracts (always-on, household-wide) ─────────────────────────────────
  contract: defineEntity({
    schema: contractSchema,
    input: formToContractInput,
    create: async (data, ctx) => {
      const contract = await createContractCommand(data, ctx.userId, scanFields(ctx));
      await saveScanReview("CONTRACT", contract.id, ctx);
      return { id: contract.id };
    },
    update: async (id, data, ctx) => {
      await updateContractCommand(id, { ...data, ...scanFields(ctx) }, ctx.userId, { baseUpdatedAt: ctx.baseUpdatedAt });
      await saveScanReview("CONTRACT", id, ctx);
    },
    // #287 — soft-delete, matching deleteContract in actions/contracts.ts:
    // moves to Trash instead of removing the row and files outright.
    remove: async (id) => {
      await deleteContractCommand(id);
    },
    saveFile: async (contractId, file) => {
      validateFile(file);
      await addDocumentCommand("CONTRACT", contractId, { file });
    },
  }),

  // ── Products (always-on, household-wide) ──────────────────────────────────
  product: defineEntity({
    schema: productSchema,
    input: formToProductInput,
    // Once Items are switched on (#380) a queued Warranty change is applied
    // to its Item (src/lib/items/legacySync.ts), here and in the next entity.
    create: async (data, ctx) => {
      if (await itemsAreCanonical()) {
        const item = await createItemFromWarranty(data, ctx.userId, scanFields(ctx));
        await saveScanReview("ITEM", item.id, ctx);
        return { id: item.id };
      }
      const product = await createProductCommand(data, ctx.userId, scanFields(ctx));
      await saveScanReview("PRODUCT", product.id, ctx);
      return { id: product.id };
    },
    update: async (id, data, ctx) => {
      const options = { baseUpdatedAt: ctx.baseUpdatedAt };
      const patch = { ...data, ...scanFields(ctx) };
      if (await itemsAreCanonical()) {
        const item = await updateItemFromWarranty(id, patch, ctx.userId, options);
        await saveScanReview("ITEM", item.id, ctx);
        return;
      }
      await updateProductCommand(id, patch, ctx.userId, options);
      await saveScanReview("PRODUCT", id, ctx);
    },
    // #287 — soft-delete, matching deleteProduct in actions/products.ts.
    remove: async (id) => {
      if (await itemsAreCanonical()) return deleteItemFromLegacy("PRODUCT", id);
      await deleteProductCommand(id);
    },
    // Products carry two independent file fields (invoiceFile / photoFile);
    // only invoices are OCR'd for search, as in the live createProduct.
    saveFile: async (productId, file, fieldName) => {
      validateFile(file);
      if (await itemsAreCanonical()) {
        await addItemDocumentFromLegacy("PRODUCT", productId, file, fieldName);
        return;
      }
      const isPhoto = fieldName === "photoFile";
      await addDocumentCommand("PRODUCT", productId, {
        file,
        productKind: isPhoto ? ProductDocumentKind.PHOTO : ProductDocumentKind.INVOICE,
        category: isPhoto ? "PHOTO" : "INVOICE",
      });
    },
  }),

  // ── Items (#380; always on once switched on, and refused by the Item
  // commands until then) ─────────────────────────────────────────────────────
  item: defineEntity({
    schema: itemSchema,
    input: formToItemInput,
    patch: itemFormPatch,
    // As the online action: an edit that sends no currency isn't capped to the
    // default one's decimals, and the command rounds to the Item's own.
    editSchema: (formValues) => (formValues.currency ? undefined : itemUncappedSchema),
    create: async (data, ctx) => {
      const item = await createItemCommand(data, ctx.userId, scanFields(ctx));
      await saveScanReview("ITEM", item.id, ctx);
      return { id: item.id };
    },
    update: async (id, patch, ctx) => {
      await updateItemCommand(id, { ...patch, ...scanFields(ctx) }, ctx.userId, { baseUpdatedAt: ctx.baseUpdatedAt });
      await saveScanReview("ITEM", id, ctx);
    },
    remove: async (id) => {
      await deleteItemCommand(id);
    },
    // The form's two file fields, as a Warranty's: only the photo field is a photo.
    saveFile: async (itemId, file, fieldName) => {
      validateFile(file);
      const isPhoto = fieldName === "photoFile";
      await addItemDocumentCommand(itemId, {
        file,
        kind: isPhoto ? ProductDocumentKind.PHOTO : ProductDocumentKind.INVOICE,
        category: isPhoto ? "PHOTO" : "INVOICE",
      });
    },
  }),

  // ── Vehicles (household-shared — no ownership check, matches the live action) ─
  vehicle: defineEntity({
    schema: vehicleSchema,
    input: formToVehicleInput,
    requiresModule: "VEHICLES",
    create: async (data, { userId }) => {
      const vehicle = await createVehicleCommand(data, userId);
      return { id: vehicle.id };
    },
    update: async (id, data, ctx) => {
      await updateVehicleCommand(id, data, ctx.userId, { baseUpdatedAt: ctx.baseUpdatedAt });
    },
    // #287 — soft-delete, matching deleteVehicle in actions/vehicles.ts.
    remove: async (id) => {
      await deleteVehicleCommand(id);
    },
  }),

  vehicleItem: defineEntity({
    schema: vehicleItemSchema,
    input: formToVehicleItemInput,
    requiresModule: "VEHICLES",
    create: async (data, ctx) => {
      const item = await createServiceRecordCommand(requireParentId(ctx), data);
      return { id: item.id };
    },
    update: async (id, data, ctx) => {
      await updateServiceRecordCommand(id, data, {
        vehicleId: requireParentId(ctx),
        baseUpdatedAt: ctx.baseUpdatedAt,
      });
    },
    saveFile: async (vehicleItemId, file) => {
      validateFile(file);
      await addDocumentCommand("VEHICLE_ITEM", vehicleItemId, { file });
    },
  }),

  // ── Travel (household-shared) ──────────────────────────────────────────────
  trip: defineEntity({
    schema: tripSchema,
    input: formToTripInput,
    requiresModule: "TRAVEL",
    create: async (data, { userId }) => {
      const trip = await createTripCommand(data, userId);
      return { id: trip.id };
    },
    update: async (id, data, ctx) => {
      await updateTripCommand(id, data, ctx.userId, { baseUpdatedAt: ctx.baseUpdatedAt });
    },
    // #287 — soft-delete, matching deleteTrip in actions/trips.ts.
    remove: async (id) => {
      await deleteTripCommand(id);
    },
  }),

  tripSegment: defineEntity({
    schema: tripSegmentSchema,
    input: formToTripSegmentInput,
    requiresModule: "TRAVEL",
    create: async (data, ctx) => {
      const segment = await createTripSegmentCommand(requireParentId(ctx), data);
      return { id: segment.id };
    },
    update: async (id, data, ctx) => {
      await updateTripSegmentCommand(id, data, {
        tripId: requireParentId(ctx),
        baseUpdatedAt: ctx.baseUpdatedAt,
      });
    },
    // #427 — soft-delete, matching deleteTripSegment in actions/trips.ts.
    remove: async (id, ctx) => {
      await deleteTripSegmentCommand(id, { tripId: ctx.parentId });
    },
    saveFile: async (segmentId, file) => {
      validateFile(file);
      await addDocumentCommand("TRIP_SEGMENT", segmentId, { file });
    },
  }),

  // ── Home (household-shared) ────────────────────────────────────────────────
  property: defineEntity({
    schema: propertySchema,
    input: formToPropertyInput,
    requiresModule: "HOME",
    create: async (data, { userId }) => {
      const property = await createPropertyCommand(data, userId);
      return { id: property.id };
    },
    update: async (id, data, ctx) => {
      await updatePropertyCommand(id, data, ctx.userId, { baseUpdatedAt: ctx.baseUpdatedAt });
    },
    // #287 — soft-delete, matching deleteProperty in actions/home.ts.
    remove: async (id) => {
      await deletePropertyCommand(id);
    },
  }),

  homeItem: defineEntity({
    schema: homeItemSchema,
    input: formToHomeItemInput,
    requiresModule: "HOME",
    create: async (data, ctx) => {
      const item = await createMaintenanceRecordCommand(requireParentId(ctx), data);
      return { id: item.id };
    },
    update: async (id, data, ctx) => {
      await updateMaintenanceRecordCommand(id, data, {
        propertyId: requireParentId(ctx),
        baseUpdatedAt: ctx.baseUpdatedAt,
      });
    },
    saveFile: async (homeItemId, file) => {
      validateFile(file);
      await addDocumentCommand("HOME_ITEM", homeItemId, { file });
    },
  }),

  rentalAgreement: defineEntity({
    schema: rentalAgreementSchema,
    input: formToRentalAgreementInput,
    requiresModule: "HOME",
    create: async (data, ctx) => {
      const agreement = await createTenancyCommand(requireParentId(ctx), data, ctx.userId);
      return { id: agreement.id };
    },
    update: async (id, data, ctx) => {
      await updateTenancyCommand(id, data, {
        propertyId: requireParentId(ctx),
        baseUpdatedAt: ctx.baseUpdatedAt,
      });
    },
    // #427 — soft-delete, matching deleteRentalAgreement in actions/home.ts.
    remove: async (id, ctx) => {
      await deleteTenancyCommand(id, { propertyId: ctx.parentId });
    },
  }),

  rentalStatement: defineEntity({
    schema: rentalStatementSchema,
    input: formToRentalStatementInput,
    requiresModule: "HOME",
    create: async (data, ctx) => {
      const statement = await createRentalStatementCommand(requireParentId(ctx), data);
      return { id: statement.id };
    },
    update: async (id, data, ctx) => {
      await updateRentalStatementCommand(id, data, {
        propertyId: requireParentId(ctx),
        baseUpdatedAt: ctx.baseUpdatedAt,
      });
    },
    // #427 — soft-delete, matching deleteRentalStatement in actions/home.ts.
    remove: async (id, ctx) => {
      await deleteRentalStatementCommand(id, { propertyId: ctx.parentId });
    },
    saveFile: async (statementId, file) => {
      validateFile(file);
      await addDocumentCommand("RENTAL_STATEMENT", statementId, { file });
    },
  }),

  // ── Inventory (household-shared) ───────────────────────────────────────────
  inventoryItem: defineEntity({
    schema: inventoryItemSchema,
    input: formToInventoryItemInput,
    requiresModule: "INVENTORY",
    itemsReplaceModule: true,
    create: async (data, { userId }) => {
      if (await itemsAreCanonical()) return createItemFromInventory(data, userId);
      const item = await createInventoryItemCommand(data, userId);
      return { id: item.id };
    },
    update: async (id, data, ctx) => {
      const options = { baseUpdatedAt: ctx.baseUpdatedAt };
      if (await itemsAreCanonical()) return updateItemFromInventory(id, data, ctx.userId, options);
      await updateInventoryItemCommand(id, data, ctx.userId, options);
    },
    // #287 — soft-delete, matching deleteInventoryItem in actions/inventory.ts.
    // A replayed delete of an item already in Trash is a no-op (#471).
    remove: async (id) => {
      if (await itemsAreCanonical()) return deleteItemFromLegacy("INVENTORY_ITEM", id);
      await deleteInventoryItemCommand(id);
    },
    saveFile: async (itemId, file, fieldName) => {
      validateFile(file);
      if (await itemsAreCanonical()) {
        await addItemDocumentFromLegacy("INVENTORY_ITEM", itemId, file, fieldName);
        return;
      }
      await addDocumentCommand("INVENTORY_ITEM", itemId, { file });
    },
  }),

  // ── Wealth (household-wide, like every other module) ──────────────────────
  portfolio: defineEntity({
    schema: portfolioSchema,
    input: formToPortfolioInput,
    requiresModule: "WEALTH",
    create: async (data, { userId }) => {
      const portfolio = await createPortfolioCommand(data, userId);
      return { id: portfolio.id };
    },
    update: async (id, data, ctx) => {
      await updatePortfolioCommand(id, data, { baseUpdatedAt: ctx.baseUpdatedAt });
    },
    // Permanent, matching deletePortfolio in actions/wealth.ts: Portfolios
    // have no Trash.
    remove: async (id) => {
      await permanentlyDeletePortfolioCommand(id);
    },
  }),

  holding: defineEntity({
    schema: holdingSchema,
    input: formToHoldingInput,
    requiresModule: "WEALTH",
    create: async (data, ctx) => {
      const holding = await createHoldingCommand(requireParentId(ctx), data);
      return { id: holding.id };
    },
    // The Holding form sends its Portfolio as parentId; ops queued without
    // one still apply, unscoped, as they did before the commands.
    update: async (id, data, ctx) => {
      await updateHoldingCommand(id, data, { portfolioId: ctx.parentId, baseUpdatedAt: ctx.baseUpdatedAt });
    },
  }),

  trade: defineEntity({
    schema: tradeSchema,
    input: formToTradeInput,
    requiresModule: "WEALTH",
    create: async (data, ctx) => {
      const trade = await createTradeCommand(requireParentId(ctx), data);
      return { id: trade.id };
    },
    update: async (id, data, ctx) => {
      await updateTradeCommand(id, data, { holdingId: requireParentId(ctx), baseUpdatedAt: ctx.baseUpdatedAt });
    },
    // #427 — soft-delete, matching deleteTrade in actions/wealth.ts.
    remove: async (id, ctx) => {
      await deleteTradeCommand(id, { holdingId: ctx.parentId });
    },
    saveFile: async (tradeId, file) => {
      validateFile(file);
      await addDocumentCommand("TRADE", tradeId, { file });
    },
  }),

  // No update action exists for PropertyValuation in the live app (create + delete
  // only) — offline queue never produces an "update" for it, so `update` is omitted.
  propertyValuation: defineEntity({
    schema: propertyValuationSchema,
    input: formToPropertyValuationInput,
    requiresModule: "HOME",
    create: async (data, ctx) => {
      const valuation = await createPropertyValuationCommand(requireParentId(ctx), data);
      return { id: valuation.id };
    },
    // #427 — soft-delete, matching deletePropertyValuation in actions/wealth.ts.
    remove: async (id, ctx) => {
      await deletePropertyValuationCommand(id, { propertyId: ctx.parentId });
    },
  }),

  // ── Document deletes (remove-only — a document you can delete is always
  // already-synced, since it's rendered from server data, so there's no
  // pending-record problem like offline-created entities have) ─────────────
  // #396: one entity for every kind, a soft delete to Trash like the live
  // deleteDocumentAction. ctx.kind says which table; ctx.parentId, when
  // sent, is the owner record the list showed it under. The module gate is
  // the command's (by kind), so there's no static requiresModule here.
  document: defineEntity({
    // A delete for a Document that's already gone (purged from Trash, or
    // deleted elsewhere since the op was queued) has nothing left to do, so
    // it succeeds rather than failing the sync. Already in Trash is a no-op
    // in the command.
    remove: async (documentId, ctx) => {
      // #380 — a Warranty's or Inventory item's Document is the Item's now.
      const itemKind = ctx.kind === "PRODUCT" || ctx.kind === "INVENTORY_ITEM" ? ctx.kind : undefined;
      if (itemKind || ctx.kind === undefined) {
        const trashed = (await itemsAreCanonical()) && (await deleteItemDocumentFromLegacy(documentId, { kind: itemKind, parentId: ctx.parentId }));
        if (trashed) return;
      }
      const doc = isOwnedDocumentKind(ctx.kind)
        ? await findDocument(ctx.kind, documentId)
        : await findDocumentAnyKind(documentId);
      if (!doc) return;
      await deleteDocumentCommand(doc.kind, documentId, { ownerId: ctx.parentId });
    },
  }),
};

export interface SyncOperationShape {
  entity: string;
  parentId?: string;
  kind?: string;
}

// Ops queued offline before #396 name one `*Document` entity per kind
// (contractDocument, tripSegmentDocument, …). They're mapped onto the
// `document` entity here, so a queue saved before the upgrade still syncs.
// A legacy tradeDocument op's parentId was the Holding, not the Trade, so
// it's dropped rather than used as the owner scope.
export function normalizeSyncOperation<T extends SyncOperationShape>(op: T): T {
  const legacy = LEGACY_DOCUMENT_SYNC_ENTITIES[op.entity];
  if (!legacy) return op;
  return {
    ...op,
    entity: "document",
    kind: legacy.kind,
    parentId: legacy.parentIsOwner ? op.parentId : undefined,
  };
}
