"use client";

import { Timestamp } from "@/components/Timestamp";
import { useEffect, useRef, useState } from "react";
import { FileText, X, Loader2, AlertTriangle, Copy } from "lucide-react";
import Link from "next/link";
import {
  classifyInboxDocument,
  discardInboxDocument,
  keepInboxDocumentSeparate,
  attachInboxDocumentAsVersion,
} from "@/lib/actions/import";
import { billingLabel, contractCategoryChoices, humanFileSize, RENEWAL_LABELS } from "@/lib/utils";
import { BILLING_FREQUENCIES } from "@/lib/validation/contract";
import { INVENTORY_ITEM_CATEGORIES } from "@/lib/validation/inventory";
import { showToast } from "@/components/Toast";
import { useCanWrite } from "@/components/CanWriteProvider";
import { BillingFrequencyNote, EndDateNote, lacksBillingFrequency } from "@/components/EndDateNote";
import { LinkedToField } from "@/components/LinkedToField";
import { WarrantyLengthOffer } from "@/components/WarrantyLengthOffer";
import { extractionMessage, isAiExtractionSource } from "@/lib/autoFillHighlight";
import { keepTyped, scanFailureMessage } from "@/lib/documents/scanFailure";
import { extractionReviewedOnSave, scannedFieldCount } from "@/lib/documents/extractionConfirmation";
import { DateInput } from "@/components/DateInput";
import { Card } from "@/components/ui/Card";
import { DocumentPreviewButton } from "@/components/DocumentPreviewButton";
import { Banner } from "@/components/ui/Banner";
import { CurrencyOptions } from "@/components/CurrencySelect";
import { countScannedFields } from "@/lib/documents/scannedCurrency";
import { InboxFileOntoPicker } from "@/components/InboxFileOntoPicker";
import { inboxFileTargetLabels, isInboxFileKind } from "@/lib/documents/inboxFileKinds";
import type { SearchTextKind } from "@/lib/documents/documentText";
import { buttonClass, chipClass, emptyStateClass, pillClass, inputClass, reviewFieldClass, tapAreaClass } from "@/lib/ui";

export type InboxDocumentStatus =
  | "NEEDS_CLASSIFICATION"
  | "NEEDS_REVIEW"
  | "EXTRACTION_FAILED"
  | "POSSIBLE_DUPLICATE";

export interface DuplicateMatch {
  kind: string;
  filename: string;
  ownerHref: string | null;
  ownerId: string | null;
  docId: string;
}

const STATUS_LABELS: Record<InboxDocumentStatus, string> = {
  NEEDS_CLASSIFICATION: "Not classified",
  NEEDS_REVIEW: "Ready to file",
  EXTRACTION_FAILED: "Extraction failed",
  POSSIBLE_DUPLICATE: "Possible duplicate",
};

const KIND_LABELS: Record<string, string> = {
  CONTRACT: "a contract",
  PRODUCT: "a warranty",
  TRIP_SEGMENT: "a trip",
  RENTAL_STATEMENT: "a rental statement",
  HOME_ITEM: "a maintenance record",
  VEHICLE_ITEM: "a service record",
  INVENTORY_ITEM: "an item",
  ITEM: "an item",
  TRADE: "a wealth trade",
  INBOX: "another unfiled document",
};

const INVENTORY_CATEGORY_LABELS: Record<string, string> = {
  APPLIANCE: "Appliance",
  ELECTRONICS: "Electronics",
  FURNITURE: "Furniture",
  TOOL: "Tool",
  CLOTHING: "Clothing",
  SPORTING: "Sporting",
  BOOK: "Book",
  MEDIA: "Media",
  OTHER: "Other",
};

type EntityType = "CONTRACT" | "PRODUCT" | "INVENTORY";

const STATUS_LABEL_MAP = new Map<string, string>(Object.entries(STATUS_LABELS));
const KIND_LABEL_MAP = new Map<string, string>(Object.entries(KIND_LABELS));
const GUESSED_TYPE_LABELS = new Map<string, string>([
  ["CONTRACT", "contract"],
  ["PRODUCT", "product"],
  ["INVENTORY", "item"],
]);

