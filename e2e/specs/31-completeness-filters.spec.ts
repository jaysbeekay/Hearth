import { test, expect, type Locator, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";
import { openFormSections } from "../formSections";

test.use({ storageState: ADMIN_AUTH_FILE });

// #328/#395 — Missing key details, defined once in src/lib/recordFilters.ts:
// the dashboard's Housekeeping row counts with the same rule as the list it
// opens, the list shows the filter as an active chip with Clear all, each
// row says which part is missing, and old URLs still land on the right
// filter. #366 — Global Search keeps three plain chips; Missing key details
// lives on the lists.

async function createContract(
  page: Page,
  fields: { title: string; endDate?: string; cost?: string; billingFrequency?: string; renewalType?: string },
) {
  await page.goto("/contracts/new");
  await page.locator("#title").fill(fields.title);
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Completeness Provider");
  if (fields.endDate) await page.locator("#endDate").fill(fields.endDate);
  if (fields.renewalType) await page.selectOption("#renewalType", fields.renewalType);
  if (fields.cost) await page.locator("#cost").fill(fields.cost);
  // #361 — a cost defaults the frequency to Monthly; "" picks Not set back.
  if (fields.billingFrequency !== undefined || fields.cost) {
    await page.selectOption("#billingFrequency", fields.billingFrequency ?? "");
  }
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
  return page.url().split("/").pop()!;
}

test.describe.serial("Completeness filters", () => {
  test("dashboard 'contracts missing key details' count equals the list it opens", async ({ page }) => {
    // Computed inside the test body (not module scope) so it's fresh even
    // on a CI retry that reuses the worker process (see #315).
    const stamp = Date.now();
    const complete = `Completeness Complete ${stamp}`;
    const noEndDate = `Completeness No End Date ${stamp}`;
    const noFrequency = `Completeness No Frequency ${stamp}`;
    const autoRenews = `Completeness Auto Renews ${stamp}`;
    const cancelled = `Completeness Cancelled ${stamp}`;

    // No contract number anywhere: it is no longer a key detail.
    await createContract(page, { title: complete, endDate: "2030-01-01", cost: "20", billingFrequency: "MONTHLY" });
    await createContract(page, { title: noEndDate });
    await createContract(page, { title: noFrequency, endDate: "2030-01-01", cost: "15" });
    await createContract(page, { title: autoRenews, renewalType: "AUTO_RENEW" });
    const cancelledId = await createContract(page, { title: cancelled });
    await page.goto(`/contracts/${cancelledId}/edit`);
    await page.selectOption("#status", "CANCELLED");
    await page.locator("main button[type=submit]").click();
    await page.waitForURL(new RegExp(`/contracts/${cancelledId}$`));

    await page.goto("/dashboard");
    const row = page.getByRole("link", { name: /\d+ contracts? (is|are) missing key details/ });
    await expect(row).toBeVisible();
    // The billing-frequency row folded into this one.
    await expect(page.getByText(/a cost but no billing frequency/)).toHaveCount(0);
    await expect(page.getByText(/policy number/)).toHaveCount(0);
    const dashboardCount = Number((await row.innerText()).match(/(\d+) contracts? (is|are) missing key details/)![1]);
    expect(await row.getAttribute("href")).toBe("/contracts?missing=details");

    await row.click();
    await page.waitForURL(/\/contracts\?missing=details$/);
    // The deep-linked filter is visible and removable.
    await expect(page.getByRole("button", { name: "Missing key details" })).toHaveAttribute("aria-pressed", "true");
    // #365 — the chip carries the same household-wide count as the dashboard.
    await expect(page.getByRole("button", { name: "Missing key details" })).toHaveAccessibleName(
      `Missing key details · ${dashboardCount}`,
    );
    await expect(page.getByRole("button", { name: "Clear all" })).toBeVisible();
    await expect(page.getByText(new RegExp(`^${dashboardCount} contracts?$`))).toBeVisible();
    await expect(page.locator('main a[href^="/contracts/c"]').filter({ visible: true })).toHaveCount(dashboardCount);

    const body = page.locator("main");
    await expect(body).toContainText(noEndDate);
    await expect(body).toContainText(noFrequency);
    await expect(body).not.toContainText(complete);
    await expect(body).not.toContainText(autoRenews);
    await expect(body).not.toContainText(cancelled);
    // Each row says which part is missing.
    // #952 — a table row on desktop: the end date has its own cell.
    await expect(page.getByRole("row", { name: new RegExp(noEndDate) }).getByText("No end date", { exact: true }).last()).toBeVisible();
    await expect(page.getByRole("row", { name: new RegExp(noFrequency) }).getByText("No billing frequency")).toBeVisible();

    await page.getByRole("button", { name: "Clear all" }).click();
    await page.waitForURL(/\/contracts$/);
    await expect(page.getByRole("button", { name: "Missing key details" })).toHaveAttribute("aria-pressed", "false");
  });

  test("old list URLs redirect to the new filter parameters", async ({ page }) => {
    for (const [from, to, chip] of [
      ["/contracts?missingInfo=true", "/contracts?missing=details", "Missing key details"],
      ["/contracts?expiring=30", "/contracts?due=soon", "Due soon"],
      ["/contracts?expired=true", "/contracts?due=overdue", "Expired"],
      ["/contracts?needsReview=true", "/contracts?review=1", "Needs review"],
      ["/contracts?q=x&missingDocument=true", "/contracts?q=x&noDocument=1", "No document"],
      ["/products?missingInfo=true", "/products?missing=details", "Missing key details"],
    ] as const) {
      await page.goto(from);
      await page.waitForURL((url) => `${url.pathname}${url.search}` === to);
      // #365 — the chip's name ends with its count ("Due soon · 2").
      await expect(page.getByRole("button", { name: chip })).toHaveAttribute("aria-pressed", "true");
    }
  });

  test("typing a search keeps active chips, category and status", async ({ page }) => {
    // The search box auto-submits from a React onChange, which isn't wired up
    // until the page hydrates. A fill right after goto() can land on the
    // server-rendered input and never submit (seen in CI: the box showed the
    // text but the URL never gained q=). Retry the fill until the URL follows.
    const searchFor = async (input: Locator, text: string) => {
      await expect(async () => {
        await input.fill("");
        await input.fill(text);
        await page.waitForURL((url) => url.searchParams.get("q") === text, { timeout: 2000 });
      }).toPass({ timeout: 15_000 });
    };

    await page.goto("/contracts?status=ACTIVE&missing=details");
    await searchFor(page.getByPlaceholder("Search by title, provider, or number…"), "Completeness");
    const params = new URL(page.url()).searchParams;
    expect(params.get("missing")).toBe("details");
    expect(params.get("status")).toBe("ACTIVE");
    await expect(page.getByRole("button", { name: "Missing key details" })).toHaveAttribute("aria-pressed", "true");

    await page.goto("/products?due=soon&noDocument=1");
    await searchFor(page.locator('main input[name="q"]'), "Samsung");
    const productParams = new URL(page.url()).searchParams;
    expect(productParams.get("due")).toBe("soon");
    expect(productParams.get("noDocument")).toBe("1");
  });

  test("an unknown category or status is ignored, not an error", async ({ page }) => {
    const res = await page.goto("/contracts?category=NOT_A_CATEGORY&status=NOPE");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Contracts", exact: true })).toBeVisible();
  });

  test("Warranties list hides Inventory items while a filter is on", async ({ page }) => {
    await page.goto("/products");
    await expect(page.getByRole("heading", { name: "Items", exact: true })).toBeVisible();
    await page.goto("/products?missing=details");
    await expect(page.getByRole("button", { name: "Missing key details" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { name: "Items", exact: true })).toHaveCount(0);
  });

  test("Vehicles: Missing key details means no VIN and no plate", async ({ page }) => {
    const stamp = Date.now();
    const completeLabel = `Completeness Filter Complete Vehicle ${stamp}`;
    const incompleteLabel = `Completeness Filter Incomplete Vehicle ${stamp}`;

    await page.goto("/settings/modules");
    const vehiclesRow = page.locator("li", { hasText: "Vehicles" });
    if (await vehiclesRow.getByRole("button", { name: "Enable" }).count()) {
      await vehiclesRow.getByRole("button", { name: "Enable" }).click();
      await expect(page.locator("body")).toContainText("Module enabled.");
    }

    // A VIN alone is enough; no rego/insurance/service dates is not a gap.
    await page.goto("/vehicles/new");
    await openFormSections(page);
    await page.locator("#label").fill(completeLabel);
    await page.locator("#vin").fill("1HGCM82633A123456");
    await page.getByRole("button", { name: "Add vehicle" }).click();
    await page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/);

    await page.goto("/vehicles/new");
    await openFormSections(page);
    await page.locator("#label").fill(incompleteLabel);
    await page.getByRole("button", { name: "Add vehicle" }).click();
    await page.waitForURL(/\/vehicles\/(?!new$)[^/]+$/);

    await page.goto("/dashboard");
    const row = page.getByRole("link", { name: /\d+ vehicles? (is|are) missing key details/ });
    const dashboardCount = Number((await row.innerText()).match(/(\d+) vehicles?/)![1]);
    await row.click();
    await page.waitForURL(/\/vehicles\?missing=details$/);
    await expect(page.getByRole("button", { name: "Missing key details" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(new RegExp(`^${dashboardCount} vehicles?$`))).toBeVisible();
    await expect(page.locator("main")).toContainText(incompleteLabel);
    await expect(page.locator("main")).not.toContainText(completeLabel);
    await expect(page.locator("a", { hasText: incompleteLabel }).getByText("No VIN or plate")).toBeVisible();

    // #366 — Search no longer has completeness chips; the list above is
    // where Missing key details lives.
    // The Search button opens GlobalSearch's dialog via a client-only event
    // listener that isn't wired up until React hydrates, so a click right
    // after goto() can land before it exists and silently no-op — retry
    // until the dialog is actually open (see 26-document-search.spec.ts).
    await page.goto("/dashboard");
    await expect(async () => {
      await page.locator("aside").getByRole("button", { name: "Search" }).click();
      await expect(page.getByRole("combobox")).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });

    const dialog = page.getByRole("dialog", { name: "Search" });
    await expect(dialog.getByRole("button", { name: "Due soon" })).toBeVisible();
    for (const removed of ["Missing key details", "No document attached", "Missing reminder", "Missing link"]) {
      await expect(dialog.getByRole("button", { name: removed })).toHaveCount(0);
    }
  });
});

// #517 review — a chip's count follows the search and the other chips: it
// is the length of the list clicking it opens from here.
test("chip counts follow the search and the other chips", async ({ page }) => {
  const stamp = Date.now();
  await createContract(page, { title: `Chip Count Complete ${stamp}`, endDate: "2031-01-01", cost: "10", billingFrequency: "MONTHLY" });
  await createContract(page, { title: `Chip Count No End ${stamp}` });

  await page.goto(`/contracts?q=${stamp}`);
  const chips = page.locator("main").getByRole("button", { pressed: false });
  await expect(chips.filter({ hasText: /^No document · / }).first()).toHaveText("No document · 2");
  await expect(chips.filter({ hasText: /^Missing key details · / }).first()).toHaveText("Missing key details · 1");

  await page.goto(`/contracts?q=${stamp}&missing=details`);
  const main = page.locator("main");
  // The active chip counts the list on screen; the others count within it.
  await expect(main.getByRole("button", { name: "Missing key details · 1", pressed: true }).first()).toBeVisible();
  await expect(main.getByRole("button", { name: "No document · 1", pressed: false }).first()).toBeVisible();
});

// #994 — the due chips count, and open, the Contracts the Due record loader
// marks: one read serves the list and every chip.
test("due chip counts match the lists they open", async ({ page }) => {
  const stamp = Date.now();
  const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
  await createContract(page, { title: `Due Chip Soon ${stamp}`, endDate: inDays(5) });
  await createContract(page, { title: `Due Chip Expired ${stamp}`, endDate: inDays(-5) });
  await createContract(page, { title: `Due Chip Later ${stamp}`, endDate: "2031-01-01" });

  const main = page.locator("main");
  const shown = (title: string) => main.getByText(`${title} ${stamp}`).filter({ visible: true });
  await page.goto(`/contracts?q=${stamp}`);
  await expect(main.getByRole("button", { name: "Due soon · 1", pressed: false }).first()).toBeVisible();
  await expect(main.getByRole("button", { name: "Expired · 1", pressed: false }).first()).toBeVisible();

  await page.goto(`/contracts?q=${stamp}&due=soon`);
  await expect(main.getByRole("button", { name: "Due soon · 1", pressed: true }).first()).toBeVisible();
  await expect(shown("Due Chip Soon")).toBeVisible();
  await expect(shown("Due Chip Expired")).toHaveCount(0);
  await expect(shown("Due Chip Later")).toHaveCount(0);

  await page.goto(`/contracts?q=${stamp}&due=overdue`);
  await expect(main.getByRole("button", { name: "Expired · 1", pressed: true }).first()).toBeVisible();
  await expect(shown("Due Chip Expired")).toBeVisible();
  await expect(shown("Due Chip Soon")).toHaveCount(0);
});

// #517 review — an active chip whose list is empty can still be turned off.
test("a zero-count active chip turns off", async ({ page }) => {
  const stamp = Date.now();
  await createContract(page, { title: `Chip Zero Complete ${stamp}`, endDate: "2031-01-01", cost: "10", billingFrequency: "MONTHLY" });

  await page.goto(`/contracts?q=${stamp}&missing=details`);
  const main = page.locator("main");
  const active = main.getByRole("button", { name: "Missing key details · 0", pressed: true }).first();
  await expect(active).toBeVisible();
  await active.click();
  await expect(page).not.toHaveURL(/[?&]missing=details/);
  await expect(main.getByRole("button", { name: "Missing key details · 0", pressed: false }).first()).toBeVisible();
  await expect(main.getByText(`Chip Zero Complete ${stamp}`).filter({ visible: true })).toBeVisible();
});

// #517 review — a search still waiting to auto-submit must not fire after a
// pill or Clear all has changed the list, and put back a q= it just removed.
test("removing the search before the auto-submit fires keeps it removed", async ({ page }) => {
  // The toolbar only renders once there is a record, so the race needs one.
  await createContract(page, { title: `Debounce Race ${Date.now()}` });
  await page.goto("/products/new");
  await page.locator("#description").fill(`Debounce Race ${Date.now()}`);
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/products\/(?!new$)[^/]+$/);

  // The page clock is paused while typing and clicking, so the 400 ms timer
  // cannot fire before the click; runFor then fires it if it was not
  // cancelled. Without the pause a slow click could let the timer win and the
  // test would pass with or without the fix.
  await page.clock.install();
  const pauseAfterLoad = async () => {
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  };

  await page.goto("/contracts?q=Stale");
  await pauseAfterLoad();
  const contractSearch = page.getByPlaceholder("Search by title, provider, or number…");
  await contractSearch.fill("Stale typed");
  await page.locator("main").getByRole("button", { name: '"Stale"', exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/contracts" && !url.searchParams.has("q"));
  // The search box follows the list: no typed text the list does not apply.
  await expect(contractSearch).toHaveValue("");
  await page.clock.runFor(1000);
  await page.waitForTimeout(500);
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);

  await page.clock.resume();
  await page.goto("/products?q=Stale");
  await pauseAfterLoad();
  const productSearch = page.locator('main input[name="q"]');
  await productSearch.fill("Stale typed");
  await page.locator("main").getByRole("button", { name: "Clear all", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/products" && !url.searchParams.has("q"));
  await expect(productSearch).toHaveValue("");
  await page.clock.runFor(1000);
  await page.waitForTimeout(500);
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);
});
