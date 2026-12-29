import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE, MEMBER_AUTH_FILE } from "../env";
import { textPdfBytes } from "../textPdf";

// These run as the member: document extraction is rate limited per user
// (documentExtraction in src/lib/rateLimit.ts), and by this point in a full
// run the admin has used up most of its five-minute budget in earlier specs,
// so a scan here could get a 429 and fill nothing in.
test.use({ storageState: MEMBER_AUTH_FILE, viewport: { width: 375, height: 812 } });

// #327 — camera capture saves straight to the Inbox (not routed through a
// generic untyped queue), and Inbox classification supports the same
// policy/warranty date fields as Import with the same field-level
// provenance capture. This exercises that whole path end to end: capture ->
// Inbox -> classify as a contract with real extracted dates. #359: the
// person edited the row before pressing Save, which is the review, so the
// record files as confirmed rather than landing in Needs review.
test("capturing a document saves it to the Inbox, and classifying it after editing files it as reviewed", async ({
  page,
  browser,
}) => {
  // Playwright's default per-test budget (30s, since this repo sets no
  // top-level `timeout`) is tight for a flow with two full extraction
  // passes plus several navigations under a loaded CI runner — this test
  // otherwise reliably timed out mid-assertion, not because any single
  // step was actually broken.
  test.setTimeout(90_000);

  // Unique per run — CI retries a failed test once, and a fixed filename/
  // title would collide with whatever the aborted first attempt already
  // created, breaking every locator below with a strict-mode "resolved to
  // 2 elements" violation instead of the real assertion.
  const stamp = Date.now();
  const filename = `camera-capture-test-${stamp}.pdf`;
  const policyTitle = `Camera Capture Test Policy ${stamp}`;

  await page.goto("/dashboard");

  const cameraInput = page.locator('input[type="file"][accept="image/*"]');
  await cameraInput.setInputFiles({
    name: filename,
    mimeType: "application/pdf",
    buffer: textPdfBytes([
      "ACME Insurance Pty Ltd",
      "Start Date: 2026-06-01",
      "End Date: 2027-06-01",
    ]),
  });
  await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();

  const scans: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/extract")) scans.push(r.url());
  });
  // The Inbox scans every waiting row, including those earlier specs left.
  // Only this one needs a real answer; the rest would use up the allowance.
  await page.goto("/documents?view=all");
  const href = await page
    .locator('a[href^="/api/documents/inbox/"]', { hasText: filename })
    .first()
    .getAttribute("href");
  expect(href).toBeTruthy();
  await page.route("**/api/documents/inbox/*/extract", async (route) => {
    if (route.request().url().includes(`${href}/`)) await route.continue();
    else await route.fulfill({ json: { fields: {}, source: "none" } });
  });

  await page.goto("/documents/inbox");
  const row = page.locator("div.rounded-lg.border.border-border.bg-surface", {
    hasText: filename,
  });
  await expect(row).toBeVisible();

  await expect(row.getByText("Scanning…")).toHaveCount(0, { timeout: 30_000 });
  // Once each: a second scan's answer would replace what's typed below.
  expect(scans.length).toBeGreaterThan(0);
  expect(scans).toEqual([...new Set(scans)]);

  // Force Contract regardless of computeInboxIntake's guess, so the field
  // locators below are unambiguous. Only re-select (which re-triggers a
  // scan) if it isn't already Contract — a <select>'s onChange doesn't
  // fire for choosing its already-selected option, so forcing it
  // unconditionally would be a no-op there anyway. Deliberately doesn't
  // assert on the "Scanning…" indicator at all: on a document this small,
  // the whole extraction can complete well under one polling interval,
  // so that text can appear and vanish between two checks — asserting on
  // it is asserting on a coin flip, not the outcome that actually matters.
  // Waiting directly on the field values with a generous timeout is
  // correct regardless of how fast or slow the scan is.
  const typeSelect = row.getByLabel(/File .* as/);
  if ((await typeSelect.inputValue()) !== "CONTRACT") {
    await typeSelect.selectOption("CONTRACT");
  }

  const startDateInput = row.locator('input[id$="-startDate"]');
  const endDateInput = row.locator('input[id$="-endDate"]');
  await expect(startDateInput).toHaveValue("2026-06-01", { timeout: 30_000 });
  await expect(endDateInput).toHaveValue("2027-06-01", { timeout: 30_000 });

  // #789 — the Inbox says what a blank end date costs, as Upload does.
  const endDateNote = row.getByText("Without an end date, Hearth can't remind you.");
  await expect(endDateNote).toHaveCount(0);
  await endDateInput.fill("");
  await expect(endDateNote).toBeVisible();
  await endDateInput.fill("2027-06-01");
  await expect(endDateNote).toHaveCount(0);

  await row.locator('input[id$="-title"]').fill(policyTitle);
  const providerInput = row.locator('input[id$="-provider"]');
  if (!(await providerInput.inputValue())) {
    await providerInput.fill("ACME Insurance Pty Ltd");
  }

  await row.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText(`Filed ${filename}`)).toBeVisible();

  // Filing from the Inbox doesn't navigate away — find the new contract
  // from the list instead.
  await page.goto("/contracts");
  await page.getByRole("link", { name: policyTitle }).click();
  await page.waitForURL(/\/contracts\/[^/]+$/);

  await expect(page.locator("body")).toContainText(policyTitle);
  await expect(page.getByText(/Needs review/)).toHaveCount(0);
  await expect(page.getByText("Confirm reviewed details")).toHaveCount(0);
  // Who confirmed it is admin audit detail, not shown on the record page.
  await expect(page.getByText(/Auto-filled details confirmed/)).toHaveCount(0);
  const adminContext = await browser.newContext({ storageState: ADMIN_AUTH_FILE });
  const adminPage = await adminContext.newPage();
  await adminPage.goto("/settings/security");
  await expect(adminPage.locator("main")).toContainText(`Contract "${policyTitle}"`);
  await adminContext.close();
});

