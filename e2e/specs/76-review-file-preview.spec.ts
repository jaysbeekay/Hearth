import { readFileSync } from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { textPdfBytes } from "../textPdf";

test.use({ storageState: ADMIN_AUTH_FILE });

// #942 — the Upload and Inbox review cards asked the person to check scanned
// values without showing the file; its name opened the file in the same tab.
// They now have a "View document" button that opens the preview over the
// form (the owner's decision on #942: a button, no thumbnail).
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function scanAnswer(title: string) {
  return {
    guessedType: "CONTRACT",
    textUnavailable: false,
    results: { CONTRACT: { fields: { title, provider: "Acme" }, source: "heuristic" } },
  };
}

/** Whether a canvas has any dark pixel, so a page that drew blank fails. */
function hasInk(canvas: HTMLCanvasElement): boolean {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < data.length; i += 4) if (data[i] < 128 && data[i + 3] > 0) return true;
  return false;
}

async function noSideScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
}

test("Upload offers the picked photo and PDF, and the preview keeps typed edits", async ({ page }) => {
  const stamp = Date.now();
  await page.route("**/api/import/extract", (route) => route.fulfill({ json: scanAnswer(`Scanned ${stamp}`) }));
  await page.goto("/import");
  await page.locator('input[type="file"]').first().setInputFiles([
    { name: `slip-${stamp}.png`, mimeType: "image/png", buffer: PNG },
    { name: `policy-${stamp}.pdf`, mimeType: "application/pdf", buffer: textPdfBytes(["Acme"]) },
    {
      name: `notes-${stamp}.docx`,
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from("not really a docx"),
    },
  ]);

  const photo = page.getByRole("button", { name: `View document: slip-${stamp}.png` });
  await expect(photo).toBeVisible();
  const pdfButton = page.getByRole("button", { name: `View document: policy-${stamp}.pdf` });
  await expect(pdfButton).toBeVisible();
  // A Word file can't be shown: the plain icon and name, as before.
  await expect(page.getByText(`notes-${stamp}.docx`)).toBeVisible();
  await expect(page.getByRole("button", { name: `View document: notes-${stamp}.docx` })).toHaveCount(0);

  const card = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: `slip-${stamp}.png` });
  const title = card.locator('input[id$="-title"]');
  await expect(title).toHaveValue(`Scanned ${stamp}`);
  await title.fill("Typed before the preview");

  await photo.click();
  const dialog = page.getByRole("dialog", { name: `Preview of slip-${stamp}.png` });
  await expect(dialog.locator("img")).toHaveAttribute("src", /^blob:/);
  // Not saved yet, so there's nothing to download.
  await expect(dialog.getByRole("link", { name: "Download" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close preview" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/import$/);
  await expect(title).toHaveValue("Typed before the preview");

  // A PDF that isn't stored yet has no URL to frame, and Safari draws a
  // blob: frame blank, so its pages are drawn onto canvases (pdf.js). The
  // CSP check here is the dev server's, which allows 'unsafe-eval': it
  // catches a blocked worker or fetch, not everything production blocks.
  const cspViolations: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && /Content Security Policy/i.test(msg.text())) cspViolations.push(msg.text());
  });
  await pdfButton.click();
  const pdfDialog = page.getByRole("dialog", { name: `Preview of policy-${stamp}.pdf` });
  const pageOne = pdfDialog.getByRole("img", { name: `Page 1 of policy-${stamp}.pdf` });
  await expect(pageOne).toBeVisible();
  await expect(pdfDialog.locator("iframe")).toHaveCount(0);
  await expect(pdfDialog.locator("canvas")).toHaveCount(1);
  // The page's text was really drawn: not every pixel is the white background.
  const inked = await pageOne.evaluate(hasInk);
  expect(inked).toBe(true);
  expect(cspViolations).toEqual([]);
  await pdfDialog.getByRole("button", { name: "Close preview" }).click();
  await expect(title).toHaveValue("Typed before the preview");
});

