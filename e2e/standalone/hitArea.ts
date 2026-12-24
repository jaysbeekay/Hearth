import type { Page } from "@playwright/test";
import { tapAreaProblems } from "../tapAreas";

// #616: every interactive element in the phone shell has a hit area of at
// least 44x44px. Returns one line per visible element that falls short.
const INTERACTIVE = [
  "button",
  "summary",
  "select",
  "input:not([type=checkbox]):not([type=hidden])",
  ".checkbox-row",
  ".nav-item",
  ".tab",
  ".chip",
  ".subtle-button",
  ".inline-copy",
  ".link-button",
].join(",");

export async function tooSmallHitAreas(page: Page): Promise<string[]> {
  return tapAreaProblems(page, INTERACTIVE);
}
