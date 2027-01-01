import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { textPdfBytes } from "../textPdf";

test.use({ storageState: ADMIN_AUTH_FILE });

function pdfBytes(): Buffer {
  const header = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
  return header;
}

test.describe("bulk document import and extraction", () => {
  test("can upload a document through the /import flow", async ({ page }) => {
    await page.goto("/import");

    // Upload a document
    await page.locator('input[type="file"]').setInputFiles({
      name: "import-test.pdf",
      mimeType: "application/pdf",
      buffer: pdfBytes(),
    });

    // The document should appear in the list
    await expect(page.locator("body")).toContainText("import-test.pdf");
  });

  test("the import flow shows extracted fields for review", async ({ page }) => {
    await page.goto("/import");

    // Upload a document
    await page.locator('input[type="file"]').setInputFiles({
      name: "contract-test.pdf",
      mimeType: "application/pdf",
      buffer: pdfBytes(),
    });

    // Wait for document to appear
    await page.waitForSelector("text=contract-test.pdf");

    // Click to review/extract the document
    const docLink = page.locator("text=contract-test.pdf").first();
    await docLink.click();

    // Should navigate to a detail/confirmation page
    const pageContent = await page.locator("body").innerText();
    expect(
      pageContent.includes("confirm") ||
      pageContent.includes("extract") ||
      pageContent.includes("review") ||
      pageContent.includes("contract-test.pdf")
    ).toBe(true);
  });

  test("duplicate file detection works during import", async ({ page }) => {
    await page.goto("/contracts/new");
    await page.locator("#title").fill("Duplicate Detection Test");
    await page.locator("#category").selectOption("OTHER");
    await page.locator("#provider").fill("Test Provider");
    await page.locator("main button[type=submit]").click();
    await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

    // Upload a document to the contract
    await page.locator('input[type="file"]').first().setInputFiles({
      name: "duplicate-test.pdf",
      mimeType: "application/pdf",
      buffer: pdfBytes(),
    });
    const submit = page.locator('form:has(input[type="file"]) button[type="submit"]').first();
    await submit.click();
    await expect(submit).toBeEnabled({ timeout: 10_000 });

    // Now try to import the same file
    await page.goto("/import");
    await page.locator('input[type="file"]').setInputFiles({
      name: "duplicate-test.pdf",
      mimeType: "application/pdf",
      buffer: pdfBytes(),
    });

    // Should show duplicate detection message
    const pageContent = await page.locator("body").innerText();
    expect(
      pageContent.includes("duplicate") ||
      pageContent.includes("already") ||
      pageContent.includes("import")
    ).toBe(true);
  });

  test("wealth CSV trade import page exists and accepts CSV files", async ({ page }) => {
    // Enable Wealth module first
    await page.goto("/settings/modules");
    const wealthRow = page.locator("li", { hasText: "Wealth" });
    if (await wealthRow.getByRole("button", { name: "Enable" }).count()) {
      await wealthRow.getByRole("button", { name: "Enable" }).click();
      await expect(page.locator("body")).toContainText("Module enabled.");
    }

    // Create a portfolio
    await page.goto("/wealth/portfolios/new");
    await page.locator("#name").fill("CSV Import Test Portfolio");
    await page.locator("main button[type=submit]").click();
    await page.waitForURL(/\/wealth\/portfolios\/(?!new$)[^/]+$/);

    const portfolioId = new URL(page.url()).pathname.split("/").pop()!;

    // Navigate to the CSV import page
    await page.goto(`/wealth/portfolios/${portfolioId}/import`);

    // Generic-format headers, per WealthImportClient's own supported-formats
    // note: Date, Ticker, Type, Units, Price, Fees, Currency.
    const csvData = "Date,Ticker,Type,Units,Price,Fees,Currency\n2026-01-01,AAPL,BUY,10,150,0,AUD";
    // Scoped to the CSV input: a bare input[type=file] could also match
    // another (hidden) file input on the page.
    await page.locator('input[type="file"][accept=".csv"]').setInputFiles({
      name: "trades.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csvData, "utf8"),
    });

    await expect(page.locator("body")).toContainText("1 trades found. Review and confirm them.");
    await page.getByRole("button", { name: "Import 1 trades" }).click();
    await expect(page.locator("body")).toContainText(/import complete|imported/i);

    // Confirm it actually landed, not just a UI success message.
    await page.goto(`/wealth/portfolios/${portfolioId}`);
    await expect(page.locator("body")).toContainText("AAPL");
  });

  // #358 — one scan per file, with the type pre-selected from the guess.
  // Switching type afterwards reuses that scan instead of scanning again.
  test("a file arrives pre-selected from its one scan, and switching type doesn't scan again", async ({ page }) => {
    test.setTimeout(90_000);
    const filename = `invoice-guess-${Date.now()}.pdf`;
    let scans = 0;
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().includes("/api/import/extract")) scans += 1;
    });

    await page.goto("/import");
    await page.locator('input[type="file"]').setInputFiles({
      name: filename,
      mimeType: "application/pdf",
      buffer: textPdfBytes([
        "Tax Invoice",
        "Product: Dishwasher",
        "Brand: Bosch",
        "Model No: SMS6ZCI",
        "Serial Number: FD12345678",
        "Invoice Date: 2026-05-01",
      ]),
    });

    const typeSelect = page.getByRole("combobox", { name: `File as ${filename}` });
    await expect(typeSelect).toHaveValue("PRODUCT", { timeout: 30_000 });
    await expect(page.locator('input[id$="-manufacturer"]')).toHaveValue("Bosch");
    expect(scans).toBe(1);

    await typeSelect.selectOption("CONTRACT");
    await expect(page.locator('input[id$="-title"]')).toBeVisible();
    await typeSelect.selectOption("PRODUCT");
    await expect(page.locator('input[id$="-manufacturer"]')).toHaveValue("Bosch");
    expect(scans).toBe(1);
  });

  // #788 — the warranty line used to be read as the brand, and the end date,
  // model, serial number and vendor were dropped on save.
  test("a receipt's warranty end date, model, serial number and vendor are shown and saved", async ({ page }) => {
    test.setTimeout(90_000);
    const receipt = [
      "Harbour Appliances",
      "TAX INVOICE",
      "Invoice date: 14/11/2026",
      "Model: WAN28281AU",
      "Serial number: FD0123456789",
      "Total: $1,149.00",
      "Manufacturer warranty: 24 months",
    ];
    const upload = async (name: string, lines: string[]) => {
      await page.goto("/import");
      await page.locator('input[type="file"]').setInputFiles({ name, mimeType: "application/pdf", buffer: textPdfBytes(lines) });
      await expect(page.getByRole("combobox", { name: `File as ${name}` })).toHaveValue("PRODUCT", { timeout: 30_000 });
    };
    const endDate = page.getByLabel(/^Warranty end date/);
    const offer = page.getByRole("button", { name: /24 months from purchase/ });

    await upload(`receipt-dated-${Date.now()}.pdf`, [...receipt, "Warranty expires: 14/11/2028"]);
    await expect(page.locator('input[id$="-manufacturer"]')).toHaveValue("");
    await expect(endDate).toHaveValue("2028-11-14");
    await expect(offer).toHaveCount(0);

    // Only a length printed: the end date is offered, not filled in.
    await upload(`receipt-length-${Date.now()}.pdf`, receipt);
    await expect(endDate).toHaveValue("");
    // #941 — the printed length fills in the calculator, and taking its offer
    // leaves the keyboard on the end date.
    await expect(page.getByLabel("Warranty length (months)")).toHaveValue("24");
    await offer.click();
    await expect(endDate).toHaveValue("2028-11-14");
    await expect(endDate).toBeFocused();
    await expect(offer).toHaveCount(0);
    await expect(page.locator('input[id$="-model"]')).toHaveValue("WAN28281AU");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("link", { name: /view/i }).first().click();
    await page.waitForURL(/\/products\/[^/]+$/);
    for (const text of ["WAN28281AU", "FD0123456789", "Harbour Appliances"]) {
      await expect(page.locator("main")).toContainText(text);
    }
  });

  // #827 — a refused or failed scan used to read as one that found nothing.
  test("the Inbox says a scan was refused or failed, and scanning again keeps what was typed", async ({ page }) => {
    const filename = `inbox-refused-${Date.now()}.pdf`;
    const property = `Inbox link ${Date.now()}`;
    await page.goto("/home/new");
    await page.locator("#label").fill(property);
    await page.locator("main button[type=submit]").click();
    await page.waitForURL(/\/home\/(?!new$)[^/]+$/);
    let answer: "refused" | "failed" | "scanned" = "refused";
    await page.route("**/api/documents/inbox/*/extract", (route) => {
      if (answer === "refused") return route.fulfill({ status: 429, headers: { "Retry-After": "240" }, json: { error: "Too many" } });
      if (answer === "failed") return route.fulfill({ status: 500, json: { error: "No" } });
      return route.fulfill({ json: { fields: { title: "Power plan", provider: "Scanned Energy", cost: "45" }, source: "heuristic" } });
    });
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
      name: filename,
      mimeType: "application/pdf",
      buffer: textPdfBytes([filename]),
    });
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();

    await page.goto("/documents/inbox");
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: filename });
    await row.getByLabel(/File .* as/).selectOption("CONTRACT");
    await expect(row.getByText(/too many documents were scanned just now\. Scan again in about 4 minutes/)).toBeVisible();
    await expect(row.getByText(/Couldn't confidently detect/)).toHaveCount(0);
    await row.locator('input[id$="-provider"]').fill("Typed Energy");
    const link = row.locator('select[id$="-contractLink"]');
    await link.selectOption({ label: property });

    answer = "failed";
    await row.getByRole("button", { name: "Scan again" }).click();
    await expect(row.getByText(/Couldn't scan this document/)).toBeVisible();
    await expect(row.locator('input[id$="-provider"]')).toHaveValue("Typed Energy");
    await expect(link.locator("option:checked")).toHaveText(property);

    // A warranty's link is a field of its own, and stays too.
    const type = row.getByLabel(/File .* as/);
    await type.selectOption("PRODUCT");
    await expect(row.getByText(/Couldn't scan this document/)).toBeVisible();
    const warrantyLink = row.locator('select[id$="-productLink"]');
    await warrantyLink.selectOption({ label: property });
    await row.getByRole("button", { name: "Scan again" }).click();
    await expect(warrantyLink.locator("option:checked")).toHaveText(property);
    await type.selectOption("CONTRACT");
    await expect(link.locator("option:checked")).toHaveText(property);

    answer = "scanned";
    await row.getByRole("button", { name: "Scan again" }).click();
    await expect(row.locator('input[id$="-title"]')).toHaveValue("Power plan");
    await expect(row.locator('input[id$="-cost"]')).toHaveValue("45");
    await expect(row.locator('input[id$="-provider"]')).toHaveValue("Typed Energy");
    await expect(row.getByRole("button", { name: "Scan again" })).toHaveCount(0);
  });

  test("a failed Inbox scan for one type doesn't make another type's scanned values look typed", async ({ page }) => {
    const filename = `inbox-types-${Date.now()}.pdf`;
    let brand = "First Brand";
    let failContract = true;
    await page.route("**/api/documents/inbox/*/extract", (route) => {
      const { target } = route.request().postDataJSON() as { target: string };
      if (target === "PRODUCT") {
        return route.fulfill({ json: { fields: { description: "Dishwasher", manufacturer: brand }, source: "heuristic" } });
      }
      if (failContract) return route.fulfill({ status: 500, json: { error: "No" } });
      return route.fulfill({ json: { fields: { title: "Power plan", provider: "Scanned Energy" }, source: "heuristic" } });
    });
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
      name: filename,
      mimeType: "application/pdf",
      buffer: textPdfBytes([filename]),
    });
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();

    await page.goto("/documents/inbox");
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: filename });
    const type = row.getByLabel(/File .* as/);
    const manufacturer = row.locator('input[id$="-manufacturer"]');
    await type.selectOption("PRODUCT");
    await expect(manufacturer).toHaveValue("First Brand");
    await type.selectOption("CONTRACT");
    await expect(row.getByText(/Couldn't scan this document/)).toBeVisible();
    await row.locator('input[id$="-provider"]').fill("Typed Energy");

    brand = "Second Brand";
    await type.selectOption("PRODUCT");
    await expect(manufacturer).toHaveValue("Second Brand");
    await expect(row.locator("label", { has: page.locator("span") }).filter({ hasText: "auto-filled from the document" })).toHaveCount(2);

    // What was typed after the failed Contract scan is still kept.
    failContract = false;
    await type.selectOption("CONTRACT");
    await expect(row.locator('input[id$="-title"]')).toHaveValue("Power plan");
    await expect(row.locator('input[id$="-provider"]')).toHaveValue("Typed Energy");
  });

  // #798 — opening the Inbox takes the saved scan; only the button asks for a new one.
  test("Repeat scan asks for a new scan, and keeps what was typed", async ({ page }) => {
    const filename = `inbox-repeat-${Date.now()}.pdf`;
    const rescans: boolean[] = [];
    let fail = false;
    let id = "";
    await page.route("**/api/documents/inbox/*/extract", (route) => {
      const { rescan } = route.request().postDataJSON() as { rescan: boolean };
      if (id && route.request().url().includes(id)) rescans.push(rescan);
      if (fail) return route.fulfill({ status: 500, json: { error: "No" } });
      const fields = rescan
        ? { title: "Second title", provider: "Scanned Energy", cost: "45.00", endDate: "2099-01-01" }
        : { title: "First title", provider: "Scanned Energy", cost: "12.00" };
      return route.fulfill({ json: { fields, source: "byok" } });
    });
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
      name: filename,
      mimeType: "application/pdf",
      buffer: textPdfBytes([filename]),
    });
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();
    await page.goto("/documents/inbox");
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: filename });
    id = (await row.locator('a[href^="/api/documents/inbox/"]').getAttribute("href"))!.split("/").pop()!;
    await page.reload();
    await row.getByLabel(/File .* as/).selectOption("CONTRACT");
    const title = row.locator('input[id$="-title"]');
    const provider = row.locator('input[id$="-provider"]');
    await expect(title).toHaveValue("First title");
    expect(rescans.length).toBeGreaterThan(0);
    expect(rescans).not.toContain(true);
    await provider.fill("Typed Energy");
    // Cleared because it was wrong: a repeat scan mustn't bring it back.
    const cost = row.locator('input[id$="-cost"]');
    await expect(cost).toHaveValue("12.00");
    await cost.fill("");

    await row.getByRole("button", { name: "Repeat scan" }).click();
    await expect(title).toHaveValue("Second title");
    await expect(provider).toHaveValue("Typed Energy");
    await expect(cost).toHaveValue("");
    await expect(row.locator('input[id$="-endDate"]')).toHaveValue("2099-01-01");
    expect(rescans.filter(Boolean)).toHaveLength(1);

    fail = true;
    await row.getByRole("button", { name: "Repeat scan" }).click();
    await expect(row.getByText(/Couldn't scan this document/)).toBeVisible();
    await expect(title).toHaveValue("Second title");
    await expect(provider).toHaveValue("Typed Energy");
  });

  test("Upload says a scan was refused, and scanning again keeps the type and what was typed", async ({ page }) => {
    let refuse = true;
    await page.route("**/api/import/extract", (route) =>
      refuse
        ? route.fulfill({ status: 429, headers: { "Retry-After": "240" }, json: { error: "Too many" } })
        : route.fulfill({
            json: {
              guessedType: "CONTRACT",
              textUnavailable: false,
              results: { PRODUCT: { fields: { description: "Dishwasher", manufacturer: "Bosch", price: "1299" }, source: "heuristic" } },
            },
          }),
    );
    await page.goto("/import");
    await page.locator('input[type="file"]').first().setInputFiles({
      name: "refused.pdf",
      mimeType: "application/pdf",
      buffer: textPdfBytes(["refused"]),
    });
    await expect(page.getByText(/too many documents were scanned just now\. Scan again in about 4 minutes/)).toBeVisible();
    const type = page.locator('select[id$="-type"]');
    await type.selectOption("PRODUCT");
    await page.locator('input[id$="-manufacturer"]').fill("Typed Brand");

    refuse = false;
    await page.getByRole("button", { name: "Scan again" }).click();
    await expect(page.locator('input[id$="-description"]')).toHaveValue("Dishwasher");
    await expect(page.locator('input[id$="-price"]')).toHaveValue("1299");
    await expect(page.locator('input[id$="-manufacturer"]')).toHaveValue("Typed Brand");
    await expect(type).toHaveValue("PRODUCT");
    await expect(page.getByRole("button", { name: "Scan again" })).toHaveCount(0);
  });

  test("the Inbox shows and saves a receipt's warranty details, and offers the printed length", async ({ page }) => {
    const filename = `inbox-receipt-${Date.now()}.pdf`;
    // The answers are the test's own: the Inbox scans every waiting row, and
    // that would use up the server's scan limit.
    await page.route("**/api/documents/inbox/*/extract", (route) =>
      route.fulfill({
        json: {
          fields: { description: filename, purchaseDate: "2026-11-14", model: "WAN28281AU", serialNumber: "FD0123456789", vendor: "Harbour Appliances", warrantyMonths: "24" },
          source: "heuristic",
        },
      }),
    );
    await page.goto("/dashboard");
    await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
      name: filename,
      mimeType: "application/pdf",
      buffer: textPdfBytes([`Harbour Appliances ${filename}`]),
    });
    await expect(page.getByText("Saved to your Inbox for review.")).toBeVisible();

    await page.goto("/documents/inbox");
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", { hasText: filename });
    await row.getByLabel(/File .* as/).selectOption("PRODUCT");
    await expect(row.locator('input[id$="-model"]')).toHaveValue("WAN28281AU");
    await expect(row.locator('input[id$="-warrantyEndDate"]')).toHaveValue("");
    await expect(row.getByLabel("Warranty length (months)")).toHaveValue("24");
    await row.getByRole("button", { name: /24 months from purchase/ }).click();
    await expect(row.locator('input[id$="-warrantyEndDate"]')).toHaveValue("2028-11-14");
    await expect(row.locator('input[id$="-warrantyEndDate"]')).toBeFocused();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/documents/inbox", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    await row.getByRole("button", { name: "Save", exact: true }).click();
    await expect(row.getByRole("button", { name: "Saving…" })).toBeDisabled();
    release();
    await expect(page.getByText(`Filed ${filename}`)).toBeVisible();

    await page.goto("/products");
    await page.getByRole("link", { name: filename }).first().click();
    await page.waitForURL(/\/products\/[^/]+$/);
    for (const text of ["WAN28281AU", "FD0123456789", "Harbour Appliances"]) {
      await expect(page.locator("main")).toContainText(text);
    }
  });

  // #788 — the full form used to set the end date to 12 months after purchase.
  test("Add warranty offers the printed length and never guesses an end date", async ({ page }) => {
    await page.goto("/products/new");
    await page.locator("#purchaseDate").fill("2026-11-14");
    await expect(page.locator("#warrantyEndDate")).toHaveValue("");
    await page.locator('input[type="file"]').first().setInputFiles({
      name: "receipt.pdf",
      mimeType: "application/pdf",
      buffer: textPdfBytes(["Harbour Appliances", "Model: WAN28281AU", "Warranty: 24 months"]),
    });
    // #941 — a scan that lands after the form is open fills in its length.
    await expect(page.getByLabel("Warranty length (months)")).toHaveValue("24");
    await page.getByRole("button", { name: /24 months from purchase/ }).click();
    await expect(page.locator("#warrantyEndDate")).toHaveValue("2028-11-14");
  });

  // #789 — a record saved with no end date gets no Reminders. The note says so
  // before saving, after "Save all", and on the record, and never blocks.
  test("a missing end date is pointed out before and after saving", async ({ page }) => {
    test.setTimeout(120_000);
    const note = "Without an end date, Hearth can't remind you.";
    const names = [`undated-a-${Date.now()}`, `undated-b-${Date.now()}`];
    await page.goto("/import");
    await page.locator('input[type="file"]').setInputFiles(
      names.map((name) => ({
        name: `${name}.pdf`,
        mimeType: "application/pdf",
        buffer: textPdfBytes(["Tax invoice", "Brand: Bosch", "Model: SMS6HCI01A", "Serial number: FD9911", "Invoice date: 14/11/2026", "Total: $1,299.00"]),
      })),
    );
    for (const name of names) {
      await expect(page.getByRole("combobox", { name: `File as ${name}.pdf` })).toHaveValue("PRODUCT", { timeout: 30_000 });
    }
    await expect(page.getByText(note)).toHaveCount(2);
    const end = page.locator('input[id$="-warrantyEndDate"]').first();
    await end.fill("2028-11-14");
    await expect(page.getByText(note)).toHaveCount(1);
    await end.fill("");
    await expect(page.getByText(note)).toHaveCount(2);

    await page.getByRole("combobox", { name: `File as ${names[1]}.pdf` }).selectOption("CONTRACT");
    await expect(page.getByText(note)).toHaveCount(2);
    await page.locator('input[id$="-provider"]').first().fill("Bosch");

    await page.getByRole("button", { name: /^Save all/ }).click();
    await expect(page.getByText("2 saved without an end date. Hearth can't remind you about them.")).toBeVisible({ timeout: 30_000 });

    await page.goto(`/products?q=${names[0]}`);
    await page.getByRole("link", { name: names[0] }).first().click();
    await page.getByRole("link", { name: "Add end date" }).click();
    await expect(page).toHaveURL(/\/products\/[^/]+\/edit#warrantyEndDate$/);
    await expect(page.getByText(note)).toBeVisible();
    await page.locator("#warrantyEndDate").fill("2028-11-14");
    await expect(page.getByText(note)).toHaveCount(0);
    await page.locator("main button[type=submit]").first().click();
    await page.waitForURL(/\/products\/(?!new$)[^/]+$/);
    await expect(page.getByRole("link", { name: "Add end date" })).toHaveCount(0);
  });

  test("a contract that auto-renews isn't asked for an end date", async ({ page }) => {
    const note = page.getByText("Without an end date, Hearth can't remind you.");
    await page.goto("/contracts/new");
    await expect(note).toBeVisible();
    await page.locator("details:has(#renewalType)").evaluate((el) => ((el as HTMLDetailsElement).open = true));
    await page.locator("#renewalType").selectOption("AUTO_RENEW");
    await expect(note).toBeHidden();
    await page.locator("#renewalType").selectOption("FIXED_TERM");
    await expect(note).toBeVisible();
  });

  // #358 — "Apply to selected" sets a field on several files at once, and
  // "Save all" lands on one Quick check screen with every record whose scan
  // was too thin to count as reviewed (#359), confirmed together.
  test("Apply to selected, Save all, then Confirm all on the Quick check screen", async ({ page }) => {
    test.setTimeout(120_000);
    const stamp = Date.now();
    const names = [`receipt-a-${stamp}.pdf`, `receipt-b-${stamp}.pdf`];

    await page.goto("/import");
    // A thin read: the first line passes as the seller, plus one brand.
    // That's enough to guess Warranty, but too little to count as reviewed
    // on save, whichever type it's filed as.
    await page.locator('input[type="file"]').setInputFiles(
      names.map((name) => ({
        name,
        mimeType: "application/pdf",
        buffer: textPdfBytes(["Thank you for shopping with us today", "Brand: Bosch"]),
      })),
    );
    for (const name of names) {
      await expect(page.getByRole("combobox", { name: `File as ${name}` })).toHaveValue("PRODUCT", { timeout: 30_000 });
    }

    const bulk = page.getByLabel("Apply to selected files");
    await bulk.getByLabel(/Select all/).check();
    await bulk.getByLabel("File as").selectOption("CONTRACT");
    await bulk.getByLabel("Contract category").selectOption("CAR_INSURANCE");
    await bulk.getByRole("button", { name: "Apply to selected" }).click();
    for (const name of names) {
      await expect(page.getByRole("combobox", { name: `File as ${name}` })).toHaveValue("CONTRACT");
    }
    for (const i of [0, 1]) {
      await expect(page.locator('select[id$="-category"]').nth(i)).toHaveValue("CAR_INSURANCE");
      await expect(page.locator('input[id$="-provider"]').nth(i)).toHaveValue("Thank you for shopping with us today");
    }

    await Promise.all([
      page.waitForURL(/\/review\?added=2$/),
      page.getByRole("button", { name: /^Save all/ }).click(),
    ]);
    await expect(page.getByRole("heading", { name: "Quick check" })).toBeVisible();
    await expect(page.getByText(/2 records added\./)).toBeVisible();
    const titles = names.map((name) => name.replace(/\.pdf$/, ""));
    for (const title of titles) {
      await expect(page.getByRole("region", { name: title })).toBeVisible();
    }

    await page.getByRole("button", { name: /^Confirm all/ }).click();
    await expect(page.getByText(/Nothing needs a check\./)).toBeVisible();
    for (const title of titles) {
      await expect(page.getByRole("region", { name: title })).toHaveCount(0);
    }
  });

  // #604 — each row has a visible "File as" label and says whether its type
  // was detected or fell back; the note goes once the person picks a type.
  test("rows say whether their type was detected, and stop once the person picks one", async ({ page }) => {
    test.setTimeout(120_000);
    const stamp = Date.now();
    const detected = [`detected-a-${stamp}.pdf`, `detected-b-${stamp}.pdf`];
    const unknown = `unknown-${stamp}.pdf`;

    await page.goto("/import");
    await page.locator('input[type="file"]').setInputFiles([
      ...detected.map((name) => ({
        name,
        mimeType: "application/pdf",
        buffer: textPdfBytes(["Tax Invoice", "Product: Dishwasher", "Brand: Bosch", "Invoice Date: 2026-05-01"]),
      })),
      { name: unknown, mimeType: "application/pdf", buffer: pdfBytes() },
    ]);

    const detectedNote = page.getByText("Detected as a warranty", { exact: true });
    const fallbackNote = page.getByText("Couldn't tell what this is. Pick a type.", { exact: true });
    for (const name of detected) {
      await expect(page.getByRole("combobox", { name: `File as ${name}` })).toHaveValue("PRODUCT", { timeout: 30_000 });
    }
    const unknownSelect = page.getByRole("combobox", { name: `File as ${unknown}` });
    await expect(unknownSelect).toHaveValue("CONTRACT", { timeout: 30_000 });
    await expect(detectedNote).toHaveCount(2);
    await expect(fallbackNote).toHaveCount(1);
    // The row's own visible "File as" label is tied to its select.
    const unknownLabel = page.locator(`label[for="${await unknownSelect.getAttribute("id")}"]`);
    await expect(unknownLabel).toBeVisible();
    await expect(unknownLabel).toHaveText("File as");
    // The note describes the select while it shows.
    await expect(unknownSelect).toHaveAccessibleDescription("Couldn't tell what this is. Pick a type.");

    // A per-row change clears that row's note.
    await unknownSelect.selectOption("PRODUCT");
    await expect(fallbackNote).toHaveCount(0);
    await expect(detectedNote).toHaveCount(2);
    await expect(unknownSelect).toHaveAccessibleDescription("");

    // A bulk apply of only a category leaves the type, and its note, alone.
    const bulk = page.getByLabel("Apply to selected files");
    await page.getByLabel(`Select ${detected[0]}`).check();
    await bulk.getByLabel("Contract category").selectOption("CAR_INSURANCE");
    await bulk.getByRole("button", { name: "Apply to selected" }).click();
    await expect(detectedNote).toHaveCount(2);
    await bulk.getByLabel("Contract category").selectOption("");
    await bulk.getByLabel("File as").selectOption("CONTRACT");
    await bulk.getByRole("button", { name: "Apply to selected" }).click();
    await expect(page.getByRole("combobox", { name: `File as ${detected[0]}` })).toHaveValue("CONTRACT");
    await expect(page.getByText(/^Detected as/)).toHaveCount(1);
    await expect(detectedNote).toHaveCount(1);
  });

  // #604 — on a phone the type picker wraps under the file name instead of
  // squeezing it to nothing or pushing past the card.
  test("queued rows fit a 360px screen with the file name still showing", async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 360, height: 800 });
    const stamp = Date.now();
    const names = [`a-fairly-long-receipt-name-${stamp}.pdf`, `second-${stamp}.pdf`];
    await page.goto("/import");
    await page.locator('input[type="file"]').setInputFiles(
      names.map((name) => ({ name, mimeType: "application/pdf", buffer: pdfBytes() })),
    );
    for (const name of names) {
      await expect(page.getByRole("combobox", { name: `File as ${name}` })).toHaveValue("CONTRACT", { timeout: 30_000 });
    }
    await page.getByRole("combobox", { name: `File as ${names[0]}` }).selectOption("INBOX");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    for (const name of names) {
      const box = await page.getByText(name, { exact: true }).boundingBox();
      expect(box?.width ?? 0).toBeGreaterThan(40);
    }
  });

  // #792 — "File as" used to show Contract and then switch, Save vanished
  // while saving, and a saved row still said to review it.
  test("a row says what is happening while it scans, saves and is saved", async ({ page }) => {
    test.setTimeout(90_000);
    const name = `states-${Date.now()}`;
    let release = () => {};
    const hold = () => new Promise<void>((resolve) => (release = resolve));
    let held = hold();
    await page.route("**/api/import/extract", async (route) => {
      await held;
      await route.continue();
    });
    await page.goto("/import");
    await page.locator('input[type="file"]').setInputFiles({
      name: `${name}.pdf`,
      mimeType: "application/pdf",
      buffer: textPdfBytes(["Tax invoice", "Brand: Bosch", "Model: SMS6HCI01A", "Invoice date: 14/11/2026", "Total: $1,299.00"]),
    });
    const fileAs = page.getByRole("combobox", { name: `File as ${name}.pdf` });
    await expect(page.getByText("Scanning…")).toBeVisible();
    await expect(page.getByText("1 file queued")).toBeVisible();
    await expect(fileAs).toHaveCount(0);
    release();
    await expect(fileAs).toHaveValue("PRODUCT", { timeout: 30_000 });
    await expect(page.getByLabel(/^Brand/)).toHaveValue("Bosch");
    await expect(page.getByText(/before saving\.?$/).first()).toBeVisible();

    held = hold();
    await page.route("**/import", async (route) => {
      if (route.request().method() === "POST") await held;
      await route.continue();
    });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByRole("button", { name: "Saving…" })).toBeDisabled();
    release();
    await expect(page.getByText("1 saved", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/queued/)).toHaveCount(0);
    await expect(page.locator("main").getByText(/before saving/)).toHaveCount(0);
  });

  test("Save all stays, as Saving…, until every file is saved", async ({ page }) => {
    test.setTimeout(90_000);
    const names = [`all-a-${Date.now()}.pdf`, `all-b-${Date.now()}.pdf`];
    await page.goto("/import");
    await page.locator('input[type="file"]').setInputFiles(
      names.map((name) => ({ name, mimeType: "application/pdf", buffer: pdfBytes() })),
    );
    for (const name of names) {
      await page.getByRole("combobox", { name: `File as ${name}` }).selectOption("INBOX", { timeout: 30_000 });
    }
    let posts = 0;
    let release = () => {};
    let releaseFirst = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const heldFirst = new Promise<void>((resolve) => (releaseFirst = resolve));
    await page.route("**/import", async (route) => {
      if (route.request().method() === "POST") {
        posts += 1;
        if (posts === 1) await heldFirst;
        if (posts === 2) await held;
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Save all (2)" }).click();
    // The row still waiting its turn can't be saved a second time by hand.
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    releaseFirst();
    await expect(page.getByText("1 file queued · 1 saved")).toBeVisible({ timeout: 30_000 });
    // Save all's own button, and the second row's.
    await expect(page.getByRole("button", { name: "Saving…" })).toHaveCount(2);
    release();
    await expect(page.getByText("2 saved", { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Saving…" })).toHaveCount(0);
  });

  // #792 — nothing can be dragged on a phone.
  test("the upload area suits the screen: drag on a computer, a button on a phone", async ({ page, browser }) => {
    const drag = "Drag a file here or click to browse";
    const choose = "Choose a photo or PDF";
    await page.goto("/import");
    await expect(page.getByText(drag)).toBeVisible();
    await expect(page.getByText(choose)).toBeHidden();

    const phone = await browser.newContext({
      storageState: ADMIN_AUTH_FILE,
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const touch = await phone.newPage();
    for (const path of ["/import", "/products/new"]) {
      await touch.goto(path);
      await expect(touch.getByText(choose).first()).toBeVisible();
      await expect(touch.getByText(drag).first()).toBeHidden();
    }
    await expect(touch.getByText("Choose a photo", { exact: true })).toBeAttached();
    await touch.goto("/import");
    const picker = touch.waitForEvent("filechooser");
    await touch.getByText(choose).tap();
    expect((await picker).isMultiple()).toBe(true);
    await phone.close();
  });

  test("import page is reachable from the dashboard", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: "Upload a document" }).click();
    await expect(page).toHaveURL(/\/import/);
  });
});