// A real PDF of `count` empty pages (byte-accurate xref, as pdf.js needs to open it).
function blankPdf(count: number, height = 200): Buffer {
  const kids = Array.from({ length: count }, (_, i) => `${i + 3} 0 R`).join(" ");
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    `<</Type/Pages/Kids[${kids}]/Count ${count}>>`,
    ...Array.from({ length: count }, () => `<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 ${height}]/Resources<<>>>>`),
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj${object}endobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out);
}

test("a long PDF shows its first 20 pages and says how many more there are", async ({ page }) => {
  const stamp = Date.now();
  await page.route("**/api/import/extract", (route) => route.fulfill({ json: scanAnswer(`Scanned ${stamp}`) }));
  await page.goto("/import");
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: `long-${stamp}.pdf`, mimeType: "application/pdf", buffer: blankPdf(22) });
  await page.getByRole("button", { name: `View document: long-${stamp}.pdf` }).click();
  const dialog = page.getByRole("dialog", { name: `Preview of long-${stamp}.pdf` });
  await expect(dialog.getByText("Showing the first 20 pages. 2 more pages are in the file.")).toBeVisible();
  await expect(dialog.locator("canvas")).toHaveCount(20);
});

async function previewPicked(page: Page, name: string, buffer: Buffer) {
  await page.route("**/api/import/extract", (route) => route.fulfill({ json: scanAnswer(name) }));
  await page.goto("/import");
  await page.locator('input[type="file"]').first().setInputFiles({ name, mimeType: "application/pdf", buffer });
  await page.getByRole("button", { name: `View document: ${name}` }).click();
  return page.getByRole("dialog", { name: `Preview of ${name}` });
}

// Black-and-white scans are usually fax-encoded (CCITT), which pdf.js decodes
// with a separate file it loads from /pdfjs/. Without it the page drew blank.
test("a fax-encoded scan is drawn, not left blank", async ({ page }) => {
  const scan = readFileSync(path.join(__dirname, "../fixtures/ccitt-scan.pdf"));
  const dialog = await previewPicked(page, `scan-${Date.now()}.pdf`, scan);
  const pageOne = dialog.getByRole("img", { name: /^Page 1 of / });
  await expect(pageOne).toBeVisible({ timeout: 15_000 });
  expect(await pageOne.evaluate(hasInk)).toBe(true);
});

test("a very long page is drawn within the canvas size limit, and the pages can be scrolled by keyboard", async ({ page }) => {
  const dialog = await previewPicked(page, `receipt-${Date.now()}.pdf`, blankPdf(1, 12000));
  const pageOne = dialog.getByRole("img", { name: /^Page 1 of / });
  await expect(pageOne).toBeVisible({ timeout: 15_000 });
  const pixels = await pageOne.evaluate((canvas: HTMLCanvasElement) => canvas.width * canvas.height);
  expect(pixels).toBeGreaterThan(0);
  expect(pixels).toBeLessThanOrEqual(4_000_000);
  const pages = dialog.getByRole("group", { name: /^Pages of / });
  await pages.focus();
  await expect(pages).toBeFocused();
});

// Safari before 17.4 has no Promise.withResolvers, which pdf.js calls on the
// page and in its worker. A worker has its own globals, so it is removed from
// both here, by a line added to the front of every script chunk.
test("a picked PDF is drawn where the browser lacks Promise.withResolvers", async ({ page }) => {
  await page.route("**/_next/static/**/*.{js,mjs}", async (route) => {
    const response = await route.fetch();
    // Once per page or worker, before its first script: later chunks must not undo what Hearth adds.
    const remove = "if(!globalThis.__noWithResolvers){globalThis.__noWithResolvers=true;delete Promise.withResolvers;}";
    await route.fulfill({ response, body: `${remove}\n${await response.text()}` });
  });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const name = `old-safari-${Date.now()}.pdf`;
  const dialog = await previewPicked(page, name, textPdfBytes(["Drawn without withResolvers"]));
  const pageOne = dialog.getByRole("img", { name: `Page 1 of ${name}` });
  await expect(pageOne).toBeVisible({ timeout: 15_000 });
  expect(await pageOne.evaluate(hasInk)).toBe(true);
  expect(errors.filter((message) => message.includes("withResolvers"))).toEqual([]);
});

