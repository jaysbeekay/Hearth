"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Upload, FileText, X, Check, Loader2 } from "lucide-react";
import { importContract, importProduct, importInventoryItem, saveToInbox } from "@/lib/actions/import";
import { cn, BILLING_LABELS, CATEGORY_LABELS, RENEWAL_LABELS } from "@/lib/utils";
import { INVENTORY_ITEM_CATEGORIES } from "@/lib/validation/inventory";
import { showToast } from "@/components/Toast";
import { BillingFrequencyNote } from "@/components/BillingFrequencyNote";
import { EndDateNote, NoticePeriodNote, lacksNoticePeriod } from "@/components/EndDateNote";
import { UploadPrompt } from "@/components/FileDropZone";
import { LinkedToField } from "@/components/LinkedToField";
import { WarrantyLengthOffer } from "@/components/WarrantyLengthOffer";
import { extractionMessage } from "@/lib/autoFillHighlight";
import { scannedBillingFrequency } from "@/lib/documents/contractReviewCard";
import { keepTyped, scanFailureMessage } from "@/lib/documents/scanFailure";
import { extractionReviewedOnSave, scannedFieldCount } from "@/lib/documents/extractionConfirmation";
import { scannedRowType, typeSourceNote, type TypeSource, type UploadRowType } from "@/lib/documents/uploadTypeSource";
import { CurrencyOptions } from "@/components/CurrencySelect";
import { countScannedFields } from "@/lib/documents/scannedCurrency";
import { buttonClass, pillClass, inputClass, inlineLinkClass, reviewFieldClass, tapAreaClass } from "@/lib/ui";
import { DateInput } from "@/components/DateInput";
import { Card } from "@/components/ui/Card";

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

type RowStatus = "scanning" | "ready" | "saving" | "saved" | "error";
type ExtractionSource = "byok" | "heuristic" | "llm" | "none";

