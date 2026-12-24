import { test, expect } from "@playwright/test";
import { openTestDb, passwordAlreadyChosen } from "../db";
import { ADMIN_AUTH_FILE, ADMIN_EMAIL } from "../env";
import { openFormSections } from "../formSections";

test.use({ storageState: ADMIN_AUTH_FILE, viewport: { width: 375, height: 812 }, hasTouch: true });

async function expectNoHorizontalOverflow(page: import("@playwright/test").Page) {
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(scrollWidth - clientWidth).toBeLessThanOrEqual(1);
}

test("contract detail page with long field values doesn't overflow on a mobile viewport", async ({
  page,
}) => {
  await page.goto("/contracts/new");
  await page.locator("#title").fill("Mobile Overflow Regression Contract");
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Regression Test Provider");
  await page
    .locator("#contractNumber")
    .fill("POLICY-AUSTRALIANHOMEANDCONTENTSINSURANCE-000123456789");
  await page
    .locator("#contactEmail")
    .fill("a.very.long.email.address.for.testing.overflow@some-extremely-long-domain-name.com.au");
  await page.locator("main button[type=submit]").click();
  // Exclude "new" itself: we're already on /contracts/new when this is
  // called, which a bare /\/contracts\/[^/]+$/ also matches — so without the
  // exclusion this resolves instantly instead of waiting for the real
  // post-submit redirect, and the next step runs against a page whose create
  // request may still be in flight (see 07-mobile-responsive's swipe test,
  // which failed exactly this way: the created contract never showed up on
  // /contracts because the request was aborted mid-navigation).
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  await expectNoHorizontalOverflow(page);
});

