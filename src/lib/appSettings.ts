import { prisma } from "@/lib/prisma";
import { env, isEncryptionConfigured } from "@/lib/env";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import type { BackupDestinationChoice } from "@/lib/backupDestination";
import { isCurrencyCode } from "@/lib/currencyCodes";
import {
  calendarDayOf,
  householdDay,
  MAX_COST_REVIEW_MONTHS,
  resolveTimeZone,
  serverTimeZone,
  type CalendarDay,
  type DueContext,
} from "@/lib/duePolicy";
import { envSmtpFromFallback, resolveSmtpFrom } from "@/lib/smtpFrom";

// Keys whose values are encrypted at rest using ENCRYPTION_KEY.
const ENCRYPTED_KEYS = new Set([
  "smtp.password",
  "ntfy.token",
  "barcode.apiKey",
  "backup.s3.secretAccessKey",
  "backup.sftp.password",
  "backup.sftp.privateKey",
  "aviationstack.apiKey",
  "ai.apiKey",
  "chat.apiKey",
  "emailIngest.password",
  "push.vapidPrivateKey",
]);

async function readSetting(key: string): Promise<string | null> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key } });
    if (!row?.value) return null;
    if (row.encrypted) {
      try {
        return decryptSecret(row.value);
      } catch {
        return null;
      }
    }
    return row.value;
  } catch {
    return null;
  }
}

// Reads one setting: DB value takes priority, falls back to `fallback`.
export async function getAppSetting(key: string, fallback = ""): Promise<string> {
  const val = await readSetting(key);
  return val ?? fallback;
}

// Reads a setting's stored value without decrypting it — for callers that
// need to pass a still-encrypted secret through to a decrypt-on-demand
// consumer (e.g. BYOK AI provider keys, decrypted only at call time).
export async function getAppSettingRaw(key: string): Promise<string | null> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key } });
    return row?.value ?? null;
  } catch {
    return null;
  }
}

// Batch-reads multiple settings in a single query.
export async function getAppSettings(
  keys: string[],
  fallbacks: Record<string, string> = {},
): Promise<Record<string, string>> {
  let rows: { key: string; value: string | null; encrypted: boolean }[] = [];
  try {
    rows = await prisma.appSetting.findMany({ where: { key: { in: keys } } });
  } catch {
    // DB unavailable — fall back to env vars
  }
  const map: Record<string, string> = {};
  for (const row of rows) {
    if (!row.value) continue;
    if (row.encrypted) {
      try {
        map[row.key] = decryptSecret(row.value);
      } catch {
        // corrupt — skip
      }
    } else {
      map[row.key] = row.value;
    }
  }
  return Object.fromEntries(keys.map((k) => [k, map[k] ?? fallbacks[k] ?? ""]));
}

// When any setting whose key starts with `prefix` was last saved; null if
// none is stored. The scheduled-job ticker starts a job's schedule from here,
// so an edited schedule or a job switched back on doesn't run at once.
// `ignoreKeys` are rows under the prefix that jobs write themselves, which
// aren't a save (#736).
export async function settingsSavedAt(prefix: string, ignoreKeys: string[] = []): Promise<Date | null> {
  try {
    const row = await prisma.appSetting.findFirst({
      where: { key: { startsWith: prefix, notIn: ignoreKeys } },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    });
    return row?.updatedAt ?? null;
  } catch {
    return null;
  }
}

// Writes one setting. Empty string deletes the row (reverts to env-var fallback).
export async function setAppSetting(key: string, value: string): Promise<void> {
  if (!value) {
    await prisma.appSetting.deleteMany({ where: { key } });
    return;
  }
  const stored = encodeAppSetting(key, value);
  await prisma.appSetting.upsert({
    where: { key },
    create: { key, ...stored },
    update: stored,
  });
}

// A setting's value as it's stored: encrypted with ENCRYPTION_KEY when the key
// is a secret and encryption is configured. For callers that write the row
// themselves, e.g. create-only.
export function encodeAppSetting(key: string, value: string): { value: string; encrypted: boolean } {
  const encrypted = ENCRYPTED_KEYS.has(key) && isEncryptionConfigured();
  return { value: encrypted ? encryptSecret(value) : value, encrypted };
}

/**
 * Encrypts secret settings saved before ENCRYPTION_KEY was set (#710). They
 * otherwise stay in the clear until someone saves them again. Idempotent:
 * once done, nothing matches. Conditional on the row being unchanged, so a
 * save racing this keeps its own value. Returns how many rows it encrypted.
 */
