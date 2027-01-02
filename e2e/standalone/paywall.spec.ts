import { expect, test, type Page } from "@playwright/test";
import { pathToFileURL } from "node:url";
import { filledPrimaryButtons } from "./buttons";
import { axeViolations } from "../axe";
import { tooSmallHitAreas } from "./hitArea";

const shellUrl = pathToFileURL(`${process.cwd()}/ios-shell/www/index.html`).toString();

// Standalone/local-hosting mode is gated behind a one-time RevenueCat
// purchase (STANDALONE_ENTITLEMENT_ID in app.js); connecting to a
// self-hosted server never touches Purchases at all. This mock is
// deliberately separate from mobile-shell.spec.ts's fixture — it only needs
// enough of a SQLite stub for a fresh-install initDb() to succeed once
// unlocked, not the full per-table fixture data that file's other tests use.
async function mockCapacitor(page: Page, { entitled }: { entitled: boolean }) {
  await page.addInitScript((initiallyEntitled) => {
    const calls: { method: string; args?: unknown }[] = [];
    let unlocked = initiallyEntitled;
    let purchaseOutcome: "success" | "cancel" | "error" = "success";

    const activeEntitlements = () => (unlocked ? { standalone_mode: { identifier: "standalone_mode", isActive: true } } : {});

    (window as Window & { __paywallTest?: unknown }).__paywallTest = {
      calls,
      setUnlocked: (value: boolean) => {
        unlocked = value;
      },
      setPurchaseOutcome: (value: "success" | "cancel" | "error") => {
        purchaseOutcome = value;
      },
    };

    (window as Window & { Capacitor?: unknown }).Capacitor = {
      // "hearth-test-platform" = "android" in the page's address runs the shell as on Android.
      getPlatform: () => new URLSearchParams(location.search).get("hearth-test-platform") ?? "ios",
      Plugins: {
        Purchases: {
          configure: async (args: unknown) => {
            calls.push({ method: "configure", args });
          },
          getCustomerInfo: async () => {
            calls.push({ method: "getCustomerInfo" });
            return { customerInfo: { entitlements: { active: activeEntitlements() } } };
          },
          getOfferings: async () => {
            calls.push({ method: "getOfferings" });
            return {
              current: {
                identifier: "default",
                availablePackages: [
                  {
                    identifier: "standalone_unlock",
                    product: { identifier: "standalone_unlock", priceString: "$9.99" },
                  },
                ],
              },
              all: {},
            };
          },
          purchasePackage: async (args: unknown) => {
            calls.push({ method: "purchasePackage", args });
            if (purchaseOutcome === "cancel") {
              const error = new Error("Purchase cancelled by user") as Error & { userCancelled: boolean };
              error.userCancelled = true;
              throw error;
            }
            if (purchaseOutcome === "error") {
              throw new Error("Store unavailable");
            }
            unlocked = true;
            return { productIdentifier: "standalone_unlock", customerInfo: { entitlements: { active: activeEntitlements() } } };
          },
          restorePurchases: async () => {
            calls.push({ method: "restorePurchases" });
            return { customerInfo: { entitlements: { active: activeEntitlements() } } };
          },
        },
        Preferences: {
          get: async () => ({ value: null }),
          set: async () => ({}),
          remove: async () => ({}),
        },
        CapacitorSQLite: {
          createConnection: async () => ({}),
          open: async () => ({}),
          execute: async () => ({ changes: { changes: 0 } }),
          run: async () => ({ changes: { changes: 1 } }),
          query: async ({ statement }: { statement: string }) => ({ values: /FROM local_profile/.test(statement) ? [{ id: "local", default_currency: "AUD" }] : [] }),
          isSecretStored: async () => ({ result: true }),
          setEncryptionSecret: async () => ({}),
          isDatabase: async () => ({ result: true }),
          isDatabaseEncrypted: async () => ({ result: true }),
        },
      },
    };
  }, entitled);
}