test.describe("scanning on the contract form", () => {
  // #359 — on the contract form, pressing Save after a scan is the review:
  // the record saves confirmed. "Save for later review" keeps the old path,
  // Needs review with the per-field review panel (#331).
  async function scanIntoContractForm(page: import("@playwright/test").Page, title: string) {
    await page.goto("/contracts/new");
    const scanned = page.waitForResponse((r) => r.url().endsWith("/api/documents/extract"));
    await page.locator('input[type="file"][name="file"]').first().setInputFiles({
      name: `form-scan-${Date.now()}.pdf`,
      mimeType: "application/pdf",
      buffer: textPdfBytes(["ACME Insurance Pty Ltd", "Start Date: 2026-06-01", "End Date: 2027-06-01"]),
    });
    // Fail on the real cause (e.g. a 429) rather than on an empty field.
    expect((await scanned).status()).toBe(200);
    await expect(page.locator("#endDate")).toHaveValue("2027-06-01", { timeout: 30_000 });
    const note = page.getByRole("list", { name: "Auto-filled fields" });
    await expect(note.getByText("End date", { exact: true })).toBeVisible();
    await expect(page.getByText(/I've checked the highlighted fields/)).toHaveCount(0);
    await page.locator("#title").fill(title);
    await page.locator("#category").selectOption("OTHER");
    const provider = page.locator("#provider");
    if (!(await provider.inputValue())) await provider.fill("ACME Insurance Pty Ltd");
  }

  test("saving a scanned contract confirms it, with no checkbox to tick", async ({ page }) => {
    test.setTimeout(90_000);
    const title = `Scan Save Confirms ${Date.now()}`;
    await scanIntoContractForm(page, title);
    await Promise.all([
      page.waitForURL(/\/contracts\/(?!new$)[^/?]+/),
      page.getByRole("button", { name: "Add contract" }).click(),
    ]);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByText(/Needs review/)).toHaveCount(0);
  });

  test("Save for later review keeps a scanned contract in Needs review with its review panel", async ({ page }) => {
    test.setTimeout(90_000);
    const title = `Scan Save Later ${Date.now()}`;
    await scanIntoContractForm(page, title);
    await Promise.all([
      page.waitForURL(/\/contracts\/(?!new$)[^/?]+/),
      page.getByRole("button", { name: "Save for later review" }).click(),
    ]);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByText(/Needs review/).first()).toBeVisible();
    await expect(page.locator('input[id="reviewField:endDate"]')).toHaveValue("2027-06-01");

    // Corrections made right here in the review panel must actually stick —
    // not just re-confirm the original extracted value.
    await page.locator('input[id="reviewField:endDate"]').fill("2027-08-15");
    await page.getByRole("button", { name: "Confirm reviewed details" }).click();
    await expect(page.getByText("Confirm reviewed details")).not.toBeVisible();
    await expect(page.getByText(/Needs review/)).toHaveCount(0);
    const endDateRow = page.locator("dt", { hasText: "End date" }).locator("xpath=following-sibling::dd[1]");
    await expect(endDateRow).toHaveText(/15 Aug(ust)? 2027/);
  });

  // #958 — a billing frequency the scan read is in the review panel too, so
  // a wrong one is corrected there and not only on the edit form.
  async function scanFrequencyAndSaveForLater(page: import("@playwright/test").Page, title: string, chooseByHand?: string) {
    await page.goto("/contracts/new");
    const scanned = page.waitForResponse((r) => r.url().endsWith("/api/documents/extract"));
    await page.locator('input[type="file"][name="file"]').first().setInputFiles({
      name: `form-scan-frequency-${Date.now()}.pdf`,
      mimeType: "application/pdf",
      buffer: textPdfBytes(["ACME Insurance Pty Ltd", "Monthly premium: $45.00", "End Date: 2027-06-01"]),
    });
    expect((await scanned).status()).toBe(200);
    await expect(page.locator("#billingFrequency")).toHaveValue("MONTHLY", { timeout: 30_000 });
    if (chooseByHand) await page.locator("#billingFrequency").selectOption(chooseByHand);
    await page.locator("#title").fill(title);
    await page.locator("#category").selectOption("OTHER");
    const provider = page.locator("#provider");
    if (!(await provider.inputValue())) await provider.fill("ACME Insurance Pty Ltd");
    await Promise.all([
      page.waitForURL(/\/contracts\/(?!new$)[^/?]+/),
      page.getByRole("button", { name: "Save for later review" }).click(),
    ]);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
  }

  test("a scanned billing frequency can be corrected in the review panel", async ({ page }) => {
    test.setTimeout(90_000);
    await scanFrequencyAndSaveForLater(page, `Scan Frequency Later ${Date.now()}`);

    const frequency = page.getByLabel("Billing frequency");
    await expect(frequency).toHaveValue("MONTHLY");
    await frequency.selectOption("ANNUALLY");
    await page.getByRole("button", { name: "Confirm reviewed details" }).click();
    await expect(page.getByText(/Needs review/)).toHaveCount(0);
    await expect(page.locator("main")).toContainText("$45.00 a year");
  });

  test("a scanned billing frequency can be corrected on Quick check", async ({ page }) => {
    test.setTimeout(90_000);
    const title = `Scan Frequency Quick ${Date.now()}`;
    await scanFrequencyAndSaveForLater(page, title);
    const recordUrl = page.url();

    await page.goto("/review");
    const card = page.getByRole("region", { name: title });
    await expect(card.getByLabel("Billing frequency")).toHaveValue("MONTHLY");
    await card.getByLabel("Billing frequency").selectOption("QUARTERLY");
    await page.getByRole("button", { name: /^Confirm all/ }).click();
    await expect(page.getByRole("region", { name: title })).toHaveCount(0);

    await page.goto(recordUrl);
    await expect(page.locator("main")).toContainText("$45.00 a quarter");
  });

  test("a billing frequency chosen by hand after a scan isn't listed for review", async ({ page }) => {
    test.setTimeout(90_000);
    await scanFrequencyAndSaveForLater(page, `Scan Frequency By Hand ${Date.now()}`, "ANNUALLY");

    // The other scanned fields are still waiting; the frequency isn't one of them.
    await expect(page.locator('input[id="reviewField:endDate"]')).toHaveValue("2027-06-01");
    await expect(page.getByLabel("Billing frequency")).toHaveCount(0);
    await expect(page.locator("main")).toContainText("$45.00 a year");
  });

  // #359 — how the form is submitted doesn't change what it means: Enter in a
  // field and a script's requestSubmit() are the default Save, so confirmed;
  // "Save for later review" as the submitter keeps Needs review.
  test("pressing Enter after a scan saves the contract as reviewed", async ({ page }) => {
    test.setTimeout(90_000);
    const title = `Scan Enter ${Date.now()}`;
    await scanIntoContractForm(page, title);
    await Promise.all([page.waitForURL(/\/contracts\/(?!new$)[^/?]+/), page.locator("#title").press("Enter")]);
    await expect(page.getByRole("heading", { name: title })).toBeVisible();
    await expect(page.getByText(/Needs review/)).toHaveCount(0);
  });

  test("a scripted submit counts as Save unless Save for later review is the submitter", async ({ page }) => {
    test.setTimeout(120_000);
    const confirmed = `Scan Script Save ${Date.now()}`;
    await scanIntoContractForm(page, confirmed);
    await Promise.all([
      page.waitForURL(/\/contracts\/(?!new$)[^/?]+/),
      page.locator("form:has(#title)").evaluate((form: HTMLFormElement) => form.requestSubmit()),
    ]);
    await expect(page.getByText(/Needs review/)).toHaveCount(0);

    const later = `Scan Script Later ${Date.now()}`;
    await scanIntoContractForm(page, later);
    await Promise.all([
      page.waitForURL(/\/contracts\/(?!new$)[^/?]+/),
      page.locator("form:has(#title)").evaluate((form: HTMLFormElement) => {
        const button = [...form.querySelectorAll("button")].find((b) => b.textContent?.includes("Save for later review"));
        form.requestSubmit(button);
      }),
    ]);
    await expect(page.getByRole("heading", { name: later })).toBeVisible();
    await expect(page.getByText(/Needs review/).first()).toBeVisible();
  });
});