// A Document row's type picker and action buttons used to keep one line
// beside the filename, so on a phone they pushed the page wider than the
// screen. Installed on an iPhone home screen the whole page then came out
// cut off on the right.
test("contract detail page with a Document doesn't overflow on a mobile viewport", async ({ page }) => {
  await page.goto("/contracts/new");
  await page.locator("#title").fill("Mobile Document Row Contract");
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("SecurityWise");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  const documents = page.locator("#documents");
  async function upload(name: string) {
    await documents.locator('input[type="file"][name="file"]').setInputFiles({
      name,
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"),
    });
    await documents.getByRole("button", { name: "Upload", exact: true }).click();
    const uploaded = page.locator('a[href^="/api/documents/"]', { hasText: name });
    await expect(uploaded).toBeAttached({ timeout: 30_000 });
    return ((await uploaded.getAttribute("href")) ?? "").split("/").pop() ?? "";
  }
  const olderFilename = "Statement-of-insurance-for-the-alarm-upgrade-v1.pdf";
  const filename = "Statement-of-insurance-for-the-alarm-upgrade.pdf";
  const olderId = await upload(olderFilename);
  const latestId = await upload(filename);
  // File the first upload as an older version of the second, the column
  // supersedeDocumentCommand writes, so the indented version row shows too.
  const db = openTestDb();
  await db.execute({ sql: "UPDATE documents SET supersedesId = ? WHERE id = ?", args: [olderId, latestId] });
  db.close();
  const link = page.locator('a[href^="/api/documents/"]', { hasText: filename });
  const olderLink = page
    .getByRole("list", { name: `Older versions of ${filename}` })
    .locator('a[href^="/api/documents/"]', { hasText: olderFilename });
  const typeSelect = page.getByLabel(`Document type for ${filename}`);
  await typeSelect.selectOption({ label: "Policy" });
  // Wait for the type to save: a reload mid-save would abort it and leave
  // the narrower "Set type" picker, an easier layout than the reported one.
  await expect
    .poll(async () => {
      await page.reload();
      return typeSelect.evaluate((el) => (el as HTMLSelectElement).selectedOptions[0]?.text ?? "");
    }, { timeout: 15_000 })
    .toBe("Policy");

  // 768: a tablet, where the sidebar shows and the list is narrower than
  // on a large phone.
  for (const width of [375, 440, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await page.reload();
    await expectNoHorizontalOverflow(page);
    // The filename gets room to show, not one or two letters.
    expect((await link.locator("span.truncate").boundingBox())!.width).toBeGreaterThan(150);
    await expect(page.getByRole("button", { name: `More actions for ${filename}`, exact: true })).toBeInViewport();
    // The older version's row is indented, so it's the narrowest one.
    expect((await olderLink.locator("span.truncate").boundingBox())!.width).toBeGreaterThan(120);
    await expect(page.getByRole("button", { name: `More actions for ${olderFilename}`, exact: true })).toBeInViewport();
  }

  // The same long filename on a phone-width Documents page card.
  await page.setViewportSize({ width: 375, height: 900 });
  await page.goto("/documents");
  await expect(
    page.locator('a[href^="/api/documents/"]', { hasText: filename }).filter({ visible: true }).first(),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

// #688 sibling — a Recently deleted row's Restore and Delete permanently
// buttons sat beside the entry's name and squeezed it to a few letters.
test("Recently deleted rows keep the entry's name readable on a mobile viewport", async ({ page }) => {
  const title = "Mobile Trash Row Contract With A Long Name";
  await page.goto("/contracts/new");
  await page.locator("#title").fill(title);
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Trash Provider");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  await page.locator('button[aria-label="More actions"]').click();
  await page.locator("div.fixed.inset-0.z-40").getByText("Delete", { exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await page.waitForURL(/\/contracts$/);

  await page.goto("/settings/trash");
  const name = page.locator("li p.truncate", { hasText: title }).first();
  await expect(name).toBeVisible();
  await expectNoHorizontalOverflow(page);
  expect((await name.boundingBox())!.width).toBeGreaterThan(150);
});

test("/assistant page doesn't overflow on a mobile viewport", async ({ page }) => {
  await page.goto("/assistant");
  await expectNoHorizontalOverflow(page);
  await expect(page.locator("body")).toContainText("Assistant");
});

test("/documents page doesn't overflow on a mobile viewport", async ({ page }) => {
  await page.goto("/documents");
  await expectNoHorizontalOverflow(page);
});


test("/spend page doesn't overflow on a mobile viewport", async ({ page }) => {
  await page.goto("/spend");
  await expectNoHorizontalOverflow(page);
});


test("DetailOverflowMenu renders as a full-width bottom sheet on mobile", async ({ page }) => {
  await page.goto("/contracts/new");
  await page.locator("#title").fill("Overflow Menu Test Contract");
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Test Provider");
  await page.locator("main button[type=submit]").click();
  // Exclude "new" itself — see the test above for why a bare
  // /\/contracts\/[^/]+$/ resolves instantly here instead of waiting.
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  // #411 — 36px visual, 44px hit area: a tap 3px outside each edge of
  // the drawn button still lands on it.
  const trigger = page.locator('button[aria-label="More actions"]');
  const triggerBox = (await trigger.boundingBox())!;
  expect(triggerBox.width).toBeGreaterThanOrEqual(36);
  expect(triggerBox.height).toBeGreaterThanOrEqual(36);
  const cx = triggerBox.x + triggerBox.width / 2;
  const cy = triggerBox.y + triggerBox.height / 2;
  for (const [x, y] of [
    [triggerBox.x - 3, cy],
    [triggerBox.x + triggerBox.width + 3, cy],
    [cx, triggerBox.y - 3],
    [cx, triggerBox.y + triggerBox.height + 3],
  ]) {
    expect(await trigger.evaluate((el, [px, py]) => el.contains(document.elementFromPoint(px, py)), [x, y])).toBe(true);
  }

  await trigger.click();

  const sheet = page.locator("div.fixed.inset-0.z-40");
  await expect(sheet).toBeVisible();
  const sheetPanel = sheet.locator("> div");
  const panelBox = await sheetPanel.boundingBox();
  expect(panelBox?.width).toBeGreaterThan(300);

  await expect(sheet.getByText("Delete", { exact: true })).toBeVisible();
});

test("swiping a contract card left reveals a delete action, which still uses the standard confirm dialog", async ({
  page,
}) => {
  await page.goto("/contracts/new");
  await page.locator("#title").fill("Swipe Test Contract");
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Swipe Provider");
  await page.locator("main button[type=submit]").click();
  // Exclude "new" itself: we're already on /contracts/new when this is
  // called, which a bare /\/contracts\/[^/]+$/ also matches — so without the
  // exclusion this resolved instantly instead of waiting for the real
  // post-submit redirect, and the next line navigated away while the create
  // request was still in flight. That's exactly why this test flaked: the
  // contract was never actually created (server-side "Error: aborted /
  // ECONNRESET" from the interrupted POST), so it never showed up on
  // /contracts and the boundingBox() below timed out waiting for it.
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  await page.goto("/contracts");
  const card = page.locator("a", { hasText: "Swipe Test Contract" }).filter({ visible: true }).first();
  const box = await card.boundingBox();
  if (!box) throw new Error("Contract card not found");

  const startX = box.x + box.width - 10;
  const startY = box.y + box.height / 2;
  await card.dispatchEvent("pointerdown", { pointerType: "touch", clientX: startX, clientY: startY });
  for (let i = 1; i <= 10; i++) {
    await card.dispatchEvent("pointermove", {
      pointerType: "touch",
      clientX: startX - i * 12,
      clientY: startY,
    });
  }
  await card.dispatchEvent("pointerup", { pointerType: "touch", clientX: startX - 120, clientY: startY });

  const deleteBtn = page.getByRole("button", { name: "Delete Swipe Test Contract" });
  await expect(deleteBtn).toBeVisible();

  await deleteBtn.click();
  await expect(page.getByText("Delete this contract?")).toBeVisible();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Swipe Test Contract")).toHaveCount(0);
});

// #617 — under reduced motion a swipe row moves without a transition.
test("swipe rows have no transition under reduced motion", async ({ page }) => {
  await page.goto("/contracts/new");
  await page.locator("#title").fill("Reduced Motion Contract");
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Motion Provider");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/contracts");
  const row = page.locator("div.touch-pan-y", { hasText: "Reduced Motion Contract" });
  await expect(row).toBeAttached();
  expect(await row.evaluate((el) => getComputedStyle(el).transitionProperty)).toBe("none");

  // The swipe still works, the row just doesn't animate into place.
  const card = page.locator("a", { hasText: "Reduced Motion Contract" }).filter({ visible: true }).first();
  const box = await card.boundingBox();
  if (!box) throw new Error("Contract card not found");
  const startX = box.x + box.width - 10;
  const startY = box.y + box.height / 2;
  await card.dispatchEvent("pointerdown", { pointerType: "touch", clientX: startX, clientY: startY });
  for (let i = 1; i <= 10; i++) {
    await card.dispatchEvent("pointermove", { pointerType: "touch", clientX: startX - i * 12, clientY: startY });
  }
  await card.dispatchEvent("pointerup", { pointerType: "touch", clientX: startX - 120, clientY: startY });
  await expect(page.getByRole("button", { name: "Delete Reduced Motion Contract" })).toBeVisible();

  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await row.evaluate((el) => getComputedStyle(el).transitionProperty)).toContain("transform");
});

// How many lines a control's own text runs over. Text inside an
// aria-hidden badge (the Inbox count sits on the icon, a line above the
// label) is left out. A label that wraps returns 2 or more.
async function textLines(locator: import("@playwright/test").Locator) {
  return locator.evaluate((el) => {
    const tops: number[] = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent?.trim() || node.parentElement?.closest("[aria-hidden=true], .sr-only")) {
        continue;
      }
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (rect.width > 0 && !tops.some((top) => Math.abs(top - rect.top) < 4)) {
          tops.push(rect.top);
        }
      }
    }
    return tops.length;
  });
}

async function expectOneLine(locator: import("@playwright/test").Locator, what: string) {
  await expect(locator).toBeVisible();
  expect(await textLines(locator), `${what} wraps`).toBe(1);
}

// Every element sits on one row: their vertical centres agree.
async function expectSameRow(locators: import("@playwright/test").Locator[], what: string) {
  const centres: number[] = [];
  for (const locator of locators) {
    const box = await locator.boundingBox();
    if (!box) {
      throw new Error(`${what}: element not visible`);
    }
    centres.push(box.y + box.height / 2);
  }
  expect(Math.max(...centres) - Math.min(...centres), `${what} spans more than one row`).toBeLessThan(8);
}

const PHONE_WIDTHS = [360, 390, 430];

const bottomBar = (page: import("@playwright/test").Page) => page.locator("nav.fixed.bottom-0");
const moreSheet = (page: import("@playwright/test").Page) =>
  page.getByRole("dialog", { name: "More navigation options" });

async function openMoreSheet(page: import("@playwright/test").Page) {
  // Retried: a tap that lands before hydration does nothing.
  await expect(async () => {
    await bottomBar(page).getByRole("button", { name: "More navigation options" }).click();
    await expect(moreSheet(page)).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}

// #407: the bottom bar and its More sheet are the only navigation on phones.
// Every destination a phone can reach, grouped so moving one is a one-line
// edit here. Upload and the Inbox aren't nav entries, on phones or the
// desktop sidebar: Upload is a page-header action on Dashboard and
// Documents (#401), and the Inbox is a tab on Documents, whose More-sheet
// entry carries its count. #372 put Upcoming in the bar in Documents' place.
const PHONE_DESTINATIONS = {
  bar: ["/dashboard", "/contracts", "/products", "/calendar"],
  // The seed enables every optional module.
  modules: ["/inventory", "/home", "/travel", "/vehicles", "/wealth"],
  // No /assistant: the seed configures no chat provider (spec 09 sets one
  // up later in the run).
  tools: ["/documents", "/spend"],
  footer: ["/settings", "/settings/household", "/help"],
};

test("phones have one navigation: no menu drawer, and each destination is in the bar or the More sheet exactly once", async ({
  page,
}) => {
  await page.goto("/dashboard");
  await expect(bottomBar(page)).toBeVisible();
  await expect(page.locator("aside")).toBeHidden();
  await expect(page.getByRole("button", { name: "Open navigation menu" })).toHaveCount(0);

  await openMoreSheet(page);
  const barHrefs = await bottomBar(page)
    .locator("a[href]")
    .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  const hrefs = [
    ...barHrefs,
    ...(await moreSheet(page).locator("a[href]").evaluateAll((links) => links.map((a) => a.getAttribute("href")))),
  ];
  const repeated = hrefs.filter((href, i) => hrefs.indexOf(href) !== i);
  expect(repeated).toEqual([]);
  expect(barHrefs).toEqual(PHONE_DESTINATIONS.bar);
  expect(new Set(hrefs)).toEqual(new Set(Object.values(PHONE_DESTINATIONS).flat()));
  expect(hrefs).not.toContain("/assistant");
  expect(hrefs.filter((href) => href?.startsWith("/import"))).toEqual([]);
  expect(hrefs).not.toContain("/documents/inbox");

  await expect(moreSheet(page).getByText("E2E Admin", { exact: true })).toBeVisible();
  await expect(moreSheet(page).getByText(ADMIN_EMAIL, { exact: true })).toBeVisible();
  await expect(moreSheet(page).getByRole("button", { name: "Sign out" })).toBeVisible();

  await moreSheet(page).getByRole("link", { name: /^Documents/ }).click();
  await page.waitForURL(/\/documents$/);
  await expect(moreSheet(page)).toBeHidden();
});

test("bottom-bar labels and More sheet labels stay on one line at 360, 390 and 430px", async ({ page }) => {
  for (const width of PHONE_WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/dashboard");
    const tabs = bottomBar(page).locator("a, button");
    await expect(tabs).toHaveCount(5);
    for (const tab of await tabs.all()) {
      await expectOneLine(tab, `${width}px bottom-bar tab "${await tab.textContent()}"`);
    }
    await openMoreSheet(page);
    for (const link of await moreSheet(page).locator("a").all()) {
      await expectOneLine(link, `${width}px More sheet "${await link.textContent()}"`);
    }
    await page.keyboard.press("Escape");
    await expectNoHorizontalOverflow(page);
  }
});

// #369: below md the heading keeps its own line, Export moves into the ⋮
// menu beside it, and the one button runs full width underneath.
test("list page headers don't wrap at 360, 390 and 430px, and Export sits in the ⋮ menu", async ({ page }) => {
  test.setTimeout(120_000);
  const lists = [
    { path: "/contracts", button: "Add contract", emptyState: /^No contracts yet\./ },
    { path: "/products", button: "Add warranty", emptyState: /^No warranties yet\./ },
    { path: "/home", button: "Add property", emptyState: /^No properties yet\./ },
    { path: "/vehicles", button: "Add vehicle", emptyState: /^No vehicles yet\./ },
    { path: "/travel", button: "Add trip", emptyState: /^No trips yet\./ },
    { path: "/inventory", button: "Add item", noExport: true },
    // Add portfolio until the household has one, then Manage portfolios.
    { path: "/wealth", button: /^(Add portfolio|Manage portfolios)$/ },
  ];
  for (const width of PHONE_WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    for (const { path, button, noExport, emptyState } of lists) {
      await page.goto(path);
      const heading = page.locator("main h1");
      await expectOneLine(heading, `${width}px ${path} heading`);
      const add = page.locator("main").getByRole("link", { name: button, exact: true }).first();
      await expectOneLine(add, `${width}px ${path} "${button}"`);
      // Full width: as wide as the heading's row.
      const addBox = await add.boundingBox();
      const rowBox = await heading.locator("xpath=..").boundingBox();
      expect(Math.abs((addBox?.width ?? 0) - (rowBox?.width ?? 0)), `${path} button is full width`).toBeLessThan(2);
      expect(addBox?.y ?? 0).toBeGreaterThan((rowBox?.y ?? 0) + (rowBox?.height ?? 0) - 1);

      await expect(page.locator("main summary", { hasText: "Export" })).toBeHidden();
      const menu = page.getByRole("button", { name: "More list actions" });
      // #406 — a list with nothing in it yet has no Export, so no ⋮ either.
      // The list's own empty state, not another section's (Warranties also
      // shows "No inventory items yet.").
      const nothingYet = emptyState ? (await page.locator("main").getByText(emptyState).count()) > 0 : false;
      if (noExport || nothingYet) {
        await expect(menu).toHaveCount(0);
      } else {
        await expectSameRow([heading, menu], `${width}px ${path} heading and ⋮`);
      }
      await expectNoHorizontalOverflow(page);
    }
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/contracts");
  await expect(async () => {
    await page.getByRole("button", { name: "More list actions" }).click();
    await expect(page.getByRole("dialog", { name: "More list actions" })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
  const sheet = page.getByRole("dialog", { name: "More list actions" });
  await expect(sheet.getByRole("link", { name: "Export CSV" })).toHaveAttribute(
    "href",
    "/api/export/contracts?format=csv",
  );
  await expect(sheet.getByRole("link", { name: "Export PDF" })).toHaveAttribute(
    "href",
    "/api/export/contracts?format=pdf",
  );
});

test("from md up the list header is unchanged: Export ▾ and the button beside the heading", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/contracts");
  const heading = page.locator("main h1");
  const exportToggle = page.locator("main summary", { hasText: "Export" });
  const add = page.locator("main").getByRole("link", { name: "Add contract", exact: true }).first();
  await expectSameRow([heading, exportToggle, add], "desktop list header");
  await expect(page.getByRole("button", { name: "More list actions" })).toBeHidden();
});

test("detail page headers keep the badge, Edit and ⋮ on one row at 360, 390 and 430px", async ({ page }) => {
  test.setTimeout(120_000);
  const end = new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10);
  await page.goto("/contracts/new");
  await page.locator("#title").fill("Home insurance");
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Allianz");
  await page.locator("#endDate").fill(end);
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
  const contractUrl = page.url();

  await page.goto("/products/new");
  await page.locator("#description").fill("Dishwasher");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/products\/(?!new$)[^/]+$/);
  const productUrl = page.url();

  for (const width of PHONE_WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    for (const url of [contractUrl, productUrl]) {
      await page.goto(url);
      const heading = page.locator("main h1");
      await expectOneLine(heading, `${width}px detail heading`);
      const badge = heading.locator("xpath=../following-sibling::div/*[1]");
      const edit = page.locator("main").getByRole("link", { name: "Edit", exact: true });
      const more = page.getByRole("button", { name: "More actions", exact: true });
      await expectOneLine(badge, `${width}px detail badge`);
      await expectOneLine(edit, `${width}px detail Edit`);
      await expectSameRow([badge, edit, more], `${width}px detail actions`);
      await expectNoHorizontalOverflow(page);
    }
  }
});

// #401 (regression of #348): nothing fixed, or stuck to the bottom edge, may
// sit over a tappable control at any scroll position. The bottom nav is the
// one bar allowed, since <main>'s bottom padding lets the end of every page
// scroll clear of it (checked separately below). Everything else (the old
// floating camera button and "Choose file" pill covered dashboard rows and
// Documents links mid-page) fails this check.
async function controlsCoveredByFixedUi(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const bottomNav = document.querySelector("nav.fixed.bottom-0");
    const fixed = [...document.querySelectorAll<HTMLElement>("body *")].filter((el) => {
      const style = getComputedStyle(el);
      const pinnedToBottom = style.position === "sticky" && style.bottom !== "auto";
      if (style.position !== "fixed" && !pinnedToBottom) {
        return false;
      }
      if (bottomNav && (el === bottomNav || bottomNav.contains(el))) {
        return false;
      }
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && el.checkVisibility();
    });

    const covered: string[] = [];
    const controls = document.querySelectorAll<HTMLElement>(
      "main a[href], main button, main label[for], main select, main textarea, main input:not([type=hidden]):not(.sr-only)",
    );
    for (const control of controls) {
      const c = control.getBoundingClientRect();
      if (c.width <= 1 || c.height <= 1 || !control.checkVisibility()) {
        continue;
      }
      if (c.bottom <= 0 || c.top >= window.innerHeight) {
        continue;
      }
      for (const el of fixed) {
        if (el.contains(control)) {
          continue;
        }
        const f = el.getBoundingClientRect();
        const overlaps = c.left < f.right && c.right > f.left && c.top < f.bottom && c.bottom > f.top;
        if (overlaps) {
          const name = (control.getAttribute("aria-label") ?? control.textContent ?? "").trim().slice(0, 40);
          covered.push(`${control.tagName.toLowerCase()} "${name}" at y=${Math.round(c.top)} under ${el.tagName.toLowerCase()}.${el.className.toString().split(" ").slice(0, 3).join(".")}`);
        }
      }
    }
    return covered;
  });
}

// With the page scrolled to the end, the last control in <main> must sit
// fully above the bottom nav. This catches losing <main>'s bottom padding,
// which the per-offset check above deliberately ignores.
async function lastControlClearOfBottomNav(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const nav = document.querySelector("nav.fixed.bottom-0");
    if (!nav) {
      return { ok: false, detail: "bottom nav not found" };
    }
    const navTop = nav.getBoundingClientRect().top;
    let lowest: { bottom: number; name: string } | null = null;
    const controls = document.querySelectorAll<HTMLElement>(
      "main a[href], main button, main label[for], main select, main textarea, main input:not([type=hidden]):not(.sr-only)",
    );
    for (const control of controls) {
      const r = control.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1 || !control.checkVisibility()) {
        continue;
      }
      if (!lowest || r.bottom > lowest.bottom) {
        lowest = { bottom: r.bottom, name: (control.textContent ?? "").trim().slice(0, 40) };
      }
    }
    if (!lowest) {
      return { ok: true, detail: "no controls" };
    }
    return {
      ok: lowest.bottom <= navTop,
      detail: `"${lowest.name}" ends at y=${Math.round(lowest.bottom)}, nav starts at y=${Math.round(navTop)}`,
    };
  });
}

