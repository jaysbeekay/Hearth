import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Contract, Product } from "@/generated/prisma/client";
import { vehicleCovers } from "@/lib/covers";
import { CATEGORY_LABELS } from "@/lib/contractCategories";
import {
  formatTermCostChange,
  nextTermDates,
  pickTermDocument,
  renewalRefusal,
  termCostChange,
  type TermCost,
} from "@/lib/contractTerms";
import { heuristicExtract as contractFieldsFromText } from "@/lib/documents/contractHeuristics";
import { calendarDayOf, householdDay, type DueContext, type DueRecord } from "@/lib/duePolicy";
import { yearlyCostText } from "@/lib/money";
import {
  buildContractAttentionItems,
  buildExtractionReviewItems,
  buildTenancyAttentionItems,
  buildVehicleAttentionItems,
  buildWarrantyAttentionItems,
  type AttentionItem,
} from "@/lib/needsAttention";
import { reminderPlan, upcomingReminderDays, type PlannedRecord } from "@/lib/notifications/reminderSchedule";
import {
  contractMissingParts,
  inventoryMissingParts,
  itemMissingParts,
  productMissingParts,
  vehicleMissingParts,
  type ContractRuleRow,
  type InventoryRuleRow,
  type ItemRuleRow,
  type ProductRuleRow,
  type VehicleRuleRow,
} from "@/lib/recordFilters";
import { mergeItemSources, type InventoryItemSource, type LegacyItemFields, type ProductSource } from "@/lib/items/mergeSources";
import { activeSnoozeUntil } from "@/lib/snooze";
import { buildCategoryBreakdown, monthlySpend } from "@/lib/spend";
import { warrantyEndFromLength, warrantyMonths } from "@/lib/warrantyLength";

// #676 — the rules the standalone app shares (generated, ADR 0010) or ports by
// hand, each pinned by a case file that also runs against the shell (e2e/standalone/mobile-shell.spec.ts).
// The Due policy's file has its own test, duePolicy.test.ts.

interface RuleCase {
  name: string;
  /** The phone app's function, where a file covers more than one. */
  shell?: string;
  now?: string;
  timezone?: string;
  defaultReminderDays?: string;
  input: unknown;
  expected: unknown;
  /** What src gives instead, where the two differ on purpose. */
  serverExpected?: unknown;
  serverSendsNow?: (number | null)[];
}

const fixtures = path.resolve(__dirname, "../fixtures");


type MissingRecord =
  | ({ kind: "contract" } & ContractRuleRow)
  | ({ kind: "warranty" } & ProductRuleRow)
  | ({ kind: "vehicle" } & VehicleRuleRow)
  | ({ kind: "inventory" } & InventoryRuleRow)
  | ({ kind: "item" } & ItemRuleRow);

function missingParts(record: MissingRecord): string[] {
  switch (record.kind) {
    case "contract":
      return contractMissingParts(record);
    case "warranty":
      return productMissingParts(record);
    case "vehicle":
      return vehicleMissingParts(record);
    case "inventory":
      return inventoryMissingParts(record);
    case "item":
      return itemMissingParts(record);
  }
}

function phoneReminders(record: PlannedRecord, ctx: DueContext) {
  const plan = reminderPlan(record, ctx, []);
  const reminders = upcomingReminderDays(plan, ctx.today, 3650);
  return {
    held: plan.held,
    thresholds: plan.thresholds,
    reminders: reminders.map(({ entry, thresholdDays, day }) => ({ field: entry.field, date: entry.date, threshold: thresholdDays, day })),
  };
}

// The rows the dashboard would build for this one record.
function attentionItems(record: DueRecord & { extractionPending?: boolean }, ctx: DueContext): AttentionItem[] {
  const common = { id: "r", title: "r", provider: "p", description: "r", label: "r", manufacturer: null, deletedAt: null, snoozedUntil: null, snoozedFor: null, _count: { documents: 0 }, contracts: [], contract: null };
  const row = { ...common, ...record } as never;
  switch (record.kind) {
    case "contract":
      return [...buildContractAttentionItems([row], ctx), ...buildExtractionReviewItems([row as Contract], [])];
    case "warranty":
      return [...buildWarrantyAttentionItems([row], ctx), ...buildExtractionReviewItems([], [row as Product])];
    case "vehicle":
      return buildVehicleAttentionItems([row], ctx);
    case "tenancy":
      return buildTenancyAttentionItems([row], ctx);
  }
}

