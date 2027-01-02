// The rules that read a receipt or invoice from its text. Kept apart from invoiceFieldExtraction.ts,
// which asks the AI, because the phone app will share these: nothing here may
// use the database, files, network or environment.

import {
  findCompanyLine,
  findCost,
  findCostCurrency,
  findLabeledDate,
  findLabeledValue,
  leadingDate,
  MAX_LABELED_LINE_LENGTH,
} from "@/lib/documents/textHeuristics";

export interface ExtractedInvoiceFields {
  description?: string;
  manufacturer?: string;
  model?: string;
  vendor?: string;
  serialNumber?: string;
  purchaseDate?: string;
  price?: string;
  warrantyEndDate?: string;
  /**
   * #788 — a printed warranty length ("24 months"), in months. Not a field of
   * the record: the forms offer the end date it gives, never fill it in,
   * because saving counts as reviewing (ADR 0004).
   */
  warrantyMonths?: string;
  /** #920 — the amount's, when the document says which. */
  currency?: string;
}

function findProductDescription(text: string): string | undefined {
  return findLabeledValue(
    text,
    /(product|item)\s*(name|description)?\s*[:#]/i,
    /[:#]\s*(.{3,100})\s*$/,
  );
}

// The label needs a colon ("Brand: Bosch"), so "Manufacturer warranty: 24
// months" and "Brand new" aren't brands, and a length of time never is (#788).
const MANUFACTURER_PATTERN =
  /\b(?:(?:manufacturer|brand)(?:\s*name)?\s*[:#]|made by\b[:#]?)(?!\s*\d+\s*(?:months?|years?)\b)\s*([A-Za-z0-9&'.\- ]{2,60})\s*$/i;

// Labels clear enough to keep the rules' value over the AI's (#798). The spaces
// are bounded so a line full of them stays cheap to check (#711).
export const BRAND_LABEL = /\b(?:(?:manufacturer|brand)(?:\s{0,3}name)?(?=\s{0,3}[:#])|made by\b)/i;
export const MODEL_LABEL = /model\s{0,3}(no\.?|number)?(?=\s{0,3}[:#])/i;
export const SERIAL_LABEL = /(serial\s*(no\.?|number)?|s\/n|imei)/i;

export function findManufacturer(text: string): string | undefined {
  return findLabeledValue(text, /(manufacturer|brand|made by)/i, MANUFACTURER_PATTERN);
}

export const WARRANTY_END_LABEL =
  /\b(?:warranty|guarantee)(?:\s+(?:period|cover|coverage))?\s+(?:expires|expiry|expiration|ends?|valid\s+(?:until|to|till)|until)\b(?:\s+(?:date|on)\b)?/i;

// The date after the label, or alone at the start of the next line. A date
// elsewhere on either line belongs to something else, such as the invoice.
function findWarrantyEndDate(text: string): string | undefined {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const label = WARRANTY_END_LABEL.exec(lines[i]);
    if (!label) continue;
    const rest = lines[i].slice(label.index + label[0].length);
    const next = lines[i + 1] ?? "";
    const iso = leadingDate(/^[\s:]*$/.test(rest) ? next : rest);
    if (iso) return iso;
  }
  return undefined;
}

// The one warranty length the document gives. Different lengths (parts and
// labour, or an extension on offer) leave no single answer, so none is given,
// and nor is one when a length is a range or a fraction this can't read.
function findWarrantyMonths(text: string): string | undefined {
  const lengths = new Set<number>();
  for (const line of text.split(/\r?\n/)) {
    if (line.length > MAX_LABELED_LINE_LENGTH || !/\b(?:warranty|guarantee)\b/i.test(line)) continue;
    for (const [, printed, unit] of line.matchAll(/\b(\d[\d.,/½¼¾–-]*)[\s-]{0,3}(month|year)s?\b/gi)) {
      const count = printed.replace(/-+$/, "").replace(",", ".");
      const months = /^\d{1,3}(?:\.\d{1,2})?$/.test(count) ? Number(count) * (unit.toLowerCase() === "year" ? 12 : 1) : NaN;
      if (!Number.isInteger(months)) return undefined;
      if (months > 0) lengths.add(months);
    }
  }
  return lengths.size === 1 ? String([...lengths][0]) : undefined;
}

export function findModel(text: string): string | undefined {
  return findLabeledValue(
    text,
    /model\s*(no\.?|number)?\s*[:#]/i,
    /[:#]\s*([A-Za-z0-9-/]{2,40})\s*$/,
  );
}

export function findSerialNumber(text: string): string | undefined {
  return findLabeledValue(
    text,
    /(serial\s*(no\.?|number)?|s\/n|imei)/i,
    /[:#]?\s*([A-Za-z0-9-/]{4,40})\s*$/,
  );
}

export function heuristicExtract(text: string): ExtractedInvoiceFields {
  return {
    vendor: findCompanyLine(text),
    manufacturer: findManufacturer(text),
    model: findModel(text),
    description: findProductDescription(text),
    serialNumber: findSerialNumber(text),
    purchaseDate: findLabeledDate(
      text,
      /(invoice date|purchase date|date of purchase|order date|tax invoice|receipt date)/i,
    ),
    price: findCost(text),
    currency: findCostCurrency(text),
    warrantyEndDate: findWarrantyEndDate(text),
    warrantyMonths: findWarrantyMonths(text),
  };
}
