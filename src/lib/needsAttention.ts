import type { Contract, Product, Vehicle } from "@/generated/prisma/client";
import { dueEntries, isDue, type DueContext, type DueEntry } from "@/lib/duePolicy";
import {
  contractDue,
  tenancyDue,
  vehicleDueRecord,
  warrantyDue,
  warrantyHref,
  type ContractDueRow,
  type TenancyDueRow,
  type VehicleDueRow,
} from "@/lib/dueRecords";
import type { DueTenancy, LoadedDueRecord } from "@/lib/loadDueRecords";
import { contractRules, listHref, productRules } from "@/lib/recordFilters";
import { activeSnoozeUntil } from "@/lib/snooze";
import { formatCurrency, monthlyEquivalent } from "@/lib/utils";

export type AttentionKind = "contract" | "warranty" | "vehicle" | "property" | "system";

/**
 * #357 — "due" is anything with a date coming up or passed; "housekeeping"
 * is about the record itself (missing details, unconfirmed extraction,
 * reminder failures, setup gaps). See GLOSSARY.md.
 */
export type AttentionGroup = "due" | "housekeeping";

export interface AttentionAction {
  label: string;
  href: string;
}

export interface AttentionItem {
  id: string;
  kind: AttentionKind;
  group: AttentionGroup;
  title: string;
  subtitle?: string;
  /**
   * The Due entry behind the row, from the Due policy: every Due row has
   * one, as does a Housekeeping row about a date that needs replacing.
   * Absent for other Housekeeping rows.
   */
  entry?: DueEntry;
  href: string;
  /** Absent when there's nothing to do but know about it (an expiring warranty). */
  action?: AttentionAction;
  /** #793 — offered to read-only members too: its action isn't a write. */
  forEveryone?: boolean;
  /** #357 — shown as a small badge, never as the row's main action. */
  noDocument?: boolean;
  /**
   * The Contract this row can also mark cancelled directly from the queue,
   * set only on overdue Contract rows. Kept as an id rather than a bound
   * action here: this module stays data-only, and the rendering component
   * binds `setContractStatus` itself, the same server action the contract
   * detail page's own "Mark as cancelled" button uses. Not `id`, which is
   * the row's (#651).
   */
  cancelContractId?: string;
  /**
   * #243 — set on a Cost review row: the Contract a "Still needed" button
   * answers it for. The row offers that and Mark cancelled, the two ways a
   * Cost review ends (ADR 0005).
   */
  stillNeededContractId?: string;
  /** Short status pill shown instead of/alongside the expiry badge — e.g. "Not configured", "Needs review", "Reminder failed" (#200/#201). */
  badge?: string;
  /**
   * #354 — the record this row can Snooze ("remind me later"), set only on
   * Due rows of a Contract, Warranty or Vehicle. A Snoozed record has no rows.
   */
  snooze?: { kind: "contract" | "warranty" | "vehicle"; recordId: string };
}


// #384 — every Due row, and the Housekeeping rows for a date that has
// passed and needs a new one, come from the Due policy (ADR 0002): a row per
// Due entry, carrying the entry so its badge shows the policy's state and
// label. Ended Contracts and Lapsed Warranties have nothing to do, so they
// leave the queue.

type SnoozeColumns = "snoozedUntil" | "snoozedFor";

type AttentionContract = Pick<Contract, "id" | "title" | "provider" | "billingFrequency" | "currency" | SnoozeColumns> &
  ContractDueRow & { _count: { documents: number } };

/**
 * #243 — what a Contract costs a year, worked out from its billing frequency:
 * "$240.00 a year". With no billing frequency, or a one-off, the cost as
 * entered. Empty with no cost.
 */
export function yearlyCostText(
  contract: Pick<Contract, "cost" | "billingFrequency" | "currency">,
  region?: string,
): string {
  if (contract.cost == null) return "";
  const monthly = monthlyEquivalent(contract.cost, contract.billingFrequency);
  return monthly > 0
    ? `${formatCurrency(monthly * 12, contract.currency, undefined, region)} a year`
    : formatCurrency(contract.cost, contract.currency, undefined, region);
}

