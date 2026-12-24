import type { Page } from "@playwright/test";

/**
 * Makes the page believe it runs in the phone app, with a notifications plugin
 * that says yes, or what setPermission last chose.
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
        ],
        nativePromise: async (_plugin: string, method: string) =>
{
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
