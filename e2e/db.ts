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