// The pages before one that fails stay, so the line must not read as if they were the whole file.
// pdf.js reads past most damage in a file, so the failure here is the one a phone short of
// memory gives: the second page's canvas can't be drawn on.
test("a PDF whose second page can't be drawn says only the first could be shown", async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      if (this.getAttribute("aria-label")?.startsWith("Page 2 of ")) throw new Error("Canvas area exceeds the limit");
      return Reflect.apply(getContext, this, args) as RenderingContext | null;
    } as typeof getContext;
  });
  const dialog = await previewPicked(page, `half-${Date.now()}.pdf`, blankPdf(3));
  await expect(dialog.getByRole("status")).toHaveText(
    "Only the first page could be shown. The rest of this file couldn't be drawn.",
    { timeout: 15_000 },
  );
  await expect(dialog.locator("canvas")).toHaveCount(1);
});

test("a PDF that can't be read says so in the preview", async ({ page }) => {
  const stamp = Date.now();
  await page.route("**/api/import/extract", (route) => route.fulfill({ json: scanAnswer(`Scanned ${stamp}`) }));
  await page.goto("/import");
  await page
    .locator('input[type="file"]')
    .first()
    .setInputFiles({ name: `broken-${stamp}.pdf`, mimeType: "application/pdf", buffer: Buffer.from("not a pdf") });
  await page.getByRole("button", { name: `View document: broken-${stamp}.pdf` }).click();
  await expect(
    page.getByRole("dialog", { name: `Preview of broken-${stamp}.pdf` }).getByRole("status"),
  ).toHaveText("Couldn't load a preview for this file.");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("Upload offers the photo above the fields", async ({ page }) => {
    const stamp = Date.now();
    await page.route("**/api/import/extract", (route) => route.fulfill({ json: scanAnswer(`Scanned ${stamp}`) }));
    await page.goto("/import");
    await page.locator('input[type="file"]').first().setInputFiles({ name: `slip-${stamp}.png`, mimeType: "image/png", buffer: PNG });
    const title = page.locator('input[id$="-title"]');
    await expect(title).toHaveValue(`Scanned ${stamp}`);
    const view = page.getByRole("button", { name: `View document: slip-${stamp}.png` });
    const [viewBox, titleBox] = [await view.boundingBox(), await title.boundingBox()];
    expect(viewBox!.y + viewBox!.height).toBeLessThanOrEqual(titleBox!.y);
    await noSideScroll(page);
  });

  test("the Inbox card offers the file above the fields, and the preview keeps typed edits", async ({ page }) => {
    const filename = `inbox-preview-${Date.now()}.pdf`;
    await page.route("**/api/documents/inbox/*/extract", (route) =>
      route.fulfill({ json: { fields: { title: "Scanned title", provider: "Acme" }, source: "heuristic" } }),
    );
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
      name: filename,
      mimeType: "application/pdf",
      buffer: textPdfBytes([filename]),
    });
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();

    await page.goto("/documents/inbox");
    const card = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: filename });
    await card.getByLabel(/File .* as/).selectOption("CONTRACT");
    const title = card.locator('input[id$="-title"]');
    await expect(title).toHaveValue("Scanned title");
    await title.fill("Typed in the Inbox");

    const preview = card.getByRole("button", { name: `View document: ${filename}` });
    const [previewBox, titleBox] = [await preview.boundingBox(), await title.boundingBox()];
    expect(previewBox!.y + previewBox!.height).toBeLessThanOrEqual(titleBox!.y);
    await noSideScroll(page);

    await preview.click();
    const dialog = page.getByRole("dialog", { name: `Preview of ${filename}` });
    // Framed from the stored file's own URL, which Safari draws (inlineView.ts).
    await expect(dialog.locator("iframe")).toHaveAttribute("src", /^\/api\/documents\/inbox\/[^/?]+\?inline=1$/);
    await expect(dialog.getByRole("link", { name: "Download" })).toBeVisible();
    await dialog.getByRole("button", { name: "Close preview" }).click();
    await expect(page).toHaveURL(/\/documents\/inbox$/);
    await expect(title).toHaveValue("Typed in the Inbox");
  });
});
