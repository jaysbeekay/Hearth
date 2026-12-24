import { createClient, type Client } from "@libsql/client";
import { DATABASE_URL } from "./env";

/**
 * The test database, for specs that read or seed it directly. The app server
 * writes to the same file, so every query waits out its locks instead of
 * failing with SQLITE_BUSY. `timeout` covers every connection the client
 * opens; a `PRAGMA busy_timeout` would only reach the first.
 */
export function openTestDb(): Client {
  return createClient({ url: DATABASE_URL, timeout: 5000 });
}

/**
 * #939 — a member an admin adds with a password must choose their own at
 * first sign-in. Specs that add a member only as a fixture for something
 * else call this, so the member signs straight in; 18-auth-flows.spec.ts
 * covers the forced change itself.
 */
export async function skipForcedPasswordChange(email: string): Promise<void> {
  const db = openTestDb();
  try {
    await db.execute({ sql: "UPDATE users SET mustChangePassword = 0 WHERE email = ?", args: [email] });
  } finally {
    db.close();
  }
}
