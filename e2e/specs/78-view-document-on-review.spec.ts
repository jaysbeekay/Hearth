import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { textPdfBytes } from "../textPdf";

test.use({ storageState: ADMIN_AUTH_FILE });

// #942 — the review cards asked to "review before saving" without showing
// the document: its name was a link that left the form.
test.describe("View document on the review cards (#942)", () => {
  const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: textPdfBytes([name]) });

  test("Upload opens the document over the form and keeps what was typed", async ({ page }) => {
    const title = `view-upload-${Date.now()}`;
    await page.route("**/api/import/extract", (route) =>
      route.fulfill({
        json: {
          guessedType: "CONTRACT",
          textUnavailable: false,
          results: { CONTRACT: { fields: { title, provider: "Acme" }, source: "heuristic" } },
        },
      }),
    );
    await page.goto("/import");
    await page.locator('input[type="file"]').first().setInputFiles(pdf(`${title}.pdf`));
    const provider = page.getByLabel(/^Provider/);
    await provider.fill("Typed by hand");

    await page.getByRole("button", { name: `View document ${title}.pdf` }).click();
    const dialog = page.getByRole("dialog", { name: `Preview of ${title}.pdf` });
    await expect(dialog.locator("iframe")).toBeVisible();
    await expect(page).toHaveURL(/\/import$/);
    await dialog.getByRole("button", { name: "Close preview" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(provider).toHaveValue("Typed by hand");
  });

  // Safari leaves a framed blob: PDF blank (inlineView.ts), and a file that
  // isn't saved yet has no URL of its own to frame.
  test("in Safari an unsaved PDF opens in a new tab instead of a blank frame", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "vendor", { get: () => "Apple Computer, Inc." });
    });
    await page.route("**/api/import/extract", (route) =>
      route.fulfill({ json: { guessedType: "CONTRACT", textUnavailable: true, results: {} } }),
    );
    await page.goto("/import");
    const name = `view-safari-${Date.now()}.pdf`;
    await page.locator('input[type="file"]').first().setInputFiles(pdf(name));

    await page.getByRole("button", { name: `View document ${name}` }).click();
    const dialog = page.getByRole("dialog", { name: `Preview of ${name}` });
    await expect(dialog).toContainText("This browser can't show a PDF here before it's saved.");
    await expect(dialog.locator("iframe")).toHaveCount(0);
    const open = dialog.getByRole("link", { name: "Open in a new tab" });
    await expect(open).toHaveAttribute("href", /^blob:/);
    await expect(open).toHaveAttribute("target", "_blank");
  });

  test("a Word file has no View document button on Upload", async ({ page }) => {
    await page.route("**/api/import/extract", (route) =>
      route.fulfill({ json: { guessedType: "CONTRACT", textUnavailable: true, results: {} } }),
    );
    await page.goto("/import");
    const name = `view-word-${Date.now()}.docx`;
    await page.locator('input[type="file"]').first().setInputFiles({
      name,
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      buffer: Buffer.from("PK"),
    });
    await expect(page.getByText(name)).toBeVisible();
    await expect(page.getByRole("button", { name: /^View document/ })).toHaveCount(0);
  });

  test("the Inbox opens the document over the form and keeps what was typed", async ({ page }) => {
    const title = `view-inbox-${Date.now()}`;
    await page.route("**/api/documents/inbox/*/extract", (route) =>
      route.fulfill({ json: { fields: { title, provider: "Acme" }, source: "heuristic" } }),
    );
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles(pdf(`${title}.pdf`));
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();
    await page.goto("/documents/inbox");
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: `${title}.pdf` });
    await row.getByLabel(/File .* as/).selectOption("CONTRACT");
    const provider = row.getByLabel(/^Provider/);
    await provider.fill("Typed by hand");

    await row.getByRole("button", { name: `View document ${title}.pdf` }).click();
    const dialog = page.getByRole("dialog", { name: `Preview of ${title}.pdf` });
    await expect(dialog.locator("iframe")).toBeVisible();
    await expect(page).toHaveURL(/\/documents\/inbox$/);
    await dialog.getByRole("button", { name: "Close preview" }).click();
    await expect(provider).toHaveValue("Typed by hand");
  });

  test("on a phone the button doesn't make the Upload card scroll sideways", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/import/extract", (route) =>
      route.fulfill({ json: { guessedType: "CONTRACT", textUnavailable: false, results: { CONTRACT: { fields: {}, source: "heuristic" } } } }),
    );
    await page.goto("/import");
    const name = `view-phone-a-rather-long-file-name-for-a-small-screen-${Date.now()}.pdf`;
    await page.locator('input[type="file"]').first().setInputFiles(pdf(name));
    await expect(page.getByRole("button", { name: `View document ${name}` })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});
