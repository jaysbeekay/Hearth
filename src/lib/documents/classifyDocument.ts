import {
  heuristicExtract as extractContractHeuristics,
  countFound as countContractFields,
} from "@/lib/documents/fieldExtraction";
import {
  heuristicExtract as extractInvoiceHeuristics,
  countFound as countInvoiceFields,
} from "@/lib/documents/invoiceFieldExtraction";
import { heuristicExtract as extractInventoryHeuristics } from "@/lib/documents/inventoryItemFieldExtraction";
import { findCompanyLine } from "@/lib/documents/textHeuristics";

export type GuessableType = "CONTRACT" | "PRODUCT" | "INVENTORY";

// Below this many matched fields, a guess isn't worth pre-selecting — the
// document is left fully unclassified, same as today's manual-only inbox
// (#195). Deliberately heuristic-only: this runs once per ingested email and
// must never trigger a cloud AI call or local Ollama request just to guess a
// type — only the classify-time extraction (already user-initiated) escalates.
const GUESS_THRESHOLD = 2;

// The shop counts towards an Item here though it isn't the Item's brand
// (#802), as it counts towards a Warranty. A brand, model or serial number
// doesn't: those point to a Warranty.
function countItemSigns(text: string): number {
  const { category, purchaseDate, purchasePrice } = extractInventoryHeuristics(text);
  return [category, findCompanyLine(text), purchaseDate, purchasePrice].filter(Boolean).length;
}

export function guessDocumentType(text: string): GuessableType | null {
  if (!text.trim()) return null;

  const scores: { type: GuessableType; count: number }[] = [
    { type: "CONTRACT", count: countContractFields(extractContractHeuristics(text)) },
    { type: "PRODUCT", count: countInvoiceFields(extractInvoiceHeuristics(text)) },
    { type: "INVENTORY", count: countItemSigns(text) },
  ];

  const best = scores.reduce((a, b) => (b.count > a.count ? b : a));
  return best.count >= GUESS_THRESHOLD ? best.type : null;
}
