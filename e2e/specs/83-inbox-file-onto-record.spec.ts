import { test, expect } from "@playwright/test";
import { MEMBER_AUTH_FILE } from "../env";
import { textPdfBytes } from "../textPdf";

// As the member, like the other Inbox specs: scans are rate limited per user.
test.use({ storageState: MEMBER_AUTH_FILE });

// #581 — an Inbox Document is filed onto a Service record that already
// exists. It then shows on the Vehicle's page, and Search finds it by a word
// inside the file straight away, because the Inbox's text went with it.
test("an Inbox document is added to an existing service record and is searchable at once", async ({ page }) => {
  test.setTimeout(90_000);
  // Unique per run: CI retries a failed test once.
  const stamp = Date.now();
  const filename = `service-invoice-${stamp}.pdf`;
  const word = `camshaft${stamp}`;
  const vehicle = `Inbox Filing Vehicle ${stamp}`;

  await page.goto("/vehicles/new");
  await page.locator("#label").fill(vehicle);
  await Promise.all([
    page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/),
    page.getByRole("button", { name: "Add vehicle" }).click(),
  ]);
  const vehicleUrl = new URL(page.url()).pathname;
  await page.goto(`${vehicleUrl}/items/new`);
  await page.locator("#title").fill("Logbook service");
  await Promise.all([
    page.waitForURL(new RegExp(`${vehicleUrl}$`)),
    page.locator('form:has(#title) button[type="submit"]').click(),
  ]);

  await page.goto("/dashboard");
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
    name: filename,
    mimeType: "application/pdf",
    buffer: textPdfBytes(["Tax invoice", `Replaced the ${word} seal`]),
  });
  await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();

  // The Inbox scans every waiting row; none of them needs a real answer here.
  await page.route("**/api/documents/inbox/*/extract", (route) =>
    route.fulfill({ json: { fields: {}, source: "none" } }),
  );
  await page.goto("/documents/inbox");
  const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: filename });
  await expect(row.getByText("Scanning…")).toHaveCount(0, { timeout: 30_000 });

  // What's typed on the new-record form survives a look at the picker, and
  // going back doesn't scan again.
  const typeSelect = row.getByLabel(/File .* as/);
  if ((await typeSelect.inputValue()) !== "CONTRACT") {
    await typeSelect.selectOption("CONTRACT");
    await expect(row.getByText("Scanning…")).toHaveCount(0, { timeout: 30_000 });
  }
  const provider = row.locator('input[id$="-provider"]');
  await provider.fill("Typed by hand");
  let scans = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/extract")) scans += 1;
  });
  await typeSelect.selectOption({ label: "Service record" });
  await expect(provider).toHaveCount(0);
  await typeSelect.selectOption("CONTRACT");
  await expect(provider).toHaveValue("Typed by hand");
  expect(scans).toBe(0);

  await typeSelect.selectOption({ label: "Service record" });
  // The new-record form gives way to the picker.
  await expect(row.getByRole("button", { name: "Save" })).toHaveCount(0);
  const add = row.getByRole("button", { name: "Add to service record" });
  await expect(add).toBeDisabled();
  // Earlier specs may have left other Vehicles with records, or none.
  const parent = row.getByLabel("Vehicle", { exact: true });
  if (await parent.count()) {
    // #1092: no records are offered until a Vehicle is chosen.
    await expect(row.getByLabel(/^Service record/)).toBeDisabled();
    await parent.selectOption({ label: vehicle });
  }
  await row.getByLabel(/^Service record/).selectOption({ label: "Logbook service" });
  await add.click();

  await expect(page.getByText(`Filed ${filename}`)).toBeVisible();
  await expect(row).toHaveCount(0);

  await page.goto(vehicleUrl);
  await expect(page.getByText(filename)).toBeVisible();

  const search = await page.request.get(`/api/search?q=${word}`);
  const { groups } = (await search.json()) as { groups: Record<string, { title: string; href: string }[]> };
  expect(groups.Documents).toEqual([expect.objectContaining({ title: filename, href: vehicleUrl })]);
});
