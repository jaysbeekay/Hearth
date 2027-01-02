/** Resolve legacy Product and InventoryItem values before the Item migration. */
export type LegacyItemFields = {
  description?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  serialNumber?: string | null;
  purchaseDate?: Date | null;
  price?: number | null;
  currency?: string | null;
  notes?: string | null;
};

export type InventoryItemSource = LegacyItemFields & {
  id: string;
  createdAt: Date;
  deletedAt?: Date | null;
};

export type ProductSource = LegacyItemFields & {
  id: string;
  deletedAt?: Date | null;
};

export type ItemMergeResult = {
  fields: LegacyItemFields;
  inventoryItemIds: string[];
  deletedAt: Date | null;
  conflicts: Array<keyof LegacyItemFields>;
};

function present(value: unknown): boolean {
  return value !== null && value !== undefined && value !== "";
}

function equal(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

/**
 * What a staged Item and its Warranty carry over from their Product besides
 * the merged fields: when it was added, when and by whom it was last edited,
 * its scan-review state, and its Snooze. `updatedAt` is set outright, or
 * every mirror and backfill run would stamp the Item with its own time. One place, so the mirror, the backfill
 * and the verifier can't disagree about what is carried (#380).
 */
export function carriedProductState(product: {
  createdAt: Date;
  updatedAt: Date;
  updatedById: string | null;
  extractionPending: boolean;
  extractionConfirmedAt: Date | null;
  snoozedUntil: Date | null;
  snoozedFor: string | null;
  snoozedById: string | null;
}) {
  return {
    item: {
      createdAt: product.createdAt,
      updatedAt: product.updatedAt,
      updatedById: product.updatedById,
      extractionPending: product.extractionPending,
      extractionConfirmedAt: product.extractionConfirmedAt,
    },
    warranty: {
      snoozedUntil: product.snoozedUntil,
      snoozedFor: product.snoozedFor,
      snoozedById: product.snoozedById,
    },
  };
}

/** The same for an Item staged from an InventoryItem that has no Product. */
export function carriedInventoryState(source: { createdAt: Date; updatedAt: Date; updatedById: string | null }) {
  return { createdAt: source.createdAt, updatedAt: source.updatedAt, updatedById: source.updatedById };
}

/**
 * Earlier InventoryItem values win when several point at one Product. Every
 * different nonblank value is flagged so migration review can inspect it.
 * The caller moves documents from all returned source ids, including Trash.
 */
export function mergeItemSources(product: ProductSource, inventoryItems: InventoryItemSource[]): ItemMergeResult {
  const sorted = [...inventoryItems].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  const conflicts: ItemMergeResult["conflicts"] = [];
  // All fields share the Inventory-first rule. Price and currency are
  // checked together by the migration audit before committing a merge.
  const merge = <T>(name: keyof LegacyItemFields, read: (source: LegacyItemFields) => T): T | undefined => {
    const values = [...sorted, product].map(read).filter(present);
    if (values.length > 1 && values.some((value) => !equal(value, values[0]))) conflicts.push(name);
    return values[0];
  };
  const fields: LegacyItemFields = {
    description: merge("description", (source) => source.description),
    manufacturer: merge("manufacturer", (source) => source.manufacturer),
    model: merge("model", (source) => source.model),
    serialNumber: merge("serialNumber", (source) => source.serialNumber),
    purchaseDate: merge("purchaseDate", (source) => source.purchaseDate),
    price: merge("price", (source) => source.price),
    currency: merge("currency", (source) => source.currency),
    notes: merge("notes", (source) => source.notes),
  };

  const deletedAt = [product.deletedAt, ...sorted.map((item) => item.deletedAt)]
    .filter((date): date is Date => date instanceof Date)
    .sort((a, b) => a.getTime() - b.getTime())[0] ?? null;

  return { fields, inventoryItemIds: sorted.map((item) => item.id), deletedAt, conflicts };
}
