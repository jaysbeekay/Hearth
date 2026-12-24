// Sizes for the Upload PDF preview (#942, PickedPdfPreview.tsx).

/** Pages drawn at most: a long PDF would otherwise hold a canvas per page in memory. */
export const MAX_PREVIEW_PAGES = 20;

/** A page's canvas at most, in pixels: enough to read, and inside every browser's canvas limits. */
export const MAX_PAGE_PIXELS = 4_000_000;

/**
 * The scale that draws a page `width` CSS pixels wide at `density` device
 * pixels each, lowered so its canvas stays within MAX_PAGE_PIXELS: a long
 * till receipt at full width would pass the browser's limit and draw blank.
 */
export function pageScale(page: { width: number; height: number }, width: number, density: number): number {
  const wanted = (width / page.width) * density;
  const pixels = page.width * page.height * wanted * wanted;
  return pixels > MAX_PAGE_PIXELS ? wanted * Math.sqrt(MAX_PAGE_PIXELS / pixels) : wanted;
}
