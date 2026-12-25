import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e/standalone",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    trace: "retain-on-failure",
    launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH },
  },
  projects: [
    {
      name: "standalone-mobile-shell",
      use: {
        ...devices["Pixel 5"],
        // #948: the shell writes dates and money as the phone's region does; en-AU is Hearth's default region.
        locale: "en-AU",
        // Upload and deletion days are the day on the phone's clock, so pin it.
        timezoneId: "UTC",
      },
    },
    // #951: the tests tagged @android again, with the shell running as on
    // Android (mobile-shell.spec.ts reads the project's name), where a hit
    // area is at least 48px.
    {
      name: "standalone-android",
      grep: /@android/,
      use: { ...devices["Pixel 5"], locale: "en-AU", timezoneId: "UTC" },
    },
  ],
});
