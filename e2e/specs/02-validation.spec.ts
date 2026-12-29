import fs from "fs";
import { test, expect } from "@playwright/test";
import { ADMIN_AUTH_FILE, FIXTURES_FILE, type Fixtures } from "../env";

test.use({ storageState: ADMIN_AUTH_FILE });

let newSegmentUrl: string;

test.beforeAll(() => {
  const { tripAId } = JSON.parse(fs.readFileSync(FIXTURES_FILE, "utf8")) as Fixtures;
  newSegmentUrl = `/travel/${tripAId}/segments/new`;
});

const submit = (page: import("@playwright/test").Page) =>
  page.locator('form:has(select[name="type"]) button[type="submit"]');

test("negative cost is rejected server-side even with client validation bypassed", async ({ page }) => {
  await page.goto(newSegmentUrl);
  await page.locator('select[name="type"]').selectOption("ACTIVITY");
  await page.locator('input[name="title"]').fill("Negative Cost Test");

  // <input type="number" min={0}> blocks this in the browser before any
  // request fires. Strip it so the request actually reaches the server,
  // proving the Zod schema enforces the same constraint independently.
  const cost = page.locator('input[name="cost"]');
  await cost.evaluate((el: HTMLInputElement) => {
    el.removeAttribute("min");
    el.type = "text";
  });
  await cost.fill("-50");

  await submit(page).click();
  await expect(page.locator("body")).not.toContainText("Negative Cost Test");
});

test("reversed date range is rejected with a cross-field error", async ({ page }) => {
  await page.goto(newSegmentUrl);
  await page.locator('select[name="type"]').selectOption("LODGING");
  await page.locator('input[name="title"]').fill("Reversed Dates Test");
  await page.locator('input[name="startDate"]').fill("2026-09-10");
  await page.locator('input[name="endDate"]').fill("2026-09-01");
  await submit(page).click();
  await expect(page.locator("body")).toContainText("can't be before");

  // #406 — shown once, under the field it's about, and the field is marked.
  const endDate = page.locator('input[name="endDate"]');
  const endDateField = page.locator("[data-field]", { has: endDate });
  await expect(endDateField.getByRole("alert")).toContainText("can't be before");
  await expect(page.getByRole("alert").filter({ hasText: "can't be before" })).toHaveCount(1);
  await expect(endDate).toHaveAttribute("aria-invalid", "true");
  const errorId = await endDateField.getByRole("alert").getAttribute("id");
  expect(errorId).toBeTruthy();
  expect((await endDate.getAttribute("aria-describedby"))?.split(/\s+/)).toContain(errorId);

  // Failing again with the same error still brings it into view (#514 review).
  const alert = page.getByRole("alert").filter({ hasText: "can't be before" });
  // The first failure scrolls and focuses the field a frame after the message
  // shows. Wait for that, or on a slow machine it undoes the scroll below (#861).
  await expect(endDate).toBeFocused();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.setViewportSize({ width: 1280, height: 400 });
  await expect(alert).not.toBeInViewport();
  // A plain click() would scroll the button, and the alert above it, into
  // view itself; clicking from script leaves the scrolling to FormMessage.
  await submit(page).evaluate((button: HTMLButtonElement) => { button.click(); });
  await expect(alert).toBeInViewport();
});

test("XSS-shaped input is escaped, not executed", async ({ page }) => {
  let dialogFired = false;
  page.on("dialog", async (dialog) => {
    dialogFired = true;
    await dialog.dismiss();
  });

  await page.goto(newSegmentUrl);
  await page.locator('select[name="type"]').selectOption("ACTIVITY");
  const payload = "<script>alert(1)</script>";
  await page.locator('input[name="title"]').fill(payload);
  await page.locator('input[name="provider"]').fill(payload);
  await page.locator('input[name="location"]').fill(payload);
  await page.locator('textarea[name="notes"]').fill(payload);
  await submit(page).click();
  await page.waitForLoadState("networkidle");

  expect(await page.content()).not.toContain("<script>alert(1)</script>");
  expect(dialogFired).toBe(false);
});

