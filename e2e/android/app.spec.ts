import type { Page } from "@playwright/test";
import { ADMIN_AUTH_FILE, BASE_URL } from "../env";
import { callPlugin, expect, pluginNames, test } from "./phone";

// What a stubbed app in desktop Chromium can't show (#1213): the real WebView,
// the real bridge between page and app, and Android's own Back. A step that
// fails on a known bug joins in the PR that fixes it: downloads (#1146), a
// PDF's preview (#1145), and Back with a sheet open or on the first page (#1149).

test.use({ storageState: ADMIN_AUTH_FILE });

/** ServerUrlRules.SERVER_PAGE_PLUGINS. */
const SERVER_PAGE_PLUGINS = ["Console", "HearthShare", "LocalNotifications", "Network"];
const REFUSED = "Error: Not available to a server's pages.";

/** A Contract with a picture on it, added from a desktop browser. Returns the file's name. */
async function addPicture(desktop: Page): Promise<string> {
  const name = `picture-${Date.now()}.png`;
  await desktop.goto("/contracts/new");
  await desktop.locator("#title").fill("Contract with a picture");
  await desktop.locator("#category").selectOption("OTHER");
  await desktop.locator("#provider").fill("Provider");
  await desktop.locator('form:has(#title) button[type="submit"]').click();
  await desktop.waitForURL(/\/contracts\/(?!new$)[^/]+$/);
  const buffer = await desktop.screenshot();
  await desktop.locator('input[type="file"]').first().setInputFiles({ name, mimeType: "image/png", buffer });
  await desktop.locator('form:has(input[type="file"]) button[type="submit"]').first().click();
  await expect(desktop.getByText(name).first()).toBeVisible();
  return name;
}

/**
 * Each plugin's answer to a method none of them has: one the page may not use
 * is refused, any other stays silent, and nothing happens on the phone.
 */
function callEach(page: Page, plugins: string[]) {
  return Promise.all(plugins.map(async (name) => [name, await callPlugin(page, name, "noSuchMethod")]));
}

// First, while no server is saved: after that the app opens on the server.
test("the app's own page can use every plugin", async ({ phone }) => {
  const app = await phone.startPage();
  const plugins = await pluginNames(app);
  expect(await callEach(app, plugins)).toEqual(plugins.map((name) => [name, "No answer"]));
  // And one that a server's page is refused below does answer.
  expect(await callPlugin(app, "Preferences", "keys")).toEqual({ keys: expect.any(Array) });
});

test("connects to a server by its address, and signs in", async ({ phone }) => {
  const server = await phone.connect();
  await expect(server.getByRole("heading", { level: 1 })).toBeVisible();
});

test("a server's page can use only the plugins on the allow list (#1209)", async ({ phone }) => {
  const server = await phone.connect();
  expect(await callPlugin(server, "Preferences", "keys")).toBe(REFUSED);

  const plugins = await pluginNames(server);
  expect(plugins).toEqual(expect.arrayContaining(["ServerConfig", "CapacitorSQLite"]));
  const others = plugins.filter((name) => !SERVER_PAGE_PLUGINS.includes(name));
  expect(await callEach(server, others)).toEqual(others.map((name) => [name, REFUSED]));

  // Allowed, but only iPhones have it: the phone looks for it instead of refusing.
  expect(await callPlugin(server, "Console", "log")).toBe("Error: unable to find plugin : Console");
  expect(await callPlugin(server, "Network", "getStatus")).toMatchObject({ connected: true });
  expect(await callPlugin(server, "LocalNotifications", "checkPermissions")).toEqual({ display: "granted" });
  expect(await callPlugin(server, "HearthShare", "pending")).toEqual({});
});

test("opens a picture from Documents", async ({ phone, page: desktop }) => {
  const name = await addPicture(desktop);
  const server = await phone.connect();
  await server.goto(`${BASE_URL}/documents`);
  await server.getByRole("button", { name: `Preview ${name}` }).click();
  const picture = server.getByRole("dialog", { name: `Preview of ${name}` }).locator("img");
  // Missing if the phone couldn't fetch the file, and without a width if it couldn't show it.
  await expect(picture).toBeVisible();
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(
    desktop.viewportSize()!.width,
  );
});

test("Android's Back returns to the page before", async ({ phone }) => {
  const server = await phone.connect();
  await server.getByRole("link", { name: "Contracts", exact: true }).first().click();
  await expect(server).toHaveURL(`${BASE_URL}/contracts`);
  phone.back();
  await expect(server).toHaveURL(`${BASE_URL}/dashboard`);
  await expect(server.getByRole("link", { name: "Dashboard", exact: true }).first()).toBeVisible();
});
