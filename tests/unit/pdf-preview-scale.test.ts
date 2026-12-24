import { describe, expect, it } from "vitest";
import { MAX_PAGE_PIXELS, pageScale } from "@/lib/documents/pdfPreviewScale";

describe("pageScale (#942)", () => {
  it("fits an A4 page to the width at the screen's density", () => {
    // 595 x 842 pt drawn 700px wide on a 2x screen: 1400 x 1981, under the cap.
    expect(pageScale({ width: 595, height: 842 }, 700, 2)).toBeCloseTo((700 / 595) * 2, 6);
  });

  it("lowers the scale so a long receipt stays within the pixel cap", () => {
    const page = { width: 200, height: 12000 };
    const scale = pageScale(page, 734, 2);
    expect(scale).toBeLessThan((734 / 200) * 2);
    expect(page.width * scale * page.height * scale).toBeLessThanOrEqual(MAX_PAGE_PIXELS + 1);
  });

  it("keeps a page exactly at the cap as it is", () => {
    expect(pageScale({ width: 2000, height: 2000 }, 2000, 1)).toBe(1);
  });
});
