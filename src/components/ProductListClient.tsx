"use client";

import { useCallback, useEffect, useRef } from "react";
import Link from "next/link";
import { ListPageHeader } from "@/components/ListPageHeader";
import { useRouter } from "next/navigation";
import { Plus, X, Upload } from "lucide-react";
import { ProductCard } from "@/components/ProductCard";
import { EndsCell, RecordTable, type RecordTableRow } from "@/components/RecordTable";
import { InventoryCard } from "@/components/InventoryCard";
import { PendingRecordCard } from "@/components/PendingRecordCard";
import { ListFilterSheet } from "@/components/ListFilterSheet";
import { ListFilterChips, ListFilterHiddenInputs } from "@/components/ListFilterChips";
import type { InventoryItemModel, ProductModel } from "@/generated/prisma/models";
import {
  hasListFilters,
  isChipActive,
  listHref,
  productMissingParts,
  toggleListFilter,
  type ListFilterCounts,
  type ListFilters,
  type ToggleableFilter,
} from "@/lib/recordFilters";
import type { DueContext } from "@/lib/duePolicy";
import { cachePageData } from "@/lib/offlineCache";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { usePendingCreates } from "@/lib/usePendingCreates";
import { buttonClass, chipClass, emptyStateClass, inputClass, sectionHeadingClass, cardGridClass, tapAreaClass } from "@/lib/ui";
import { PageShell } from "@/components/ui/PageShell";
import { TrashHint } from "@/components/TrashHint";
import { cn, formatCurrency } from "@/lib/utils";
import { headlineEntry, warrantyDue } from "@/lib/dueRecords";
import { uploadHref } from "@/lib/uploadOrigin";

const CHIPS: { chip: ToggleableFilter; label: string; onlyWhenActive?: boolean }[] = [
  { chip: "dueSoon", label: "Due soon" },
  // A Warranty past its end date is Lapsed, not Expired (GLOSSARY.md).
  { chip: "lapsed", label: "Lapsed" },
  { chip: "review", label: "Needs review" },
  { chip: "noDocument", label: "No document" },
  { chip: "missingDetails", label: "Missing key details" },
  { chip: "important", label: "Important", onlyWhenActive: true },
];

const TABLE_LABELS = { name: "Warranty", provider: "Made by", ends: "Warranty ends", cost: "Price" };

// What the list says about itself. The Items list (#380) is this list with
// Items as its rows, once Items are switched on.
const WARRANTIES = {
  title: "Warranties",
  path: "/products",
  nameColumn: "Warranty",
  add: "Add warranty",
  searchLabel: "Search warranties",
  one: "warranty",
  many: "warranties",
  untitled: "Untitled warranty",
  noMatch: "No warranties match your search or filters.",
  nothingYet: "No warranties yet. Add one manually, or upload an invoice and we'll fill in the details.",
  pendingEntity: "product",
  cacheKey: "products:list",
};
const ITEMS: typeof WARRANTIES = {
  title: "Items",
  path: "/items",
  nameColumn: "Item",
  add: "Add item",
  searchLabel: "Search items",
  one: "item",
  many: "items",
  untitled: "Untitled item",
  noMatch: "No items match your search or filters.",
  nothingYet: "No items yet. Add one manually, or upload an invoice and we'll fill in the details.",
  pendingEntity: "item",
  cacheKey: "items:list",
};

export type ListProduct = ProductModel & {
  _count?: { documents: number };
  /** An Item (#380): the page it opens, whether it has a Warranty, and its missing key details. */
  item?: { href: string; hasWarranty: boolean; missing: string[] };
};

const missingParts = (product: ListProduct) => product.item?.missing ?? productMissingParts(product);
const noEndDate = (product: ListProduct) => (product.item && !product.item.hasWarranty ? "No warranty" : "No warranty end date");

// #952 — a warranty as a desktop table row: the card's facts, each once.
function productRow(
  product: ListProduct,
  due: DueContext,
  filters: ListFilters,
  dateFormat?: string,
  region?: string,
): RecordTableRow {
  const docs = product._count?.documents ?? 0;
  const maker = product.manufacturer ?? product.vendor;
  const details = [
    product.serialNumber ? `S/N: ${product.serialNumber}` : null,
    ...(filters.missingDetails ? missingParts(product) : []),
    docs > 0 ? `${docs} ${docs === 1 ? "doc" : "docs"}` : null,
  ].filter(Boolean);
  return {
    id: product.id,
    href: product.item?.href ?? `/products/${product.id}`,
    title: product.description,
    details: details.join(" · "),
    keys: { name: product.description, provider: maker, ends: product.warrantyEndDate, cost: product.price },
    provider: maker,
    ends: (
      <EndsCell
        entry={headlineEntry(warrantyDue(product, due))}
        endField="warrantyEndDate"
        endDate={product.warrantyEndDate}
        dateFormat={dateFormat}
        empty={noEndDate(product)}
      />
    ),
    cost:
      product.price == null ? null : (
        <span className="whitespace-nowrap">{formatCurrency(product.price, product.currency, undefined, region)}</span>
      ),
  };
}

