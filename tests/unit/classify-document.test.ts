import { describe, expect, it } from "vitest";
import { guessDocumentType } from "@/lib/documents/classifyDocument";

describe("the type a document is guessed to be", () => {
  // #802 — the shop stopped being read as an Item's brand, but still counts here.
  it("is an Item for a shop's receipt that names no brand", () => {
    expect(guessDocumentType("Harbour Appliances\nDishwasher\nPurchase date: 14/11/2026\nTotal: $1,299.00")).toBe("INVENTORY");
  });

  it("is a Warranty for a receipt with a brand, model and serial number", () => {
    expect(
      guessDocumentType(
        "Harbour Appliances\nDishwasher\nBrand: Bosch\nModel: WAN28281AU\nSerial number: FD0123456789\nPurchase date: 14/11/2026\nTotal: $1,299.00",
      ),
    ).toBe("PRODUCT");
  });

  it("is left open when there's too little to go on", () => {
    expect(guessDocumentType("Meeting notes")).toBeNull();
    expect(guessDocumentType(" ")).toBeNull();
  });
});