/** `region`: the viewer's, for the yearly cost on a Cost review row. */
export function buildContractAttentionItems(contracts: AttentionContract[], ctx: DueContext, region?: string): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const contract of contracts) {
    // #354 — a Snoozed Contract leaves the queue until its Snooze ends.
    if (activeSnoozeUntil({ kind: "contract", ...contract }, ctx.today)) continue;
    // #353 — renewing adds the next Term and keeps this one as history; the
    // edit form would overwrite it.
    const renewHref = `/contracts/${contract.id}/renew`;
    for (const entry of contractDue(contract, ctx)) {
      if (entry.state === "needs-new-end-date") {
        // An auto-renewing Contract past its end date carried on into its
        // next Term: tidying, not a deadline. Adding that Term is a renewal.
        items.push({
          id: `new-end-date-${contract.id}`,
          kind: "contract",
          group: "housekeeping",
          title: contract.title,
          subtitle: "Renewed automatically, so its end date has passed.",
          entry,
          href: `/contracts/${contract.id}`,
          action: { label: "Set the new end date", href: renewHref },
        });
        continue;
      }
      if (!isDue(entry)) continue;
      if (entry.field === "costReview") {
        // #243 — "is this still needed?": what it costs a year, and the two
        // answers. Nothing to renew, so no link button.
        items.push({
          id: `${contract.id}-${entry.field}`,
          kind: "contract",
          group: "due",
          title: contract.title,
          subtitle: [contract.provider, yearlyCostText(contract, region)].filter(Boolean).join(" · "),
          entry,
          href: `/contracts/${contract.id}`,
          noDocument: contract._count.documents === 0,
          cancelContractId: contract.id,
          stillNeededContractId: contract.id,
          snooze: { kind: "contract", recordId: contract.id },
        });
        continue;
      }
      items.push({
        // #651: one row per Due entry, so the entry is part of its key.
        id: `${contract.id}-${entry.field}`,
        kind: "contract",
        group: "due",
        title: contract.title,
        subtitle: contract.provider,
        entry,
        href: `/contracts/${contract.id}`,
        // An end date opens the Renew form (#353), and an Expired Contract
        // also offers Cancel beside it (cancelContractId). A notice deadline
        // is a choice between letting it renew and cancelling, so it opens
        // the detail page, whose banner has both. A fixed-term Contract is
        // meant to end, so there's nothing to renew: like an expiring
        // Warranty, its row is to know about.
        action:
          contract.renewalType === "FIXED_TERM"
            ? undefined
            : entry.field === "endDate"
              ? { label: "Renew", href: renewHref }
              : { label: "Renew or cancel", href: `/contracts/${contract.id}` },
        noDocument: contract._count.documents === 0,
        cancelContractId: entry.state === "overdue" ? contract.id : undefined,
        snooze: { kind: "contract", recordId: contract.id },
      });
    }
  }
  return items;
}

type AttentionProduct = Pick<
  Product,
  "id" | "description" | "manufacturer" | "warrantyEndDate" | "reminderDaysBefore" | SnoozeColumns
> & {
  _count: { documents: number };
  /** The Warranty's page when it isn't its Product's: its Item's, once Items are switched on (#380). */
  href?: string;
};

export function buildWarrantyAttentionItems(products: AttentionProduct[], ctx: DueContext): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const product of products) {
    if (activeSnoozeUntil({ kind: "warranty", ...product }, ctx.today)) continue;
    // Only a Warranty ending soon is Due; a Lapsed one leaves the queue.
    const entry = warrantyDue(product, ctx).find(isDue);
    if (!entry) continue;
    const href = product.href ?? `/products/${product.id}`;
    // A warranty running out is something to know, not something to do,
    // so the row has no action button (#357).
    items.push({
      id: product.id,
      kind: "warranty",
      group: "due",
      title: product.description,
      subtitle: product.manufacturer ?? undefined,
      entry,
      href,
      noDocument: product._count.documents === 0,
      snooze: { kind: "warranty", recordId: product.id },
    });
  }
  return items;
}

