"use client";

import { useCallback, useEffect, useRef } from "react";
import Link from "next/link";
import { ListPageHeader } from "@/components/ListPageHeader";
import { useRouter } from "next/navigation";
import { Plus, X, Trash2, Upload } from "lucide-react";
import { SelectWrapper } from "@/components/SelectWrapper";
import { ContractCard } from "@/components/ContractCard";
import { EndsCell, RecordTable, type RecordTableRow } from "@/components/RecordTable";
import { PendingRecordCard } from "@/components/PendingRecordCard";
import { SwipeableListItem } from "@/components/SwipeableListItem";
import { ConfirmForm } from "@/components/ConfirmForm";
import { ListFilterSheet } from "@/components/ListFilterSheet";
import { ListFilterChips, ListFilterHiddenInputs } from "@/components/ListFilterChips";
import { deleteContractFromList, restoreContract } from "@/lib/actions/contracts";
import type { ContractModel } from "@/generated/prisma/models";
import { BILLING_LABELS, CATEGORY_LABELS, cn, formatCurrency } from "@/lib/utils";
import type { DueContext } from "@/lib/duePolicy";
import { contractDue, headlineEntry } from "@/lib/dueRecords";
import { isCovering } from "@/lib/covers";
import { contractCostSortKey } from "@/lib/recordSort";
import {
  contractMissingParts,
  hasListFilters,
  isChipActive,
  listHref,
  toggleListFilter,
  type ListFilterCounts,
  type ListFilters,
  type ToggleableFilter,
} from "@/lib/recordFilters";
import { cachePageData } from "@/lib/offlineCache";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { usePendingCreates } from "@/lib/usePendingCreates";
import { buttonClass, chipClass, emptyStateClass, selectClass, inputClass, cardGridClass, tapAreaClass } from "@/lib/ui";
import { PageShell } from "@/components/ui/PageShell";
import { TrashHint } from "@/components/TrashHint";
import { uploadHref } from "@/lib/uploadOrigin";

const STATUS_LABELS = new Map([
  ["ACTIVE", "Active"],
  ["CANCELLED", "Cancelled"],
]);
const CATEGORY_LABEL_MAP = new Map(Object.entries(CATEGORY_LABELS));

const CHIPS: { chip: ToggleableFilter; label: string; onlyWhenActive?: boolean }[] = [
  { chip: "dueSoon", label: "Due soon" },
  { chip: "overdue", label: "Expired" },
  { chip: "review", label: "Needs review" },
  { chip: "noDocument", label: "No document" },
  { chip: "missingDetails", label: "Missing key details" },
  { chip: "important", label: "Important", onlyWhenActive: true },
];

const TABLE_LABELS = { name: "Contract", provider: "Provider", ends: "Ends", cost: "Cost" };

type ListContract = ContractModel & { vehicle?: { label: string } | null; _count?: { documents: number } };

// #952 — a contract as a desktop table row: the card's facts, each once.
function contractRow(
  contract: ListContract,
  due: DueContext,
  filters: ListFilters,
  dateFormat?: string,
  region?: string,
): RecordTableRow {
  const docs = contract._count?.documents ?? 0;
  const details = [
    CATEGORY_LABEL_MAP.get(contract.category) ?? contract.category,
    contract.vehicle && isCovering(contract) ? `Covers ${contract.vehicle.label}` : null,
    ...(filters.missingDetails ? contractMissingParts(contract) : []),
    docs > 0 ? `${docs} ${docs === 1 ? "doc" : "docs"}` : null,
  ].filter(Boolean);
  return {
    id: contract.id,
    href: `/contracts/${contract.id}`,
    title: contract.title,
    details: details.join(" · "),
    keys: {
      name: contract.title,
      provider: contract.provider,
      ends: contract.endDate,
      cost: contractCostSortKey(contract.cost, contract.billingFrequency),
    },
    provider: contract.provider,
    ends: (
      <EndsCell
        entry={headlineEntry(contractDue(contract, due))}
        endField="endDate"
        endDate={contract.endDate}
        dateFormat={dateFormat}
        cancelled={contract.status === "CANCELLED"}
      />
    ),
    cost:
      contract.cost == null ? null : (
        <>
          <span className="block whitespace-nowrap">{formatCurrency(contract.cost, contract.currency, undefined, region)}</span>
          {contract.billingFrequency && (
            <span className="block text-xs text-muted">{BILLING_LABELS[contract.billingFrequency]?.toLowerCase()}</span>
          )}
        </>
      ),
  };
}

