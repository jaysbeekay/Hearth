// Shared read-only queries and serializers for the household's records,
// used by both the in-app AI Assistant (src/lib/chat/tools.ts) and the
// external MCP server (src/lib/mcp/server.ts), so the two tool layers are
// thin wrappers that can't drift apart (#394). Net worth doesn't need an
// entry here: it already has one shared implementation in src/lib/wealth.ts.
//
// Nothing here writes, and nothing returns account credentials or document
// file contents: MCP is read-only, and both surfaces hand this output to a
// language model.
//
// Whether anything is Due comes from the Due policy (duePolicy.ts, ADR
// 0002), counted in the household's day, through the Due record loader
// (loadDueRecords.ts, #674) wherever a query is about what's Due.
import { prisma } from "@/lib/prisma";
import { CATEGORY_LABELS, formatPropertyAddress, monthlyEquivalent } from "@/lib/utils";
import { getDueContext, getHouseholdCurrency } from "@/lib/appSettings";
import { roundMoney } from "@/lib/currencies";
import { currencyCodeSchema, isCurrencyCode } from "@/lib/currencyCodes";
import { calendarDayOf, isDue, type DueContext, type DueEntry } from "@/lib/duePolicy";
import { withVehicleCovers } from "@/lib/covers";
import { contractDue, currentTenancy, headlineEntry, warrantyDue } from "@/lib/dueRecords";
import { loadDueRecords, type DueRecordKind, type LoadedDueRecord } from "@/lib/loadDueRecords";
import { buildCategoryBreakdown, monthlySpend } from "@/lib/spend";
import { itemsAreCanonical } from "@/lib/items/canonical";
import { itemWarrantyRows } from "@/lib/items/warrantyRows";
import { getFxRateMap, refreshFxRates } from "@/lib/fx";
import type { CONTRACT_CATEGORIES, CONTRACT_STATUSES } from "@/lib/validation/contract";

export function iso(date: Date | null | undefined): string | null {
  return date ? date.toISOString() : null;
}

// A text search over the fields a Product and an Item share.
function describedLike(query?: string) {
  if (!query) return {};
  return {
    OR: [
      { description: { contains: query } },
      { manufacturer: { contains: query } },
      { model: { contains: query } },
      { vendor: { contains: query } },
    ],
  };
}

// The household's Warranties. Once Items are switched on (#380) these are
// the Items that have a Warranty, in the same shape: the id is then the
// Item's, the one `whats_due` gives for a Warranty. An Archived Item is no
// longer the household's, so it is left out.
export async function queryProducts(query?: string) {
  const ctx = await getDueContext();
  const products = (await itemsAreCanonical())
    ? await itemWarrantyRows({ archivedAt: null, ...describedLike(query) })
    : await prisma.product.findMany({
        where: { deletedAt: null, ...describedLike(query) },
        orderBy: { warrantyEndDate: "asc" },
      });
  return products.map((p) => ({
    id: p.id,
    description: p.description,
    manufacturer: p.manufacturer,
    model: p.model,
    vendor: p.vendor,
    purchaseDate: iso(p.purchaseDate),
    warrantyEndDate: iso(p.warrantyEndDate),
    price: p.price,
    currency: p.currency,
    notes: p.notes,
    ...dueJson(warrantyDue({ warrantyEndDate: p.warrantyEndDate, reminderDaysBefore: p.reminderDaysBefore }, ctx)),
  }));
}

export async function queryTrips(upcomingOnly?: boolean) {
  const trips = await prisma.trip.findMany({
    where: {
      deletedAt: null,
      ...(upcomingOnly ? { OR: [{ endDate: null }, { endDate: { gte: new Date() } }] } : {}),
    },
    select: {
      id: true,
      title: true,
      destination: true,
      startDate: true,
      endDate: true,
      notes: true,
      _count: { select: { segments: { where: { deletedAt: null } } } },
    },
    orderBy: { startDate: "asc" },
  });
  return trips.map((t) => ({
    id: t.id,
    title: t.title,
    destination: t.destination,
    startDate: iso(t.startDate),
    endDate: iso(t.endDate),
    notes: t.notes,
    segmentCount: t._count.segments,
  }));
}

