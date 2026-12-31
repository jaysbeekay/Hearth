import { test, expect } from "@playwright/test";
import { MEMBER_AUTH_FILE } from "../env";
import { shareFile, sharedFileWaiting, stubPhoneApp } from "../phoneApp";
import { textPdfBytes } from "../textPdf";

// As the member, like the other Inbox specs: scans are rate limited per user.
test.use({ storageState: MEMBER_AUTH_FILE });

// #1112 — in the phone app connected to this server, a file sent to Hearth
// from another app is uploaded to the Inbox by the page that is open.

test("a file sent to the phone app is uploaded to the Inbox, which then opens", async ({ page }) => {
  const filename = `shared-warranty-${Date.now()}.pdf`;
  await stubPhoneApp(page);
  await page.goto("/dashboard");

  await shareFile(page, { name: filename, mimeType: "application/pdf", buffer: textPdfBytes(["Warranty certificate"]) });

  await expect(page.getByText(`${filename} added to the Inbox.`)).toBeVisible();
  await expect(page).toHaveURL(/\/documents\/inbox$/);
  await expect(page.getByText(filename).first()).toBeVisible();
  expect(await sharedFileWaiting(page)).toBe(false);
});

test("a file the server refuses is reported and not kept on the phone", async ({ page }) => {
  await stubPhoneApp(page);
  await page.goto("/dashboard");

  await shareFile(page, { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from("#!/bin/sh\necho hi\n") });

  await expect(page.getByText("notes.pdf wasn't added. That file's contents don't match any supported format.")).toBeVisible();
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(await sharedFileWaiting(page)).toBe(false);
});

test("a file whose upload fails stays on the phone and is uploaded on the next return to the app", async ({ page }) => {
  const filename = `shared-retry-${Date.now()}.pdf`;
  await stubPhoneApp(page);
  await page.goto("/dashboard");
  await page.route("**/*", (route) =>
    route.request().method() === "POST" && route.request().headers()["next-action"] ? route.fulfill({ status: 503 }) : route.fallback(),
  );

  await shareFile(page, { name: filename, mimeType: "application/pdf", buffer: textPdfBytes(["Warranty certificate"]) });
  await expect(page.getByText(`${filename} couldn't be uploaded. Hearth will try again when it next opens.`)).toBeVisible();
  expect(await sharedFileWaiting(page)).toBe(true);

  await page.unroute("**/*");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText(`${filename} added to the Inbox.`)).toBeVisible();
  await expect(page).toHaveURL(/\/documents\/inbox$/);
  expect(await sharedFileWaiting(page)).toBe(false);
});

test("a file that can't be uploaded can be discarded", async ({ page }) => {
  await stubPhoneApp(page);
  await page.goto("/dashboard");
  await page.route("**/*", (route) =>
    route.request().method() === "POST" && route.request().headers()["next-action"] ? route.fulfill({ status: 413 }) : route.fallback(),
  );

  await shareFile(page, { name: "big-scan.pdf", mimeType: "application/pdf", buffer: textPdfBytes(["Warranty certificate"]) });
  await expect(page.getByText("big-scan.pdf couldn't be uploaded.")).toBeVisible();
  await page.getByRole("button", { name: "Discard" }).click();

  await expect(page.getByText("File discarded.")).toBeVisible();
  expect(await sharedFileWaiting(page)).toBe(false);
});

// Coming back to the app starts the upload, so a half-filled form is left alone.
test("on a page with a form, the Inbox is offered instead of opened", async ({ page }) => {
  const filename = `shared-form-${Date.now()}.pdf`;
  await stubPhoneApp(page);
  await page.goto("/contracts/new");
  await page.locator("#title").fill("Half-written contract");

  await shareFile(page, { name: filename, mimeType: "application/pdf", buffer: textPdfBytes([`Warranty ${filename}`]) });
  await expect(page.getByText(`${filename} added to the Inbox.`)).toBeVisible();
  await expect(page).toHaveURL(/\/contracts\/new$/);
  await expect(page.locator("#title")).toHaveValue("Half-written contract");

  await page.getByRole("button", { name: "Open Inbox" }).click();
  await expect(page).toHaveURL(/\/documents\/inbox$/);
});

// The Inbox page keeps its own list while it is open.
test("a file sent while the Inbox is open shows up there", async ({ page }) => {
  const filename = `shared-open-inbox-${Date.now()}.pdf`;
  await stubPhoneApp(page);
  await page.goto("/documents/inbox");

  await shareFile(page, { name: filename, mimeType: "application/pdf", buffer: textPdfBytes([`Warranty ${filename}`]) });
  const added = page.getByText(`${filename} added to the Inbox.`);
  await expect(added).toBeVisible();
  // With other files waiting the page has fields, so the Inbox is offered.
  const offer = page.getByRole("button", { name: "Open Inbox" });
  if (await offer.isVisible()) await offer.click();
  await expect(page.locator("main").getByText(filename).first()).toBeVisible();
});
