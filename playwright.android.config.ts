import path from "path";
import { defineConfig, type PlaywrightTestConfig } from "@playwright/test";
import base from "./playwright.config";
import { DATA_DIR } from "./e2e/env";

type WebServer = Extract<PlaywrightTestConfig["webServer"], { command: string }>;
const server = base.webServer as WebServer;

// The real Android app on an emulator, connected to the same server and seed
// as the browser suite (#1213). See "Testing the Android app" in
// docs/mobile-app.md.
export default defineConfig({
  ...base,
  testIgnore: [],
  // A step that only passes the second time is a bug to log, not to hide.
  retries: 0,
  timeout: 180_000,
  globalTimeout: 15 * 60_000,
  // The emulator and the server share one machine, and `next dev` builds each page on its first visit.
  expect: { timeout: 60_000 },
  // Kept in a file, for CI to upload when a step fails.
  webServer: { ...server, command: `${server.command} > "${path.join(DATA_DIR, "server.log")}" 2>&1` },
  projects: [
    { name: "setup", testMatch: "setup/*.setup.ts" },
    { name: "android", testMatch: "android/*.spec.ts", dependencies: ["setup"] },
  ],
});
