import type { Page } from "@playwright/test";

/**
 * Makes the page believe it runs in the phone app, with a notifications plugin
 * that holds what is scheduled, and says yes, or what setPermission last chose,
 * and a share plugin that holds what shareFile last sent.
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
        nativePromise: async (plugin: string, method: string, options?: { id?: string; notifications?: { id: number }[] }) =>
{
          if (plugin === "HearthShare") {
            const waiting = JSON.parse(sessionStorage.getItem("e2e-shared-file") ?? "{}");
            // Like the app: an id forgets only that file.
            if (method === "clear" && (!options?.id || options.id === waiting.id)) sessionStorage.removeItem("e2e-shared-file");
            return method === "clear" ? {} : waiting;
          }
          if (!method.endsWith("Permissions")) {
            const ids = new Set(options?.notifications?.map((notification) => notification.id));
            const held = (JSON.parse(sessionStorage.getItem("e2e-reminders") ?? "[]") as { id: number }[]).filter(({ id }) => !ids.has(id));
            if (method === "schedule") held.push(...(options?.notifications ?? []));
            if (method === "schedule" || method === "cancel") sessionStorage.setItem("e2e-reminders", JSON.stringify(held));
            return { notifications: held };
          }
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

/** The ids of the Reminders on the phone. */
export function heldReminders(page: Page): Promise<number[]> {
  return page.evaluate(() => (JSON.parse(sessionStorage.getItem("e2e-reminders") ?? "[]") as { id: number }[]).map(({ id }) => id).sort());
}

/** What the app's own page does when standalone mode starts (#1187): this page's saved list and "on" stay. */
export async function stopServerReminders(page: Page) {
  await page.evaluate(() => {
    const held = JSON.parse(sessionStorage.getItem("e2e-reminders") ?? "[]") as { extra?: { source?: string } }[];
    sessionStorage.setItem("e2e-reminders", JSON.stringify(held.filter(({ extra }) => extra?.source !== "hearth-server")));
  });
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