async function inboxCount(page: import("@playwright/test").Page) {
  const text = await page.getByRole("link", { name: /^Inbox/ }).textContent();
  return Number(/\((\d+)\)/.exec(text ?? "")?.[1] ?? 0);
}

test.describe("fixed mobile UI never covers controls (#401)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("no control on the dashboard or Documents pages is covered at any scroll offset, and Take photo saves to the Inbox", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const stamp = Date.now();

    // Enough Due rows that the dashboard scrolls well past one screen even
    // when this spec runs on its own against the freshly seeded DB.
    const end = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    for (let i = 0; i < 6; i++) {
      await page.goto("/contracts/new");
      await page.locator("#title").fill(`Overlap Check Contract ${stamp}-${i}`);
      await page.locator("#category").selectOption("OTHER");
      await openFormSections(page);
      await page.locator("#provider").fill("Overlap Provider");
      await page.locator("#endDate").fill(end);
      await page.locator("main button[type=submit]").click();
      await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
    }

    // Camera capture is an in-flow header button now, on the dashboard and
    // on every Documents tab.
    for (const path of ["/dashboard", "/documents", "/documents/inbox"]) {
      await page.goto(path);
      await expect(page.locator("main label", { hasText: "Take photo" })).toBeVisible();
    }
    await page.goto("/documents");
    await expect(page.getByRole("link", { name: "Upload", exact: true })).toBeVisible();
    for (let i = 0; i < 2; i++) {
      const before = await inboxCount(page);
      await page.locator('main input[type="file"][accept="image/*"][capture]').setInputFiles({
        name: `overlap-photo-${stamp}-${i}.png`,
        mimeType: "image/png",
        // Unique trailing bytes, so these photos aren't flagged as
        // duplicates of each other in later specs' Inbox assertions.
        buffer: Buffer.concat([
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
            "base64",
          ),
          Buffer.from(`${stamp}-${i}`),
        ]),
      });
      // Each capture must really land: the Inbox tab's count goes up by one
      // (the button refreshes the page after saving).
      await expect(page.getByRole("link", { name: /^Inbox/ })).toHaveText(`Inbox (${before + 1})`);
    }

    // The old floating controls are gone.
    await page.goto("/dashboard");
    await expect(page.getByRole("link", { name: "Choose a file to upload" })).toHaveCount(0);

    for (const path of ["/dashboard", "/documents", "/documents/inbox"]) {
      // Fresh load, so no transient toast is on screen.
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const maxScroll = await page.evaluate(
        () => document.documentElement.scrollHeight - window.innerHeight,
      );
      const covered: string[] = [];
      for (let y = 0; ; y = Math.min(y + 300, maxScroll)) {
        await page.evaluate((top) => {
          window.scrollTo(0, top);
        }, y);
        for (const hit of await controlsCoveredByFixedUi(page)) {
          covered.push(`${path} @ scroll ${y}: ${hit}`);
        }
        if (y >= maxScroll) {
          break;
        }
      }
      expect(covered).toEqual([]);

      const end = await lastControlClearOfBottomNav(page);
      expect(end.ok, `${path}: ${end.detail}`).toBe(true);
    }
  });

  test("read-only members see no upload controls, and /import sends them back to Documents", async ({
    browser,
  }) => {
    const email = `readonly-${Date.now()}@e2e.local`;
    const password = "E2eTestPassw0rd!23";

    const adminContext = await browser.newContext({ storageState: ADMIN_AUTH_FILE });
    const adminPage = await adminContext.newPage();
    await adminPage.goto("/settings/users");
    await adminPage.locator("#name").fill("Read-only Viewer");
    await adminPage.locator("#email").fill(email);
    await adminPage.locator("#password").fill(password);
    await adminPage.locator("form:has(#password) select#role").selectOption("READONLY");
    await adminPage.locator("form:has(#password) button[type=submit]").click();
    await expect(adminPage.locator("body")).toContainText(email);
    await passwordAlreadyChosen(email);

    // Empty storage state: this file's test.use() would otherwise hand the
    // new context the admin session too.
    const viewerContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      storageState: { cookies: [], origins: [] },
    });
    const viewer = await viewerContext.newPage();
    await viewer.goto("/login");
    await viewer.locator('input[name="email"]').fill(email);
    await viewer.locator('input[name="password"]').fill(password);
    await viewer.locator("form button[type=submit]").click();
    await viewer.waitForURL(/\/dashboard/);

    for (const path of ["/dashboard", "/documents", "/documents/inbox"]) {
      await viewer.goto(path);
      await expect(viewer.locator("h1")).toBeVisible();
      await expect(viewer.locator("main label", { hasText: "Take photo" })).toHaveCount(0);
      await expect(viewer.locator('main input[type="file"][capture]')).toHaveCount(0);
      await expect(viewer.getByRole("link", { name: /^Upload( a document)?$/ })).toHaveCount(0);
    }

    // #407: no Upload anywhere in the phone navigation either.
    await openMoreSheet(viewer);
    for (const nav of [bottomBar(viewer), moreSheet(viewer)]) {
      await expect(nav.getByRole("link", { name: /upload/i })).toHaveCount(0);
      await expect(nav.locator('a[href^="/import"]')).toHaveCount(0);
    }
    await viewer.keyboard.press("Escape");

    await viewer.goto("/import");
    await expect(viewer).toHaveURL(/\/documents$/);
    await viewerContext.close();

    // Remove the extra account again so later specs see the usual household.
    await adminPage.goto("/settings/users");
    const row = adminPage.locator("li", { hasText: email });
    await row.getByRole("button", { name: /Remove .* from the household/ }).click();
    await adminPage.getByRole("button", { name: "Remove Read-only Viewer", exact: true }).click();
    await expect(adminPage.locator("body")).not.toContainText(email);
    await adminContext.close();
  });
});