test("standalone mode shows a paywall instead of opening when not entitled", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();

  await expect(page.locator("#paywall-screen")).toBeVisible();
  await expect(page.locator("#standalone-screen")).toBeHidden();
  await expect(page.locator("#paywall-price")).toContainText("$9.99");
  expect(pageErrors).toEqual([]);
});

test("already-entitled users skip the paywall entirely", async ({ page }) => {
  await mockCapacitor(page, { entitled: true });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();

  await expect(page.locator("#standalone-screen")).toBeVisible();
  await expect(page.locator("#paywall-screen")).toBeHidden();
});

// #399: a placeholder key ("goog_REPLACE_WITH_…") can't load a price, so the
// unlock can't be bought. Each store has its own key.
for (const [platform, key] of [["ios", /^appl_[A-Za-z0-9]+$/], ["android", /^goog_[A-Za-z0-9]+$/]] as const) {
  test(`${platform} sets up purchases with its own store's real key`, async ({ page }) => {
    await mockCapacitor(page, { entitled: false });
    await page.goto(`${shellUrl}?hearth-test-platform=${platform}`);
    await page.getByRole("button", { name: "Use on this device" }).click();
    await expect(page.locator("#paywall-price")).toContainText("$9.99");

    const calls = await page.evaluate(
      () => (window as Window & { __paywallTest?: { calls: { method: string; args?: { apiKey: string } }[] } }).__paywallTest?.calls ?? [],
    );
    expect(calls.find((call) => call.method === "configure")?.args?.apiKey).toMatch(key);
  });
}

// #399: only the unlock itself may be sold here. Another product in the
// current offering must not be offered under the unlock's name.
test("an offering without the standalone unlock offers nothing to buy", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.addInitScript(() => {
    const purchases = (window as unknown as { Capacitor: { Plugins: { Purchases: { getOfferings: () => Promise<unknown> } } } }).Capacitor.Plugins.Purchases;
    purchases.getOfferings = async () => ({
      current: { identifier: "default", availablePackages: [{ identifier: "other", product: { identifier: "something_else", priceString: "$49.99" } }] },
      all: {},
    });
  });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();

  await expect(page.locator("#paywall-screen")).toBeVisible();
  await expect(page.locator("#paywall-price")).toHaveText("This purchase isn't available right now. Try again later.");
  await expect(page.getByRole("button", { name: "Buy standalone unlock" })).toBeDisabled();
});

test("buying the standalone unlock proceeds into standalone mode", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-screen")).toBeVisible();

  await page.getByRole("button", { name: "Buy standalone unlock" }).click();
  await expect(page.locator("#standalone-screen")).toBeVisible();

  const calls = await page.evaluate(() => (window as Window & { __paywallTest?: { calls: { method: string }[] } }).__paywallTest?.calls ?? []);
  expect(calls.some((call) => call.method === "purchasePackage")).toBe(true);
});

test("restoring a previous purchase proceeds into standalone mode", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-screen")).toBeVisible();

  // Simulate the store already knowing about a purchase made on another
  // device / a previous install, surfaced only via restore, not getCustomerInfo.
  await page.evaluate(() => (window as Window & { __paywallTest?: { setUnlocked: (v: boolean) => void } }).__paywallTest?.setUnlocked(true));
  await page.getByRole("button", { name: "Restore purchases" }).click();

  await expect(page.locator("#standalone-screen")).toBeVisible();
});

test("restoring with no prior purchase stays on the paywall with a clear message", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-screen")).toBeVisible();

  await page.getByRole("button", { name: "Restore purchases" }).click();
  await expect(page.locator("#paywall-status")).toContainText("No previous purchase found");
  await expect(page.locator("#paywall-screen")).toBeVisible();
});

test("a cancelled purchase shows a neutral message and stays on the paywall", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-screen")).toBeVisible();

  await page.evaluate(() => (window as Window & { __paywallTest?: { setPurchaseOutcome: (v: string) => void } }).__paywallTest?.setPurchaseOutcome("cancel"));
  await page.getByRole("button", { name: "Buy standalone unlock" }).click();

  await expect(page.locator("#paywall-status")).toContainText("Purchase cancelled");
  await expect(page.locator("#paywall-screen")).toBeVisible();
  await expect(page.locator("#standalone-screen")).toBeHidden();
});

