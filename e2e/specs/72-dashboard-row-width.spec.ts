import { test, expect } from "@playwright/test";
import type { InStatement } from "@libsql/client";
import { openTestDb } from "../db";
import { ADMIN_AUTH_FILE } from "../env";

test.use({ storageState: ADMIN_AUTH_FILE });

const PREFIX = "row-width-";
const LONG = "Comprehensive car insurance with roadside assistance";

function day(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().replace(/T.*/, "T00:00:00.000+00:00");
}

/** One record behind each kind of Needs attention row, so every badge and action is on the page. */
function records(userId: string): InStatement[] {
  const now = new Date().toISOString().replace("Z", "+00:00");
  const add = (table: string, id: string, values: Record<string, string | number>): InStatement => {
    const row = { id: PREFIX + id, updatedAt: now, ...values };
    const columns = Object.keys(row);
    return {
      sql: `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      args: Object.values(row),
    };
  };
  const contract = (id: string, values: Record<string, string | number>) =>
    add("contracts", id, { title: `${LONG} ${id}`, category: "OTHER", provider: LONG, createdById: userId, ...values });
  const failed = (ownerType: string, ownerId: string, field: string, dueDate: string): InStatement => ({
    sql: `INSERT INTO notification_logs (id, ownerType, ownerId, field, channel, thresholdDays, status, error, dueDate)
          VALUES (?, ?, ?, ?, 'EMAIL', 30, 'FAILED', 'The mail server refused the connection', ?)`,
    args: [`${PREFIX}log-${ownerId}`, ownerType, PREFIX + ownerId, field, dueDate],
  });
  return [
    contract("expired", { endDate: day(-40), renewalType: "MANUAL_RENEWAL" }), // Cancel, Snooze, Renew
    contract("notice", { endDate: day(40), renewalType: "AUTO_RENEW", noticePeriodDays: 30 }), // Snooze, Renew or cancel
    contract("fixed", { endDate: day(-40), renewalType: "FIXED_TERM" }),
    contract("renewed", { endDate: day(-40), renewalType: "AUTO_RENEW" }), // Set the new end date
    contract("review", { extractionPending: 1 }), // Confirm details, or Check them
    add("products", "warranty", { description: LONG, warrantyEndDate: day(10), createdById: userId }), // Snooze
    add("vehicles", "car", {
      label: LONG,
      createdById: userId,
      regoExpiry: day(-40), // Snooze, Update registration date
      insuranceExpiry: day(5), // Snooze, Update insurance date
      nextServiceDue: day(10), // Snooze, Update service date
    }),
    ...["ending", "ended"].flatMap((id) => [
      add("properties", id, { label: `${LONG} ${id}`, isRented: 1, createdById: userId }),
      add("rental_agreements", id, {
        propertyId: PREFIX + id,
        tenantName: LONG,
        weeklyRent: 500,
        leaseEnd: day(id === "ended" ? -10 : 10), // Update tenancy, Set the new lease end
      }),
    ]),
    failed("PRODUCT", "warranty", "warrantyEndDate", day(10)), // View
  ];
}

const TABLES = ["notification_logs", "rental_agreements", "properties", "vehicles", "products", "contracts"];

for (const width of [320, 390, 1280]) {
  test(`every Needs attention row keeps its buttons inside its card at ${width}px (#897)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const db = openTestDb();
    try {
      const { rows } = await db.execute("SELECT id FROM users LIMIT 1");
      await db.batch(records(String(rows[0].id)), "write");
      await page.goto("/dashboard");

      const cards = await page.locator("[data-focus-row]").evaluateAll((els) =>
        els.map((card) => {
          const { right } = card.getBoundingClientRect();
          return {
            name: card.querySelector("p")!.textContent!,
            // The card's 1px border and 16px padding.
            inner: right - 17,
            parts: [...card.querySelectorAll(":scope > a, :scope > span, :scope button, :scope div > a")].map((el) => {
              const box = el.getBoundingClientRect();
              return { text: el.textContent!.trim(), right: box.right, middle: Math.round((box.top + box.bottom) / 2), action: el.matches("button, div > a") };
            }),
          };
        }),
      );

      const actions = cards.flatMap((card) => card.parts.filter((part) => part.action).map((part) => part.text));
      for (const label of [
        "Cancel", "Snooze", "Renew", "Renew or cancel", "Set the new end date", "Update registration date",
        "Update insurance date", "Update service date", "Update tenancy", "Set the new lease end", "View",
      ]) {
        expect(actions).toContain(label);
      }
      for (const { name, inner, parts } of cards) {
        for (const { text, right } of parts) expect.soft(right, `${name}: ${text}`).toBeLessThanOrEqual(inner + 0.5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

      // With the room, an expired contract's three buttons stay on one line.
      const expired = cards.find(({ name }) => name === `${LONG} expired`)!;
      const lines = new Set(expired.parts.filter((part) => part.action).map((part) => part.middle));
      expect(lines.size).toBe(width === 320 ? 2 : 1);
    } finally {
      for (const table of TABLES) await db.execute(`DELETE FROM ${table} WHERE id LIKE '${PREFIX}%'`);
      db.close();
    }
  });
}