// #369, #407: the Inbox count shows on Documents in the More sheet (and on
// the More tab, so it isn't hidden) and in the desktop sidebar.
test("the Inbox count badge matches the Inbox tab in the More sheet and the sidebar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/documents");
  const before = await inboxCount(page);
  await page.locator('main input[type="file"][accept="image/*"][capture]').setInputFiles({
    name: `badge-photo-${Date.now()}.png`,
    mimeType: "image/png",
    buffer: Buffer.concat([
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        "base64",
      ),
      Buffer.from(`badge-${Date.now()}`),
    ]),
  });
  await expect(page.getByRole("link", { name: /^Inbox/ })).toHaveText(`Inbox (${before + 1})`);
  const count = before + 1;

  // The photo button refreshes the page, layout included, so the badge
  // already shows the new count.
  const badgeText = count > 99 ? "99+" : String(count);
  const moreTab = bottomBar(page).getByRole("button", { name: `More navigation options, ${count} in Inbox` });
  await expect(moreTab).toBeVisible();
  await expect(moreTab.locator("span[aria-hidden=true]")).toHaveText(badgeText);
  await expectOneLine(moreTab, "More tab with its badge");

  await openMoreSheet(page);
  const documentsLink = moreSheet(page).getByRole("link", { name: `Documents ${count} in Inbox` });
  await expect(documentsLink.locator("span[aria-hidden=true]")).toHaveText(badgeText);
  await expect(documentsLink).toHaveAttribute("href", "/documents");
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 1280, height: 900 });
  const sidebarDocuments = page.locator("aside").getByRole("link", { name: `Documents ${count} in Inbox` });
  await expect(sidebarDocuments).toBeVisible();
  await expect(sidebarDocuments.locator("span[aria-hidden=true]")).toHaveText(count > 99 ? "99+" : String(count));
});