test("the Back button on the paywall returns to mode selection", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-screen")).toBeVisible();

  await page.locator("#paywall-screen").getByRole("button", { name: "Back" }).click();
  await expect(page.locator("#mode-screen")).toBeVisible();
});

test("the paywall leaves the server's reminders alone, and unlocking stops them (#1187)", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.addInitScript(() => {
    const app = window as Window & { Capacitor?: { getPlatform?: () => string; Plugins: Record<string, unknown> }; __cancelled?: number[] };
    const cancelled: number[] = [];
    app.__cancelled = cancelled;
    app.Capacitor!.getPlatform ??= () => "ios";
    app.Capacitor!.Plugins.LocalNotifications = {
      checkPermissions: async () => ({ display: "granted" }),
      getPending: async () => ({ notifications: [{ id: 77, extra: { source: "hearth-server" } }, { id: 78, extra: {} }] }),
      cancel: async ({ notifications }: { notifications: { id: number }[] }) => void cancelled.push(...notifications.map(({ id }) => id)),
      addListener: async () => ({ remove: async () => undefined }),
    };
  });
  const cancelled = () => page.evaluate(() => (window as Window & { __cancelled?: number[] }).__cancelled);
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-buy-button")).toBeEnabled();
  expect(await cancelled()).toEqual([]);

  await page.locator("#paywall-buy-button").click();
  await expect.poll(cancelled).toEqual([77]);
});

test("connected mode never configures or calls Purchases", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await expect(page.locator("#connected-screen")).toBeVisible();

  const calls = await page.evaluate(() => (window as Window & { __paywallTest?: { calls: unknown[] } }).__paywallTest?.calls ?? []);
  expect(calls).toEqual([]);
});

// Also run by the standalone-android project, where the least is 48px (#951).
test("the mode, paywall and connect screens have 44px hit areas, 48px on Android (#616, #951)", { tag: "@android" }, async ({ page }, testInfo) => {
  const android = testInfo.project.name.endsWith("android");
  await mockCapacitor(page, { entitled: false });
  await page.goto(android ? `${shellUrl}?hearth-test-platform=android` : shellUrl);
  await expect(page.locator("#mode-screen")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-platform", android ? "android" : "ios");
  expect(await tooSmallHitAreas(page), "mode").toEqual([]);

  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-screen")).toBeVisible();
  expect(await tooSmallHitAreas(page), "paywall").toEqual([]);

  await page.locator("#paywall-screen").getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await expect(page.locator("#connected-screen")).toBeVisible();
  expect(await tooSmallHitAreas(page), "connect").toEqual([]);
});

test("axe finds nothing on the mode, paywall and connect screens (#837)", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await expect(page.locator("#mode-screen")).toBeVisible();
  expect.soft(await axeViolations(page), "mode").toEqual([]);

  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-screen")).toBeVisible();
  expect.soft(await axeViolations(page), "paywall").toEqual([]);

  await page.locator("#paywall-screen").getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await expect(page.locator("#connected-screen")).toBeVisible();
  expect.soft(await axeViolations(page), "connect").toEqual([]);
});

test("the mode, paywall and connect screens have at most one filled primary button (#630)", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await expect(page.locator("#mode-screen")).toBeVisible();
  expect((await filledPrimaryButtons(page)).length, "mode").toBeLessThanOrEqual(1);

  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-screen")).toBeVisible();
  expect((await filledPrimaryButtons(page)).length, "paywall").toBeLessThanOrEqual(1);

  await page.locator("#paywall-screen").getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Connect to my server" }).click();
  await expect(page.locator("#connected-screen")).toBeVisible();
  expect(await filledPrimaryButtons(page), "connect").toEqual(["Connect"]);
});

