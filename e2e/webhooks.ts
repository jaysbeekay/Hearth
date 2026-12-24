import type { Client } from "@libsql/client";

/**
 * Turns every webhook off and returns the way to turn them back on. Earlier
 * specs leave some behind, and one counts as a Reminder channel for everyone.
 */
export async function turnWebhooksOff(db: Client): Promise<() => Promise<void>> {
  const { rows } = await db.execute("SELECT id FROM webhook_endpoints WHERE enabled = 1");
  await db.execute("UPDATE webhook_endpoints SET enabled = 0");
  return async () => {
    for (const { id } of rows) await db.execute({ sql: "UPDATE webhook_endpoints SET enabled = 1 WHERE id = ?", args: [id] });
  };
}