function attentionGroups(record: DueRecord & { extractionPending?: boolean }, ctx: DueContext) {
  const items = attentionItems(record, ctx);
  const housekeeping = items.filter((item) => item.group === "housekeeping").map((item) => item.entry?.state ?? item.badge);
  return {
    due: items.filter((item) => item.group === "due").map((item) => item.entry?.field),
    housekeeping: [
      ...(housekeeping.includes("Needs review") ? ["needs-review"] : []),
      ...housekeeping.filter((reason) => reason !== "Needs review"),
    ],
  };
}

// #380 — the case file writes a purchase date as a day and the other dates
// as instants, which is how the shell stores them; src takes and gives Dates.
type Dated<T> = { [K in keyof T]: T[K] extends Date | null | undefined ? string | null : T[K] };

function itemMerge({ product, inventoryItems }: { product: Dated<ProductSource>; inventoryItems: Dated<InventoryItemSource>[] }) {
  const date = (value: string | null | undefined) => (value ? new Date(value) : value === null ? null : undefined);
  const fields = <T extends Dated<LegacyItemFields>>(source: T) => ({ ...source, purchaseDate: date(source.purchaseDate) });
  const merged = mergeItemSources(
    { ...fields(product), deletedAt: date(product.deletedAt) },
    inventoryItems.map((item) => ({ ...fields(item), createdAt: new Date(item.createdAt ?? 0), deletedAt: date(item.deletedAt) })),
  );
  const { purchaseDate, ...rest } = merged.fields;
  return {
    ...merged,
    fields: { ...rest, ...(purchaseDate ? { purchaseDate: calendarDayOf(purchaseDate) } : {}) },
    deletedAt: merged.deletedAt?.toISOString() ?? null,
  };
}

// Contracts, Terms and their Documents as the phone app stores them.
interface StoredTerm {
  category: string;
  start_date?: string | null;
  end_date?: string | null;
  renewal_type: string;
  status: string;
  cost: number | null;
  currency: string;
  billing_frequency: string | null;
}

interface StoredCover {
  id: string;
  category: string;
  status: string;
  renewal_type: string;
  extraction_pending: 0 | 1;
  end_date: string | null;
  created_at: string;
  deleted_at: string | null;
}

function covers(rows: StoredCover[]) {
  const contracts = rows.map((row) => ({
    id: row.id,
    title: row.id,
    provider: "",
    category: row.category,
    status: row.status,
    renewalType: row.renewal_type,
    extractionPending: row.extraction_pending === 1,
    endDate: calendarDayOf(row.end_date) && row.end_date ? new Date(row.end_date) : null,
    createdAt: new Date(row.created_at),
    deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
  }));
  return vehicleCovers(contracts).map(({ field, contract, fixedTerm }) => ({ field, contractId: contract.id, fixedTerm }));
}

const termCost = (row: StoredTerm): TermCost => ({ cost: row.cost, currency: row.currency, billingFrequency: row.billing_frequency });

const TERM_RULES = new Map<string | undefined, (input: never, ctx: DueContext) => unknown>([
  ["nextTermDates", (row: StoredTerm, { today }) =>
    nextTermDates({ startDate: row.start_date, endDate: row.end_date }, { rollForwardTo: row.renewal_type === "AUTO_RENEW" ? today : undefined })],
  ["renewalRefusal", (row: StoredTerm) => {
    const endDay = calendarDayOf(row.end_date);
    return renewalRefusal({ status: row.status, renewalType: row.renewal_type, endDate: endDay ? new Date(endDay) : null });
  }],
  ["termCostChangeText", ({ current, previous }: { current: StoredTerm; previous?: StoredTerm }) => {
    const change = termCostChange(termCost(current), previous && termCost(previous));
    return change === null ? null : formatTermCostChange(change);
  }],
  ["pickTermDocument", (docs: { id: string; kind: string | null; uploaded_at: string }[]) =>
    pickTermDocument(docs.map((doc) => ({ id: doc.id, category: doc.kind, uploadedAt: new Date(doc.uploaded_at) })))],
]);

