// Emergency account recovery (#810): prints a single-use link that sets a new
// password, for a household with nobody left who can sign in and no email set
// up. README: "Locked out of your own Hearth?".
//
//   node scripts/reset-password.mjs                       lists the admins
//   node scripts/reset-password.mjs <email>               prints a reset link
//   node scripts/reset-password.mjs <email> --disable-2fa also turns off two-factor
//
// Running it needs access to the server's files, which already means full
// control of the database, so it opens nothing new.
//
// Uses only Node built-ins: the Docker image has no TypeScript runner and only
// the traced subset of node_modules. The token has the format src/lib/crypto.ts
// makes and checks; tests/unit/reset-password-script.test.ts holds the two
// together by resetting a password through the app with a link printed here.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const LINK_MINUTES = 30;
const USAGE = "Usage: node scripts/reset-password.mjs you@example.com [--disable-2fa]";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readArgs() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { "disable-2fa": { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false } },
    });
    if (positionals.length > 1) fail(USAGE);
    return { email: positionals[0]?.trim().toLowerCase(), disable2fa: values["disable-2fa"], help: values.help };
  } catch (error) {
    return fail(`${error.message}\n${USAGE}`);
  }
}

/** The app's own database, with the same default as docker-entrypoint.sh. */
function databaseFile() {
  const url = process.env.DATABASE_URL || "file:./data/app.db";
  if (!url.startsWith("file:")) fail("DATABASE_URL must be a file: path.");
  const file = path.resolve(root, url.slice("file:".length).split("?")[0]);
  // Opening a missing file would create an empty database there.
  // The path is the operator's own DATABASE_URL, never a request's.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  if (!existsSync(file)) fail(`No Hearth database at ${file}. Run this where Hearth runs, with the same DATABASE_URL.`);
  return file;
}

/**
 * `docker exec` runs as root, but the server doesn't: any journal file root
 * leaves behind would be one the server can't open. Become the file's owner.
 */
function runAsOwnerOf(file) {
  if (process.getuid?.() !== 0) return;
  // The path is the operator's own DATABASE_URL, never a request's.
  // eslint-disable-next-line security/detect-non-literal-fs-filename
  const { uid, gid } = statSync(file);
  if (uid === 0) return;
  process.setgroups([gid]);
  process.setgid(gid);
  process.setuid(uid);
}

/** APP_URL as src/lib/env.ts reads it, or "" when it's unset or only reaches this machine. */
function publicAppUrl() {
  const value = process.env.APP_URL?.trim() || process.env.RENDER_EXTERNAL_URL?.trim() || "";
  try {
    const { protocol, hostname } = new URL(value);
    const local = hostname === "localhost" || hostname === "0.0.0.0" || hostname === "[::1]" || hostname.startsWith("127.");
    return /^https?:$/.test(protocol) && !local ? value.replace(/\/+$/, "") : "";
  } catch {
    return "";
  }
}

// Prisma's libsql adapter writes dates in this form, and SQLite compares them as text.
const timestamp = (date) => date.toISOString().replace("Z", "+00:00");

function listAdmins(db) {
  const admins = db.prepare("SELECT email FROM users WHERE role = 'ADMIN' ORDER BY createdAt").all();
  if (admins.length === 0) {
    console.log("No accounts yet. Open Hearth in a browser to set it up.");
    return;
  }
  console.log("Admin accounts:");
  for (const { email } of admins) console.log(`  ${email}`);
  console.log(`\n${USAGE}`);
}

function createLink(db, user, disable2fa) {
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  const logEvent = db.prepare(
    "INSERT INTO security_event_logs (id, type, userId, email, detail, createdAt) VALUES (?, ?, ?, ?, ?, ?)",
  );
  const detail = "with the server's reset-password command";

  // IMMEDIATE takes the write lock up front, so busy_timeout covers the wait.
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "UPDATE password_reset_tokens SET usedAt = ? WHERE userId = ? AND purpose = 'RESET' AND usedAt IS NULL",
    ).run(timestamp(now), user.id);
    db.prepare(
      "INSERT INTO password_reset_tokens (id, token, userId, purpose, expiresAt, createdAt) VALUES (?, ?, ?, 'RESET', ?, ?)",
    ).run(
      randomUUID(),
      createHash("sha256").update(token).digest("hex"),
      user.id,
      timestamp(new Date(now.getTime() + LINK_MINUTES * 60_000)),
      timestamp(now),
    );
    logEvent.run(randomUUID(), "PASSWORD_RESET_LINK_CREATED", user.id, user.email, detail, timestamp(now));
    if (disable2fa && user.totpEnabled) {
      db.prepare(
        "UPDATE users SET totpEnabled = 0, totpSecret = NULL, totpRecoveryCodes = NULL, totpLastUsedStep = NULL WHERE id = ?",
      ).run(user.id);
      logEvent.run(randomUUID(), "TOTP_DISABLED", user.id, user.email, detail, timestamp(now));
    }
    db.exec("COMMIT");
  } catch (error) {
    // SQLite may have rolled back already (a full disk); keep the real error.
    try {
      db.exec("ROLLBACK");
    } catch {}
    throw error;
  }
  return `/reset-password/${token}`;
}

function twoFactorNote(user, disable2fa) {
  if (!user.totpEnabled) return "Two-factor authentication is off for this account.";
  if (disable2fa) return "Two-factor authentication was on and is now off. Turn it on again in My account.";
  return "Two-factor authentication is on, so signing in still needs a code. If you've lost those too, run this again with --disable-2fa.";
}

const { email, disable2fa, help } = readArgs();
if (help) {
  console.log(USAGE);
  process.exit(0);
}
if (disable2fa && !email) fail(USAGE);

// Outside Docker the settings live in .env; variables already set win.
const envFile = path.join(root, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const file = databaseFile();
runAsOwnerOf(file);

// Loaded here so Node 22's "SQLite is experimental" warning can be left out.
process.removeAllListeners("warning");
const { DatabaseSync } = await import("node:sqlite");
let db;
try {
  db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 10000");
  if (!email) {
    listAdmins(db);
  } else {
    const user = db.prepare("SELECT id, email, totpEnabled FROM users WHERE lower(email) = ?").get(email);
    if (!user) {
      console.error(`No account uses ${email}.\n`);
      listAdmins(db);
      process.exitCode = 1;
    } else {
      const link = createLink(db, user, disable2fa);
      const appUrl = publicAppUrl();
      console.log(
        appUrl
          ? `Open this link to choose a new password for ${user.email}:\n\n  ${appUrl}${link}\n`
          : `Open this on your Hearth address (for example http://192.168.1.10:3000) to choose a new password for ${user.email}:\n\n  ${link}\n`,
      );
      console.log(`It works once, for ${LINK_MINUTES} minutes. Earlier reset links for this account no longer work.`);
      console.log("Using it signs out every device and removes the account's passkeys.");
      console.log(twoFactorNote(user, disable2fa));
    }
  }
} catch (error) {
  console.error(`Couldn't finish: ${error.message}`);
  if (!db) console.error(`Run this as the user Hearth runs as, so it can open ${file}.`);
  process.exitCode = 1;
} finally {
  db?.close();
}
