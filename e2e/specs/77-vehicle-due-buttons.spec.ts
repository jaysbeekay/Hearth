import { test, expect } from "@playwright/test";
import { openTestDb } from "../db";
import { ADMIN_AUTH_FILE } from "../env";

test.use({ storageState: ADMIN_AUTH_FILE });

const ID = "due-buttons-car";
const LABEL = "Due buttons hatch";

function day(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().replace(/T.*/, "T00:00:00.000+00:00");
}

test.beforeAll(async () => {
  const db = openTestDb();
  const user = await db.execute("SELECT id FROM users ORDER BY createdAt LIMIT 1");
  await db.execute({ sql: "DELETE FROM vehicles WHERE id = ?", args: [ID] });
  await db.execute({
    sql: `INSERT INTO vehicles (id, label, createdById, updatedAt, regoExpiry, insuranceExpiry, nextServiceDue)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
    args: [ID, LABEL, String(user.rows[0].id), day(0), day(-3), day(4), day(6)],
  });
  db.close();
});

test.afterAll(async () => {
  const db = openTestDb();
  await db.execute({ sql: "DELETE FROM vehicles WHERE id = ?", args: [ID] });
  db.close();
});

// #936: the buttons said "Book service" and "Renew …" but opened the whole Edit vehicle form with nothing focused.
for (const [button, field, note] of [
  ["Update registration", "regoExpiry", "Renewed the registration? Set the new expiry date."],
  ["Update insurance", "insuranceExpiry", "Renewed the insurance? Set the new expiry date."],
  ["Update service date", "nextServiceDue", "Service done? Set the next service date."],
] as const) {
  test(`"${button}" opens Edit vehicle at that date, with a note (#936)`, async ({ page }) => {
    await page.goto("/dashboard");
    const row = page.locator("li", { hasText: LABEL }).filter({ has: page.getByRole("link", { name: button }) });
    await row.getByRole("link", { name: button }).click();
    await expect(page).toHaveURL(new RegExp(`/vehicles/${ID}/edit\\?update=${field}$`));
    await expect(page.locator(`#${field}`)).toBeFocused();
    await expect(page.getByText(note)).toBeVisible();
    for (const other of ["regoExpiry", "insuranceExpiry", "nextServiceDue"].filter((f) => f !== field)) {
      await expect(page.locator(`#${other}`)).not.toBeFocused();
    }
  });
}

test("Edit vehicle opened from its own page focuses no date and shows no note (#936)", async ({ page }) => {
  await page.goto(`/vehicles/${ID}/edit`);
  await expect(page.locator("#nextServiceDue")).toBeVisible();
  await expect(page.getByText("Set the next service date")).toHaveCount(0);
  await expect(page.getByText("Set the new expiry date")).toHaveCount(0);
});
