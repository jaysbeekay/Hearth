import type { Page } from "@playwright/test";

/** Opens a Document row's ⋮ menu, which holds Share and Delete (#795). */
export async function openDocumentMenu(page: Page, filename: string) {
  await page.getByRole("button", { name: `More actions for ${filename}`, exact: true }).click();
  return page.getByRole("dialog", { name: `More actions for ${filename}`, exact: true });
}