test("#365 — on a 390×844 phone the first contract is on screen, and filters live in one Filters sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const title = `Toolbar Phone Contract ${Date.now()}`;
  await page.goto("/contracts/new");
  await page.locator("#title").fill(title);
  await page.locator("#category").selectOption("OTHER");
  await openFormSections(page);
  await page.locator("#provider").fill("Toolbar Provider");
  await page.locator("main button[type=submit]").click();
  await page.waitForURL(/\/contracts\/(?!new$)[^/]+$/);

  await page.goto("/contracts");
  const main = page.locator("main");
  // No Filter button, and the selects and chips are behind "Filters".
  await expect(main.getByRole("button", { name: "Filter", exact: true })).toHaveCount(0);
  await expect(main.getByLabel("Filter by category")).toBeHidden();
  await expect(main.getByRole("button", { name: /^Due soon/ })).toBeHidden();
  const firstCard = main.locator("a[href^='/contracts/']").filter({ hasNotText: /^Add contract$/, visible: true }).first();
  await expect(firstCard).toBeInViewport();

  await main.getByRole("button", { name: "Filters", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Filters" });
  await sheet.getByLabel("Filter by status").selectOption("ACTIVE");
  await page.waitForURL(/[?&]status=ACTIVE/);
  await expect(page.getByRole("dialog", { name: "Filters" })).toBeVisible();
  // #517 review — a chip inside the open sheet toggles on and off and the
  // sheet stays open while the URL changes.
  const dueChip = page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: /^Due soon/ });
  await dueChip.click();
  await page.waitForURL(/[?&]due=soon/);
  await expect(page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: /^Due soon/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: /^Due soon/ }).click();
  await expect(page).not.toHaveURL(/[?&]due=soon/);
  await expect(page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: /^Due soon/ })).toHaveAttribute("aria-pressed", "false");
  await expect(page).toHaveURL(/[?&]status=ACTIVE/);
  await page.getByRole("dialog", { name: "Filters" }).getByRole("button", { name: "Done" }).click();
  await expect(main.getByRole("button", { name: "Filters (1)", exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page);

  // #517 review — removing the filter outside the sheet resets its select.
  await main.getByRole("button", { name: "Clear all" }).click();
  await page.waitForURL(/\/contracts$/);
  await main.getByRole("button", { name: "Filters", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Filters" }).getByLabel("Filter by status")).toHaveValue("");
  await expect(main.getByRole("button", { name: "Filters", exact: true })).toHaveAttribute("aria-expanded", "true");

  // Widening past the phone layout closes the sheet, so its focus trap
  // doesn't hold the desktop page (#517 review).
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole("dialog", { name: "Filters" })).toHaveCount(0);
  await main.getByRole("button", { name: /^Due soon/ }).click();
  await page.waitForURL(/[?&]due=soon/);
});

test("#517 review — removing a category pill resets the category select on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/contracts");
  const main = page.locator("main");
  await main.getByLabel("Filter by category").selectOption("UTILITY");
  await page.waitForURL(/[?&]category=UTILITY/);
  await main.getByRole("button", { name: "Utility" }).click();
  await page.waitForURL(/\/contracts$/);
  await expect(main.getByLabel("Filter by category")).toHaveValue("");
});