type SelectChange = (e: React.ChangeEvent<HTMLSelectElement>) => void;

// #403 — w-full on the selects: in the stacked (phone) sheet the
// SelectWrapper stretches to the row, and a content-sized select left the
// chevron floating outside the box.
function CategorySelect({ value, onChange }: { value?: string; onChange: SelectChange }) {
  return (
    <SelectWrapper>
      <select
        // #517 review — keyed by the URL's value, so removing a filter from a
        // pill or Clear all resets it (an uncontrolled select keeps its DOM pick).
        key={value ?? ""}
        name="category"
        aria-label="Filter by category"
        defaultValue={value ?? ""}
        onChange={onChange}
        className={selectClass}
      >
        <option value="">All categories</option>
        {Object.entries(CATEGORY_LABELS).map(([optionValue, label]) => (
          <option key={optionValue} value={optionValue}>
            {label}
          </option>
        ))}
      </select>
    </SelectWrapper>
  );
}

function StatusSelect({ value, onChange }: { value?: string; onChange: SelectChange }) {
  return (
    <SelectWrapper>
      <select
        // #517 review — keyed by the URL's value, so removing a filter from a
        // pill or Clear all resets it (an uncontrolled select keeps its DOM pick).
        key={value ?? ""}
        name="status"
        aria-label="Filter by status"
        defaultValue={value ?? ""}
        onChange={onChange}
        className={selectClass}
      >
        <option value="">All statuses</option>
        <option value="ACTIVE">Active</option>
        <option value="CANCELLED">Cancelled</option>
      </select>
    </SelectWrapper>
  );
}

interface Props {
  contracts: ListContract[];
  /** From the server: each chip's list length, search and filters kept; never recounted here. */
  counts: ListFilterCounts;
  /** #384 — the household's today and default thresholds, for each card's Due badge. */
  due: DueContext;
  filters: ListFilters;
  q?: string;
  category?: string;
  status?: string;
  dateFormat?: string;
  region?: string;
  canWrite?: boolean;
  /** Records of this list in Trash, for the empty state's hint. */
  trashCount?: number;
}

