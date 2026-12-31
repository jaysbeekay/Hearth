import type { Page } from "@playwright/test";

/**
 * Makes the page believe it runs in the phone app, with a notifications plugin
 * that says yes, or what setPermission last chose, and a share plugin that
 * holds what shareFile last sent.
 */
export async function stubPhoneApp(page: Page) {
  await page.addInitScript(() => {
    const promise = ["checkPermissions", "requestPermissions", "createChannel", "getPending", "schedule", "cancel"];
    Object.assign(window, {
      CapacitorCustomPlatform: { name: "ios", plugins: {} },
      Capacitor: {
        PluginHeaders: [
          {
            name: "LocalNotifications",
            methods: [
              ...promise.map((name) => ({ name, rtype: "promise" })),
              { name: "addListener", rtype: "callback" },
              { name: "removeListener", rtype: "callback" },
            ],
          },
          {
            name: "HearthShare",
            methods: [
              { name: "pending", rtype: "promise" },
              { name: "clear", rtype: "promise" },
              { name: "addListener", rtype: "callback" },
              { name: "removeListener", rtype: "callback" },
            ],
          },
        ],
        nativePromise: async (plugin: string, method: string, options?: { id?: string }) =>
{
          if (plugin === "HearthShare") {
            const waiting = JSON.parse(sessionStorage.getItem("e2e-shared-file") ?? "{}");
            // Like the app: an id forgets only that file.
            if (method === "clear" && (!options?.id || options.id === waiting.id)) sessionStorage.removeItem("e2e-shared-file");
            return method === "clear" ? {} : waiting;
          }
          if (!method.endsWith("Permissions")) return { notifications: [] };
          const display = sessionStorage.getItem("e2e-permission") ?? "granted";
          if (display === "error") throw new Error("No answer");
          return { display };
        },
        nativeCallback: () => "listener",
      },
    });
  });
}

/** Changes Hearth's notifications in the phone's Settings, then comes back to the app. */
export async function setPermission(page: Page, display: string) {
  await page.evaluate((value) => {
    sessionStorage.setItem("e2e-permission", value);
    document.dispatchEvent(new Event("visibilitychange"));
  }, display);
}

/** Another app sends Hearth a file, then Hearth comes back into view (#1112). */
export async function shareFile(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const shared = { id: `${Date.now()}`, name: file.name, mimeType: file.mimeType, data: file.buffer.toString("base64") };
  await page.evaluate((value) => {
    sessionStorage.setItem("e2e-shared-file", JSON.stringify(value));
    document.dispatchEvent(new Event("visibilitychange"));
  }, shared);
}

/** Whether the phone still holds the file. */
export function sharedFileWaiting(page: Page) {
  return page.evaluate(() => sessionStorage.getItem("e2e-shared-file") !== null);
}