// #492: before paying, the person is told the data lives only on this phone.
test("onboarding and the paywall say standalone data lives only on this phone (#492)", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await expect(page.locator("#choose-standalone")).toContainText("Kept only on this phone, with no copy at Hearth. You make the backups.");

  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-screen")).toBeVisible();
  await expect(page.locator("[data-device-only-notice]")).toHaveText(
    "Standalone mode keeps everything on this phone only. Nothing is sent to Hearth or any cloud. Back up regularly to a file protected by your own password, and keep it somewhere safe. If you lose your phone and have no backup, your data cannot be recovered.",
  );
});

// #491: the new-phone restore is only offered once the unlock is confirmed.
const newPhoneOffer = (page: Page) => page.locator("[data-new-phone-restore]");

test("Restore from a backup is not offered before the unlock is confirmed (#491)", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-screen")).toBeVisible();
  await expect(newPhoneOffer(page)).toHaveCount(0);
  await expect(page.getByText("Restore from a backup")).toHaveCount(0);

  // A cancelled purchase doesn't unlock anything either.
  await page.evaluate(() => (window as Window & { __paywallTest?: { setPurchaseOutcome: (v: string) => void } }).__paywallTest?.setPurchaseOutcome("cancel"));
  await page.getByRole("button", { name: "Buy standalone unlock" }).click();
  await expect(page.locator("#paywall-status")).toContainText("Purchase cancelled");
  await expect(newPhoneOffer(page)).toHaveCount(0);
});

test("buying the unlock on an empty phone offers Restore from a backup (#491)", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await page.getByRole("button", { name: "Buy standalone unlock" }).click();
  await expect(page.locator("#standalone-screen")).toBeVisible();
  await expect(newPhoneOffer(page)).toBeVisible();
  await expect(newPhoneOffer(page).getByRole("heading", { name: "Restore from a backup" })).toBeVisible();
  expect((await filledPrimaryButtons(page)).length).toBeLessThanOrEqual(1);
  expect(await tooSmallHitAreas(page)).toEqual([]);
});

test("Restore purchases on an empty phone offers Restore from a backup, and Start fresh hides it (#491)", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await page.evaluate(() => (window as Window & { __paywallTest?: { setUnlocked: (v: boolean) => void } }).__paywallTest?.setUnlocked(true));
  await page.getByRole("button", { name: "Restore purchases" }).click();
  await expect(page.locator("#standalone-screen")).toBeVisible();
  await expect(newPhoneOffer(page)).toBeVisible();

  await newPhoneOffer(page).getByRole("button", { name: "Start fresh" }).click();
  await expect(newPhoneOffer(page)).toHaveCount(0);
});

// #791 — a store failure used to put the purchase library's own text on
// screen. Each step says what failed in plain words, and logs the rest.
const RAW = "There was a credentials issue. Invalid API Key appl_abcdefgh12345678.";

async function failStore(page: Page, methods: string[]) {
  await page.evaluate(
    ([names, message]) => {
      const { Purchases } = (window as unknown as { Capacitor: { Plugins: { Purchases: Record<string, unknown> } } }).Capacitor.Plugins;
      const original = { ...Purchases };
      (window as Window & { __fixStore?: () => void }).__fixStore = () => Object.assign(Purchases, original);
      for (const name of names as string[]) {
        Purchases[name] = async () => {
          throw new Error(message as string);
        };
      }
    },
    [methods, RAW] as const,
  );
}

test("the first screen says which option is paid", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await expect(page.locator("#choose-standalone")).toContainText("One-time purchase. Kept only on this phone, with no copy at Hearth. You make the backups.");
  await expect(page.locator("#choose-connected")).toContainText("Free. Use your own Hearth server.");
});