const VEHICLE_ACTIONS = new Map<string, string>([
  ["regoExpiry", "Update registration"],
  ["insuranceExpiry", "Update insurance"],
  ["nextServiceDue", "Update service date"],
]);

type AttentionVehicle = Pick<
  Vehicle,
  "id" | "label" | "regoExpiry" | "insuranceExpiry" | "nextServiceDue" | "reminderDaysBefore" | "archivedAt" | SnoozeColumns
> &
  Pick<VehicleDueRow, "contracts">;

/** One row per Due entry: a Vehicle's rego, insurance and service are separate dates, each with its own state. */
export function buildVehicleAttentionItems(vehicles: AttentionVehicle[], ctx: DueContext): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const vehicle of vehicles) {
    const record = vehicleDueRecord(vehicle);
    if (activeSnoozeUntil(record, ctx.today)) continue;
    for (const entry of dueEntries(record, ctx)) {
      if (!isDue(entry)) continue;
      items.push({
        id: `${vehicle.id}-${entry.field}`,
        kind: "vehicle",
        group: "due",
        title: vehicle.label,
        entry,
        href: `/vehicles/${vehicle.id}`,
        // #936: the form opens at the date this row is about.
        action: {
          label: VEHICLE_ACTIONS.get(entry.field) ?? "Update",
          href: `/vehicles/${vehicle.id}/edit?update=${entry.field}`,
        },
        snooze: { kind: "vehicle", recordId: vehicle.id },
      });
    }
  }
  return items;
}

export interface AttentionTenancy {
  propertyId: string;
  propertyLabel: string;
  agreementId: string;
  tenantName: string | null;
  leaseEnd: Date | null;
  /** Its own Reminder thresholds, which set its due-soon window (#388). */
  reminderDaysBefore?: string | null;
  /** #457 — the linked Contract, which Covers the lease end when its end date is the same day. */
  contract: TenancyDueRow["contract"];
}

/**
 * A Tenancy's lease end is Due before it passes; once passed, the Tenancy
 * needs its new lease end, which is Housekeeping.
 */
export function buildTenancyAttentionItems(tenancies: AttentionTenancy[], ctx: DueContext): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const tenancy of tenancies) {
    const editHref = `/home/${tenancy.propertyId}/rental/agreements/${tenancy.agreementId}/edit`;
    const href = `/home/${tenancy.propertyId}/rental`;
    for (const entry of tenancyDue(tenancy, ctx)) {
      if (entry.state === "needs-new-end-date") {
        items.push({
          id: `lease-ended-${tenancy.agreementId}`,
          kind: "property",
          group: "housekeeping",
          title: tenancy.propertyLabel,
          subtitle: tenancy.tenantName ?? undefined,
          entry,
          href,
          action: { label: "Set the new lease end", href: editHref },
        });
      } else if (isDue(entry)) {
        items.push({
          id: `lease-${tenancy.agreementId}`,
          kind: "property",
          group: "due",
          title: tenancy.propertyLabel,
          subtitle: tenancy.tenantName ?? undefined,
          entry,
          href,
          action: { label: "Update tenancy", href: editHref },
        });
      }
    }
  }
  return items;
}

function attentionTenancy({ propertyId, propertyLabel, tenancy }: DueTenancy): AttentionTenancy {
  return {
    propertyId,
    propertyLabel,
    agreementId: tenancy.id,
    tenantName: tenancy.tenantName,
    leaseEnd: tenancy.leaseEnd,
    reminderDaysBefore: tenancy.reminderDaysBefore,
    contract: tenancy.contract,
  };
}