interface Props {
  products: ListProduct[];
  inventoryItems?: (InventoryItemModel & { _count: { documents: number } })[];
  inventoryEnabled?: boolean;
  /** From the server: each chip's list length, search and filters kept; never recounted here. */
  counts: ListFilterCounts;
  /** #384 — the household's today and default thresholds, for each card's Due badge. */
  due: DueContext;
  filters: ListFilters;
  q?: string;
  dateFormat?: string;
  region?: string;
  canWrite?: boolean;
  /** Records of this list in Trash, for the empty state's hint. */
  trashCount?: number;
  /** #380 — the rows are Items: the list is titled, linked and worded for them. */
  items?: boolean;
  /** #355 — Archived Items, shown in their own section below the rest. */
  archived?: ListProduct[];
}

export function ProductListClient({
  products,
  inventoryItems = [],
  inventoryEnabled = true,
  counts,
  due,
  filters,
  q,
  dateFormat,
  region,
  canWrite = true,
  trashCount = 0,
  items = false,
  archived = [],
}: Props) {
  const copy = items ? ITEMS : WARRANTIES;
  const online = useOnlineStatus();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // A pending search submit must not fire after the list unmounts (e.g. the
  // user typed, then followed an Add link before the 400 ms tick).
  useEffect(() => () => { clearTimeout(searchTimeout.current); }, []);
  // #517 review: every other way of changing the list cancels a pending
  // search auto-submit first. Otherwise it fires up to 400 ms later and puts
  // back a q= that a chip, select, pill or Clear all just changed. The search
  // box is uncontrolled, so it is also reset to the q= being navigated to;
  // otherwise it keeps showing typed text the list no longer applies.
  const navigate = useCallback(
    (href: string) => {
      clearTimeout(searchTimeout.current);
      const search = formRef.current?.elements.namedItem("q");
      if (search instanceof HTMLInputElement) {
        search.value = new URL(href, window.location.href).searchParams.get("q") ?? "";
      }
      router.push(href);
    },
    [router],
  );
  const { pendingOps, refresh: refreshPending } = usePendingCreates(copy.pendingEntity);

  useEffect(() => {
    cachePageData(copy.cacheKey, products).catch(() => {});
  }, [copy.cacheKey, products]);

  useEffect(() => {
    const onSyncComplete = () => router.refresh();
    window.addEventListener("offline-sync-complete", onSyncComplete);
    return () => window.removeEventListener("offline-sync-complete", onSyncComplete);
  }, [router]);

  const filtered = Boolean(q || hasListFilters(filters));
  const activeFilters = CHIPS.filter(({ chip }) => isChipActive(filters, chip)).length;
  // Inventory items don't take part in the list filters, so while one is on
  // the page shows only the Warranties its count describes (#395).
  const showInventorySection =
    inventoryEnabled && !hasListFilters(filters) && (inventoryItems.length > 0 || !filtered);

  const toggleFilter = useCallback(
    (chip: ToggleableFilter) => {
      navigate(listHref(copy.path, toggleListFilter(filters, chip), { q }));
    },
    [copy.path, filters, q, navigate],
  );

  // #406 — a list with nothing in it yet shows one sentence and one button:
  // no Export, search or filter chips until there is something to act on.
  const nothingYet = !filtered && products.length === 0 && archived.length === 0 && pendingOps.length === 0;

  return (
    <PageShell width="list">
      <ListPageHeader
        title={copy.title}
        exportPath={nothingYet ? undefined : "/api/export/products"}
        action={canWrite ? { href: `${copy.path}/new`, label: copy.add, online } : undefined}
      />

      {!nothingYet && (
        <div className="flex flex-col gap-3">
          {/* #365 — no Filter button: the search submits as you type (or on
              Enter). Below md the chips move into the Filters sheet. */}
          <div className="flex gap-2 md:gap-3">
            <form ref={formRef} className="flex min-w-0 flex-1" method="GET">
              <ListFilterHiddenInputs filters={filters} />
              <input
                type="search"
                name="q"
                defaultValue={q}
                aria-label={copy.searchLabel}
                placeholder="Search by description, brand, model, vendor, serial number, or barcode…"
                onChange={() => {
                  clearTimeout(searchTimeout.current);
                  searchTimeout.current = setTimeout(() => formRef.current?.requestSubmit(), 400);
                }}
                className={cn(inputClass, "min-w-0 flex-1")}
              />
            </form>
            <ListFilterSheet active={activeFilters}>
              <ListFilterChips filters={filters} chips={CHIPS} counts={counts} onToggle={toggleFilter} />
            </ListFilterSheet>
          </div>
          <ListFilterChips
            filters={filters}
            chips={CHIPS}
            counts={counts}
            onToggle={toggleFilter}
            className="hidden md:flex"
          />
        </div>
      )}

      {filtered && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">
              {products.length} {products.length === 1 ? copy.one : copy.many}
          </span>
          {q && (
            <button
              type="button"
              onClick={() => {
                navigate(listHref(copy.path, filters));
              }}
              className={chipClass(true)}
            >
              &quot;{q}&quot; <X size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={() => { navigate(copy.path); }}
            className={cn("text-xs text-muted underline hover:text-foreground", tapAreaClass)}
          >
            Clear all
          </button>
        </div>
      )}

      {pendingOps.length > 0 && (
        <div className={cardGridClass}>
          {pendingOps.map((op) => (
            <PendingRecordCard
              key={op.id}
              op={op}
              title={op.formValues?.description || copy.untitled}
              subtitle={op.formValues?.manufacturer}
              editHref={`${copy.path}/new?pendingOpId=${op.id}`}
              onDeleted={refreshPending}
            />
          ))}
        </div>
      )}

      {products.length === 0 ? (
        pendingOps.length === 0 && (
          <div className={emptyStateClass("flex flex-col items-center gap-3")}>
            <p className="text-sm text-muted">
              {filtered ? copy.noMatch : archived.length > 0 ? `Every ${copy.one} here is archived.` : copy.nothingYet}
            </p>
            {!filtered && <TrashHint count={trashCount} singular={copy.one} plural={copy.many} />}
            {!filtered && canWrite && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Link href={`${copy.path}/new`} className={buttonClass("primary")}>
                  <Plus size={16} />
                  {copy.add}
                </Link>
                <Link href={uploadHref(copy.path)} className={buttonClass("secondary")}>
                  <Upload size={16} />
                  Upload a document
                </Link>
              </div>
            )}
          </div>
        )
      ) : (
        <>
          <RecordTable
            caption={copy.title}
            labels={{ ...TABLE_LABELS, name: copy.nameColumn }}
            rows={products.map((product) => productRow(product, due, filters, dateFormat, region))}
          />
          <div className={cn(cardGridClass, "lg:hidden")}>
            {products.map((product) => (
              <ProductCard
                key={product.id}
                product={product}
                due={due}
                dateFormat={dateFormat}
                region={region}
                missing={filters.missingDetails ? missingParts(product) : undefined}
                href={product.item?.href}
                noEndDate={noEndDate(product)}
              />
            ))}
          </div>
        </>
      )}

      {/* #355 — hidden while a filter is on, since the filters are about
          what the household still has. A search narrows it, and opens it, so
          an Archived Item is still found by name. An Archived Item is never
          Due, so its card carries no end date. */}
      {!hasListFilters(filters) && archived.length > 0 && (
        <details data-testid="archived-section" open={Boolean(q)}>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium text-muted hover:text-foreground">
            Archived ({archived.length})
          </summary>
          <div className={cn(cardGridClass, "mt-3")}>
            {archived.map((product) => (
              <ProductCard
                key={product.id}
                product={{ ...product, warrantyEndDate: null }}
                due={due}
                dateFormat={dateFormat}
                region={region}
                href={product.item?.href}
                noEndDate="Archived"
              />
            ))}
          </div>
        </details>
      )}

      {showInventorySection && (
        <section className="space-y-3 border-t border-border pt-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className={sectionHeadingClass()}>Items</h2>
              <p className="text-sm text-muted">Household purchases and valuables catalogued separately from warranties.</p>
            </div>
            {canWrite && (
              <Link
                href="/inventory/new"
                aria-disabled={!online}
                tabIndex={!online ? -1 : undefined}
                className={`${buttonClass("secondary", { online })} shrink-0 whitespace-nowrap`}
              >
                <Plus size={16} />
                Add item
              </Link>
            )}
          </div>
          {inventoryItems.length === 0 ? (
            <p className={emptyStateClass()}>
              No items yet.
            </p>
          ) : (
            <div className={cardGridClass}>
              {inventoryItems.map((item) => (
                <InventoryCard key={item.id} item={item} dateFormat={dateFormat} region={region} />
              ))}
            </div>
          )}
        </section>
      )}
    </PageShell>
  );
}