test("a price that can't load is explained, and Try again loads it", async ({ page }) => {
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await failStore(page, ["getCustomerInfo", "getOfferings"]);
  await page.getByRole("button", { name: "Use on this device" }).click();

  const paywall = page.locator("#paywall-screen");
  await expect(page.locator("#paywall-price")).toHaveText("Couldn't load the price. Check your internet connection and try again.");
  await expect(paywall).not.toContainText("credentials");
  await expect(page.getByRole("button", { name: "Buy standalone unlock" })).toBeDisabled();
  expect(await tooSmallHitAreas(page)).toEqual([]);
  expect(logs.some((line) => line.includes("credentials issue"))).toBe(true);
  expect(logs.join("\n")).not.toContain("appl_");

  await page.evaluate(() => (window as Window & { __fixStore?: () => void }).__fixStore?.());
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#paywall-price")).toContainText("$9.99");
  await expect(page.getByRole("button", { name: "Try again" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Buy standalone unlock" })).toBeEnabled();
});

test("failed checks, purchases and restores each say so in plain words", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await failStore(page, ["getCustomerInfo", "purchasePackage", "restorePurchases"]);
  await page.getByRole("button", { name: "Use on this device" }).click();

  const status = page.locator("#paywall-status");
  await expect(status).toHaveText("Couldn't check whether you've already bought this. If you have, tap Restore purchases.");
  await page.getByRole("button", { name: "Buy standalone unlock" }).click();
  await expect(status).toHaveText("The purchase didn't finish. Try again, or tap Restore purchases if you were charged.");
  await page.getByRole("button", { name: "Restore purchases" }).click();
  await expect(status).toHaveText("Couldn't restore purchases. Check your internet connection and try again.");

  // An old message doesn't greet the next visit.
  await page.evaluate(() => (window as Window & { __fixStore?: () => void }).__fixStore?.());
  await page.locator("#paywall-screen").getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#paywall-price")).toContainText("$9.99");
  await expect(status).toBeHidden();
});

test("a purchase that works but can't open the app doesn't read as a failed payment", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await page.evaluate(() => {
    const { Plugins } = (window as unknown as { Capacitor: { Plugins: { CapacitorSQLite: Record<string, unknown> } } }).Capacitor;
    Plugins.CapacitorSQLite.open = async () => {
      throw new Error("database is locked");
    };
  });
  await page.getByRole("button", { name: "Buy standalone unlock" }).click();
  await expect(page.locator("#paywall-status")).toHaveText("Hearth is unlocked, but it couldn't open. Close the app and open it again.");
  // It's paid for: buying again would only get an "already owned" error.
  await expect(page.getByRole("button", { name: "Buy standalone unlock" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Restore purchases" })).toBeEnabled();
});

test("Try again can't be tapped twice while it is checking", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  await failStore(page, ["getOfferings"]);
  await page.getByRole("button", { name: "Use on this device" }).click();
  const retry = page.locator("#paywall-retry-button");
  await expect(retry).toBeVisible();

  await page.evaluate(() => {
    const { Plugins } = (window as unknown as { Capacitor: { Plugins: { Purchases: Record<string, unknown> } } }).Capacitor;
    Plugins.Purchases.getCustomerInfo = () =>
      new Promise((resolve) => {
        (window as Window & { __answerStore?: () => void }).__answerStore = () =>
          resolve({ customerInfo: { entitlements: { active: {} } } });
      });
  });
  await retry.click();
  await expect(retry).toBeDisabled();
  await page.evaluate(() => {
    (window as Window & { __fixStore?: () => void }).__fixStore?.();
    (window as Window & { __answerStore?: () => void }).__answerStore?.();
  });
  await expect(page.locator("#paywall-price")).toContainText("$9.99");
  await expect(retry).toBeEnabled();
});

// #834: an ordinary link out of the app, which Capacitor hands to the phone's
// browser on both platforms.
test("the first screen and the paywall link to the privacy policy", async ({ page }) => {
  await mockCapacitor(page, { entitled: false });
  await page.goto(shellUrl);
  for (const screen of ["#mode-screen", "#paywall-screen"]) {
    if (screen === "#paywall-screen") await page.getByRole("button", { name: "Use on this device" }).click();
    const link = page.locator(screen).getByRole("link", { name: "Privacy policy" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "https://github.com/jaysbeekay/Hearth/blob/main/PRIVACY.md");
    await expect(link).toHaveAttribute("target", "_blank");
    expect(await tooSmallHitAreas(page), screen).toEqual([]);
    expect(await axeViolations(page), screen).toEqual([]);
  }
});