export async function backfillAppSettingSecrets(): Promise<number> {
  if (!isEncryptionConfigured()) return 0;
  const plaintext = await prisma.appSetting.findMany({
    where: { encrypted: false, key: { in: [...ENCRYPTED_KEYS] } },
  });
  let done = 0;
  for (const row of plaintext) {
    if (!row.value) continue;
    const { count } = await prisma.appSetting.updateMany({
      where: { key: row.key, encrypted: false, value: row.value },
      // Keep updatedAt: settingsSavedAt() reads it as the schedule anchor for
      // backups and email ingestion, and encrypting isn't a save (#726 review).
      data: { value: encryptSecret(row.value), encrypted: true, updatedAt: row.updatedAt },
    });
    done += count;
  }
  return done;
}

// Returns whether a key currently has a value stored in the DB.
export async function isAppSettingSet(key: string): Promise<boolean> {
  const row = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } });
  return Boolean(row?.value);
}

// ─── Typed config getters ─────────────────────────────────────────────────────

export async function getSmtpConfig() {
  const s = await getAppSettings(
    ["smtp.host", "smtp.port", "smtp.secure", "smtp.user", "smtp.password", "smtp.from"],
    {
      "smtp.host": env.smtp.host,
      "smtp.port": String(env.smtp.port),
      "smtp.secure": String(env.smtp.secure),
      "smtp.user": env.smtp.user,
      "smtp.password": env.smtp.pass,
      "smtp.from": envSmtpFromFallback(env.smtp.from),
    },
  );
  return {
    host: s["smtp.host"],
    port: Number(s["smtp.port"]) || 587,
    secure: s["smtp.secure"] === "true",
    user: s["smtp.user"],
    pass: s["smtp.password"],
    // What an admin entered (shown in Settings) and what is actually sent.
    configuredFrom: s["smtp.from"],
    // Last resort: SMTP_FROM from .env even when unqualified (left out of the
    // form above), which a lenient relay may still accept. Sending with no
    // From at all never works.
    from: resolveSmtpFrom(s["smtp.from"], s["smtp.user"]) || env.smtp.from.trim(),
  };
}

export async function isSmtpConfigured(): Promise<boolean> {
  const cfg = await getSmtpConfig();
  return Boolean(cfg.host && cfg.user);
}

export async function getEmailIngestConfig() {
  const s = await getAppSettings(
    [
      "emailIngest.host",
      "emailIngest.port",
      "emailIngest.secure",
      "emailIngest.user",
      "emailIngest.password",
      "emailIngest.mailbox",
      "emailIngest.cron",
      "emailIngest.allowedSenders",
    ],
    {
      "emailIngest.host": env.emailIngest.host,
      "emailIngest.port": String(env.emailIngest.port),
      "emailIngest.secure": String(env.emailIngest.secure),
      "emailIngest.user": env.emailIngest.user,
      "emailIngest.password": env.emailIngest.pass,
      "emailIngest.mailbox": env.emailIngest.mailbox,
      "emailIngest.cron": env.emailIngest.cron,
      "emailIngest.allowedSenders": env.emailIngest.allowedSenders,
    },
  );
  return {
    host: s["emailIngest.host"],
    port: Number(s["emailIngest.port"]) || 993,
    secure: s["emailIngest.secure"] === "true",
    user: s["emailIngest.user"],
    pass: s["emailIngest.password"],
    mailbox: s["emailIngest.mailbox"] || "INBOX",
    cron: s["emailIngest.cron"] || "*/10 * * * *",
    allowedSenders: s["emailIngest.allowedSenders"],
  };
}

export async function isEmailIngestionConfigured(): Promise<boolean> {
  const cfg = await getEmailIngestConfig();
  return Boolean(cfg.host && cfg.user && cfg.pass);
}

export async function getNtfyConfig() {
  const s = await getAppSettings(
    ["ntfy.url", "ntfy.topic", "ntfy.token"],
    { "ntfy.url": env.ntfy.url, "ntfy.topic": env.ntfy.topic, "ntfy.token": env.ntfy.token },
  );
  return {
    url: s["ntfy.url"] || "https://ntfy.sh",
    topic: s["ntfy.topic"],
    token: s["ntfy.token"],
  };
}

export async function isNtfyConfigured(): Promise<boolean> {
  const cfg = await getNtfyConfig();
  return Boolean(cfg.url && cfg.topic);
}

export async function getOllamaConfig() {
  const s = await getAppSettings(
    ["ollama.baseUrl", "ollama.model"],
    { "ollama.baseUrl": env.ollama.baseUrl, "ollama.model": env.ollama.model },
  );
  return { baseUrl: s["ollama.baseUrl"], model: s["ollama.model"] };
}

