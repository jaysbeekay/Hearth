// #1114: a record saved from a scan while offline keeps its review state when
// the queued change syncs, as the online action would have saved it.
import "fake-indexeddb/auto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { POST } from "@/app/api/sync/route";
import { setAppSetting } from "@/lib/appSettings";
import { createContractCommand } from "@/lib/commands/contracts";
import { createItemCommand } from "@/lib/commands/items";
import { createProductCommand } from "@/lib/commands/products";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { serializeFormData } from "@/lib/offlineQueue";
import { contractSchema } from "@/lib/validation/contract";
import { itemSchema } from "@/lib/validation/item";
import { productSchema } from "@/lib/validation/product";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();
const switchOn = () => setAppSetting(ITEMS_CANONICAL_SETTING, "1");

let opNumber = 0;
async function replay(op: Record<string, unknown>) {
  const body = new FormData();
  body.append("operations", JSON.stringify([{ id: `op-${++opNumber}`, ...op }]));
  const response = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body }));
  const { results } = (await response.json()) as { results: { success: boolean; error?: string }[] };
  return results[0];
}

let userId: string;
beforeEach(async () => {
  userId = (await createTestUser()).id;
  session.user = { id: userId, role: "MEMBER" };
});

// The form after a scan, as the queue stores it: a hidden "1", and the "0" of
// the "Save for later review" button when that was pressed.
function queued(values: Record<string, string>, save: "confirm" | "later", scannedField: string) {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.append(name, value);
  form.append("confirmExtraction", "1");
  form.append("extractionReviewFields", JSON.stringify([{ fieldName: scannedField, value: "scanned", source: "heuristic", confidence: 0.7 }]));
  form.append("extractionUsed", "1");
  if (save === "later") form.append("confirmExtraction", "0");
  return serializeFormData(form).values;
}

const CONTRACT = { title: "Power", category: "OTHER", provider: "Acme", renewalType: "MANUAL_RENEWAL", currency: "AUD" };
const PRODUCT = { description: "Dishwasher", currency: "AUD" };
const ITEM = { description: "Dishwasher", currency: "AUD", hasWarranty: "on" };

const reviewRows = (ownerId: string) => db.prisma.extractionReviewField.findMany({ where: { ownerId } });
const confirmations = () => db.prisma.securityEventLog.count({ where: { type: "AUTOFILL_CONFIRMED", userId } });

const KINDS = [
  {
    entity: "contract",
    owner: "CONTRACT",
    values: CONTRACT,
    field: "title",
    items: false,
    add: () => createContractCommand(contractSchema.parse(CONTRACT), userId),
    find: () => db.prisma.contract.findFirstOrThrow(),
  },
  {
    entity: "product",
    owner: "PRODUCT",
    values: PRODUCT,
    field: "description",
    items: false,
    add: () => createProductCommand(productSchema.parse(PRODUCT), userId),
    find: () => db.prisma.product.findFirstOrThrow(),
  },
  {
    entity: "item",
    owner: "ITEM",
    values: ITEM,
    field: "description",
    items: true,
    add: () => createItemCommand(itemSchema.parse({ ...PRODUCT, hasWarranty: true }), userId),
    find: () => db.prisma.item.findFirstOrThrow(),
  },
];

describe.each(KINDS)("a queued $entity filled in by a scan", ({ entity, owner, values, field, items, add, find }) => {
  beforeEach(async () => {
    if (items) await switchOn();
  });

  it.each(["create", "update"])("waits for review after a %s saved for later", async (operation) => {
    const entityId = operation === "update" ? (await add()).id : undefined;
    expect(await replay({ entity, operation, entityId, formValues: queued(values, "later", field) })).toMatchObject({ success: true });
    const record = await find();
    expect(record).toMatchObject({ extractionPending: true, extractionConfirmedAt: null });
    expect(await reviewRows(record.id)).toMatchObject([{ ownerType: owner, fieldName: field, reviewedAt: null }]);
    expect(await confirmations()).toBe(0);
  });

  it.each(["create", "update"])("is confirmed, and logged, by a plain Save of a %s", async (operation) => {
    const entityId = operation === "update" ? (await add()).id : undefined;
    expect(await replay({ entity, operation, entityId, formValues: queued(values, "confirm", field) })).toMatchObject({ success: true });
    const record = await find();
    expect(record).toMatchObject({ extractionPending: false, extractionConfirmedAt: expect.any(Date) });
    expect(await reviewRows(record.id)).toMatchObject([{ fieldName: field, reviewedById: userId }]);
    expect(await confirmations()).toBe(1);
  });

  it("leaves a record already waiting for review as it was when the edit had no scan", async () => {
    await replay({ entity, operation: "create", formValues: queued(values, "later", field) });
    const { id } = await find();
    expect(await replay({ entity, operation: "update", entityId: id, formValues: { ...values, extractionUsed: "0" } })).toMatchObject({ success: true });
    expect(await find()).toMatchObject({ extractionPending: true });
    expect(await reviewRows(id)).toMatchObject([{ reviewedAt: null }]);
  });
});

describe("a Warranty queued before Items were switched on", () => {
  it("leaves a new one's Item waiting for review", async () => {
    await switchOn();
    expect(await replay({ entity: "product", operation: "create", formValues: queued(PRODUCT, "later", "description") })).toMatchObject({ success: true });
    const item = await db.prisma.item.findFirstOrThrow();
    expect(item.extractionPending).toBe(true);
    expect(await reviewRows(item.id)).toMatchObject([{ ownerType: "ITEM", reviewedAt: null }]);
  });

  it("files an edit's review under the Item, not the Warranty's old id", async () => {
    const product = await createProductCommand(productSchema.parse(PRODUCT), userId);
    await switchOn();
    expect(
      await replay({ entity: "product", operation: "update", entityId: product.id, formValues: queued(PRODUCT, "later", "description") }),
    ).toMatchObject({ success: true });
    const item = await db.prisma.item.findFirstOrThrow({ where: { legacyProductId: product.id } });
    expect(item.extractionPending).toBe(true);
    expect(await reviewRows(item.id)).toMatchObject([{ ownerType: "ITEM", reviewedAt: null }]);
  });
});

it("a change refused because the record changed elsewhere touches no review state", async () => {
  const contract = await createContractCommand(contractSchema.parse(CONTRACT), userId);
  const result = await replay({
    entity: "contract",
    operation: "update",
    entityId: contract.id,
    baseUpdatedAt: "2020-01-01T00:00:00.000Z",
    formValues: queued(CONTRACT, "later", "title"),
  });
  expect(result.success).toBe(false);
  expect(await db.prisma.contract.findFirstOrThrow()).toMatchObject({ extractionPending: false });
  expect(await reviewRows(contract.id)).toEqual([]);
});