/** The loaded Due records' rows by kind, as the builders here take them (#674). */
export function attentionRows(records: LoadedDueRecord[]) {
  return {
    contracts: records.flatMap((r) => (r.kind === "contract" ? [r.row] : [])),
    products: records.flatMap((r) => (r.kind === "warranty" ? [{ ...r.row, href: warrantyHref(r) }] : [])),
    vehicles: records.flatMap((r) => (r.kind === "vehicle" ? [r.row] : [])),
    tenancies: records.flatMap((r) => (r.kind === "tenancy" ? [attentionTenancy(r.row)] : [])),
  };
}

/** Every row a Due entry gives, for the dashboard and Search's suggestions: Due ones, and a passed date that needs a new one. */
export function buildDueEntryItems(rows: ReturnType<typeof attentionRows>, ctx: DueContext, region?: string): AttentionItem[] {
  return [
    ...buildContractAttentionItems(rows.contracts, ctx, region),
    ...buildWarrantyAttentionItems(rows.products, ctx),
    ...buildVehicleAttentionItems(rows.vehicles, ctx),
    ...buildTenancyAttentionItems(rows.tenancies, ctx),
  ];
}

/** `onlyOthers`: another member gets Reminders, but not the one looking (#800). */
export function buildReminderNudgeItem({ onlyOthers = false }: { onlyOthers?: boolean } = {}): AttentionItem {
  return {
    id: "system-reminders",
    kind: "system",
    group: "housekeeping",
    title: "Household reminders aren't set up",
    subtitle: "Get a notification on this device or an email before things come due.",
    href: "/reminders",
    action: { label: "Turn on reminders", href: "/reminders" },
    badge: "Not configured",
    forEveryone: true,
    // Its own id: NeedsAttentionQueue hides "system-reminders" where that row was once dismissed.
    ...(onlyOthers
      ? { id: "system-reminders-member", title: "You don't get reminders yet", badge: "Not set up for you" }
      : {}),
  };
}

// #200: contracts/products where a document scan populated critical fields
// and the user saved without confirming them — pinned like the reminder
// nudge (no Due entry) since "needs review" isn't a decaying, date-driven gap.
export function buildExtractionReviewItems(
  contracts: Contract[],
  // `href`: the Warranty's page when it isn't its Product's (its Item's, #380).
  products: (Product & { href?: string })[],
): AttentionItem[] {
  const items: AttentionItem[] = [];
  for (const contract of contracts) {
    if (!contractRules.review.matches(contract)) continue;
    items.push({
      id: `review-contract-${contract.id}`,
      kind: "contract",
      group: "housekeeping",
      title: contract.title,
      subtitle: "Some auto-filled details haven't been confirmed yet.",
      href: `/contracts/${contract.id}`,
      action: { label: "Confirm details", href: `/contracts/${contract.id}` },
      badge: "Needs review",
    });
  }
  for (const product of products) {
    if (!productRules.review.matches(product)) continue;
    const href = product.href ?? `/products/${product.id}`;
    items.push({
      id: `review-product-${product.id}`,
      kind: "warranty",
      group: "housekeeping",
      title: product.description,
      subtitle: "Some auto-filled details haven't been confirmed yet.",
      href,
      action: { label: "Confirm details", href },
      badge: "Needs review",
    });
  }
  // #358 — a batch saved from Upload is one job, so several records waiting
  // for a check are one row, opening the Quick check screen.
  if (items.length > 1) {
    return [
      {
        id: "review-batch",
        kind: "system",
        group: "housekeeping",
        title: `${items.length} records need a quick check`,
        subtitle: "Some auto-filled details haven't been confirmed yet.",
        href: "/review",
        action: { label: "Check them", href: "/review" },
        badge: "Needs review",
      },
    ];
  }
  return items;
}

export interface FailedReminderLog {
  // "ITEM" rows only exist after the Items switch-over (#380): a Warranty's owner is then its Item.
  ownerType: "CONTRACT" | "PRODUCT" | "VEHICLE" | "TENANCY" | "ITEM";
  ownerId: string;
  error: string | null;
}