export async function isOllamaConfigured(): Promise<boolean> {
  const cfg = await getOllamaConfig();
  return Boolean(cfg.baseUrl && cfg.model);
}

export async function getBarcodeConfig() {
  const s = await getAppSettings(
    ["barcode.enabled", "barcode.apiKey"],
    {
      "barcode.enabled": String(env.barcodeLookup.enabled),
      "barcode.apiKey": env.barcodeLookup.apiKey,
    },
  );
  return { enabled: s["barcode.enabled"] === "true", apiKey: s["barcode.apiKey"] };
}

export async function isBarcodeLookupConfigured(): Promise<boolean> {
  const cfg = await getBarcodeConfig();
  return cfg.enabled;
}

export async function getS3Config() {
  const s = await getAppSettings(
    [
      "backup.s3.endpoint",
      "backup.s3.region",
      "backup.s3.bucket",
      "backup.s3.accessKeyId",
      "backup.s3.secretAccessKey",
      "backup.s3.forcePathStyle",
    ],
    {
      "backup.s3.endpoint": env.backup.s3.endpoint,
      "backup.s3.region": env.backup.s3.region,
      "backup.s3.bucket": env.backup.s3.bucket,
      "backup.s3.accessKeyId": env.backup.s3.accessKeyId,
      "backup.s3.secretAccessKey": env.backup.s3.secretAccessKey,
      "backup.s3.forcePathStyle": String(env.backup.s3.forcePathStyle),
    },
  );
  return {
    endpoint: s["backup.s3.endpoint"],
    region: s["backup.s3.region"] || "auto",
    bucket: s["backup.s3.bucket"],
    accessKeyId: s["backup.s3.accessKeyId"],
    secretAccessKey: s["backup.s3.secretAccessKey"],
    forcePathStyle: s["backup.s3.forcePathStyle"] === "true",
  };
}

export async function isS3BackupConfigured(): Promise<boolean> {
  const cfg = await getS3Config();
  return Boolean(cfg.bucket && cfg.accessKeyId && cfg.secretAccessKey);
}

export async function getSftpConfig() {
  const s = await getAppSettings(
    [
      "backup.sftp.host",
      "backup.sftp.port",
      "backup.sftp.username",
      "backup.sftp.password",
      "backup.sftp.privateKey",
      "backup.sftp.remotePath",
      "backup.sftp.hostKeyFingerprint",
    ],
    {
      "backup.sftp.host": env.backup.sftp.host,
      "backup.sftp.port": String(env.backup.sftp.port),
      "backup.sftp.username": env.backup.sftp.username,
      "backup.sftp.password": env.backup.sftp.password,
      "backup.sftp.privateKey": env.backup.sftp.privateKey,
      "backup.sftp.remotePath": env.backup.sftp.remotePath,
      "backup.sftp.hostKeyFingerprint": env.backup.sftp.hostKeyFingerprint,
    },
  );
  return {
    host: s["backup.sftp.host"],
    port: Number(s["backup.sftp.port"]) || 22,
    username: s["backup.sftp.username"],
    password: s["backup.sftp.password"],
    privateKey: s["backup.sftp.privateKey"],
    remotePath: s["backup.sftp.remotePath"] || "/backups",
    hostKeyFingerprint: s["backup.sftp.hostKeyFingerprint"],
  };
}

export async function isSftpBackupConfigured(): Promise<boolean> {
  const cfg = await getSftpConfig();
  return Boolean(cfg.host && cfg.username && (cfg.password || cfg.privateKey));
}

export async function getLocalConfig() {
  const s = await getAppSettings(["backup.local.path"], { "backup.local.path": env.backup.local.path });
  return { path: s["backup.local.path"] };
}

export async function isLocalBackupConfigured(): Promise<boolean> {
  const { path } = await getLocalConfig();
  return Boolean(path);
}

export async function getBackupScheduleConfig() {
  const s = await getAppSettings(
    ["backup.cron", "backup.retentionCount"],
    {
      "backup.cron": env.backup.cron,
      "backup.retentionCount": String(env.backup.retentionCount),
    },
  );
  return {
    cron: s["backup.cron"] || "0 3 * * *",
    retentionCount: Number(s["backup.retentionCount"]) || 7,
  };
}

export async function getReminderConfig() {
  const s = await getAppSettings(
    ["reminder.cron", "reminder.defaultDays"],
    { "reminder.cron": env.reminderCron, "reminder.defaultDays": env.reminderDefaultDays },
  );
  return {
    cron: s["reminder.cron"] || "0 8 * * *",
    defaultDays: s["reminder.defaultDays"] || "30,14,7,1",
  };
}