test("a field's hint and its error are both linked to the control, error first", async ({ page }) => {
  // #615 — the SMTP From address has a hint, and the save action names it
  // when the address is refused.
  await page.goto("/settings/reminders");
  const from = page.locator("#smtpFrom");
  const hint = page.locator("#smtpFrom-hint");
  await expect(hint).toHaveText("Blank sends as the username, if it's an email address");
  await expect(from).toHaveAttribute("aria-describedby", "smtpFrom-hint");
  await expect(from).toHaveAccessibleDescription("Blank sends as the username, if it's an email address");
  // A field without a hint references nothing.
  await expect(page.locator("#smtpHost")).not.toHaveAttribute("aria-describedby", /./);

  await from.fill("no-reply@localhost");
  await page.getByRole("button", { name: "Save changes" }).click();
  const fromField = page.locator("[data-field]", { has: from });
  const alert = fromField.getByRole("alert");
  await expect(alert).toContainText("real domain");
  await expect(alert).toHaveText(/^Error: /);
  await expect(from).toHaveAttribute("aria-invalid", "true");
  const errorId = await alert.getAttribute("id");
  expect(errorId).toBeTruthy();
  await expect(from).toHaveAttribute("aria-describedby", `${errorId} smtpFrom-hint`);
  await expect(from).toHaveAccessibleDescription(/^Error: .*real domain.*Blank sends as the username/);

  // Fixed and saved: the error's id and aria-invalid go, the hint's stays.
  // (Clearing the field would match the last save, and Save changes would
  // skip the form, so a valid address is saved, then cleared again.)
  const save = page.getByRole("button", { name: "Save changes" });
  const status = page.getByRole("region", { name: "Unsaved changes" });
  await from.fill("Hearth <hearth@example.com>");
  await save.click();
  await expect(status).toContainText("No unsaved changes.");
  await expect(page.getByRole("alert").filter({ hasText: "real domain" })).toHaveCount(0);
  await expect(from).toHaveAttribute("aria-describedby", "smtpFrom-hint");
  await expect(from).not.toHaveAttribute("aria-invalid", /./);
  await from.fill("");
  await save.click();
  await expect(status).toContainText("No unsaved changes.");
});

test("a hint that comes and goes adds and removes its id on the control", async ({ page }) => {
  // #615 — the contract form's billing-frequency hint shows only while a cost
  // is set without a frequency.
  await page.goto("/contracts/new");
  const frequency = page.locator("#billingFrequency");
  const hint = page.locator("#billingFrequency-hint");
  await expect(hint).toHaveCount(0);
  await expect(frequency).not.toHaveAttribute("aria-describedby", /./);

  // A cost defaults the frequency to Monthly; choosing "Not set" shows the hint.
  await page.locator("#cost").fill("50");
  await frequency.selectOption("");
  await expect(hint).toContainText("won't count toward the dashboard");
  await expect(frequency).toHaveAttribute("aria-describedby", "billingFrequency-hint");

  await frequency.selectOption("MONTHLY");
  await expect(hint).toHaveCount(0);
  await expect(frequency).not.toHaveAttribute("aria-describedby", /./);
});

test("a refused settings save keeps what was typed (#737)", async ({ page }) => {
  // React resets a form after its action returns, even with an error;
  // SaveChangesGroup puts back what was sent, so nothing typed is lost.
  const save = page.getByRole("button", { name: "Save changes" });

  await page.goto("/settings/ingestion");
  await page.locator("#emailIngestHost").fill("imap.typed.example");
  await page.locator("#emailIngestAllowedSenders").fill("not-an-address");
  await save.click();
  await expect(page.locator("[data-field]", { has: page.locator("#emailIngestAllowedSenders") }).getByRole("alert")).toContainText(
    "not-an-address",
  );
  await expect(page.locator("#emailIngestHost")).toHaveValue("imap.typed.example");
  await expect(page.locator("#emailIngestAllowedSenders")).toHaveValue("not-an-address");

  await page.goto("/settings/backups");
  await page.locator("#destination").selectOption("SFTP");
  await page.locator("#sftpHost").fill("sftp.typed.example");
  await page.locator("#sftpHostKeyFingerprint").fill("SHA256:short");
  await save.click();
  await expect(page.locator("[data-field]", { has: page.locator("#sftpHostKeyFingerprint") }).getByRole("alert")).toContainText(
    "isn't a host key fingerprint",
  );
  await expect(page.locator("#destination")).toHaveValue("SFTP");
  await expect(page.locator("#sftpHost")).toHaveValue("sftp.typed.example");
  await expect(page.locator("#sftpHostKeyFingerprint")).toHaveValue("SHA256:short");
});
