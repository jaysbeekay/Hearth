import { defineConfig, devices } from "@playwright/test";
import {
  BASE_URL,
  PORT,
  DATABASE_URL,
  UPLOADS_DIR,
  AUTH_SECRET,
  ENCRYPTION_KEY,
} from "./e2e/env";

export default defineConfig({
  testDir: "./e2e",
  // The Capacitor shell specs have their own config and CI job
  // (playwright.standalone.config.ts). Without this they also ran here, so
  // every CI run executed them twice and doubled their chance to flake.
  // The Android app's (playwright.android.config.ts) need an emulator.
  testIgnore: ["standalone/**", "android/**"],
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // In CI the html report is what the failure-upload step in ci.yml picks up;
  // with "github" alone, playwright-report/ was never written.
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH },
  },
  webServer: {
    command: "npx next dev",
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 240_000,
    env: {
      DATABASE_URL,
      UPLOADS_DIR,
      AUTH_SECRET,
      ENCRYPTION_KEY,
      APP_URL: BASE_URL,
      CRON_SECRET: "e2e-cron-secret",
      MCP_TOKEN: "e2e-mcp-token",
      PORT: String(PORT),
      // Its disk writes stall requests for seconds on CI (#826).
      DISABLE_TURBOPACK_DEV_CACHE: "true",
    },
  },
  projects: [
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      dependencies: ["setup"],
    },
  ],
});