// The household's timezone decides which calendar day "today" is for Due
// day counts (ADR 0002), so every member sees the same count. Per-user
// timezones are only for displaying times. Falls back to the server's TZ,
// then the zone Node is running in, then UTC.
export function getServerDefaultTimeZone(): string {
  return serverTimeZone(env.timeZone);
}

export async function getHouseholdTimeZone(): Promise<string> {
  return resolveTimeZone(await getAppSetting("household.timezone"), getServerDefaultTimeZone());
}

/**
 * The household currency (#453): what MCP's spend_summary converts to, and
 * a new member's starting preferred currency. Until an admin sets
 * `household.currency`, it's the first admin's preferred currency (the old
 * behaviour), then AUD.
 */
export async function getHouseholdCurrency(): Promise<string> {
  const saved = (await getAppSetting("household.currency")).toUpperCase();
  if (saved && isCurrencyCode(saved)) return saved;
  return getHouseholdCurrencyFallback();
}

/** The household currency when no admin has set one. */
export async function getHouseholdCurrencyFallback(): Promise<string> {
  try {
    const admin = await prisma.user.findFirst({
      where: { role: "ADMIN" },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { preferredCurrency: true },
    });
    return admin?.preferredCurrency || "AUD";
  } catch {
    return "AUD";
  }
}

export async function getHouseholdToday(now: Date = new Date()): Promise<CalendarDay> {
  return householdDay(now, await getHouseholdTimeZone());
}

/**
 * What every screen hands the Due policy (ADR 0002, #384): the household's
 * today, and its default Reminder thresholds, which set the due-soon window
 * of a record with none of its own.
 */
export async function getDueContext(now: Date = new Date()): Promise<DueContext> {
  const [timeZone, { defaultDays }, costReview] = await Promise.all([
    getHouseholdTimeZone(),
    getReminderConfig(),
    getCostReviewSetting(),
  ]);
  return {
    today: householdDay(now, timeZone),
    defaultReminderDays: defaultDays,
    // #243 — off, no Contract has a Cost review anywhere (ADR 0005).
    costReview: costReview.months == null ? null : { intervalMonths: costReview.months, since: costReview.since, timeZone },
  };
}

/** How often Cost reviews come round until an admin chooses: every six months. */
export const DEFAULT_COST_REVIEW_MONTHS = 6;

/**
 * The household's Cost review setting (#243, ADR 0005): how many months
 * apart (null when an admin has switched them off), and the day they were
 * last switched on, which a Contract never reviewed doesn't count from
 * before. A stored interval that isn't a whole number of months from 1 to
 * MAX_COST_REVIEW_MONTHS counts as the default.
 */
export async function getCostReviewSetting(): Promise<{ months: number | null; since: CalendarDay | null }> {
  const s = await getAppSettings(["costReview.months", "costReview.since"]);
  const since = calendarDayOf(s["costReview.since"]);
  if (s["costReview.months"] === "off") return { months: null, since };
  const months = Number(s["costReview.months"]);
  const usable = Number.isInteger(months) && months >= 1 && months <= MAX_COST_REVIEW_MONTHS;
  return { months: usable ? months : DEFAULT_COST_REVIEW_MONTHS, since };
}

export async function getAviationStackConfig() {
  const apiKey = await readSetting("aviationstack.apiKey") ?? "";
  return { apiKey };
}

export async function isAviationStackConfigured(): Promise<boolean> {
  const { apiKey } = await getAviationStackConfig();
  return Boolean(apiKey);
}

// The active backup destination is a single explicit choice, not "every
// destination with credentials saved" — an admin picks one from a dropdown.
// If no choice has ever been explicitly saved (e.g. upgrading from before
// this setting existed), fall back to whichever single destination already
// has valid credentials, so existing backups don't silently stop running.
export async function getBackupDestinationChoice(): Promise<BackupDestinationChoice> {
  const stored = await getAppSetting("backup.destination", "");
  if (stored === "LOCAL" || stored === "S3" || stored === "SFTP") return stored;

  if (await isS3BackupConfigured()) return "S3";
  if (await isSftpBackupConfigured()) return "SFTP";
  if (await isLocalBackupConfigured()) return "LOCAL";
  return "NONE";
}

export async function isBackupConfigured(): Promise<boolean> {
  if (!isEncryptionConfigured()) return false;
  const destination = await getBackupDestinationChoice();
  switch (destination) {
    case "S3":
      return isS3BackupConfigured();
    case "SFTP":
      return isSftpBackupConfigured();
    case "LOCAL":
      return isLocalBackupConfigured();
    default:
      return false;
  }
}