function ReadOnlyInboxList({ docs }: { docs: InboxDocSummary[] }) {
  return (
    <ul className="space-y-3">
      {docs.map((doc) => (
        <Card key={doc.id} as="li" className="space-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <a href={doc.downloadHref} className={`flex min-w-0 items-center gap-2 hover:underline ${tapAreaClass}`}>
              <FileText size={16} className="shrink-0 text-muted" />
              <span className="min-w-0 truncate text-sm font-medium">{doc.filename}</span>
            </a>
            {/* #403 — let long "via email from" addresses wrap instead of
                overflowing the card. */}
            <span className="min-w-0 text-xs break-words text-muted">
              {humanFileSize(doc.size)} · <Timestamp value={doc.uploadedAt} />
              {doc.fromAddress && ` · via email from ${doc.fromAddress}`}
            </span>
          </div>
          <p className="text-xs text-muted">
            {STATUS_LABEL_MAP.get(doc.status) ?? doc.status}
            {doc.guessedType && ` · looks like a ${GUESSED_TYPE_LABELS.get(doc.guessedType) ?? "record"}`}
          </p>
          {doc.duplicateOf.length > 0 && (
            <ul className="space-y-0.5 text-xs">
              {doc.duplicateOf.map((match) => (
                <li key={match.docId} className="text-muted">
                  Matches {KIND_LABEL_MAP.get(match.kind) ?? match.kind}:{" "}
                  {match.ownerHref ? (
                    <Link href={match.ownerHref} className="font-medium text-accent hover:underline">
                      {match.filename}
                    </Link>
                  ) : (
                    <span className="font-medium text-foreground">{match.filename}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
    </ul>
  );
}

export interface InboxDocSummary {
  id: string;
  filename: string;
  size: number;
  mimeType: string;
  uploadedAt: string;
  downloadHref: string;
  // Set for documents ingested by email (#195) — never for web uploads.
  fromAddress?: string | null;
  guessedType?: EntityType | null;
  status: InboxDocumentStatus;
  duplicateOf: DuplicateMatch[];
}
type ExtractionSource = "byok" | "heuristic" | "llm" | "none";

interface ContractFields {
  title: string;
  provider: string;
  category: string;
  cost: string;
  billingFrequency: string;
  renewalType: string;
  startDate: string;
  endDate: string;
}
interface ProductFields {
  description: string;
  manufacturer: string;
  price: string;
  purchaseDate: string;
  warrantyEndDate: string;
  model: string;
  serialNumber: string;
  vendor: string;
}

type ProductAutoFilled = Partial<Record<keyof ProductFields, boolean>>;

// #788 — read by the scan, so shown and saved with the rest.
const PRODUCT_DETAIL_FIELDS = [
  { key: "model", label: "Model", value: (p: ProductFields) => p.model, filled: (a: ProductAutoFilled) => a.model },
  { key: "serialNumber", label: "Serial number", value: (p: ProductFields) => p.serialNumber, filled: (a: ProductAutoFilled) => a.serialNumber },
  { key: "vendor", label: "Vendor / retailer", value: (p: ProductFields) => p.vendor, filled: (a: ProductAutoFilled) => a.vendor },
] as const;

interface InventoryFields {
  label: string;
  category: string;
  brand: string;
  purchasePrice: string;
}

interface RowState {
  status: "scanning" | "ready" | "saving" | "error";
  type: EntityType;
  error?: string;
  scanMessage?: string;
  /** #827 — the types whose last scan was refused or failed, so it can be run again. */
  failedScans: EntityType[];
  source?: ExtractionSource;
  // #359 — the person changed a field or link on this row before saving.
  edited?: boolean;
  /** #817 — the one the person picked; until then see currencyOf. */
  currency?: string;
  /** #920 — the scanned amount's, when the document said which. */
  scannedCurrency?: string;
  contract: ContractFields;
  /** #581 — set while the row files onto an existing record of this kind instead. */
  fileOnto?: SearchTextKind;
  // #327 — link a filed policy/warranty to a home or vehicle during review.
  // Kept outside ContractFields/ProductFields since it's a user selection,
  // not an extracted field (appendReviewFields only tracks the latter).
  contractPropertyId: string;
  contractVehicleId: string;
  product: ProductFields;
  /** #788 — a scanned warranty length, offered as an end date. */
  warrantyMonths?: string;
  productPropertyId: string;
  inventory: InventoryFields;
  contractAutoFilled: Partial<Record<keyof ContractFields, boolean>>;
  productAutoFilled: ProductAutoFilled;
  inventoryAutoFilled: Partial<Record<keyof InventoryFields, boolean>>;
}

/** The row's currency: the one picked, else the scanned amount's, else the member's own (#920). */
function currencyOf(row: RowState, own: string): string {
  return row.currency ?? row.scannedCurrency ?? own;
}

function currencyIsScanned(row: RowState): boolean {
  return row.currency === undefined && row.scannedCurrency !== undefined;
}

function emptyRowState(initialType: EntityType = "CONTRACT"): RowState {
  return {
    status: "scanning",
    type: initialType,
    failedScans: [],
    contract: { title: "", provider: "", category: "OTHER", cost: "", billingFrequency: "", renewalType: "MANUAL_RENEWAL", startDate: "", endDate: "" },
    contractPropertyId: "",
    contractVehicleId: "",
    product: { description: "", manufacturer: "", price: "", purchaseDate: "", warrantyEndDate: "", model: "", serialNumber: "", vendor: "" },
    productPropertyId: "",
    inventory: { label: "", category: "OTHER", brand: "", purchasePrice: "" },
    contractAutoFilled: {},
    productAutoFilled: {},
    inventoryAutoFilled: {},
  };
}

// Heuristic hits get the accent color, AI-suggested values (BYOK/local LLM)
// get neutral grey instead — same distinction as ContractForm's markAutoFilled,
// so a reviewer can tell pattern-matched fields from model-inferred ones
// at a glance (#172).
function fieldClass(autoFilled?: boolean, isAi?: boolean) {
  return reviewFieldClass(autoFilled ? (isAi ? "ai" : "extracted") : "none");
}

function appendReviewFields(
  formData: FormData,
  fields: ContractFields | ProductFields | InventoryFields,
  autoFilled: Partial<Record<string, boolean>>,
  source: ExtractionSource | undefined,
) {
  const effectiveSource = source ?? "none";
  const reviewFields = Object.entries(autoFilled)
    .filter(([, used]) => used)
    .map(([fieldName]) => ({
      fieldName,
      value: fields[fieldName as keyof typeof fields] ?? "",
      source: effectiveSource,
      confidence: effectiveSource === "none" ? 0 : effectiveSource === "heuristic" ? 0.7 : 0.85,
    }));
  if (reviewFields.length > 0) {
    formData.append("extractionReviewFields", JSON.stringify(reviewFields));
  }
}

// #199 — lets a household with many pending documents jump straight to e.g.
// "possible duplicate" instead of scanning past everything else.
function FilterChip({
  label,
  count,
  active,
  onClick,
}: {
  label: string;
  count: number;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={chipClass(active)}
    >
      {label} ({count})
    </button>
  );
}

const ROW_FIELD_WRAPPER = "space-y-0.5";
const ROW_FIELD_LABEL = "flex items-center gap-1 text-xs font-medium text-muted";

function RowField({
  label,
  htmlFor,
  autoFilled,
  isAi,
  children,
}: {
  label: string;
  htmlFor: string;
  autoFilled?: boolean;
  isAi?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={ROW_FIELD_WRAPPER}>
      <label htmlFor={htmlFor} className={ROW_FIELD_LABEL}>
        {label}
        {autoFilled && (
          <>
            {/* #290: a colour tint/ring alone doesn't reach a screen reader
                or a colour-blind reviewer — this badge and the sr-only text
                that follows it do. */}
            <span
              aria-hidden="true"
              className={pillClass(isAi ? "neutral" : "accent")}
            >
              Auto
            </span>
            <span className="sr-only">(auto-filled from the document. Review it before saving.)</span>
          </>
        )}
      </label>
      {children}
    </div>
  );
}

type AutoFilled = Partial<Record<string, boolean>>;
type ScanAnswer = Awaited<ReturnType<typeof previewFields>>;

/** What a scan's answer changes on its row. */
function scannedRow(row: RowState, type: EntityType, filename: string, answer: ScanAnswer, rescan: boolean): Partial<RowState> {
  const fields: Partial<Record<string, string>> = answer.fields;
  const { source, textUnavailable, failure } = answer;
  const failedBefore = row.failedScans.includes(type);
  // Asked to scan a row that was already filled in, and couldn't: leave it be.
  if (rescan && !failedBefore && failure !== undefined) return { status: "ready", scanMessage: failure };
  const untouched = emptyRowState();
  const baseName = filename.replace(/\.[^.]+$/, "");
  // A repeat scan keeps what the person typed (#827). Otherwise the scan
  // replaces the fields, as when the type changes.
  const keep = <F extends object>(current: F, before: F, scanned: F, found: AutoFilled, wasAutoFilled: AutoFilled) => {
    // Only what the scan filled in, so that false always means a person's edit.
    const autoFilled: AutoFilled = Object.fromEntries(Object.entries(found).filter(([, filled]) => filled));
    if (!failedBefore && !rescan) return { values: scanned, autoFilled };
    return keepTyped(current, before, scanned, autoFilled, wasAutoFilled);
  };
  // An amount the person corrected keeps the currency shown beside it (#920).
  const currencyFor = (amount: string, scanned?: boolean) => {
    if (scanned) return fields.currency;
    return rescan && amount ? row.scannedCurrency : undefined;
  };
  const base = {
    status: "ready" as const,
    source,
    failedScans: [...row.failedScans.filter((t) => t !== type), ...(failure === undefined ? [] : [type])],
    scanMessage: failure ?? extractionMessage(source, countScannedFields(fields), textUnavailable),
  };
  if (type === "CONTRACT") {
    const { values, autoFilled } = keep(
      row.contract,
      { ...untouched.contract, title: baseName },
      {
        title: fields.title ?? baseName,
        provider: fields.provider ?? "",
        category: "OTHER",
        cost: fields.cost ?? "",
        billingFrequency: fields.billingFrequency ?? "",
        renewalType: "MANUAL_RENEWAL",
        startDate: fields.startDate ?? "",
        endDate: fields.endDate ?? "",
      },
      {
        title: Boolean(fields.title),
        provider: Boolean(fields.provider),
        cost: Boolean(fields.cost),
        billingFrequency: Boolean(fields.billingFrequency),
        startDate: Boolean(fields.startDate),
        endDate: Boolean(fields.endDate),
      },
      row.contractAutoFilled,
    );
    return { ...base, contract: values, contractAutoFilled: autoFilled, scannedCurrency: currencyFor(values.cost, autoFilled.cost) };
  }
  if (type === "PRODUCT") {
    const { values, autoFilled } = keep(
      row.product,
      { ...untouched.product, description: baseName },
      {
        description: fields.description ?? baseName,
        manufacturer: fields.manufacturer ?? "",
        price: fields.price ?? "",
        purchaseDate: fields.purchaseDate ?? "",
        warrantyEndDate: fields.warrantyEndDate ?? "",
        model: fields.model ?? "",
        serialNumber: fields.serialNumber ?? "",
        vendor: fields.vendor ?? "",
      },
      {
        description: Boolean(fields.description),
        manufacturer: Boolean(fields.manufacturer),
        price: Boolean(fields.price),
        purchaseDate: Boolean(fields.purchaseDate),
        warrantyEndDate: Boolean(fields.warrantyEndDate),
        model: Boolean(fields.model),
        serialNumber: Boolean(fields.serialNumber),
        vendor: Boolean(fields.vendor),
      },
      row.productAutoFilled,
    );
    return { ...base, product: values, warrantyMonths: fields.warrantyMonths, productAutoFilled: autoFilled, scannedCurrency: currencyFor(values.price, autoFilled.price) };
  }
  const { values, autoFilled } = keep(
    row.inventory,
    { ...untouched.inventory, label: baseName },
    {
      label: fields.label ?? baseName,
      category: fields.category ?? "OTHER",
      brand: fields.brand ?? "",
      purchasePrice: fields.purchasePrice ?? "",
    },
    {
      label: Boolean(fields.label),
      category: Boolean(fields.category),
      brand: Boolean(fields.brand),
      purchasePrice: Boolean(fields.purchasePrice),
    },
    row.inventoryAutoFilled,
  );
  return { ...base, inventory: values, inventoryAutoFilled: autoFilled, scannedCurrency: currencyFor(values.purchasePrice, autoFilled.purchasePrice) };
}

async function previewFields(docId: string, type: EntityType, rescan: boolean) {
  const res = await fetch(`/api/documents/inbox/${docId}/extract`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target: type, rescan }),
  }).catch(() => undefined);
  if (!res?.ok) {
    return { fields: {}, source: "none" as ExtractionSource, failure: scanFailureMessage(res) };
  }
  const data = (await res.json()) as {
    fields: Partial<Record<string, string>>;
    source?: ExtractionSource;
    textUnavailable?: boolean;
  };
  return {
    fields: data.fields,
    source: data.source ?? "none",
    textUnavailable: data.textUnavailable === true,
  };
}

export function InboxReviewClient({
  docs,
  inventoryEnabled,
  fileOntoKinds = [],
  properties = [],
  vehicles = [],
  homeEnabled = false,
  vehiclesEnabled = false,
  defaultCurrency,
}: {
  defaultCurrency: string;
  docs: InboxDocSummary[];
  inventoryEnabled: boolean;
  /** #581 — the kinds of existing record a Document can be filed onto: only enabled modules'. */
  fileOntoKinds?: SearchTextKind[];
  properties?: { id: string; label: string }[];
  vehicles?: { id: string; label: string }[];
  homeEnabled?: boolean;
  vehiclesEnabled?: boolean;
}) {
  const [visibleIds, setVisibleIds] = useState(() => docs.map((d) => d.id));
  const [rows, setRows] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(docs.map((d) => [d.id, emptyRowState(d.guessedType ?? "CONTRACT")])),
  );
  const [statusFilter, setStatusFilter] = useState<InboxDocumentStatus | "ALL">("ALL");
  // Rows the user explicitly chose "keep as separate" for this session —
  // the server row's status flips too (keepInboxDocumentSeparate), but this
  // client component doesn't re-fetch props on that revalidatePath, so the
  // duplicate panel needs its own override to switch to the classify form
  // immediately instead of waiting for the next full page load.
  const [keptSeparate, setKeptSeparate] = useState<Set<string>>(new Set());
  const [attaching, setAttaching] = useState<Set<string>>(new Set());
  const canWrite = useCanWrite();
  // The pre-fill scan runs once, on mount, with the first render's values:
  // re-running when `docs` or `scan` change identity would rescan every row
  // and overwrite what the member has typed. The ref is emptied once used,
  // because React's development mode runs the effect twice.
  const initialScan = useRef<{ docs: typeof docs; canWrite: boolean; scan: typeof scan } | null>({ docs, canWrite, scan });

  useEffect(() => {
    if (!initialScan.current) return;
    const { docs, canWrite, scan } = initialScan.current;
    initialScan.current = null;
    // A read-only member can't file anything, so there's nothing to pre-fill.
    if (!canWrite) return;
    // Deferred one tick so the initial scan (which sets state) isn't a
    // direct call from the effect body — rows already start in "scanning"
    // via emptyRowState(), this just kicks off the actual fetches. Scans
    // with the email-ingestion type guess when there is one (#195), instead
    // of always defaulting to Contract.
    queueMicrotask(() => {
      for (const doc of docs) {
        scan(doc.id, doc.guessedType ?? "CONTRACT", doc.filename);
      }
    });
  }, []);

  function updateRow(id: string, patch: Partial<RowState>) {
    setRows((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  // #359 — a change the person made to a row (not the scan filling it in):
  // a row someone has worked on saves as reviewed.
  function editRow(id: string, patch: Partial<RowState>) {
    updateRow(id, { ...patch, edited: true });
  }

  // Counts each row's scans. Only the newest may fill the row in: an older one
  // that answers late would overwrite what the member has typed since.
  const scanCounts = useRef(new Map<string, number>());

  // `rescan` is the person asking for a new scan; otherwise the server may
  // answer from the last one (#798).
  async function scan(id: string, type: EntityType, filename: string, rescan = false) {
    const scanNumber = (scanCounts.current.get(id) ?? 0) + 1;
    scanCounts.current.set(id, scanNumber);
    updateRow(id, { status: "scanning" });
    const answer = await previewFields(id, type, rescan);
    if (scanCounts.current.get(id) !== scanNumber) return;
    setRows((prev) =>
      Object.fromEntries(
        Object.entries(prev).map(([rowId, row]) => [
          rowId,
          rowId === id ? { ...row, ...scannedRow(row, type, filename, answer, rescan) } : row,
        ]),
      ),
    );
  }

  async function classify(doc: InboxDocSummary) {
    const row = rows[doc.id];
    updateRow(doc.id, { status: "saving", error: undefined });
    const fields = new FormData();
    fields.append("currency", currencyOf(row, defaultCurrency));
    if (row.type === "CONTRACT") {
      fields.append("title", row.contract.title);
      fields.append("provider", row.contract.provider);
      fields.append("category", row.contract.category);
      fields.append("renewalType", row.contract.renewalType);
      fields.append("cost", row.contract.cost);
      fields.append("billingFrequency", row.contract.billingFrequency);
      fields.append("startDate", row.contract.startDate);
      fields.append("endDate", row.contract.endDate);
      if (row.contractPropertyId) fields.append("propertyId", row.contractPropertyId);
      if (row.contractVehicleId) fields.append("vehicleId", row.contractVehicleId);
      fields.append("extractionUsed", Object.values(row.contractAutoFilled).some(Boolean) ? "1" : "0");
      fields.append(
        "confirmExtraction",
        extractionReviewedOnSave({
          edited: row.edited === true,
          source: row.source ?? "none",
          autoFilledCount: scannedFieldCount(row.contractAutoFilled),
        })
          ? "1"
          : "0",
      );
      appendReviewFields(fields, row.contract, row.contractAutoFilled, row.source);
    } else if (row.type === "PRODUCT") {
      fields.append("description", row.product.description);
      fields.append("manufacturer", row.product.manufacturer);
      fields.append("price", row.product.price);
      fields.append("purchaseDate", row.product.purchaseDate);
      fields.append("warrantyEndDate", row.product.warrantyEndDate);
      for (const { key, value } of PRODUCT_DETAIL_FIELDS) fields.append(key, value(row.product));
      if (row.productPropertyId) fields.append("propertyId", row.productPropertyId);
      fields.append("extractionUsed", Object.values(row.productAutoFilled).some(Boolean) ? "1" : "0");
      fields.append(
        "confirmExtraction",
        extractionReviewedOnSave({
          edited: row.edited === true,
          source: row.source ?? "none",
          autoFilledCount: scannedFieldCount(row.productAutoFilled),
        })
          ? "1"
          : "0",
      );
      appendReviewFields(fields, row.product, row.productAutoFilled, row.source);
    } else {
      fields.append("label", row.inventory.label);
      fields.append("category", row.inventory.category);
      fields.append("brand", row.inventory.brand);
      fields.append("purchasePrice", row.inventory.purchasePrice);
    }

    const result = await classifyInboxDocument(doc.id, row.type, fields);
    if (result.error) {
      updateRow(doc.id, { status: "error", error: result.error });
      showToast(`${doc.filename}: ${result.error}`, "error");
    } else {
      showToast(`Filed ${doc.filename}`);
      setVisibleIds((prev) => prev.filter((id) => id !== doc.id));
    }
  }

  async function discard(doc: InboxDocSummary) {
    const result = await discardInboxDocument(doc.id);
    if (result.error) {
      showToast(`${doc.filename}: ${result.error}`, "error");
    } else {
      showToast(`Discarded ${doc.filename}`);
      setVisibleIds((prev) => prev.filter((id) => id !== doc.id));
    }
  }

  async function keepSeparate(doc: InboxDocSummary) {
    const result = await keepInboxDocumentSeparate(doc.id);
    if (result.error) {
      showToast(`${doc.filename}: ${result.error}`, "error");
    } else {
      setKeptSeparate((prev) => new Set(prev).add(doc.id));
    }
  }

  async function attachAsVersion(doc: InboxDocSummary, match: DuplicateMatch) {
    if (!match.ownerId) return;
    const targetKind = match.kind as "CONTRACT" | "PRODUCT" | "INVENTORY_ITEM" | "ITEM";
    setAttaching((prev) => new Set(prev).add(doc.id));
    const result = await attachInboxDocumentAsVersion(doc.id, targetKind, match.ownerId, match.docId);
    setAttaching((prev) => {
      const next = new Set(prev);
      next.delete(doc.id);
      return next;
    });
    if (result.error) {
      showToast(`${doc.filename}: ${result.error}`, "error");
    } else {
      showToast(`Attached ${doc.filename} as a new version`);
      setVisibleIds((prev) => prev.filter((id) => id !== doc.id));
    }
  }

  const remainingDocs = docs.filter((d) => visibleIds.includes(d.id));
  const visibleDocs = remainingDocs.filter(
    (d) => statusFilter === "ALL" || d.status === statusFilter,
  );

  if (remainingDocs.length === 0) {
    return (
      <p className={emptyStateClass()}>
        Nothing in the Inbox.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {remainingDocs.length > 1 && (
        <div className="flex flex-wrap gap-2">
          <FilterChip
            label="All"
            count={remainingDocs.length}
            active={statusFilter === "ALL"}
            onClick={() => setStatusFilter("ALL")}
          />
          {(Object.keys(STATUS_LABELS) as InboxDocumentStatus[]).map((s) => {
            const count = remainingDocs.filter((d) => d.status === s).length;
            if (count === 0) return null;
            return (
              <FilterChip
                key={s}
                label={STATUS_LABELS[s]}
                count={count}
                active={statusFilter === s}
                onClick={() => setStatusFilter(s)}
              />
            );
          })}
        </div>
      )}

      {visibleDocs.length === 0 && (
        <p className={emptyStateClass()}>
          No documents match this filter.
        </p>
      )}

      {/* #400 — read-only members see what's waiting, and can filter it, as
          plain text: no classify fields, Save or Discard. */}
      {!canWrite && visibleDocs.length > 0 && <ReadOnlyInboxList docs={visibleDocs} />}

      {canWrite && visibleDocs.map((doc) => {
        const row = rows[doc.id];
        if (!row) return null;
        const rowIsAi = row.source != null && isAiExtractionSource(row.source);
        // Title/description/label always fall back to the filename, and
        // category always has a select default — provider is the only field
        // across all three entity types that can genuinely be missing at
        // save time (#171).
        const missingRequired =
          row.type === "CONTRACT" && !row.contract.provider.trim() ? ["Provider"] : [];
        const isDuplicatePending = doc.status === "POSSIBLE_DUPLICATE" && !keptSeparate.has(doc.id);
        const isAttaching = attaching.has(doc.id);
        // #581 — the scan and its form are for a new record; filing onto an
        // existing one shows the record picker instead.
        const showForm = !isDuplicatePending && !row.fileOnto;
        return (
          <Card key={doc.id}>
            {/* #403 — header and type select shared one flex line; at 390px
                the shrink-0 "via email from …" metadata slid under the select.
                Stack them below sm and let the metadata wrap instead. */}
            <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-center sm:gap-2">
                <a href={doc.downloadHref} className={`flex min-w-0 items-center gap-2 hover:underline ${tapAreaClass}`}>
                  <FileText size={16} className="shrink-0 text-muted" />
                  <span className="min-w-0 truncate text-sm font-medium">{doc.filename}</span>
                </a>
                <span className="min-w-0 text-xs break-words text-muted">
                  {humanFileSize(doc.size)} · <Timestamp value={doc.uploadedAt} />
                  {doc.fromAddress && ` · via email from ${doc.fromAddress}`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <select
                  aria-label={`File ${doc.filename} as`}
                  value={row.fileOnto ?? row.type}
                  disabled={row.status === "scanning" || row.status === "saving"}
                  onChange={(e) => {
                    if (isInboxFileKind(e.target.value)) {
                      updateRow(doc.id, { fileOnto: e.target.value, error: undefined });
                      return;
                    }
                    const type = e.target.value as EntityType;
                    // Back to the type the form already holds: its values
                    // stay, and nothing is scanned again.
                    if (row.fileOnto && type === row.type) {
                      updateRow(doc.id, { fileOnto: undefined });
                      return;
                    }
                    updateRow(doc.id, { type, fileOnto: undefined });
                    scan(doc.id, type, doc.filename);
                  }}
                  className={inputClass}
                >
                  <option value="CONTRACT">Contract</option>
                  <option value="PRODUCT">Warranty</option>
                  {inventoryEnabled && <option value="INVENTORY">Item</option>}
                  {fileOntoKinds.length > 0 && !isDuplicatePending && (
                    <optgroup label="Add to an existing">
                      {fileOntoKinds.map((kind) => (
                        <option key={kind} value={kind}>
                          {inboxFileTargetLabels(kind).record}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <button
                  type="button"
                  onClick={() => discard(doc)}
                  aria-label={`Discard ${doc.filename}`}
                  className={buttonClass("quiet", { icon: true }, "text-muted hover:text-danger")}
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* #942 — the file, over the form, to check the scanned values against. */}
            <div className="mb-3 empty:hidden">
              <DocumentPreviewButton
                href={doc.downloadHref}
                filename={doc.filename}
                mimeType={doc.mimeType}
                label="View document"
              />
            </div>

            {isDuplicatePending && (
              <Banner tone="warning" className="space-y-2">
                <p className="flex items-center gap-1.5 text-sm font-medium text-warning">
                  <Copy size={16} />
                  This file looks identical to something already saved.
                </p>
                <ul className="space-y-1 text-sm">
                  {doc.duplicateOf.map((match) => (
                    <li key={match.docId} className="flex flex-wrap items-center gap-2">
                      <span className="text-muted">
                        Matches {KIND_LABELS[match.kind] ?? match.kind}:{" "}
                      </span>
                      {match.ownerHref ? (
                        <Link href={match.ownerHref} className="font-medium text-accent hover:underline pointer-coarse:inline-block pointer-coarse:min-w-11 pointer-coarse:py-3">
                          {match.filename}
                        </Link>
                      ) : (
                        <span className="font-medium">{match.filename}</span>
                      )}
                      {match.ownerHref && match.ownerId && (
                        <button
                          type="button"
                          disabled={isAttaching}
                          onClick={() => attachAsVersion(doc, match)}
                          className={buttonClass("secondary")}
                        >
                          {isAttaching ? "Attaching…" : "Attach as new version"}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => keepSeparate(doc)}
                    className={buttonClass("secondary")}
                  >
                    Keep as separate document
                  </button>
                </div>
              </Banner>
            )}

            {!isDuplicatePending && row.fileOnto && (
              <InboxFileOntoPicker
                inboxId={doc.id}
                filename={doc.filename}
                kind={row.fileOnto}
                onFiling={(filing) => {
                  updateRow(doc.id, { status: filing ? "saving" : "ready" });
                }}
                onFiled={() => {
                  setVisibleIds((prev) => prev.filter((id) => id !== doc.id));
                }}
              />
            )}

            {showForm && row.status === "scanning" && (
              <p role="status" className="flex items-center gap-2 text-sm text-muted">
                <Loader2 size={16} className="animate-spin" /> Scanning…
              </p>
            )}

            {showForm && row.scanMessage && row.status !== "scanning" && (
              <p role="status" aria-live="polite" className="mb-2 text-xs text-muted">
                {row.scanMessage}
              </p>
            )}

            {showForm && (row.status === "ready" || row.status === "error") && (
              <button
                type="button"
                onClick={() => void scan(doc.id, row.type, doc.filename, true)}
                className={buttonClass(row.failedScans.includes(row.type) ? "secondary" : "quiet", {}, "mb-2")}
              >
                {row.failedScans.includes(row.type) ? "Scan again" : "Repeat scan"}
              </button>
            )}

            {showForm && row.status !== "scanning" && missingRequired.length > 0 && (
              <p className="mb-2 flex items-center gap-1 text-xs font-medium text-warning">
                <AlertTriangle size={16} />
                Missing required: {missingRequired.join(", ")}
              </p>
            )}

            {showForm &&
              (row.status === "ready" || row.status === "saving" || row.status === "error") &&
              row.type === "CONTRACT" && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <RowField label="Title" htmlFor={`${doc.id}-title`} autoFilled={row.contractAutoFilled.title} isAi={rowIsAi}>
                    <input
                      id={`${doc.id}-title`}
                      value={row.contract.title}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          contract: { ...row.contract, title: e.target.value },
                          contractAutoFilled: { ...row.contractAutoFilled, title: false },
                        });
                      }}
                      className={fieldClass(row.contractAutoFilled.title, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="Provider" htmlFor={`${doc.id}-provider`} autoFilled={row.contractAutoFilled.provider} isAi={rowIsAi}>
                    <input
                      id={`${doc.id}-provider`}
                      value={row.contract.provider}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          contract: { ...row.contract, provider: e.target.value },
                          contractAutoFilled: { ...row.contractAutoFilled, provider: false },
                        });
                      }}
                      className={fieldClass(row.contractAutoFilled.provider, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="Category" htmlFor={`${doc.id}-category`}>
                    <select
                      id={`${doc.id}-category`}
                      value={row.contract.category}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, { contract: { ...row.contract, category: e.target.value } });
                      }}
                      className={fieldClass(false)}
                    >
                      {contractCategoryChoices().map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </RowField>
                  <RowField label="Cost" htmlFor={`${doc.id}-cost`} autoFilled={row.contractAutoFilled.cost} isAi={rowIsAi}>
                    <input
                      id={`${doc.id}-cost`}
                      value={row.contract.cost}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          contract: { ...row.contract, cost: e.target.value },
                          contractAutoFilled: { ...row.contractAutoFilled, cost: false },
                        });
                      }}
                      inputMode="decimal"
                      className={fieldClass(row.contractAutoFilled.cost, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="Currency" htmlFor={`${doc.id}-currency`} autoFilled={currencyIsScanned(row)} isAi={rowIsAi}>
                    <select
                      id={`${doc.id}-currency`}
                      value={currencyOf(row, defaultCurrency)}
                      disabled={row.status === "saving"}
                      onChange={(e) => { editRow(doc.id, { currency: e.target.value }); }}
                      className={fieldClass(currencyIsScanned(row), rowIsAi)}
                    >
                      <CurrencyOptions current={currencyOf(row, defaultCurrency)} />
                    </select>
                  </RowField>
                  <RowField
                    label="Billing frequency"
                    htmlFor={`${doc.id}-billingFrequency`}
                    autoFilled={row.contractAutoFilled.billingFrequency}
                    isAi={rowIsAi}
                  >
                    <select
                      id={`${doc.id}-billingFrequency`}
                      aria-describedby={lacksBillingFrequency(row.contract.cost, row.contract.billingFrequency) ? `${doc.id}-billingFrequency-note` : undefined}
                      value={row.contract.billingFrequency}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          contract: { ...row.contract, billingFrequency: e.target.value },
                          contractAutoFilled: { ...row.contractAutoFilled, billingFrequency: false },
                        });
                      }}
                      className={fieldClass(row.contractAutoFilled.billingFrequency, rowIsAi)}
                    >
                      <option value="">Not set</option>
                      {BILLING_FREQUENCIES.map((value) => (
                        <option key={value} value={value}>
                          {billingLabel(value)}
                        </option>
                      ))}
                    </select>
                    {lacksBillingFrequency(row.contract.cost, row.contract.billingFrequency) && <BillingFrequencyNote id={`${doc.id}-billingFrequency-note`} />}
                  </RowField>
                  <RowField label="Renewal type" htmlFor={`${doc.id}-renewalType`}>
                    <select
                      id={`${doc.id}-renewalType`}
                      value={row.contract.renewalType}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, { contract: { ...row.contract, renewalType: e.target.value } });
                      }}
                      className={fieldClass(false)}
                    >
                      {Object.entries(RENEWAL_LABELS).map(([value, label]) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </RowField>
                  <RowField label="Start date" htmlFor={`${doc.id}-startDate`} autoFilled={row.contractAutoFilled.startDate} isAi={rowIsAi}>
                    <DateInput
                      id={`${doc.id}-startDate`}
                      value={row.contract.startDate}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          contract: { ...row.contract, startDate: e.target.value },
                          contractAutoFilled: { ...row.contractAutoFilled, startDate: false },
                        });
                      }}
                      className={fieldClass(row.contractAutoFilled.startDate, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="End date" htmlFor={`${doc.id}-endDate`} autoFilled={row.contractAutoFilled.endDate} isAi={rowIsAi}>
                    <DateInput
                      id={`${doc.id}-endDate`}
                      aria-describedby={row.contract.endDate ? undefined : `${doc.id}-endDate-note`}
                      value={row.contract.endDate}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          contract: { ...row.contract, endDate: e.target.value },
                          contractAutoFilled: { ...row.contractAutoFilled, endDate: false },
                        });
                      }}
                      className={fieldClass(row.contractAutoFilled.endDate, rowIsAi)}
                    />
                    {!row.contract.endDate && <EndDateNote id={`${doc.id}-endDate-note`} />}
                  </RowField>
                  <LinkedToField
                    id={`${doc.id}-contractLink`}
                    defaultValue={{ propertyId: row.contractPropertyId, vehicleId: row.contractVehicleId }}
                    properties={properties}
                    vehicles={vehicles}
                    homeEnabled={homeEnabled}
                    vehiclesEnabled={vehiclesEnabled}
                    recordNoun="contract"
                    disabled={row.status === "saving"}
                    onChange={({ propertyId, vehicleId }) => {
                      editRow(doc.id, { contractPropertyId: propertyId, contractVehicleId: vehicleId });
                    }}
                    hintLinksInNewTab
                    wrapperClassName={ROW_FIELD_WRAPPER}
                    labelClassName={ROW_FIELD_LABEL}
                    selectClassName={fieldClass(false)}
                  />
                </div>
              )}

            {showForm &&
              (row.status === "ready" || row.status === "saving" || row.status === "error") &&
              row.type === "PRODUCT" && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <RowField label="Description" htmlFor={`${doc.id}-description`} autoFilled={row.productAutoFilled.description} isAi={rowIsAi}>
                    <input
                      id={`${doc.id}-description`}
                      value={row.product.description}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          product: { ...row.product, description: e.target.value },
                          productAutoFilled: { ...row.productAutoFilled, description: false },
                        });
                      }}
                      className={fieldClass(row.productAutoFilled.description, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="Brand" htmlFor={`${doc.id}-manufacturer`} autoFilled={row.productAutoFilled.manufacturer} isAi={rowIsAi}>
                    <input
                      id={`${doc.id}-manufacturer`}
                      value={row.product.manufacturer}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          product: { ...row.product, manufacturer: e.target.value },
                          productAutoFilled: { ...row.productAutoFilled, manufacturer: false },
                        });
                      }}
                      className={fieldClass(row.productAutoFilled.manufacturer, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="Price" htmlFor={`${doc.id}-price`} autoFilled={row.productAutoFilled.price} isAi={rowIsAi}>
                    <input
                      id={`${doc.id}-price`}
                      value={row.product.price}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          product: { ...row.product, price: e.target.value },
                          productAutoFilled: { ...row.productAutoFilled, price: false },
                        });
                      }}
                      inputMode="decimal"
                      className={fieldClass(row.productAutoFilled.price, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="Currency" htmlFor={`${doc.id}-currency`} autoFilled={currencyIsScanned(row)} isAi={rowIsAi}>
                    <select
                      id={`${doc.id}-currency`}
                      value={currencyOf(row, defaultCurrency)}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, { currency: e.target.value });
                      }}
                      className={fieldClass(currencyIsScanned(row), rowIsAi)}
                    >
                      <CurrencyOptions current={currencyOf(row, defaultCurrency)} />
                    </select>
                  </RowField>
                  <RowField label="Purchase date" htmlFor={`${doc.id}-purchaseDate`} autoFilled={row.productAutoFilled.purchaseDate} isAi={rowIsAi}>
                    <DateInput
                      id={`${doc.id}-purchaseDate`}
                      value={row.product.purchaseDate}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          product: { ...row.product, purchaseDate: e.target.value },
                          productAutoFilled: { ...row.productAutoFilled, purchaseDate: false },
                        });
                      }}
                      className={fieldClass(row.productAutoFilled.purchaseDate, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="Warranty end date" htmlFor={`${doc.id}-warrantyEndDate`} autoFilled={row.productAutoFilled.warrantyEndDate} isAi={rowIsAi}>
                    <DateInput
                      id={`${doc.id}-warrantyEndDate`}
                      aria-describedby={row.product.warrantyEndDate ? undefined : `${doc.id}-warrantyEndDate-note`}
                      value={row.product.warrantyEndDate}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          product: { ...row.product, warrantyEndDate: e.target.value },
                          productAutoFilled: { ...row.productAutoFilled, warrantyEndDate: false },
                        });
                      }}
                      className={fieldClass(row.productAutoFilled.warrantyEndDate, rowIsAi)}
                    />
                    {!row.product.warrantyEndDate && <EndDateNote id={`${doc.id}-warrantyEndDate-note`} />}
                    <WarrantyLengthOffer
                      purchaseDate={row.product.purchaseDate}
                      endDate={row.product.warrantyEndDate}
                      months={row.warrantyMonths}
                      disabled={row.status === "saving"}
                      onUse={(day) => {
                        editRow(doc.id, { product: { ...row.product, warrantyEndDate: day } });
                        // The offer goes once taken: keep the keyboard's place.
                        document.getElementById(`${doc.id}-warrantyEndDate`)?.focus();
                      }}
                    />
                  </RowField>
                  {PRODUCT_DETAIL_FIELDS.map(({ key, label, value, filled }) => (
                    <RowField key={key} label={label} htmlFor={`${doc.id}-${key}`} autoFilled={filled(row.productAutoFilled)} isAi={rowIsAi}>
                      <input
                        id={`${doc.id}-${key}`}
                        value={value(row.product)}
                        disabled={row.status === "saving"}
                        onChange={(e) => {
                          editRow(doc.id, {
                            product: { ...row.product, [key]: e.target.value },
                            productAutoFilled: { ...row.productAutoFilled, [key]: false },
                          });
                        }}
                        className={fieldClass(filled(row.productAutoFilled), rowIsAi)}
                      />
                    </RowField>
                  ))}
                  <LinkedToField
                    id={`${doc.id}-productLink`}
                    defaultValue={{ propertyId: row.productPropertyId }}
                    properties={properties}
                    homeEnabled={homeEnabled}
                    recordNoun="warranty"
                    disabled={row.status === "saving"}
                    onChange={({ propertyId }) => {
                      editRow(doc.id, { productPropertyId: propertyId });
                    }}
                    hintLinksInNewTab
                    wrapperClassName={ROW_FIELD_WRAPPER}
                    labelClassName={ROW_FIELD_LABEL}
                    selectClassName={fieldClass(false)}
                  />
                </div>
              )}

            {showForm &&
              (row.status === "ready" || row.status === "saving" || row.status === "error") &&
              row.type === "INVENTORY" && (
                <div className="grid gap-2 sm:grid-cols-2">
                  <RowField label="Label" htmlFor={`${doc.id}-label`} autoFilled={row.inventoryAutoFilled.label} isAi={rowIsAi}>
                    <input
                      id={`${doc.id}-label`}
                      value={row.inventory.label}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          inventory: { ...row.inventory, label: e.target.value },
                          inventoryAutoFilled: { ...row.inventoryAutoFilled, label: false },
                        });
                      }}
                      className={fieldClass(row.inventoryAutoFilled.label, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="Brand" htmlFor={`${doc.id}-brand`} autoFilled={row.inventoryAutoFilled.brand} isAi={rowIsAi}>
                    <input
                      id={`${doc.id}-brand`}
                      value={row.inventory.brand}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          inventory: { ...row.inventory, brand: e.target.value },
                          inventoryAutoFilled: { ...row.inventoryAutoFilled, brand: false },
                        });
                      }}
                      className={fieldClass(row.inventoryAutoFilled.brand, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="Category" htmlFor={`${doc.id}-inv-category`} autoFilled={row.inventoryAutoFilled.category} isAi={rowIsAi}>
                    <select
                      id={`${doc.id}-inv-category`}
                      value={row.inventory.category}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          inventory: { ...row.inventory, category: e.target.value },
                          inventoryAutoFilled: { ...row.inventoryAutoFilled, category: false },
                        });
                      }}
                      className={fieldClass(row.inventoryAutoFilled.category, rowIsAi)}
                    >
                      {INVENTORY_ITEM_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {INVENTORY_CATEGORY_LABELS[cat] ?? cat}
                        </option>
                      ))}
                    </select>
                  </RowField>
                  <RowField label="Purchase price" htmlFor={`${doc.id}-purchasePrice`} autoFilled={row.inventoryAutoFilled.purchasePrice} isAi={rowIsAi}>
                    <input
                      id={`${doc.id}-purchasePrice`}
                      value={row.inventory.purchasePrice}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, {
                          inventory: { ...row.inventory, purchasePrice: e.target.value },
                          inventoryAutoFilled: { ...row.inventoryAutoFilled, purchasePrice: false },
                        });
                      }}
                      inputMode="decimal"
                      className={fieldClass(row.inventoryAutoFilled.purchasePrice, rowIsAi)}
                    />
                  </RowField>
                  <RowField label="Currency" htmlFor={`${doc.id}-currency`} autoFilled={currencyIsScanned(row)} isAi={rowIsAi}>
                    <select
                      id={`${doc.id}-currency`}
                      value={currencyOf(row, defaultCurrency)}
                      disabled={row.status === "saving"}
                      onChange={(e) => {
                        editRow(doc.id, { currency: e.target.value });
                      }}
                      className={fieldClass(currencyIsScanned(row), rowIsAi)}
                    >
                      <CurrencyOptions current={currencyOf(row, defaultCurrency)} />
                    </select>
                  </RowField>
                </div>
              )}

            {showForm && row.error && (
              <p className="mt-2 text-xs text-danger">{row.error}</p>
            )}

            {showForm && row.status !== "scanning" && (
              <button
                type="button"
                onClick={() => classify(doc)}
                disabled={row.status === "saving"}
                className={buttonClass("primary", {}, "mt-3")}
              >
                {row.status === "saving" ? "Saving…" : "Save"}
              </button>
            )}
          </Card>
        );
      })}
    </div>
  );
}