export function ContractListClient({
  contracts,
  counts,
  due,
  filters,
  q,
  category,
  status,
  dateFormat,
  region,
  canWrite = true,
  trashCount = 0,
}: Props) {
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
  const { pendingOps, refresh: refreshPending } = usePendingCreates("contract");

  useEffect(() => {
    const onSyncComplete = () => router.refresh();
    window.addEventListener("offline-sync-complete", onSyncComplete);
    return () => window.removeEventListener("offline-sync-complete", onSyncComplete);
  }, [router]);

  function removeFilter(key: "q" | "category" | "status") {
    navigate(
      listHref("/contracts", filters, {
        q: key === "q" ? undefined : q,
        category: key === "category" ? undefined : category,
        status: key === "status" ? undefined : status,
      }),
    );
  }

  const toggleFilter = useCallback(
    (chip: ToggleableFilter) => {
      navigate(listHref("/contracts", toggleListFilter(filters, chip), { q, category, status }));
    },
    [filters, q, category, status, navigate],
  );

  useEffect(() => {
    cachePageData("contracts:list", contracts).catch(() => {});
  }, [contracts]);

  const filtered = Boolean(q || category || status || hasListFilters(filters));
  const activeFilters =
    (category ? 1 : 0) + (status ? 1 : 0) + CHIPS.filter(({ chip }) => isChipActive(filters, chip)).length;
  // #406 — a list with nothing in it yet shows one sentence and one button:
  // no Export, search or filter chips until there is something to act on.
  const nothingYet = !filtered && contracts.length === 0 && pendingOps.length === 0;

  return (
    <PageShell width="list" data-focus-list>
      <ListPageHeader
        title="Contracts"
        description="Insurance policies, plans, leases, loans and subscriptions"
        exportPath={nothingYet ? undefined : "/api/export/contracts"}
        action={canWrite ? { href: "/contracts/new", label: "Add contract", online } : undefined}
      />

      {!nothingYet && (
        <div className="flex flex-col gap-3">
          {/* #365 — no Filter button: the search submits as you type (or on
              Enter) and the selects on change. Below md the selects and chips
              move into the Filters sheet, so the first contract is on screen. */}
          <div className="flex gap-2 md:gap-3">
            <form ref={formRef} className="flex min-w-0 flex-1 gap-3" method="GET">
              <ListFilterHiddenInputs filters={filters} />
              <input
                type="search"
                name="q"
                defaultValue={q}
                aria-label="Search contracts"
                placeholder="Search by title, provider, or number…"
                onChange={() => {
                  clearTimeout(searchTimeout.current);
                  searchTimeout.current = setTimeout(() => formRef.current?.requestSubmit(), 400);
                }}
                className={cn(inputClass, "min-w-0 flex-1")}
              />
              <div className="hidden gap-3 md:flex">
                <CategorySelect value={category} onChange={(e) => { clearTimeout(searchTimeout.current); e.currentTarget.form?.requestSubmit(); }} />
                <StatusSelect value={status} onChange={(e) => { clearTimeout(searchTimeout.current); e.currentTarget.form?.requestSubmit(); }} />
              </div>
            </form>
            <ListFilterSheet active={activeFilters}>
              <CategorySelect
                value={category}
                onChange={(e) => {
                  navigate(listHref("/contracts", filters, { q, category: e.currentTarget.value || undefined, status }));
                }}
              />
              <StatusSelect
                value={status}
                onChange={(e) => {
                  navigate(listHref("/contracts", filters, { q, category, status: e.currentTarget.value || undefined }));
                }}
              />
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
            {contracts.length} {contracts.length === 1 ? "contract" : "contracts"}
          </span>
          {q && (
            <button
              type="button"
              onClick={() => removeFilter("q")}
              className={chipClass(true)}
            >
              &quot;{q}&quot; <X size={16} />
            </button>
          )}
          {category && (
            <button
              type="button"
              onClick={() => removeFilter("category")}
              className={chipClass(true)}
            >
              {CATEGORY_LABEL_MAP.get(category) ?? category} <X size={16} />
            </button>
          )}
          {status && (
            <button
              type="button"
              onClick={() => removeFilter("status")}
              className={chipClass(true)}
            >
              {STATUS_LABELS.get(status) ?? status} <X size={16} />
            </button>
          )}
          <button
            type="button"
            onClick={() => { navigate("/contracts"); }}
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
              title={op.formValues?.title || "Untitled contract"}
              subtitle={op.formValues?.provider}
              editHref={`/contracts/new?pendingOpId=${op.id}`}
              onDeleted={refreshPending}
            />
          ))}
        </div>
      )}

      {contracts.length === 0 ? (
        pendingOps.length === 0 && (
          <div className={emptyStateClass("flex flex-col items-center gap-3")}>
            <p className="text-sm text-muted">
              {filtered
                ? "No contracts match your search or filters."
                : "No contracts yet. Add one manually, or upload a document and we'll fill in the details."}
            </p>
            {!filtered && <TrashHint count={trashCount} singular="contract" plural="contracts" />}
            {!filtered && canWrite && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Link href="/contracts/new" className={buttonClass("primary")}>
                  <Plus size={16} />
                  Add contract
                </Link>
                <Link href={uploadHref("/contracts")} className={buttonClass("secondary")}>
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
            caption="Contracts"
            labels={TABLE_LABELS}
            rows={contracts.map((contract) => contractRow(contract, due, filters, dateFormat, region))}
          />
          <div className={cn(cardGridClass, "lg:hidden")}>
            {contracts.map((contract) =>
              canWrite ? (
                <SwipeableListItem
                  key={contract.id}
                  revealAction={
                    <ConfirmForm
                      removesRow
                      action={deleteContractFromList.bind(null, contract.id)}
                      undo={{ action: restoreContract.bind(null, contract.id) }}
                      confirmText={`Delete this contract? Its documents are kept, and you can restore it within 30 days from Household settings → Recently deleted.`}
                      ariaLabel={`Delete ${contract.title}`}
                      className="flex h-full w-full flex-col items-center justify-center gap-1 bg-danger text-xs font-medium text-danger-foreground"
                      offline={{ entity: "contract", entityId: contract.id, label: `Delete contract: ${contract.title}` }}
                    >
                      <Trash2 size={16} />
                      Delete
                    </ConfirmForm>
                  }
                >
                  <ContractCard
                    contract={contract}
                    due={due}
                    dateFormat={dateFormat}
                    region={region}
                    missing={filters.missingDetails ? contractMissingParts(contract) : undefined}
                  />
                </SwipeableListItem>
              ) : (
                <ContractCard
                  key={contract.id}
                  contract={contract}
                  due={due}
                  dateFormat={dateFormat}
                  region={region}
                  missing={filters.missingDetails ? contractMissingParts(contract) : undefined}
                />
              ),
            )}
          </div>
        </>
      )}
    </PageShell>
  );
}