export async function queryVehicles(attentionOnly?: boolean) {
  const { records } = await loadDueRecords({ kinds: ["vehicle"] });
  // #456 - a Covering Contract supplies the rego or insurance date, so these
  // tools report the same date the Vehicle page does, and which Contract.
  const vehicles = records.flatMap((loaded) => {
    if (loaded.kind !== "vehicle") return [];
    const { covers, regoExpiry, insuranceExpiry, nextServiceDue, ...v } = withVehicleCovers(loaded.row);
    const coveredBy = (field: "regoExpiry" | "insuranceExpiry") => {
      const cover = covers.find((c) => c.field === field);
      return cover ? { contractId: cover.contract.id, title: cover.contract.title } : null;
    };
    return {
      needsAttention: loaded.entries.some(isDue),
      id: v.id,
      label: v.label,
      make: v.make,
      model: v.model,
      year: v.year,
      licensePlate: v.licensePlate,
      notes: v.notes,
      regoExpiry: iso(regoExpiry),
      insuranceExpiry: iso(insuranceExpiry),
      nextServiceDue: iso(nextServiceDue),
      regoCoveredBy: coveredBy("regoExpiry"),
      insuranceCoveredBy: coveredBy("insuranceExpiry"),
      ...dueJson(loaded.entries),
    };
  });
  if (!attentionOnly) return vehicles;
  // The same Due policy whatsDue and Needs attention use: a date that has passed
  // or is inside the Vehicle's window, and never a Covered date (the Contract's to report).
  return vehicles.filter((v) => v.needsAttention);
}

export async function queryProperties() {
  const properties = await prisma.property.findMany({
    where: { deletedAt: null, archivedAt: null },
    select: {
      id: true,
      label: true,
      street: true,
      suburb: true,
      state: true,
      postcode: true,
      country: true,
      isRented: true,
      archivedAt: true,
      occupancyStatus: true,
      notes: true,
      rentalAgreements: {
        where: { deletedAt: null },
        select: { tenantName: true, weeklyRent: true, leaseStart: true, leaseEnd: true, createdAt: true, deletedAt: true },
      },
      valuations: {
        where: { deletedAt: null },
        select: { value: true, currency: true, valuedAt: true },
        orderBy: { valuedAt: "desc" },
        take: 1,
      },
    },
  });
  // The latest lease, not the latest entered, and none unless it's rented (#880).
  const withTenancy = properties.map((p) => ({ p, tenancy: currentTenancy(p) }));
  return withTenancy.map(({ p, tenancy }) => ({
    id: p.id,
    label: p.label,
    address: formatPropertyAddress(p) || null,
    isRented: p.isRented,
    occupancyStatus: p.occupancyStatus,
    notes: p.notes,
    currentTenant: tenancy
      ? { tenantName: tenancy.tenantName, weeklyRent: tenancy.weeklyRent, leaseEnd: iso(tenancy.leaseEnd) }
      : null,
    latestValuation: p.valuations[0]
      ? {
          value: p.valuations[0].value,
          currency: p.valuations[0].currency,
          valuedAt: iso(p.valuations[0].valuedAt),
        }
      : null,
  }));
}