const SPENDING_RULES = new Map<string | undefined, (input: never) => unknown>([
  ["contractSpending", (rows: StoredTerm[]) => {
    const contracts = rows.map((row) => ({ category: row.category, ...termCost(row) }));
    const noRates = new Map<string, number>();
    return {
      monthly: monthlySpend(contracts, "AUD", noRates).total,
      categories: buildCategoryBreakdown(contracts, "AUD", noRates).map((bucket) => ({
        label: CATEGORY_LABELS[bucket.category] ?? bucket.category,
        monthly: bucket.monthlyTotal,
      })),
    };
  }],
  ["yearlyCostText", (row: StoredTerm) => yearlyCostText(termCost(row))],
]);

// Each case file's rule in src, called as the shell's is: (input, ctx), and with the case's `shell`.
const RULES: Record<string, (input: never, ctx: DueContext, shell?: string) => unknown> = {
  "contract-scan-cases.json": contractFieldsFromText,
  "covers-cases.json": covers,
  "missing-details-cases.json": missingParts,
  "reminder-plan-cases.json": phoneReminders,
  "snooze-end-cases.json": (record: Parameters<typeof activeSnoozeUntil>[0], ctx) => calendarDayOf(activeSnoozeUntil(record, ctx.today)),
  "attention-group-cases.json": attentionGroups,
  "item-merge-cases.json": itemMerge,
  "spending-cases.json": (input, _ctx, shell) => SPENDING_RULES.get(shell)?.(input),
  "term-cases.json": (input, ctx, shell) => TERM_RULES.get(shell)?.(input, ctx),
  "warranty-length-cases.json": ({ purchaseDate, months }: { purchaseDate: string; months: string }) => {
    const count = warrantyMonths(months);
    return count === null ? null : warrantyEndFromLength(purchaseDate, count);
  },
};

it("runs every case file", () => {
  // These have their own tests: duePolicy.test.ts (the Due policy and Cost review), invoice-scan-cases.test.ts (#788),
  // text-heuristics-cost.test.ts (#910), scanned-currency.test.ts (#920), billing-frequency-scan.test.ts (#937)
  // and server-address-cases.test.ts (#799).
  const ownTest = [
    "due-policy-cases.json",
    "cost-review-cases.json",
    "invoice-scan-cases.json",
    "amount-scan-cases.json",
    "currency-scan-cases.json",
    "billing-frequency-scan-cases.json",
    "server-address-cases.json",
  ];
  const files = readdirSync(fixtures).filter((name) => name.endsWith("-cases.json") && !ownTest.includes(name));
  expect(files.sort()).toEqual(Object.keys(RULES).sort());
});

describe.each(Object.entries(RULES))("%s", (file, rule) => {
  const { defaults, cases } = JSON.parse(readFileSync(path.join(fixtures, file), "utf8")) as {
    defaults: { now: string; timezone: string; defaultReminderDays: string };
    cases: RuleCase[];
  };

  it.each(cases.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const { now, timezone, defaultReminderDays } = { ...defaults, ...c };
    const ctx = { today: householdDay(new Date(now), timezone), defaultReminderDays };
    expect(rule(c.input as never, ctx, c.shell)).toEqual(c.serverExpected ?? c.expected);
    if (c.serverSendsNow) {
      const plan = reminderPlan(c.input as PlannedRecord, ctx, []);
      expect(plan.entries.map(({ schedule }) => schedule.EMAIL.sendNow)).toEqual(c.serverSendsNow);
    }
  });
});
