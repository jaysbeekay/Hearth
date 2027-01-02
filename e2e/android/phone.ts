import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { _android as android, test as base, expect, type AndroidDevice, type Page } from "@playwright/test";
import { ADMIN_EMAIL, ADMIN_PASSWORD, BASE_URL, PORT } from "../env";

const APP = "com.cjak.hearth";
const APK = path.join(__dirname, "../../android/app/build/outputs/apk/debug/app-debug.apk");
const SDK = process.env.ANDROID_HOME;
const ADB = SDK ? path.join(SDK, "platform-tools/adb") : "adb";

const APP_PAGE = "https://localhost/";

function adb(...args: string[]): Buffer {
  return execFileSync(ADB, args, { maxBuffer: 64 * 1024 * 1024 });
}

/** The real app on an emulator. Its pages are ordinary Playwright pages. */
export class Phone {
  private connected = false;

  private constructor(
    private serial: string,
    private device: AndroidDevice,
  ) {}

  /** Installs the app as new, with no saved server and no data, and opens it. */
  static async start(): Promise<Phone> {
    // Never a real phone: this removes the app and everything in it.
    const serial = /^(emulator-\d+)\tdevice$/m.exec(adb("devices").toString())?.[1];
    if (!serial) throw new Error("No Android emulator is running.");
    const on = (...args: string[]) => adb("-s", serial, ...args).toString();
    if (on("shell", "pm", "list", "packages", APP).includes(APP)) on("uninstall", APP);
    on("install", APK);
    on("shell", "pm", "grant", APP, "android.permission.POST_NOTIFICATIONS");
    // The phone's localhost:3000 is this machine's, and localhost needs no http warning.
    on("reverse", `tcp:${PORT}`, `tcp:${PORT}`);
    on("logcat", "-c");
    on("shell", "am", "start", "-W", "-n", `${APP}/com.hearthapp.app.MainActivity`);
    // Only now: Playwright would otherwise wait for the WebView of the app just removed.
    const device = (await android.devices()).find((found) => found.serial() === serial);
    if (!device) throw new Error(`Playwright can't see ${serial}.`);
    return new Phone(serial, device);
  }

  close() {
    return this.device.close();
  }

  adb(...args: string[]): Buffer {
    return adb("-s", this.serial, ...args);
  }

  /** The page now showing, once its address starts with `url`. Saving a server replaces the WebView, so ask again after that. */
  async page(url: string): Promise<Page> {
    const webView = await this.device.webView({ pkg: APP });
    const context = (await webView.page()).context();
    context.setDefaultTimeout(60_000);
    const showing = () => context.pages().find((page) => page.url().startsWith(url));
    await expect.poll(() => showing()?.url() ?? context.pages().map((page) => page.url()), `a page at ${url}`).toContain(url);
    return showing()!;
  }

  /** Android's own Back, not the page's. */
  back() {
    this.adb("shell", "input", "keyevent", "KEYCODE_BACK");
  }

  /** The app's first screen, before a server is chosen. */
  async startPage(): Promise<Page> {
    const app = await this.page(APP_PAGE);
    await expect(app.getByRole("button", { name: "Connect to my server" })).toBeVisible();
    return app;
  }

  /**
   * Signed in, on the server's dashboard. The first time, it connects by
   * address on the app's own screen, as a person does.
   */
  async connect(): Promise<Page> {
    if (!this.connected) {
      const app = await this.startPage();
      await app.getByRole("button", { name: "Connect to my server" }).click();
      await app.getByLabel("Server address").fill(BASE_URL);
      await app.locator("#connect-form button[type=submit]").click();

      const login = await this.page(`${BASE_URL}/login`);
      // Until the page is ready its button is off (#609), and what is typed is lost.
      await expect(login.locator("form button[type=submit]")).toBeEnabled();
      await login.locator('input[name="email"]').fill(ADMIN_EMAIL);
      await login.locator('input[name="password"]').fill(ADMIN_PASSWORD);
      await login.locator("form button[type=submit]").click();
      await expect(login).toHaveURL(`${BASE_URL}/dashboard`);
      this.connected = true;
    }
    const server = await this.page(BASE_URL);
    await server.goto(`${BASE_URL}/dashboard`);
    return server;
  }
}

/** What Capacitor adds to a page in the app. */
type AppWindow = Window &
  typeof globalThis & {
    Capacitor: {
      nativePromise(plugin: string, method: string, options: object): Promise<unknown>;
      PluginHeaders: { name: string }[];
    };
  };

/** What a page gets back from a native plugin: its answer, or the message it was refused with. */
export function callPlugin(page: Page, plugin: string, method: string, options = {}): Promise<unknown> {
  return page.evaluate(
    async ([plugin, method, options]) => {
      const { Capacitor } = window as AppWindow;
      // A call that is never answered must fail here, by name, not as a test timeout.
      const silence = new Promise((resolve) => setTimeout(() => resolve("No answer"), 5_000));
      const answer = Capacitor.nativePromise(plugin, method, options).catch((error) => `Error: ${error.message}`);
      return Promise.race([answer, silence]);
    },
    [plugin, method, options] as const,
  );
}

/** Every plugin in the app, as the bridge tells a page. */
export function pluginNames(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const { Capacitor } = window as AppWindow;
    return Capacitor.PluginHeaders.map((plugin) => plugin.name);
  });
}

export const test = base.extend<{ evidence: void }, { phone: Phone }>({
  // One phone for a whole run. A failed step starts the next one with a fresh install.
  phone: [
    async ({}, use) => {
      const phone = await Phone.start();
      await use(phone);
      await phone.close();
    },
    { scope: "worker", timeout: 180_000 },
  ],

  evidence: [
    async ({ phone }, use, testInfo) => {
      await use();
      if (testInfo.status === testInfo.expectedStatus) return;
      for (const [name, args] of [
        ["screenshot.png", ["exec-out", "screencap", "-p"]],
        ["logcat.txt", ["logcat", "-d"]],
      ] as const) {
        const file = testInfo.outputPath(name);
        fs.writeFileSync(file, phone.adb(...args));
        await testInfo.attach(name, { path: file });
      }
    },
    { auto: true },
  ],
});

export { expect };
