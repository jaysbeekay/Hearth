import fs from "fs";
import path from "path";
import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE, UPLOADS_DIR } from "../env";
import { openFormSections } from "../formSections";

test.use({ storageState: ADMIN_AUTH_FILE });

function pdfBytes(): Buffer {
  return Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n");
}

// Unique per run of this file. A failed test retries the whole serial group,
// which creates the vehicle again in the same DB; a fixed label then matched
// both cards and the retry failed on a strict-mode violation.
const VEHICLE_LABEL = `Test Vehicle ${Date.now().toString(36)}`;

test.describe.serial("Vehicles module", () => {
  let vehicleId: string;
  let itemId: string;

  test("enable the Vehicles module", async ({ page }) => {
    await page.goto("/settings/modules");
    const vehiclesRow = page.locator("li", { hasText: "Vehicles" });
    await expect(vehiclesRow).toBeVisible();

    if (await vehiclesRow.getByRole("button", { name: "Enable" }).count()) {
      await vehiclesRow.getByRole("button", { name: "Enable" }).click();
      await expect(page.locator("body")).toContainText("Module enabled.");
    }
  });

  test("create a vehicle", async ({ page }) => {
    await page.goto("/vehicles/new");
    await openFormSections(page);
    await page.locator("#label").fill(VEHICLE_LABEL);
    await page.locator("#make").fill("Toyota");
    await page.locator("#model").fill("Camry");
    await page.locator("#year").fill("2020");
    await page.getByRole("button", { name: "Add vehicle" }).click();
    // Exclude "new" itself — a bare /vehicles\/[^/]+$/ also matches while
    // still on /vehicles/new, before the real post-submit redirect.
    await page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/);

    vehicleId = new URL(page.url()).pathname.split("/").pop()!;
    expect(vehicleId).toBeTruthy();
    await expect(page.locator("body")).toContainText(VEHICLE_LABEL);
  });

  test("add a service record to the vehicle", async ({ page }) => {
    await page.goto(`/vehicles/${vehicleId}`);
    await page.getByRole("link", { name: "Add service record" }).click();
    await page.waitForURL(/\/vehicles\/[^/]+\/items\/new$/);

    await page.locator("#title").fill("Test Service Record");
    await page.getByRole("button", { name: "Add service record" }).click();
    await page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/);

    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", {
      hasText: "Test Service Record",
    });
    const editHref = await row.getByRole("link", { name: "Edit" }).getAttribute("href");
    itemId = editHref!.split("/").slice(-2, -1)[0];
    expect(itemId).toBeTruthy();
    await expect(page.locator("body")).toContainText("Test Service Record");
  });

  test("upload a document to the service record", async ({ page }) => {
    await page.goto(`/vehicles/${vehicleId}`);

    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", {
      hasText: "Test Service Record",
    });
    await row.locator('input[type="file"]').setInputFiles({
      name: "maintenance.pdf",
      mimeType: "application/pdf",
      buffer: pdfBytes(),
    });
    // "Add document" (#405) uploads as soon as the file is chosen.
    await expect(row.locator('a[href^="/api/documents/"]', { hasText: "maintenance.pdf" })).toBeVisible({ timeout: 30_000 });

    const fileDir = path.join(UPLOADS_DIR, "vehicle-items", itemId);
    expect(fs.existsSync(fileDir)).toBe(true);
  });

  test("edit the service record", async ({ page }) => {
    await page.goto(`/vehicles/${vehicleId}/items/${itemId}/edit`);
    await page.locator("#title").fill("Updated Service Record");
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/);

    await expect(page.locator("body")).toContainText("Updated Service Record");
  });

  // #287's soft-delete applies here too: deleting a service record moves it
  // to Trash and leaves its files untouched until "Delete permanently" is
  // used from there — mirrors the contract/product lifecycle checked in
  // 17-parent-delete-cleanup.spec.ts.
  test("deleting the service record moves it to Trash without touching its files, until permanently deleted", async ({
    page,
  }) => {
    const fileDir = path.join(UPLOADS_DIR, "vehicle-items", itemId);
    expect(fs.existsSync(fileDir)).toBe(true);

    await page.goto(`/vehicles/${vehicleId}`);
    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", {
      hasText: "Updated Service Record",
    });
    await row.getByRole("button", { name: "More actions for Updated Service Record", exact: true }).click();
    await row.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();

    // Soft-deleted: gone from the active list, but the files are untouched.
    await expect(page.locator("body")).not.toContainText("Updated Service Record");
    expect(fs.existsSync(fileDir)).toBe(true);

    await page.goto("/settings/trash");
    await expect(page.locator("body")).toContainText("Updated Service Record");

    const trashRow = page.locator("li", { hasText: "Updated Service Record" });
    await trashRow.getByRole("button", { name: "Delete permanently" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Delete permanently" })
      .click();
    await expect(page.locator("body")).not.toContainText("Updated Service Record");

    expect(fs.existsSync(fileDir)).toBe(false);
  });

  // #230 — purchase receipts/invoices/finance agreements previously had no
  // dedicated place on a vehicle; self-contained (creates and deletes its
  // own item) so it doesn't disturb the shared vehicleId/itemId lifecycle.
  test("add a purchase record with a document to the vehicle", async ({ page }) => {
    await page.goto(`/vehicles/${vehicleId}`);
    await page.getByRole("link", { name: "Add service record" }).click();
    await page.waitForURL(/\/vehicles\/[^/]+\/items\/new$/);

    await page.locator("#type").selectOption("PURCHASE");
    await page.locator("#title").fill("Test Purchase Record");
    await page.getByRole("button", { name: "Add service record" }).click();
    await page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/);

    const row = page.locator("div.rounded-lg.border.border-border.bg-surface", {
      hasText: "Test Purchase Record",
    });
    await expect(row).toContainText("Purchase");

    await row.locator('input[type="file"]').setInputFiles({
      name: "purchase-invoice.pdf",
      mimeType: "application/pdf",
      buffer: pdfBytes(),
    });
    await expect(row.locator('a[href^="/api/documents/"]', { hasText: "purchase-invoice.pdf" })).toBeVisible({
      timeout: 30_000,
    });

    await row.getByRole("button", { name: "More actions for Test Purchase Record", exact: true }).click();
    await row.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.locator("body")).not.toContainText("Test Purchase Record");
  });

  // #240 — reuses the same reminderDaysBefore/threshold/channel pipeline as
  // regoExpiry/insuranceExpiry, so this checks the surfacing (detail page,
  // reminder health card, list-page badge), not the delivery pipeline
  // itself, matching this file's existing level of coverage for the sibling
  // expiry fields.
  test("setting a next service date surfaces a service reminder", async ({ page }) => {
    const soon = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
    const regoDue = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);

    await page.goto(`/vehicles/${vehicleId}/edit`);
    await openFormSections(page);
    await page.locator("#nextServiceDue").fill(soon);
    // A second date, so the card has to hold both (#516 review).
    await page.locator("#regoExpiry").fill(regoDue);
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/);

    await expect(page.getByText("Next service due")).toBeVisible();
    // #360 — one Reminder card lists each of the Vehicle's dates.
    // The nearest box around the heading that holds the date lines.
    const reminderCard = page
      .getByRole("heading", { name: "Reminders", exact: true })
      .locator("xpath=ancestor::*[.//li][1]");
    await expect(page.getByRole("heading", { name: "Reminders", exact: true })).toHaveCount(1);
    await expect(reminderCard.locator("li", { hasText: /^Service: / })).toBeVisible();
    await expect(reminderCard.locator("li", { hasText: /^Registration: / })).toBeVisible();

    await page.goto("/vehicles");
    const card = page.locator("a", { hasText: VEHICLE_LABEL });
    // #384 — the Due policy's label for a service date inside its window.
    await expect(card.getByText(/^Service due \d{1,2} [A-Z][a-z]{2}( \d{4})?$/)).toBeVisible();
  });

  // #936 — Hearth books and renews nothing, so each dashboard action opens
  // Edit vehicle on its one date, focused and explained.
  test("each dashboard Vehicle action opens Edit vehicle on its date", async ({ page }) => {
    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    await page.goto(`/vehicles/${vehicleId}/edit`);
    // All three inside the household's Due soon window. Later tests type over
    // the insurance date and only need a rego date to be set.
    await page.locator("#regoExpiry").fill(inDays(10));
    await page.locator("#insuranceExpiry").fill(inDays(12));
    await page.getByRole("button", { name: "Save changes" }).click();
    await page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/);

    for (const [label, field, hint] of [
      ["Update registration date", "regoExpiry", "Renewed the registration? Enter its new expiry date and save."],
      ["Update insurance date", "insuranceExpiry", "Renewed the insurance? Enter its new expiry date and save."],
      ["Update service date", "nextServiceDue", "Had the service done? Enter the next service date and save."],
    ]) {
      await page.goto("/dashboard");
      const row = page.locator("[data-focus-row]", { hasText: VEHICLE_LABEL }).filter({
        has: page.getByRole("link", { name: label, exact: true }),
      });
      // Check the link, then follow it: a click right after goto() can land
      // before React hydrates and do nothing (see 26-document-search.spec.ts).
      const href = `/vehicles/${vehicleId}/edit?update=${field}`;
      await expect(row.getByRole("link", { name: label, exact: true })).toHaveAttribute("href", href);
      await page.goto(href);
      await expect(page.getByText(hint)).toBeVisible();
      await expect(page.locator(`#${field}`)).toBeFocused();
      await expect(page.locator(`#${field}`)).toHaveAccessibleDescription(new RegExp(hint.replace(/\?/g, "\\?")));
    }

    // Plain Edit vehicle, or any other ?update=, shows no hint.
    for (const query of ["", "?update=label"]) {
      await page.goto(`/vehicles/${vehicleId}/edit${query}`);
      await expect(page.locator("#label")).toBeVisible();
      await expect(page.locator("#update-hint")).toHaveCount(0);
    }
  });

  // #360 - one Reminder card per Vehicle, with a line per date it reminds about.
  const insuranceReminderLine = (page: Page) => page.locator("li", { hasText: /^Insurance: / });

  // #456 - a Contract that Covers the Vehicle supplies its insurance date.
  test.describe.serial("a Contract that Covers the Vehicle", () => {
    let policyId: string;
    const policyTitle = "Covers E2E Policy";
    // The service test above also typed in a rego date, so the hint names both.
    const BOTH_HINT = "Add the insurance policy or the registration as a contract to track cost and documents.";

    test("with no covering Contract, the manual date stays with a hint", async ({ page }) => {
      await page.goto(`/vehicles/${vehicleId}/edit`);
      await page.locator("#insuranceExpiry").fill("2031-01-01");
      await page.getByRole("button", { name: "Save changes" }).click();
      await page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/);

      await expect(page.getByText("Insurance expires")).toBeVisible();
      await expect(page.getByText(BOTH_HINT)).toBeVisible();
      await expect(insuranceReminderLine(page)).toBeVisible();
    });

    test("Add insurance opens the contract form pre-linked, as car insurance", async ({ page }) => {
      await page.goto(`/vehicles/${vehicleId}`);
      await page.getByRole("link", { name: "Add insurance" }).click();
      await page.waitForURL(/\/contracts\/new\?/);

      await expect(page.locator("#category")).toHaveValue("CAR_INSURANCE");
      await expect(page.getByLabel("Linked to")).toHaveValue(`vehicle:${vehicleId}`);

      await page.locator("#title").fill(policyTitle);
      await page.locator("#provider").fill("Allianz");
      await page.locator("#endDate").fill("2031-06-15");
      await page.locator("main button[type=submit]").click();
      await page.waitForURL(/\/contracts\/(?!new)[^/?]+(\?.*)?$/);
      policyId = new URL(page.url()).pathname.split("/").pop()!;

      // #487 review - it says which of the Vehicle's own dates it replaced; that
      // date (1 Jan 2031) is earlier than the policy's end, so check it.
      const notice = page.getByRole("status").filter({ hasText: "This contract now sets the vehicle's insurance date" });
      await expect(notice).toContainText("no longer sends reminders");
      await expect(notice).toContainText("check this contract's end date is right");
      await expect(notice.getByRole("link", { name: /^Edit / })).toHaveAttribute("href", `/vehicles/${vehicleId}/edit`);
    });

    test("the Vehicle shows the date as derived, read-only, with one Reminder stream", async ({ page }) => {
      await page.goto(`/vehicles/${vehicleId}`);
      await expect(page.getByRole("link", { name: `From ${policyTitle}` })).toHaveAttribute(
        "href",
        `/contracts/${policyId}`,
      );
      // Only the rego date is still typed in, so the hint names only it.
      await expect(page.getByText("Add the registration as a contract to track cost and documents.")).toBeVisible();
      await expect(page.getByText(/the insurance policy/)).toHaveCount(0);
      // The Contract's Reminders replace the Vehicle's own for this date.
      await expect(insuranceReminderLine(page)).toHaveCount(0);
      await expect(page.getByRole("link", { name: "Add insurance" })).toHaveCount(0);

      await page.goto(`/contracts/${policyId}`);
      await expect(page.getByText("Covers its insurance date")).toBeVisible();

      await page.goto(`/vehicles/${vehicleId}/edit`);
      await expect(page.locator("input#insuranceExpiry")).toHaveCount(0);
      await expect(page.getByRole("link", { name: `From ${policyTitle}` })).toBeVisible();

      // #936 — the dashboard action for a Covered date points at the contract.
      await page.goto(`/vehicles/${vehicleId}/edit?update=insuranceExpiry`);
      const hint = page.locator("#update-hint");
      await expect(hint).toHaveText(`This date comes from ${policyTitle}. Change it on that contract.`);
      await expect(hint.getByRole("link", { name: policyTitle })).toHaveAttribute("href", `/contracts/${policyId}`);
    });

    test("saving the Vehicle keeps its manual date for when the Contract is cancelled", async ({ page }) => {
      await page.goto(`/vehicles/${vehicleId}/edit`);
      await page.getByRole("button", { name: "Save changes" }).click();
      await page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/);

      await page.goto(`/contracts/${policyId}/edit`);
      await page.selectOption("#status", "CANCELLED");
      await page.locator("main button[type=submit]").click();
      await page.waitForURL(new RegExp(`/contracts/${policyId}(\\?.*)?$`));
      // The Contract page says which of the Vehicle's own dates applies again.
      await expect(page.getByText("will apply again")).toBeVisible();

      await page.goto(`/vehicles/${vehicleId}`);
      await expect(page.getByRole("link", { name: `From ${policyTitle}` })).toHaveCount(0);
      await expect(page.getByText(BOTH_HINT)).toBeVisible();
      await expect(insuranceReminderLine(page)).toBeVisible();
      await expect(page.getByRole("link", { name: "Add insurance" })).toBeVisible();
    });

    test("a Registration Contract Covers the rego date the same way", async ({ page }) => {
      await page.goto(`/vehicles/${vehicleId}`);
      await page.getByRole("link", { name: "Add registration" }).click();
      await expect(page.locator("#category")).toHaveValue("REGISTRATION");
      await page.locator("#title").fill("Covers E2E Rego");
      await page.locator("#provider").fill("Transport Dept");
      await page.locator("#endDate").fill("2031-08-20");
      await page.locator("main button[type=submit]").click();
      await page.waitForURL(/\/contracts\/(?!new)[^/?]+(\?.*)?$/);

      await page.goto(`/vehicles/${vehicleId}`);
      await expect(page.getByText("Registration expires")).toBeVisible();
      await expect(page.getByRole("link", { name: "From Covers E2E Rego" })).toBeVisible();
    });
  });

  test("delete the vehicle", async ({ page }) => {
    await page.goto(`/vehicles/${vehicleId}`);
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
    await page.waitForURL(/\/vehicles$/);

    await expect(page.locator("body")).not.toContainText(VEHICLE_LABEL);
  });
});