// #201: a FAILED NotificationLog row is the current state for that
// threshold and date — recordNotificationOutcome upserts the same row to
// SENT the moment a retry succeeds. Callers pass only rows for a record's
// current Reminder entries (currentFailedLogs, #387), since rows for an
// earlier date are history. One row per owner (not per failed channel/threshold) —
// a household doesn't need the same broken delivery reported repeatedly.
export function buildReminderFailureItems(
  failedLogs: FailedReminderLog[],
  contracts: Contract[],
  products: Product[],
  vehicles: Vehicle[],
  tenancies: AttentionTenancy[] = [],
): AttentionItem[] {
  const contractMap = new Map(contracts.map((c) => [c.id, c]));
  const productMap = new Map(products.map((p) => [p.id, p]));
  const vehicleMap = new Map(vehicles.map((v) => [v.id, v]));
  const tenancyMap = new Map(tenancies.map((t) => [t.agreementId, t]));
  const seenOwners = new Set<string>();
  const items: AttentionItem[] = [];

  for (const log of failedLogs) {
    const ownerKey = `${log.ownerType}:${log.ownerId}`;
    if (seenOwners.has(ownerKey)) continue;
    seenOwners.add(ownerKey);

    const suffix = log.error ? `: ${log.error}` : "";
    if (log.ownerType === "CONTRACT") {
      const contract = contractMap.get(log.ownerId);
      if (!contract) continue;
      items.push({
        id: `failed-contract-${contract.id}`,
        kind: "contract",
        group: "housekeeping",
        title: contract.title,
        subtitle: `Reminder delivery failed${suffix}`,
        href: `/contracts/${contract.id}`,
        action: { label: "View", href: `/contracts/${contract.id}` },
        badge: "Reminder failed",
      });
    } else if (log.ownerType === "PRODUCT" || log.ownerType === "ITEM") {
      const product = productMap.get(log.ownerId);
      if (!product) continue;
      const href = warrantyHref({ ownerType: log.ownerType, id: product.id });
      items.push({
        id: `failed-product-${product.id}`,
        kind: "warranty",
        group: "housekeeping",
        title: product.description,
        subtitle: `Reminder delivery failed${suffix}`,
        href,
        action: { label: "View", href },
        badge: "Reminder failed",
      });
    } else if (log.ownerType === "TENANCY") {
      // #388 — a lease-end Reminder; a Tenancy shows on its Property's page.
      const tenancy = tenancyMap.get(log.ownerId);
      if (!tenancy) continue;
      items.push({
        id: `failed-tenancy-${tenancy.agreementId}`,
        kind: "property",
        group: "housekeeping",
        title: tenancy.propertyLabel,
        subtitle: `Lease reminder delivery failed${suffix}`,
        href: `/home/${tenancy.propertyId}`,
        action: { label: "View", href: `/home/${tenancy.propertyId}` },
        badge: "Reminder failed",
      });
    } else {
      const vehicle = vehicleMap.get(log.ownerId);
      if (!vehicle) continue;
      items.push({
        id: `failed-vehicle-${vehicle.id}`,
        kind: "vehicle",
        group: "housekeeping",
        title: vehicle.label,
        subtitle: `Reminder delivery failed${suffix}`,
        href: `/vehicles/${vehicle.id}`,
        action: { label: "View", href: `/vehicles/${vehicle.id}` },
        badge: "Reminder failed",
      });
    }
  }
  return items;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

// #356/#357 — the Inbox count and the "missing info" counts used to be
// dashboard stat cards; they're housekeeping, so they live in the queue and
// only appear when there's something to tidy.
export function buildInboxItem(inboxCount: number): AttentionItem[] {
  if (inboxCount === 0) return [];
  return [
    {
      id: "inbox",
      kind: "system",
      group: "housekeeping",
      title: `${plural(inboxCount, "document", "documents")} waiting in your Inbox`,
      href: "/documents/inbox",
      action: { label: "Review", href: "/documents/inbox" },
    },
  ];
}

// #458 — Contracts still in the retired Warranty Category, each waiting for
// its answer on its own page: move it to an Item, or keep it as a Contract.
export function buildWarrantyContractsItem(count: number): AttentionItem[] {
  if (count === 0) return [];
  const href = "/contracts?category=WARRANTY";
  return [
    {
      id: "warranty-contracts",
      kind: "contract",
      group: "housekeeping",
      title: `${plural(count, "contract looks", "contracts look")} like ${count === 1 ? "a warranty" : "warranties"}`,
      subtitle: "Warranty is no longer a contract category",
      href,
      action: { label: "Review", href },
    },
  ];
}

// #395 — one row per record type, counted with the rules in
// src/lib/recordFilters.ts and linking to the list filtered by the same rule.
// A Contract's cost with no billing frequency (#303) is one of its key
// details rather than a row of its own.
/** #793 — "No end date" for one record, "3 with no end date, 1 with no billing frequency" for several. */
function missingPartsText(records: number, parts: string[]): string {
  const counts = new Map<string, number>();
  for (const part of parts) counts.set(part, (counts.get(part) ?? 0) + 1);
  const named = [...counts].map(([part, count]) => {
    const missing = part.replace(/^No /, "no ");
    return records === 1 ? missing : `${count} with ${missing}`;
  });
  const text = records === 1 ? named.join(" and ") : named.join(", ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}

/** `parts`: what each counted record is missing (contractMissingParts, productMissingParts), all together. */
export function buildMissingDetailsItems(
  counts: { contracts: number; warranties: number; vehicles?: number; items?: number },
  parts: { contracts: string[]; warranties: string[]; items?: string[] },
): AttentionItem[] {
  const items: AttentionItem[] = [];
  if (counts.contracts > 0) {
    const href = listHref("/contracts", { missingDetails: true });
    items.push({
      id: "missing-details-contracts",
      kind: "contract",
      group: "housekeeping",
      title: `${plural(counts.contracts, "contract is", "contracts are")} missing key details`,
      subtitle: missingPartsText(counts.contracts, parts.contracts),
      href,
      action: { label: "Fill in", href },
    });
  }
  if (counts.warranties > 0) {
    const href = listHref("/products", { missingDetails: true });
    items.push({
      id: "missing-details-warranties",
      kind: "warranty",
      group: "housekeeping",
      title: `${plural(counts.warranties, "warranty is", "warranties are")} missing key details`,
      subtitle: missingPartsText(counts.warranties, parts.warranties),
      href,
      action: { label: "Fill in", href },
    });
  }
  // #380: once Items are switched on, the Items list is the one this row opens.
  if (counts.items && counts.items > 0) {
    const href = listHref("/items", { missingDetails: true });
    items.push({
      id: "missing-details-items",
      kind: "warranty",
      group: "housekeeping",
      title: `${plural(counts.items, "item is", "items are")} missing key details`,
      subtitle: missingPartsText(counts.items, parts.items ?? []),
      href,
      action: { label: "Fill in", href },
    });
  }
  if (counts.vehicles && counts.vehicles > 0) {
    const href = listHref("/vehicles", { missingDetails: true });
    items.push({
      id: "missing-details-vehicles",
      kind: "vehicle",
      group: "housekeeping",
      title: `${plural(counts.vehicles, "vehicle is", "vehicles are")} missing key details`,
      subtitle: "No VIN or plate.",
      href,
      action: { label: "Fill in", href },
    });
  }
  return items;
}

/**
 * #357 — splits the queue so the soonest real deadline is always the first
 * Due row: overdue first (most overdue on top), then soonest upcoming.
 * Housekeeping keeps the order it was built in.
 */
export function groupAttentionItems(items: AttentionItem[]): {
  due: AttentionItem[];
  housekeeping: AttentionItem[];
} {
  const due = items
    .filter((item) => item.group === "due")
    .sort((a, b) => (a.entry?.daysLeft ?? 0) - (b.entry?.daysLeft ?? 0));
  const housekeeping = items.filter((item) => item.group === "housekeeping");
  return { due, housekeeping };
}
