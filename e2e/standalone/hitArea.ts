import type { Page } from "@playwright/test";
import { tapAreaProblems } from "../tapAreas";

// #616: every interactive element in the phone shell has a hit area of at
// least 44x44px, and at least 48x48px when the shell runs as on Android
// (#951). Returns one line per visible element that falls short.
const INTERACTIVE = [
  "button",
  "summary",
  "select",
  "input:not([type=checkbox]):not([type=hidden])",
  ".checkbox-row",
  ".nav-item",
  ".chip",
  ".subtle-button",
  ".inline-copy",
  ".link-button",
].join(",");

export async function tooSmallHitAreas(page: Page): Promise<string[]> {
  const android = await page.evaluate(() => document.documentElement.dataset.platform === "android");
  return tapAreaProblems(page, INTERACTIVE, android ? 48 : 44);
}
