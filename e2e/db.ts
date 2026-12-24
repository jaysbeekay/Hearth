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
 * #939 — a member added with a temporary password must choose their own at
 * first sign-in. Specs about something else mark that step as done for the
 * members they add; 75-temporary-password.spec.ts goes through it.
 */
export async function passwordAlreadyChosen(...emails: string[]) {
  const db = openTestDb();
  try {
    for (const email of emails) {
      await db.execute({ sql: "UPDATE users SET mustChangePassword = 0 WHERE email = ?", args: [email] });
    }
  } finally {
    db.close();
  }
}