interface ContractFields {
  title: string;
  provider: string;
  category: string;
  cost: string;
  /** #937 — "" is Not set. */
  billingFrequency: string;
  renewalType: string;
  /** Asked for only while the renewal type is Automatic (#806). */
  noticePeriodDays: string;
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

interface BulkPatch {
  type: UploadRowType | "";
  category: string;
  /** "property:<id>", "vehicle:<id>", "none:" to clear, or "" for no change. */
  link: string;
}

const EMPTY_BULK: BulkPatch = { type: "", category: "", link: "" };

interface Row {
  id: string;
  file: File;
  type: UploadRowType;
  /** #604 — whether `type` came from the scan's guess, the fallback, or the person. */
  typeSource: TypeSource;
  status: RowStatus;
  error?: string;
  href?: string;
  scanMessage?: string;
  /** #827 — the scan was refused or failed, so it can be run again. */
  scanFailed?: boolean;
  source: ExtractionSource;
  // Set once at scan time (matches ContractForm/ProductForm's own
  // extractionUsed flag) so the created record is held for review until the
  // user confirms it on its detail page — see extractionFieldsFromForm.
  extractionUsed: boolean;
  // #359 — the person changed a field or link on this row before saving.
  edited?: boolean;
  // #358 — the one scan's source and message for each type the row could be
  // filed as, so switching type never scans again.
  sources: Partial<Record<UploadRowType, ExtractionSource>>;
  scanMessages: Partial<Record<UploadRowType, string>>;
  /** #358 — ticked for "Apply to selected". */
  selected?: boolean;
  /** Bumped by "Apply to selected" so the (uncontrolled) Linked to field shows the new link. */
  linkVersion: number;
  /** Set once saved, for the review screen. */
  recordId?: string;
  /** #817 — the one the person picked; until then see currencyOf. */
  currency?: string;
  /** #920 — each type's scanned amount's, when the document said which. */
  scannedCurrencies: Partial<Record<UploadRowType, string>>;
  contract: ContractFields;
  // #327 — link a filed policy/warranty to a home or vehicle during review,
  // instead of only being settable later via Edit. Kept outside
  // ContractFields/ProductFields since it's a user selection, not an
  // extracted field (appendReviewFields only tracks the latter).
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

let nextId = 0;

const EMPTY_FIELDS: Pick<Row, "contract" | "product" | "inventory"> = {
  contract: { title: "", provider: "", category: "OTHER", cost: "", billingFrequency: "", renewalType: "MANUAL_RENEWAL", noticePeriodDays: "", startDate: "", endDate: "" },
  product: { description: "", manufacturer: "", price: "", purchaseDate: "", warrantyEndDate: "", model: "", serialNumber: "", vendor: "" },
  inventory: { label: "", category: "OTHER", brand: "", purchasePrice: "" },
};

type ScanResult = { fields: Partial<Record<string, string>>; source: ExtractionSource };

interface ImportScan {
  guessedType: "CONTRACT" | "PRODUCT" | "INVENTORY" | null;
  results: Partial<Record<"CONTRACT" | "PRODUCT" | "INVENTORY", ScanResult>>;
  textUnavailable: boolean;
}

// #358 — one scan per file: its type is guessed and fields come back for
// every type it could be filed as (src/lib/documents/importExtraction.ts).
async function scanFile(file: File): Promise<{ scan?: ImportScan; failure?: string }> {
  const body = new FormData();
  body.append("file", file);
  try {
    const res = await fetch("/api/import/extract", { method: "POST", body });
    if (!res.ok) return { failure: scanFailureMessage(res) };
    return { scan: (await res.json()) as ImportScan };
  } catch {
    return { failure: scanFailureMessage() };
  }
}

/** Where "Save all" goes when some records were saved with details to check (#358). */
export function reviewScreenHref(added: number) {
  return `/review?added=${added}`;
}

/** A scanned type's entry, read without indexing by a runtime key. */
function forType<T>(byType: Partial<Record<UploadRowType, T>>, type: UploadRowType): T | undefined {
  switch (type) {
    case "CONTRACT":
      return byType.CONTRACT;
    case "PRODUCT":
      return byType.PRODUCT;
    case "INVENTORY":
      return byType.INVENTORY;
    default:
      return undefined;
  }
}

/** The row's currency: the one picked, else the scanned amount's, else the member's own (#920). */
function currencyOf(row: Row, own: string): string {
  return row.currency ?? forType(row.scannedCurrencies, row.type) ?? own;
}

function currencyIsScanned(row: Row): boolean {
  return row.currency === undefined && forType(row.scannedCurrencies, row.type) !== undefined;
}

/** The row filed as `type`: that type's scan source, message and auto-filled state (#358). */
function withType(row: Row, type: UploadRowType): Row {
  const autoFilled =
    type === "CONTRACT"
      ? row.contractAutoFilled
      : type === "PRODUCT"
        ? row.productAutoFilled
        : type === "INVENTORY"
          ? row.inventoryAutoFilled
          : {};
  return {
    ...row,
    type,
    source: forType(row.sources, type) ?? "none",
    extractionUsed: Object.values(autoFilled).some(Boolean),
    scanMessage: forType(row.scanMessages, type),
  };
}

/** #789 — whether the row files a record with no end date, which gets no Reminders. */
function lacksEndDate(row: Row) {
  if (row.type === "CONTRACT") return !row.contract.endDate && !noticeMissing(row);
  return row.type === "PRODUCT" && !row.product.warrantyEndDate;
}

/**
 * #937 — whether the row files an auto-renewing Contract with no notice
 * period, which gets no Reminders (#806). Said in place of the end date's
 * note, as on the Contract form.
 */
function noticeMissing(row: Row) {
  return row.type === "CONTRACT" && lacksNoticePeriod(row.contract.renewalType, row.contract.noticePeriodDays);
}

/** #937 — whether the row files a Contract whose cost has no billing frequency, which Spending leaves out. */
function costNotCounted(row: Row) {
  return row.contract.cost.trim() !== "" && !row.contract.billingFrequency;
}

/** "2 files queued", "1 saved", or both while some are still to save (#792). */
function queueSummary(rows: Row[]) {
  const saved = rows.filter((r) => r.status === "saved").length;
  const queued = rows.length - saved;
  return [queued > 0 && `${queued} ${queued === 1 ? "file" : "files"} queued`, saved > 0 && `${saved} saved`]
    .filter(Boolean)
    .join(" · ");
}

/** Whether a saved row's record is held for a quick check (it was saved unconfirmed). */
function needsCheck(row: Row) {
  if (row.type === "CONTRACT") return row.extractionUsed && !confirmedOnSave(row, row.contractAutoFilled);
  if (row.type === "PRODUCT") return row.extractionUsed && !confirmedOnSave(row, row.productAutoFilled);
  return false;
}

function confirmedOnSave(row: Row, autoFilled: Partial<Record<string, boolean>>) {
  return extractionReviewedOnSave({
    edited: row.edited === true,
    source: row.source,
    autoFilledCount: scannedFieldCount(autoFilled),
  });
}

function fieldClass(autoFilled?: boolean) {
  return reviewFieldClass(autoFilled ? "extracted" : "none");
}

function appendReviewFields(
  formData: FormData,
  fields: ContractFields | ProductFields | InventoryFields,
  autoFilled: Partial<Record<string, boolean>>,
  source: ExtractionSource,
) {
  const reviewFields = Object.entries(autoFilled)
    .filter(([, used]) => used)
    .map(([fieldName]) => ({
      fieldName,
      value: fields[fieldName as keyof typeof fields] ?? "",
      source,
      confidence: source === "none" ? 0 : source === "heuristic" ? 0.7 : 0.85,
    }));
  if (reviewFields.length > 0) {
    formData.append("extractionReviewFields", JSON.stringify(reviewFields));
  }
}

export function ImportClient({
  enabledModules = [],
  properties = [],
  vehicles = [],
  defaultCurrency,
}: {
  defaultCurrency: string;
  enabledModules?: string[];
  properties?: { id: string; label: string }[];
  vehicles?: { id: string; label: string }[];
}) {
  const homeEnabled = enabledModules.includes("HOME");
  const vehiclesEnabled = enabledModules.includes("VEHICLES");
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [bulk, setBulk] = useState<BulkPatch>(EMPTY_BULK);
  const [dragOver, setDragOver] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const inventoryEnabled = enabledModules.includes("INVENTORY");

  function updateRow(id: string, patch: Partial<Row>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  // #359 — a change the person made to a row (not the scan filling it in):
  // a row someone has worked on saves as reviewed.
  function editRow(id: string, patch: Partial<Row>) {
    updateRow(id, { ...patch, edited: true });
  }

  async function scanRow(id: string, file: File) {
    updateRow(id, { status: "scanning" });
    const { scan, failure } = await scanFile(file);
    const baseName = file.name.replace(/\.[^.]+$/, "");
    const empty: ScanResult = { fields: {}, source: "none" };
    const c = scan?.results.CONTRACT ?? empty;
    const p = scan?.results.PRODUCT ?? empty;
    const inv = scan?.results.INVENTORY ?? empty;
    const textUnavailable = scan?.textUnavailable === true;
    const message = (r: ScanResult) => failure ?? extractionMessage(r.source, countScannedFields(r.fields), textUnavailable);
    const { type, typeSource } = scannedRowType(scan?.guessedType, inventoryEnabled);
    const sources = { CONTRACT: c.source, PRODUCT: p.source, INVENTORY: inv.source };
    const scanMessages = { CONTRACT: message(c), PRODUCT: message(p), INVENTORY: message(inv) };
    // Only for an amount the scan filled in, not one the person typed.
    const withCurrencies = (row: Row): Row => ({
      ...row,
      scannedCurrencies: {
        CONTRACT: row.contractAutoFilled.cost ? c.fields.currency : undefined,
        PRODUCT: row.productAutoFilled.price ? p.fields.currency : undefined,
        INVENTORY: row.inventoryAutoFilled.purchasePrice ? inv.fields.currency : undefined,
      },
    });
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== id) return r;
        const next: Row = {
          ...r,
          status: "ready",
          typeSource,
          sources,
          scanMessages,
          contract: {
            title: c.fields.title ?? baseName,
            provider: c.fields.provider ?? "",
            category: "OTHER",
            cost: c.fields.cost ?? "",
            // #937 — a scan pre-selects the frequency only; the renewal type is chosen by hand.
            billingFrequency: scannedBillingFrequency(c.fields.billingFrequency),
            renewalType: "MANUAL_RENEWAL",
            noticePeriodDays: "",
            startDate: c.fields.startDate ?? "",
            endDate: c.fields.endDate ?? "",
          },
          contractAutoFilled: {
            title: Boolean(c.fields.title),
            provider: Boolean(c.fields.provider),
            cost: Boolean(c.fields.cost),
            billingFrequency: Boolean(scannedBillingFrequency(c.fields.billingFrequency)),
            startDate: Boolean(c.fields.startDate),
            endDate: Boolean(c.fields.endDate),
          },
          product: {
            description: p.fields.description ?? baseName,
            manufacturer: p.fields.manufacturer ?? "",
            price: p.fields.price ?? "",
            purchaseDate: p.fields.purchaseDate ?? "",
            warrantyEndDate: p.fields.warrantyEndDate ?? "",
            model: p.fields.model ?? "",
            serialNumber: p.fields.serialNumber ?? "",
            vendor: p.fields.vendor ?? "",
          },
          warrantyMonths: p.fields.warrantyMonths,
          productAutoFilled: {
            description: Boolean(p.fields.description),
            manufacturer: Boolean(p.fields.manufacturer),
            price: Boolean(p.fields.price),
            purchaseDate: Boolean(p.fields.purchaseDate),
            warrantyEndDate: Boolean(p.fields.warrantyEndDate),
            model: Boolean(p.fields.model),
            serialNumber: Boolean(p.fields.serialNumber),
            vendor: Boolean(p.fields.vendor),
          },
          inventory: {
            label: inv.fields.label ?? baseName,
            category: inv.fields.category ?? "OTHER",
            brand: inv.fields.brand ?? "",
            purchasePrice: inv.fields.purchasePrice ?? "",
          },
          inventoryAutoFilled: {
            label: Boolean(inv.fields.label),
            category: Boolean(inv.fields.category),
            brand: Boolean(inv.fields.brand),
            purchasePrice: Boolean(inv.fields.purchasePrice),
          },
        };
        next.scanFailed = failure !== undefined;
        if (!r.scanFailed) return withType(withCurrencies(next), type);
        // A repeat scan: what the person chose or typed since stays (#827).
        const contract = keepTyped(r.contract, { ...EMPTY_FIELDS.contract, title: baseName }, next.contract, next.contractAutoFilled);
        const product = keepTyped(r.product, { ...EMPTY_FIELDS.product, description: baseName }, next.product, next.productAutoFilled);
        const inventory = keepTyped(r.inventory, { ...EMPTY_FIELDS.inventory, label: baseName }, next.inventory, next.inventoryAutoFilled);
        const kept: Row = withCurrencies({
          ...next,
          contract: contract.values,
          contractAutoFilled: contract.autoFilled,
          product: product.values,
          productAutoFilled: product.autoFilled,
          inventory: inventory.values,
          inventoryAutoFilled: inventory.autoFilled,
        });
        return r.typeSource === "user" ? withType({ ...kept, typeSource: "user" }, r.type) : withType(kept, type);
      }),
    );
  }

  function addFiles(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      const id = `row-${nextId++}`;
      const row: Row = {
        id,
        file,
        type: "CONTRACT",
        typeSource: "fallback",
        status: "scanning",
        source: "none",
        extractionUsed: false,
        sources: {},
        scanMessages: {},
        linkVersion: 0,
        scannedCurrencies: {},
        contract: EMPTY_FIELDS.contract,
        contractPropertyId: "",
        contractVehicleId: "",
        product: EMPTY_FIELDS.product,
        productPropertyId: "",
        inventory: EMPTY_FIELDS.inventory,
        contractAutoFilled: {},
        productAutoFilled: {},
        inventoryAutoFilled: {},
      };
      setRows((prev) => [...prev, row]);
      void scanRow(id, file);
    }
  }

  function removeRow(id: string) {
    setRows((prev) => prev.filter((r) => r.id !== id));
  }

  // `quiet`: Save all reports once at the end instead of a toast per file.
  async function saveRow(row: Row, quiet = false): Promise<boolean> {
    updateRow(row.id, { status: "saving", error: undefined });
    const formData = new FormData();
    formData.append("file", row.file);
    formData.append("currency", currencyOf(row, defaultCurrency));
    let result;
    if (row.type === "CONTRACT") {
      formData.append("title", row.contract.title);
      formData.append("provider", row.contract.provider);
      formData.append("category", row.contract.category);
      formData.append("renewalType", row.contract.renewalType);
      formData.append("cost", row.contract.cost);
      formData.append("billingFrequency", row.contract.billingFrequency);
      if (row.contract.renewalType === "AUTO_RENEW") formData.append("noticePeriodDays", row.contract.noticePeriodDays);
      formData.append("startDate", row.contract.startDate);
      formData.append("endDate", row.contract.endDate);
      if (row.contractPropertyId) formData.append("propertyId", row.contractPropertyId);
      if (row.contractVehicleId) formData.append("vehicleId", row.contractVehicleId);
      formData.append("extractionUsed", row.extractionUsed ? "1" : "0");
      formData.append("confirmExtraction", confirmedOnSave(row, row.contractAutoFilled) ? "1" : "0");
      appendReviewFields(formData, row.contract, row.contractAutoFilled, row.source);
      result = await importContract(formData);
    } else if (row.type === "PRODUCT") {
      formData.append("description", row.product.description);
      formData.append("manufacturer", row.product.manufacturer);
      formData.append("price", row.product.price);
      formData.append("purchaseDate", row.product.purchaseDate);
      formData.append("warrantyEndDate", row.product.warrantyEndDate);
      for (const { key, value } of PRODUCT_DETAIL_FIELDS) formData.append(key, value(row.product));
      if (row.productPropertyId) formData.append("propertyId", row.productPropertyId);
      formData.append("extractionUsed", row.extractionUsed ? "1" : "0");
      formData.append("confirmExtraction", confirmedOnSave(row, row.productAutoFilled) ? "1" : "0");
      appendReviewFields(formData, row.product, row.productAutoFilled, row.source);
      result = await importProduct(formData);
    } else if (row.type === "INVENTORY") {
      formData.append("label", row.inventory.label);
      formData.append("category", row.inventory.category);
      formData.append("brand", row.inventory.brand);
      formData.append("purchasePrice", row.inventory.purchasePrice);
      result = await importInventoryItem(formData);
    } else {
      result = await saveToInbox(formData);
    }
    if (result.error) {
      updateRow(row.id, { status: "error", error: result.error });
      showToast(`${row.file.name}: ${result.error}`, "error");
      return false;
    }
    updateRow(row.id, { status: "saved", href: result.href, recordId: result.id });
    if (!quiet) showToast(`Saved ${row.file.name}`);
    return true;
  }

  // #358 — saves every ready row, then lands on the one review screen when
  // any record was saved with details to check; otherwise just says so.
  async function saveAll() {
    let added = 0;
    let toCheck = 0;
    let undated = 0;
    setSavingAll(true);
    try {
      for (const row of rows) {
        if (row.status === "ready" || row.status === "error") {
          if (await saveRow(row, true)) {
            added += 1;
            if (needsCheck(row)) toCheck += 1;
            if (lacksEndDate(row)) undated += 1;
          }
        }
      }
    } finally {
      setSavingAll(false);
    }
    if (undated > 0) {
      showToast(
        `${undated} saved without an end date. Hearth can't remind you about ${undated === 1 ? "it" : "them"}.`,
        "info",
      );
    }
    if (toCheck > 0) {
      router.push(reviewScreenHref(added));
    } else if (added > 0) {
      showToast(`${added} ${added === 1 ? "record" : "records"} added.`);
    }
  }

  // #358 — "Apply to selected": a type, Contract category or link set on
  // every ticked row at once. It isn't a review of the row's scanned
  // details, so it doesn't count as an edit (#359).
  const pendingRows = rows.filter((r) => r.status === "ready" || r.status === "error");
  const selectedRows = pendingRows.filter((r) => r.selected);
  function applyToSelected() {
    setRows((prev) =>
      prev.map((r) => {
        if (!r.selected || !(r.status === "ready" || r.status === "error")) return r;
        let next = bulk.type ? { ...withType(r, bulk.type), typeSource: "user" as const } : r;
        if (bulk.category) next = { ...next, contract: { ...next.contract, category: bulk.category } };
        if (bulk.link) {
          const [kind, id] = bulk.link.split(":");
          const propertyId = kind === "property" ? id : "";
          const vehicleId = kind === "vehicle" ? id : "";
          next = {
            ...next,
            contractPropertyId: propertyId,
            contractVehicleId: vehicleId,
            productPropertyId: propertyId,
            linkVersion: next.linkVersion + 1,
          };
        }
        return next;
      }),
    );
    showToast(`Applied to ${selectedRows.length} ${selectedRows.length === 1 ? "file" : "files"}.`);
  }

  const readyCount = rows.filter((r) => r.status === "ready").length;

  return (
    <div className="space-y-6">
      <label
        htmlFor={inputId}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-dashed p-8 text-center transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent has-[:focus-visible]:outline-offset-2 ${
          dragOver ? "border-accent bg-accent/5" : "border-border-control hover:border-accent/50"
        }`}
      >
        <Upload size={20} className="text-muted" />
        <UploadPrompt />
        <p className="text-xs text-muted">You can add several at once. Each is scanned and added to the list below.</p>
        {/* #285 — capture-time disclosure that this isn't private storage. */}
        <p className="text-xs text-muted">Visible to your whole household once saved.</p>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          multiple
          accept=".pdf,.doc,.docx,image/*"
          className="sr-only"
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </label>

      {rows.length > 0 && (
        <>
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted">
              {queueSummary(rows)}
            </p>
            {(savingAll || readyCount > 1) && (
              <button
                type="button"
                onClick={saveAll}
                disabled={savingAll}
                className={buttonClass("primary")}
              >
                {savingAll ? "Saving…" : `Save all (${readyCount})`}
              </button>
            )}
          </div>

          {pendingRows.length > 1 && (
            <Card className="space-y-3" aria-label="Apply to selected files">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className={`flex items-center gap-2 text-sm font-medium ${tapAreaClass}`}>
                  <input
                    type="checkbox"
                    checked={selectedRows.length === pendingRows.length}
                    onChange={(e) => {
                      const selected = e.target.checked;
                      setRows((prev) =>
                        prev.map((r) => (r.status === "ready" || r.status === "error" ? { ...r, selected } : r)),
                      );
                    }}
                  />
                  Select all ({selectedRows.length} of {pendingRows.length} selected)
                </label>
              </div>
              <div className="grid gap-2 sm:grid-cols-4 sm:items-end">
                <div className={ROW_FIELD_WRAPPER}>
                  <label htmlFor={`${inputId}-bulk-type`} className={ROW_FIELD_LABEL}>
                    File as
                  </label>
                  <select
                    id={`${inputId}-bulk-type`}
                    value={bulk.type}
                    onChange={(e) => {
                      setBulk({ ...bulk, type: e.target.value as BulkPatch["type"] });
                    }}
                    className={fieldClass(false)}
                  >
                    <option value="">No change</option>
                    <option value="CONTRACT">Contract</option>
                    <option value="PRODUCT">Warranty</option>
                    {inventoryEnabled && <option value="INVENTORY">Item</option>}
                    <option value="INBOX">Save to review later</option>
                  </select>
                </div>
                <div className={ROW_FIELD_WRAPPER}>
                  <label htmlFor={`${inputId}-bulk-category`} className={ROW_FIELD_LABEL}>
                    Contract category
                  </label>
                  <select
                    id={`${inputId}-bulk-category`}
                    value={bulk.category}
                    onChange={(e) => {
                      setBulk({ ...bulk, category: e.target.value });
                    }}
                    className={fieldClass(false)}
                  >
                    <option value="">No change</option>
                    {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                {(homeEnabled || vehiclesEnabled) && (properties.length > 0 || vehicles.length > 0) && (
                  <div className={ROW_FIELD_WRAPPER}>
                    <label htmlFor={`${inputId}-bulk-link`} className={ROW_FIELD_LABEL}>
                      Linked to
                    </label>
                    <select
                      id={`${inputId}-bulk-link`}
                      value={bulk.link}
                      onChange={(e) => {
                        setBulk({ ...bulk, link: e.target.value });
                      }}
                      className={fieldClass(false)}
                    >
                      <option value="">No change</option>
                      <option value="none:">Nothing</option>
                      {homeEnabled &&
                        properties.map((p) => (
                          <option key={p.id} value={`property:${p.id}`}>
                            {p.label}
                          </option>
                        ))}
                      {vehiclesEnabled &&
                        vehicles.map((v) => (
                          <option key={v.id} value={`vehicle:${v.id}`}>
                            {v.label}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
                <button
                  type="button"
                  onClick={applyToSelected}
                  disabled={selectedRows.length === 0 || (!bulk.type && !bulk.category && !bulk.link)}
                  className={buttonClass("secondary")}
                >
                  Apply to selected
                </button>
              </div>
            </Card>
          )}

          <div className="space-y-3">
            {rows.map((row) => {
              // #604 — whether the type was detected or fell back; gone once the person picks one.
              const typeNote =
                row.status === "ready" || row.status === "saving" || row.status === "error"
                  ? typeSourceNote(row.type, row.typeSource)
                  : null;
              return (
                <Card key={row.id}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-1 basis-48 items-center gap-2">
                      {pendingRows.length > 1 && (row.status === "ready" || row.status === "error") && (
                        <label className="flex shrink-0 items-center justify-center pointer-coarse:-m-4 pointer-coarse:size-11">
                          <input
                            type="checkbox"
                            checked={row.selected === true}
                            onChange={(e) => {
                              updateRow(row.id, { selected: e.target.checked });
                            }}
                            aria-label={`Select ${row.file.name}`}
                          />
                        </label>
                      )}
                      <FileText size={16} className="shrink-0 text-muted" />
                      <span id={`${row.id}-name`} className="min-w-0 truncate text-sm font-medium">
                        {row.file.name}
                      </span>
                    </div>
                    <div className="ml-auto flex shrink-0 items-center gap-2">
                      {row.status === "saved" ? (
                        <span className="flex items-center gap-1 text-xs text-success">
                          <Check size={16} /> Saved
                        </span>
                      ) : (
                        <>
                          {/* #792 — hidden while scanning: it would show a type the scan then changes. */}
                          {row.status !== "scanning" && (
                            <>
                              <label
                                id={`${row.id}-type-label`}
                                htmlFor={`${row.id}-type`}
                                className="whitespace-nowrap text-xs font-medium text-muted"
                              >
                                File as
                              </label>
                              <select
                                id={`${row.id}-type`}
                                aria-labelledby={`${row.id}-type-label ${row.id}-name`}
                                aria-describedby={typeNote ? `${row.id}-type-note` : undefined}
                                value={row.type}
                                disabled={row.status === "saving"}
                                onChange={(e) => {
                                  // #358 — the scan already covered every type.
                                  const type = e.target.value as UploadRowType;
                                  setRows((prev) =>
                                    prev.map((r) => (r.id === row.id ? { ...withType(r, type), typeSource: "user" } : r)),
                                  );
                                }}
                                className={inputClass}
                              >
                                <option value="CONTRACT">Contract</option>
                                <option value="PRODUCT">Warranty</option>
                                {inventoryEnabled && <option value="INVENTORY">Item</option>}
                                <option value="INBOX">Save to review later</option>
                              </select>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => removeRow(row.id)}
                            aria-label={`Remove ${row.file.name} from queue`}
                            className={buttonClass("quiet", { icon: true }, "text-muted hover:text-danger")}
                          >
                            <X size={16} />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {row.status === "scanning" && (
                    <p role="status" className="flex items-center gap-2 text-sm text-muted">
                      <Loader2 size={16} className="animate-spin" /> Scanning…
                    </p>
                  )}

                  {typeNote && (
                    <p
                      id={`${row.id}-type-note`}
                      className={row.typeSource === "scan" ? "mb-1 text-xs text-muted" : "mb-1 text-xs"}
                    >
                      {typeNote}
                    </p>
                  )}

                  {row.scanMessage && row.status !== "scanning" && row.status !== "saved" && (
                    <p role="status" aria-live="polite" className="mb-2 text-xs text-muted">
                      {row.scanMessage}
                    </p>
                  )}

                  {row.scanFailed && (row.status === "ready" || row.status === "error") && (
                    <button
                      type="button"
                      disabled={savingAll}
                      onClick={() => void scanRow(row.id, row.file)}
                      className={buttonClass("secondary", {}, "mb-2")}
                    >
                      Scan again
                    </button>
                  )}

                  {(row.status === "ready" || row.status === "saving" || row.status === "error") &&
                    row.type === "CONTRACT" && (
                      <div className="grid gap-2 sm:grid-cols-2">
                        <RowField label="Title" htmlFor={`${row.id}-title`} autoFilled={row.contractAutoFilled.title}>
                          <input
                            id={`${row.id}-title`}
                            value={row.contract.title}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                contract: { ...row.contract, title: e.target.value },
                                contractAutoFilled: { ...row.contractAutoFilled, title: false },
                              });
                            }}
                            className={fieldClass(row.contractAutoFilled.title)}
                          />
                        </RowField>
                        <RowField label="Provider" htmlFor={`${row.id}-provider`} autoFilled={row.contractAutoFilled.provider}>
                          <input
                            id={`${row.id}-provider`}
                            value={row.contract.provider}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                contract: { ...row.contract, provider: e.target.value },
                                contractAutoFilled: { ...row.contractAutoFilled, provider: false },
                              });
                            }}
                            className={fieldClass(row.contractAutoFilled.provider)}
                          />
                        </RowField>
                        <RowField label="Category" htmlFor={`${row.id}-category`}>
                          <select
                            id={`${row.id}-category`}
                            value={row.contract.category}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                contract: { ...row.contract, category: e.target.value },
                              });
                            }}
                            className={fieldClass(false)}
                          >
                            {Object.entries(CATEGORY_LABELS).map(([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                          </select>
                        </RowField>
                        <RowField label="Cost" htmlFor={`${row.id}-cost`} autoFilled={row.contractAutoFilled.cost}>
                          <input
                            id={`${row.id}-cost`}
                            value={row.contract.cost}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                contract: { ...row.contract, cost: e.target.value },
                                contractAutoFilled: { ...row.contractAutoFilled, cost: false },
                              });
                            }}
                            inputMode="decimal"
                            className={fieldClass(row.contractAutoFilled.cost)}
                          />
                        </RowField>
                        <RowField label="Currency" htmlFor={`${row.id}-currency`} autoFilled={currencyIsScanned(row)}>
                          <select
                            id={`${row.id}-currency`}
                            value={currencyOf(row, defaultCurrency)}
                            disabled={row.status === "saving"}
                            onChange={(e) => { editRow(row.id, { currency: e.target.value }); }}
                            className={fieldClass(currencyIsScanned(row))}
                          >
                            <CurrencyOptions current={currencyOf(row, defaultCurrency)} />
                          </select>
                        </RowField>
                        <RowField
                          label="Billing frequency"
                          htmlFor={`${row.id}-billingFrequency`}
                          autoFilled={row.contractAutoFilled.billingFrequency}
                        >
                          <select
                            id={`${row.id}-billingFrequency`}
                            aria-describedby={costNotCounted(row) ? `${row.id}-billingFrequency-note` : undefined}
                            value={row.contract.billingFrequency}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                contract: { ...row.contract, billingFrequency: e.target.value },
                                contractAutoFilled: { ...row.contractAutoFilled, billingFrequency: false },
                              });
                            }}
                            className={fieldClass(row.contractAutoFilled.billingFrequency)}
                          >
                            <option value="">Not set</option>
                            {Object.entries(BILLING_LABELS).map(([value, label]) => (
                              <option key={value} value={value}>
                                {label}
                              </option>
                            ))}
                          </select>
                          {costNotCounted(row) && <BillingFrequencyNote id={`${row.id}-billingFrequency-note`} />}
                        </RowField>
                        <RowField label="Start date" htmlFor={`${row.id}-startDate`} autoFilled={row.contractAutoFilled.startDate}>
                          <DateInput
                            id={`${row.id}-startDate`}
                            value={row.contract.startDate}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                contract: { ...row.contract, startDate: e.target.value },
                                contractAutoFilled: { ...row.contractAutoFilled, startDate: false },
                              });
                            }}
                            className={fieldClass(row.contractAutoFilled.startDate)}
                          />
                        </RowField>
                        <RowField label="End date" htmlFor={`${row.id}-endDate`} autoFilled={row.contractAutoFilled.endDate}>
                          <DateInput
                            id={`${row.id}-endDate`}
                            aria-describedby={row.contract.endDate || noticeMissing(row) ? undefined : `${row.id}-endDate-note`}
                            value={row.contract.endDate}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                contract: { ...row.contract, endDate: e.target.value },
                                contractAutoFilled: { ...row.contractAutoFilled, endDate: false },
                              });
                            }}
                            className={fieldClass(row.contractAutoFilled.endDate)}
                          />
                          {!row.contract.endDate && !noticeMissing(row) && <EndDateNote id={`${row.id}-endDate-note`} />}
                        </RowField>
                        <RowField label="Renewal type" htmlFor={`${row.id}-renewalType`}>
                          <select
                            id={`${row.id}-renewalType`}
                            value={row.contract.renewalType}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, { contract: { ...row.contract, renewalType: e.target.value } });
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
                        {row.contract.renewalType === "AUTO_RENEW" && (
                          <RowField label="Notice period (days)" htmlFor={`${row.id}-noticePeriodDays`}>
                            <input
                              id={`${row.id}-noticePeriodDays`}
                              type="number"
                              min={0}
                              aria-describedby={noticeMissing(row) ? `${row.id}-noticePeriodDays-note` : undefined}
                              value={row.contract.noticePeriodDays}
                              disabled={row.status === "saving"}
                              onChange={(e) => {
                                editRow(row.id, { contract: { ...row.contract, noticePeriodDays: e.target.value } });
                              }}
                              className={fieldClass(false)}
                            />
                            {noticeMissing(row) && (
                              <NoticePeriodNote id={`${row.id}-noticePeriodDays-note`} needsEndDate={!row.contract.endDate} />
                            )}
                          </RowField>
                        )}
                        <LinkedToField
                          key={`${row.id}-contractLink-${row.linkVersion}`}
                          defaultValue={{ propertyId: row.contractPropertyId, vehicleId: row.contractVehicleId }}
                          id={`${row.id}-contractLink`}
                          properties={properties}
                          vehicles={vehicles}
                          homeEnabled={homeEnabled}
                          vehiclesEnabled={vehiclesEnabled}
                          recordNoun="contract"
                          disabled={row.status === "saving"}
                          onChange={({ propertyId, vehicleId }) => {
                            editRow(row.id, { contractPropertyId: propertyId, contractVehicleId: vehicleId });
                          }}
                          hintLinksInNewTab
                          wrapperClassName={ROW_FIELD_WRAPPER}
                          labelClassName={ROW_FIELD_LABEL}
                          selectClassName={fieldClass(false)}
                        />
                      </div>
                    )}

                  {(row.status === "ready" || row.status === "saving" || row.status === "error") &&
                    row.type === "PRODUCT" && (
                      <div className="grid gap-2 sm:grid-cols-3">
                        <RowField label="Description" htmlFor={`${row.id}-description`} autoFilled={row.productAutoFilled.description}>
                          <input
                            id={`${row.id}-description`}
                            value={row.product.description}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                product: { ...row.product, description: e.target.value },
                                productAutoFilled: { ...row.productAutoFilled, description: false },
                              });
                            }}
                            className={fieldClass(row.productAutoFilled.description)}
                          />
                        </RowField>
                        <RowField label="Brand" htmlFor={`${row.id}-manufacturer`} autoFilled={row.productAutoFilled.manufacturer}>
                          <input
                            id={`${row.id}-manufacturer`}
                            value={row.product.manufacturer}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                product: { ...row.product, manufacturer: e.target.value },
                                productAutoFilled: { ...row.productAutoFilled, manufacturer: false },
                              });
                            }}
                            className={fieldClass(row.productAutoFilled.manufacturer)}
                          />
                        </RowField>
                        <RowField label="Price" htmlFor={`${row.id}-price`} autoFilled={row.productAutoFilled.price}>
                          <input
                            id={`${row.id}-price`}
                            value={row.product.price}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                product: { ...row.product, price: e.target.value },
                                productAutoFilled: { ...row.productAutoFilled, price: false },
                              });
                            }}
                            inputMode="decimal"
                            className={fieldClass(row.productAutoFilled.price)}
                          />
                        </RowField>
                        <RowField label="Currency" htmlFor={`${row.id}-currency`} autoFilled={currencyIsScanned(row)}>
                          <select
                            id={`${row.id}-currency`}
                            value={currencyOf(row, defaultCurrency)}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, { currency: e.target.value });
                            }}
                            className={fieldClass(currencyIsScanned(row))}
                          >
                            <CurrencyOptions current={currencyOf(row, defaultCurrency)} />
                          </select>
                        </RowField>
                        <RowField label="Purchase date" htmlFor={`${row.id}-purchaseDate`} autoFilled={row.productAutoFilled.purchaseDate}>
                          <DateInput
                            id={`${row.id}-purchaseDate`}
                            value={row.product.purchaseDate}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                product: { ...row.product, purchaseDate: e.target.value },
                                productAutoFilled: { ...row.productAutoFilled, purchaseDate: false },
                              });
                            }}
                            className={fieldClass(row.productAutoFilled.purchaseDate)}
                          />
                        </RowField>
                        <RowField label="Warranty end date" htmlFor={`${row.id}-warrantyEndDate`} autoFilled={row.productAutoFilled.warrantyEndDate}>
                          <DateInput
                            id={`${row.id}-warrantyEndDate`}
                            aria-describedby={row.product.warrantyEndDate ? undefined : `${row.id}-warrantyEndDate-note`}
                            value={row.product.warrantyEndDate}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                product: { ...row.product, warrantyEndDate: e.target.value },
                                productAutoFilled: { ...row.productAutoFilled, warrantyEndDate: false },
                              });
                            }}
                            className={fieldClass(row.productAutoFilled.warrantyEndDate)}
                          />
                          {!row.product.warrantyEndDate && <EndDateNote id={`${row.id}-warrantyEndDate-note`} />}
                          <WarrantyLengthOffer
                            purchaseDate={row.product.purchaseDate}
                            endDate={row.product.warrantyEndDate}
                            months={row.warrantyMonths}
                            disabled={row.status === "saving"}
                            onUse={(day) => {
                              editRow(row.id, { product: { ...row.product, warrantyEndDate: day } });
                            }}
                          />
                        </RowField>
                        {PRODUCT_DETAIL_FIELDS.map(({ key, label, value, filled }) => (
                          <RowField key={key} label={label} htmlFor={`${row.id}-${key}`} autoFilled={filled(row.productAutoFilled)}>
                            <input
                              id={`${row.id}-${key}`}
                              value={value(row.product)}
                              disabled={row.status === "saving"}
                              onChange={(e) => {
                                editRow(row.id, {
                                  product: { ...row.product, [key]: e.target.value },
                                  productAutoFilled: { ...row.productAutoFilled, [key]: false },
                                });
                              }}
                              className={fieldClass(filled(row.productAutoFilled))}
                            />
                          </RowField>
                        ))}
                        <LinkedToField
                          key={`${row.id}-productLink-${row.linkVersion}`}
                          defaultValue={{ propertyId: row.productPropertyId }}
                          id={`${row.id}-productLink`}
                          properties={properties}
                          homeEnabled={homeEnabled}
                          recordNoun="warranty"
                          disabled={row.status === "saving"}
                          onChange={({ propertyId }) => {
                            editRow(row.id, { productPropertyId: propertyId });
                          }}
                          hintLinksInNewTab
                          wrapperClassName={ROW_FIELD_WRAPPER}
                          labelClassName={ROW_FIELD_LABEL}
                          selectClassName={fieldClass(false)}
                        />
                      </div>
                    )}

                  {(row.status === "ready" || row.status === "saving" || row.status === "error") &&
                    row.type === "INVENTORY" && (
                      <div className="grid gap-2 sm:grid-cols-2">
                        <RowField label="Label" htmlFor={`${row.id}-label`} autoFilled={row.inventoryAutoFilled.label}>
                          <input
                            id={`${row.id}-label`}
                            value={row.inventory.label}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                inventory: { ...row.inventory, label: e.target.value },
                                inventoryAutoFilled: { ...row.inventoryAutoFilled, label: false },
                              });
                            }}
                            className={fieldClass(row.inventoryAutoFilled.label)}
                          />
                        </RowField>
                        <RowField label="Brand" htmlFor={`${row.id}-brand`} autoFilled={row.inventoryAutoFilled.brand}>
                          <input
                            id={`${row.id}-brand`}
                            value={row.inventory.brand}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                inventory: { ...row.inventory, brand: e.target.value },
                                inventoryAutoFilled: { ...row.inventoryAutoFilled, brand: false },
                              });
                            }}
                            className={fieldClass(row.inventoryAutoFilled.brand)}
                          />
                        </RowField>
                        <RowField label="Category" htmlFor={`${row.id}-inv-category`} autoFilled={row.inventoryAutoFilled.category}>
                          <select
                            id={`${row.id}-inv-category`}
                            value={row.inventory.category}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                inventory: { ...row.inventory, category: e.target.value },
                                inventoryAutoFilled: { ...row.inventoryAutoFilled, category: false },
                              });
                            }}
                            className={fieldClass(row.inventoryAutoFilled.category)}
                          >
                            {INVENTORY_ITEM_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {INVENTORY_CATEGORY_LABELS[cat] ?? cat}
                              </option>
                            ))}
                          </select>
                        </RowField>
                        <RowField label="Purchase price" htmlFor={`${row.id}-purchasePrice`} autoFilled={row.inventoryAutoFilled.purchasePrice}>
                          <input
                            id={`${row.id}-purchasePrice`}
                            value={row.inventory.purchasePrice}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, {
                                inventory: { ...row.inventory, purchasePrice: e.target.value },
                                inventoryAutoFilled: { ...row.inventoryAutoFilled, purchasePrice: false },
                              });
                            }}
                            inputMode="decimal"
                            className={fieldClass(row.inventoryAutoFilled.purchasePrice)}
                          />
                        </RowField>
                        <RowField label="Currency" htmlFor={`${row.id}-currency`} autoFilled={currencyIsScanned(row)}>
                          <select
                            id={`${row.id}-currency`}
                            value={currencyOf(row, defaultCurrency)}
                            disabled={row.status === "saving"}
                            onChange={(e) => {
                              editRow(row.id, { currency: e.target.value });
                            }}
                            className={fieldClass(currencyIsScanned(row))}
                          >
                            <CurrencyOptions current={currencyOf(row, defaultCurrency)} />
                          </select>
                        </RowField>
                      </div>
                    )}

                  {(row.status === "ready" || row.status === "saving" || row.status === "error") &&
                    row.type === "INBOX" && (
                      <p className="text-sm text-muted">
                        Saved to the Inbox as-is — say whether it&apos;s a contract, warranty or other
                        record later from{" "}
                        <a href="/documents/inbox" className={inlineLinkClass}>
                          Inbox
                        </a>
                        .
                      </p>
                    )}

                  {row.error && <p className="mt-2 text-xs text-danger">{row.error}</p>}

                  {(row.status === "ready" || row.status === "saving" || row.status === "error") && (
                    <button
                      type="button"
                      onClick={() => saveRow(row)}
                      disabled={row.status === "saving" || savingAll}
                      className={`mt-3 ${buttonClass("secondary")}`}
                    >
                      {row.status === "saving" ? "Saving…" : "Save"}
                    </button>
                  )}
                  {row.status === "saved" && row.href && (
                    <a href={row.href} className={cn("mt-2 inline-block text-xs text-accent hover:underline", tapAreaClass)}>
                      View →
                    </a>
                  )}
                  {row.status === "saved" && row.href && noticeMissing(row) && (
                    <p className="mt-1 text-xs text-muted">
                      No notice period, so Hearth can&apos;t remind you.{" "}
                      <a href={`${row.href}/edit#noticePeriodDays`} className={inlineLinkClass}>
                        Add notice period
                      </a>
                    </p>
                  )}
                  {row.status === "saved" && row.href && lacksEndDate(row) && (
                    <p className="mt-1 text-xs text-muted">
                      No end date, so Hearth can&apos;t remind you.{" "}
                      <a
                        href={`${row.href}/edit#${row.type === "CONTRACT" ? "endDate" : "warrantyEndDate"}`}
                        className={inlineLinkClass}
                      >
                        Add end date
                      </a>
                    </p>
                  )}
                </Card>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

const ROW_FIELD_WRAPPER = "space-y-0.5";
const ROW_FIELD_LABEL = "flex items-center gap-1 text-xs font-medium text-muted";

function RowField({
  label,
  htmlFor,
  autoFilled,
  children,
}: {
  label: string;
  htmlFor: string;
  autoFilled?: boolean;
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
            <span aria-hidden="true" className={pillClass("accent")}>
              Auto
            </span>
            <span className="sr-only">(auto-filled from document — review before saving)</span>
          </>
        )}
      </label>
      {children}
    </div>
  );
}