test("a slower, older scan doesn't undo what the person typed in the Inbox", async ({ page }) => {
  const filename = `overlapping-scans-${Date.now()}.pdf`;
  await page.goto("/dashboard");
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
    name: filename,
    mimeType: "application/pdf",
    buffer: textPdfBytes([`Overlap Insurance ${Date.now()}`]),
  });
  await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();

  // The answers are the test's own, so the server's scan limit can't empty
  // them. This document's first scan answers last.
  let scans = 0;
  let release = () => {};
  const edited = new Promise<void>((resolve) => { release = resolve; });
  let lateAnswers = 0;
  await page.goto("/documents?view=all");
  const href = await page
    .locator('a[href^="/api/documents/inbox/"]', { hasText: filename })
    .first()
    .getAttribute("href");
  expect(href).toBeTruthy();
  await page.route("**/api/documents/inbox/*/extract", async (route) => {
    const isFirst = route.request().url().includes(`${href}/`) && ++scans === 1;
    if (isFirst) await edited;
    await route.fulfill({ json: { fields: { title: "Scanned title", endDate: "2027-06-01" }, source: "heuristic" } });
    if (isFirst) lateAnswers += 1;
  });

  await page.goto("/documents/inbox");
  const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: filename });
  const title = row.locator('input[id$="-title"]');
  const endDate = row.locator('input[id$="-endDate"]');
  // The type can't be changed while a scan runs, so unlock it to start a second one.
  const type = row.getByLabel(/File .* as/);
  await expect.poll(() => scans).toBe(1);
  await type.evaluate((select: HTMLSelectElement) => { select.disabled = false; });
  await type.selectOption("PRODUCT");
  await expect(row.locator('input[id$="-warrantyEndDate"]')).toBeEnabled();
  await type.selectOption("CONTRACT");
  await expect(endDate).toHaveValue("2027-06-01");
  await endDate.fill("");
  await title.fill("My own title");

  release();
  await expect.poll(() => lateAnswers).toBe(1);
  await page.waitForTimeout(500); // for the late answer to be handled
  await expect(title).toHaveValue("My own title");
  await expect(endDate).toHaveValue("");
});
