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

async function noSideScroll(page: Page) {
  const { scroll, client } = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(scroll).toBeLessThanOrEqual(client);
}

test("Upload offers the picked photo, and the preview keeps typed edits", async ({ page }) => {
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
  // A PDF that isn't stored yet could only be framed from a blob: URL, which
  // Safari draws blank, so Upload doesn't offer it; the Inbox does (below).
  await expect(page.getByText(`policy-${stamp}.pdf`)).toBeVisible();
  await expect(page.getByRole("button", { name: `View document: policy-${stamp}.pdf` })).toHaveCount(0);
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
