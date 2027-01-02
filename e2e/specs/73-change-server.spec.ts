import { test, expect, type Page } from "@playwright/test";
import { ADMIN_AUTH_FILE } from "../env";

// #1148 — in the phone app, a connected server's pages lead back to the
// app's choice of server and mode. The app itself confirms and opens it
// (ServerConfigPlugin); these pages only link to the address it catches.
const NAME = "Change server or mode";
const ADDRESS = "hearth-app://choose-server";

/** What Capacitor finds in the Android app, with the one plugin these pages use on load. */
const inPhoneApp = (page: Page) =>
  page.addInitScript(() => {
    const methods = [
      { name: "getStatus", rtype: "promise" },
      { name: "addListener", rtype: "callback" },
      { name: "removeListener", rtype: "callback" },
    ];
    Object.assign(window, {
      androidBridge: { postMessage: () => undefined },
      Capacitor: {
        PluginHeaders: [{ name: "Network", methods }],
        nativePromise: async () => ({ connected: true, connectionType: "wifi" }),
        nativeCallback: () => "1",
      },
    });
  });

test.describe("signed out", () => {
  test("the sign-in page offers it in the phone app", async ({ page }) => {
    await inPhoneApp(page);
    await page.goto("/login");
    await expect(page.getByRole("link", { name: NAME })).toHaveAttribute("href", ADDRESS);
  });

  test("a browser doesn't show it", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByLabel("Email")).toBeEditable();
    await expect(page.getByRole("link", { name: NAME })).toHaveCount(0);
  });
});

test.describe("signed in", () => {
  test.use({ storageState: ADMIN_AUTH_FILE });

  test("More offers it on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await inPhoneApp(page);
    await page.goto("/dashboard");
    await page.getByRole("button", { name: /^More/ }).click();
    await expect(page.getByRole("dialog").getByRole("link", { name: NAME })).toHaveAttribute("href", ADDRESS);
  });

  test("the account menu offers it on a tablet", async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await inPhoneApp(page);
    await page.goto("/dashboard");
    await page.getByRole("button", { name: /account menu/ }).click();
    await expect(page.getByRole("dialog", { name: "Account" }).getByRole("link", { name: NAME })).toHaveAttribute("href", ADDRESS);
  });
});