// The household's things. Once Items are switched on (#380) these are its
// Items, with or without a Warranty, under the field names an Inventory item
// had; an Archived Item is left out.
export async function queryInventoryItems(query?: string) {
  if (await itemsAreCanonical()) {
    const owned = await prisma.item.findMany({
      where: { deletedAt: null, archivedAt: null, ...describedLike(query) },
      orderBy: { description: "asc" },
    });
    return owned.map((item) => ({
      id: item.id,
      label: item.description,
      // An Inventory item always had a category.
      category: item.category ?? "OTHER",
      brand: item.manufacturer,
      model: item.model,
      purchaseDate: iso(item.purchaseDate),
      purchasePrice: item.price,
      currency: item.currency,
      location: item.location,
      notes: item.notes,
    }));
  }
  const items = await prisma.inventoryItem.findMany({
    where: {
      deletedAt: null,
      ...(query
        ? {
            OR: [
              { label: { contains: query } },
              { brand: { contains: query } },
              { model: { contains: query } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      label: true,
      category: true,
      brand: true,
      model: true,
      purchaseDate: true,
      purchasePrice: true,
      currency: true,
      location: true,
      notes: true,
    },
  });
  return items.map((i) => ({ ...i, purchaseDate: iso(i.purchaseDate) }));
}

// ─── Contracts ────────────────────────────────────────────────────────────────
// One field allowlist and one serializer for MCP and the Assistant (#394).
// Household-wide, with no createdById filter: everyone in the household sees
// the same Contracts (CLAUDE.md). Credentials and document bytes never
// appear; getContract lists document metadata only.

const CONTRACT_SELECT = {
  id: true,
  title: true,
  category: true,
  provider: true,
  contractNumber: true,
  startDate: true,
  endDate: true,
  renewalType: true,
  noticePeriodDays: true,
  cost: true,
  currency: true,
  billingFrequency: true,
  status: true,
  contactName: true,
  contactPhone: true,
  contactEmail: true,
  notes: true,
  isTaxDeductible: true,
  reminderDaysBefore: true,
  lastCostReviewAt: true,
  createdAt: true,
  updatedAt: true,
} as const;

/** How many days ahead the Due tools look when not told. */
export const DEFAULT_DUE_HORIZON_DAYS = 30;

export interface DueEntryJson {
  field: DueEntry["field"];
  date: string;
  daysLeft: number;
  state: DueEntry["state"];
  label: string;
}

function dueEntryJson(entry: DueEntry): DueEntryJson {
  return { field: entry.field, date: entry.date, daysLeft: entry.daysLeft, state: entry.state, label: entry.label };
}

/**
 * A record's Due entries as the tools return them, most pressing first, and
 * `state`: the first one's state, or null when it has none.
 */
function dueJson(entries: DueEntry[]) {
  return { state: headlineEntry(entries)?.state ?? null, due: entries.map(dueEntryJson) };
}

interface ContractRow {
  startDate: Date | null;
  endDate: Date | null;
  createdAt: Date;
  updatedAt: Date;
  cost: number | null;
  lastCostReviewAt: Date | null;
  currency: string;
  billingFrequency: string | null;
  noticePeriodDays: number | null;
  renewalType: string;
  status: string;
  reminderDaysBefore: string | null;
}

/**
 * A Contract as both tools return it: its fields, its Due entries from the
 * Due policy (`due`, soonest first), and `state`, the most pressing entry's
 * state (null when it has none: Cancelled, or no end date).
 */
export function serializeContract<T extends ContractRow>(contract: T, ctx: DueContext) {
  return {
    ...contract,
    // Calendar dates as their day (YYYY-MM-DD), like the Due entries;
    // createdAt and updatedAt are moments, so they stay full timestamps.
    startDate: calendarDayOf(contract.startDate),
    endDate: calendarDayOf(contract.endDate),
    lastCostReviewAt: calendarDayOf(contract.lastCostReviewAt),
    createdAt: contract.createdAt.toISOString(),
    updatedAt: contract.updatedAt.toISOString(),
    ...dueJson(contractDue(contract, ctx)),
    // In the Contract's own currency; spendSummary converts.
    estimatedMonthlySpend: roundMoney(monthlyEquivalent(contract.cost, contract.billingFrequency), contract.currency),
  };
}

export interface ContractFilters {
  status?: (typeof CONTRACT_STATUSES)[number];
  category?: (typeof CONTRACT_CATEGORIES)[number];
}

export async function queryContracts(filters: ContractFilters = {}) {
  const { status, category } = filters;
  const [ctx, contracts] = await Promise.all([
    getDueContext(),
    prisma.contract.findMany({
      where: { deletedAt: null, ...(status && { status }), ...(category && { category }) },
      select: CONTRACT_SELECT,
      orderBy: { endDate: "asc" },
    }),
  ]);
  return contracts.map((c) => serializeContract(c, ctx));
}

/** One Contract with its documents' metadata (never file contents), or null when there's none with that id. */
export async function getContract(id: string) {
  const [ctx, contract] = await Promise.all([
    getDueContext(),
    prisma.contract.findFirst({
      where: { id, deletedAt: null },
      select: {
        ...CONTRACT_SELECT,
        documents: {
          where: { deletedAt: null },
          select: { id: true, filename: true, mimeType: true, size: true, uploadedAt: true },
          orderBy: { uploadedAt: "asc" },
        },
        // #353 — earlier Terms, newest first; the current Term is the
        // Contract's own dates and cost.
        terms: {
          select: {
            startDate: true,
            endDate: true,
            cost: true,
            currency: true,
            billingFrequency: true,
            document: { select: { id: true, deletedAt: true } },
          },
          orderBy: { createdAt: "desc" },
        },
      },
    }),
  ]);
  if (!contract) return null;
  const { documents, terms, ...fields } = contract;
  return {
    ...serializeContract(fields, ctx),
    documents: documents.map((doc) => ({ ...doc, uploadedAt: doc.uploadedAt.toISOString() })),
    previousTerms: terms.map(({ document, ...term }) => ({
      ...term,
      startDate: calendarDayOf(term.startDate),
      endDate: calendarDayOf(term.endDate),
      // A Document in Trash isn't listed under documents either.
      documentId: document && !document.deletedAt ? document.id : null,
    })),
  };
}

export async function searchContracts(query: string) {
  const [ctx, contracts] = await Promise.all([
    getDueContext(),
    prisma.contract.findMany({
      where: {
        deletedAt: null,
        OR: [
          { title: { contains: query } },
          { provider: { contains: query } },
          { contractNumber: { contains: query } },
          { notes: { contains: query } },
        ],
      },
      select: CONTRACT_SELECT,
      orderBy: { endDate: "asc" },
    }),
  ]);
  return contracts.map((c) => serializeContract(c, ctx));
}

/**
 * The saved title and dates of a Contract the Assistant proposes to change,
 * for its confirmation card and date-order check; null when there's none
 * with that id. Read-only.
 */
export async function contractProposalBasis(id: string) {
  return prisma.contract.findFirst({
    // The whole row: the proposal checks only links it newly sets (#447),
    // and the card shows each changing field's current value (#530).
    where: { id, deletedAt: null },
  });
}

/**
 * Whether an entry is Due (due soon or overdue) and dated within the next
 * `horizon` days. Overdue entries count: an Expired Contract stays Due
 * until renewed or Cancelled. This is whats_due's rule.
 */
function dueWithin(entry: DueEntry, horizon: number): boolean {
  return entry.daysLeft <= horizon && isDue(entry);
}

/**
 * Whether a Contract's entry is dated within the next `horizon` days and
 * still something to act on or know about: Due, or `later` (outside its
 * due-soon window, or an auto-renewing Contract's renewal date). Ended
 * entries are never Due, and one waiting on its new end date is
 * Housekeeping, so those are left out. This is upcoming_renewals' rule.
 */
function datedWithin(entry: DueEntry, horizon: number): boolean {
  return entry.daysLeft <= horizon && (isDue(entry) || entry.state === "later");
}

/**
 * Contracts with an entry dated within `withinDays` days, soonest first:
 * the notice deadline while it's ahead, then the end date (Due policy).
 */
export async function upcomingRenewals(withinDays: number = DEFAULT_DUE_HORIZON_DAYS) {
  const { context, records } = await loadDueRecords({ kinds: ["contract"] });
  const daysLeft = new Map<string, number>();
  for (const { id, entries } of records) {
    // A Cost review (#243) isn't a renewal date: whats_due lists it.
    const entry = entries.find((e) => e.field !== "costReview" && datedWithin(e, withinDays));
    if (entry) daysLeft.set(id, entry.daysLeft);
  }
  // Read again through the allowlist: the loaded rows are whole Contracts.
  const contracts = await prisma.contract.findMany({ where: { id: { in: [...daysLeft.keys()] } }, select: CONTRACT_SELECT });
  const order = (id: string) => daysLeft.get(id) ?? 0;
  return contracts
    .sort((a, b) => order(a.id) - order(b.id) || a.title.localeCompare(b.title))
    .map((c) => serializeContract(c, context));
}

const CATEGORY_LABEL_MAP = new Map(Object.entries(CATEGORY_LABELS));

/**
 * The currency spendSummary converts to when none is asked for: the asking
 * member's preferred currency, or for MCP (which has no member) the
 * household currency (#453).
 */
export async function defaultSpendCurrency(userId?: string): Promise<string> {
  const user = userId
    ? await prisma.user.findUnique({ where: { id: userId }, select: { preferredCurrency: true } })
    : null;
  return user?.preferredCurrency || (await getHouseholdCurrency());
}

// Re-exported so the chat tools and MCP server keep one import site.
export { isCurrencyCode, currencyCodeSchema };

/**
 * Monthly spend across active Contracts, converted to `currency` exactly as
 * the dashboard and the Spending page do (monthlySpend and
 * buildCategoryBreakdown), so all of them give the same figure. One-off
 * charges have no monthly equivalent and count as nothing. Currencies with
 * no exchange rate right now are left out of the totals and listed.
 */
export async function spendSummary(currency: string) {
  const target = currency.toUpperCase();
  const active = await prisma.contract.findMany({
    where: { status: "ACTIVE", deletedAt: null },
    select: { category: true, cost: true, currency: true, billingFrequency: true },
  });
  const pairs = [...new Set(active.map((c) => c.currency))].map((from) => ({ from, to: target }));
  await refreshFxRates(pairs);
  const rateMap = await getFxRateMap(pairs);
  const { total, unconvertedCurrencies } = monthlySpend(active, target, rateMap);
  const breakdown = buildCategoryBreakdown(active, target, rateMap);
  return {
    currency: target,
    estimatedMonthlySpendTotal: roundMoney(total, target),
    byCategory: Object.fromEntries(
      breakdown.map((b) => [CATEGORY_LABEL_MAP.get(b.category) ?? b.category, roundMoney(b.monthlyTotal, target)]),
    ),
    unconvertedCurrencies,
  };
}

// ─── What's due ───────────────────────────────────────────────────────────────

export interface DueItem extends DueEntryJson {
  kind: DueRecordKind;
  /** The record's id: the Contract, the Warranty's Product (its Item once Items are switched on), the Vehicle, or the Tenancy's Property. */
  id: string;
  title: string;
}

/** What a Due item is called, and the record its id names. */
function dueItemOwner(loaded: LoadedDueRecord): Pick<DueItem, "kind" | "id" | "title"> {
  switch (loaded.kind) {
    case "contract":
      return { kind: loaded.kind, id: loaded.id, title: loaded.row.title };
    case "warranty":
      return { kind: loaded.kind, id: loaded.id, title: loaded.row.description };
    case "vehicle":
      return { kind: loaded.kind, id: loaded.id, title: loaded.row.label };
    case "tenancy":
      return { kind: loaded.kind, id: loaded.row.propertyId, title: loaded.row.propertyLabel };
  }
}

/**
 * Every Due entry within `withinDays` days across the household, soonest
 * first: Contracts and Warranties always, Vehicle dates while Vehicles is
 * enabled and Tenancy lease ends while Home is, each with the state the Due
 * policy gives it (the same as Needs attention).
 */
export async function whatsDue(withinDays: number = DEFAULT_DUE_HORIZON_DAYS) {
  const { records } = await loadDueRecords();
  const items: DueItem[] = records.flatMap((loaded) =>
    loaded.entries
      .filter((entry) => dueWithin(entry, withinDays))
      .map((entry) => ({ ...dueItemOwner(loaded), ...dueEntryJson(entry) })),
  );
  return items.sort(
    (a, b) => a.daysLeft - b.daysLeft || a.title.localeCompare(b.title) || a.field.localeCompare(b.field),
  );
}

// ─── Tool descriptions ────────────────────────────────────────────────────────
// Shared by MCP and the Assistant, in the glossary's terms (GLOSSARY.md).

const CONTRACT_SHAPE =
  "Each Contract has its fields (contacts and isTaxDeductible included; never credentials; " +
  "startDate and endDate as calendar days, YYYY-MM-DD), " +
  "`due`: its Due entries from the household's Due policy (field, date, daysLeft, state, label), " +
  "and `state`, its most pressing entry's state. States: later, due-soon, overdue (an Expired " +
  "manual-renewal Contract, still Due until renewed or Cancelled), ended (a fixed-term Contract " +
  "past its end date; never Due), needs-new-end-date (an auto-renewing Contract past its end date, " +
  "which carried on into its next Term). A Due entry whose field is costReview is a Cost review: " +
  "the day to check that an auto-renewing Contract with a cost is still needed, counted from " +
  "`lastCostReviewAt` once it has been reviewed. A Cancelled Contract has no Due entries.";

const DUE_SHAPE =
  "`due`: its Due entries (field, date, daysLeft, state, label), and `state`, its most pressing entry's state";

export const TOOL_DESCRIPTIONS = {
  listContracts:
    "List the household's Contracts (insurance, phone plans, leases, loans, subscriptions, utilities " +
    `and so on), optionally filtered by status and/or category. ${CONTRACT_SHAPE}`,
  getContract:
    "Get one Contract by id, with the same shape as list_contracts plus its documents' metadata " +
    "(filename, type, size; never file contents) and previousTerms: its earlier Terms, newest first, " +
    "each with startDate, endDate, cost, currency, billingFrequency and documentId. The Contract's own " +
    "dates and cost are its current Term.",
  searchContracts: `Case-insensitive search of Contracts across title, provider, contract number and notes. ${CONTRACT_SHAPE}`,
  upcomingRenewals:
    "Contracts with a renewal-related date within N days (default 30), soonest first: the notice deadline " +
    "(the last day to tell the provider you won't renew) while that is ahead, then the end date. Check " +
    "each entry's state: due-soon and overdue entries are Due (an Expired Contract is overdue); an entry " +
    "in state later is not Due, either because it is outside its due-soon window or because it is an " +
    "auto-renewing Contract's renewal date, which needs no action. Ended and Cancelled Contracts, and " +
    "auto-renewing ones waiting on their new end date, are left out. Same Contract shape as list_contracts.",
  spendSummary:
    "Estimated monthly spend across active Contracts, total and per category, converted to one " +
    "currency the same way as the dashboard and the Spending page (default: the asking member's preferred currency, or the household currency when no member is asking). " +
    "One-off charges and categories with no monthly spend are left out. May fetch current exchange " +
    "rates. Currencies with no exchange rate right now are left out of the totals and listed in " +
    "unconvertedCurrencies.",
  whatsDue:
    "Everything Due within N days (default 30), soonest first: Contracts' notice deadlines and end dates, " +
    "Warranties' end dates and, when those modules are enabled, Vehicles' registration, insurance and service " +
    "dates and Tenancies' lease ends, the same entries Needs attention lists as Due. Each entry has kind, " +
    "id, title, field, date, daysLeft, state and label; state is due-soon (inside its due-soon window) or " +
    "overdue (an Expired Contract, a passed Vehicle date). Dates not yet in their due-soon window, an " +
    "auto-renewing Contract's renewal date, Ended Contracts, Lapsed Warranties and Cancelled Contracts " +
    "are never Due, so they are not listed, and neither are Archived Vehicles and Properties.",
  listProducts:
    "List tracked products/purchases and their warranty status, optionally filtered by a search term over " +
    `description/manufacturer/model/vendor. Each has ${DUE_SHAPE}: later, due-soon or lapsed (the Warranty has ended; ` +
    "never Due), or null with no warranty end date.",
  listVehicles:
    "List vehicles with their registration, insurance and next service dates, optionally only ones needing " +
    `attention (a date that is due soon or has passed). Each has ${DUE_SHAPE}: later, due-soon or overdue, or null ` +
    "with none. When regoCoveredBy or insuranceCoveredBy is set, regoExpiry or insuranceExpiry is that linked " +
    "Contract's end date and has no entry here: use get_contract with its contractId for the days left and state. " +
    "Newest vehicle first. Archived vehicles (no longer owned) are left out.",
} as const;
