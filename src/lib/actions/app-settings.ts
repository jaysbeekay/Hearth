"use server";

import { revalidatePath } from "next/cache";
import cron from "node-cron";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import {
  setAppSetting,
  getCostReviewSetting,
  getHouseholdToday,
  getOllamaConfig,
  isSmtpConfigured,
  getSmtpConfig,
  isNtfyConfigured,
  getEmailIngestConfig,
  isEmailIngestionConfigured,
} from "@/lib/appSettings";
import { sendTestEmail } from "@/lib/notifications/email";
import { sendTestNtfy } from "@/lib/notifications/ntfy";
import type { ActionState } from "@/lib/actions/auth";
import { isValidTimeZone, MAX_COST_REVIEW_MONTHS } from "@/lib/duePolicy";
import { isOfferedCurrency } from "@/lib/currencies";
import { isCurrencyCode } from "@/lib/currencyCodes";
import { aiProviderFetch, isEgressProxyRefusal } from "@/lib/ai/egressProxy";
import { failureMessage } from "@/lib/net/outbound";
import { isAiEgressProxyConfigured } from "@/lib/env";
import { isQualifiedSmtpFrom } from "@/lib/smtpFrom";
import { invalidSenderEntries, parseAllowedSenders } from "@/lib/emailIngestion/parser";
import { parseFingerprints } from "@/lib/backup/hostKey";

export async function requireAdmin() {
  const session = await auth();
  if (session?.user.role !== "ADMIN") redirect("/settings");
  return session;
}

export async function saveSmtpSettings(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const from = ((formData.get("smtpFrom") as string) || "").trim();
  // Only a From the admin changed is checked: one saved before this check
  // existed comes back in the form unchanged, and refusing it would block
  // saving a new password or host until the From was fixed too.
  if (from && !isQualifiedSmtpFrom(from) && from !== (await getSmtpConfig()).configuredFrom.trim()) {
    return {
      error:
        "Use a From address on a real domain, like Hearth <hearth@example.com>, or leave it blank to send as the username. Mail servers reject addresses like no-reply@localhost.",
      field: "smtpFrom",
    };
  }

  try {
    await setAppSetting("smtp.host", formData.get("smtpHost") as string);
    await setAppSetting("smtp.port", formData.get("smtpPort") as string);
    await setAppSetting("smtp.secure", formData.get("smtpSecure") === "on" ? "true" : "false");
    await setAppSetting("smtp.user", formData.get("smtpUser") as string);
    await setAppSetting("smtp.from", from);

    // Sensitive: only overwrite if a new value was submitted
    const newPass = (formData.get("smtpPassword") as string) || "";
    if (newPass) await setAppSetting("smtp.password", newPass);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save email settings." };
  }

  // #363 — these settings show on more than one Settings page (the
  // Household tab summarises them), so refresh the whole section.
  revalidatePath("/settings", "layout");
  return { success: "Email settings saved." };
}

export async function saveNtfySettings(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  try {
    await setAppSetting("ntfy.url", formData.get("ntfyUrl") as string);
    await setAppSetting("ntfy.topic", formData.get("ntfyTopic") as string);

    const newToken = (formData.get("ntfyToken") as string) || "";
    if (newToken) await setAppSetting("ntfy.token", newToken);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save push notification settings." };
  }

  // #363 — these settings show on more than one Settings page (the
  // Household tab summarises them), so refresh the whole section.
  revalidatePath("/settings", "layout");
  return { success: "Push notification settings saved." };
}

export async function saveEmailIngestSettings(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const allowedSenders = parseAllowedSenders(String(formData.get("emailIngestAllowedSenders") ?? ""));
  const invalid = invalidSenderEntries(allowedSenders);
  if (invalid.length > 0) {
    return {
      error: `${invalid.map((entry) => `"${entry}"`).join(", ")} ${invalid.length === 1 ? "isn't an email address or @domain" : "aren't email addresses or @domains"}.`,
      field: "emailIngestAllowedSenders",
    };
  }

  try {
    await setAppSetting("emailIngest.allowedSenders", allowedSenders.join(", "));
    await setAppSetting("emailIngest.host", formData.get("emailIngestHost") as string);
    await setAppSetting("emailIngest.port", formData.get("emailIngestPort") as string);
    await setAppSetting(
      "emailIngest.secure",
      formData.get("emailIngestSecure") === "on" ? "true" : "false",
    );
    await setAppSetting("emailIngest.user", formData.get("emailIngestUser") as string);
    await setAppSetting("emailIngest.mailbox", formData.get("emailIngestMailbox") as string);

    // Sensitive: only overwrite if a new value was submitted
    const newPass = (formData.get("emailIngestPassword") as string) || "";
    if (newPass) await setAppSetting("emailIngest.password", newPass);
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "Failed to save email ingestion settings.",
    };
  }

  // #363 — these settings show on more than one Settings page (the
  // Household tab summarises them), so refresh the whole section.
  revalidatePath("/settings", "layout");
  return { success: "Email ingestion settings saved." };
}

export async function saveOllamaSettings(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  try {
    await setAppSetting("ollama.baseUrl", formData.get("ollamaBaseUrl") as string);
    await setAppSetting("ollama.model", formData.get("ollamaModel") as string);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save Ollama settings." };
  }

  // #363 — these settings show on more than one Settings page (the
  // Household tab summarises them), so refresh the whole section.
  revalidatePath("/settings", "layout");
  return { success: "Ollama settings saved." };
}

export async function saveBarcodeSettings(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  try {
    await setAppSetting(
      "barcode.enabled",
      formData.get("barcodeEnabled") === "on" ? "true" : "false",
    );

    const newKey = (formData.get("barcodeApiKey") as string) || "";
    if (newKey) await setAppSetting("barcode.apiKey", newKey);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save barcode lookup settings." };
  }

  // #363 — these settings show on more than one Settings page (the
  // Household tab summarises them), so refresh the whole section.
  revalidatePath("/settings", "layout");
  return { success: "Barcode lookup settings saved." };
}

// A single explicit destination choice — an admin picks one from a dropdown,
// and only that destination's fields are persisted.
export async function saveBackupDestination(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();
  const destination = (formData.get("destination") as string) || "NONE";
  // #710 — checked before anything is saved, so a typo doesn't half-save.
  const fingerprints = parseFingerprints((formData.get("sftpHostKeyFingerprint") as string) || "");
  if (destination === "SFTP" && fingerprints.invalid.length > 0) {
    return {
      error: `"${fingerprints.invalid[0]}" isn't a host key fingerprint. Enter each one as ssh-keygen prints it: SHA256: and 43 characters.`,
      field: "sftpHostKeyFingerprint",
    };
  }
  const fingerprint = fingerprints.fingerprints.join(", ");

  try {
    await setAppSetting("backup.destination", destination === "NONE" ? "" : destination);

    if (destination === "LOCAL") {
      await setAppSetting("backup.local.path", formData.get("localPath") as string);
    } else if (destination === "S3") {
      await setAppSetting("backup.s3.endpoint", formData.get("s3Endpoint") as string);
      await setAppSetting("backup.s3.region", formData.get("s3Region") as string);
      await setAppSetting("backup.s3.bucket", formData.get("s3Bucket") as string);
      await setAppSetting("backup.s3.accessKeyId", formData.get("s3AccessKeyId") as string);
      await setAppSetting(
        "backup.s3.forcePathStyle",
        formData.get("s3ForcePathStyle") === "on" ? "true" : "false",
      );

      const newSecret = (formData.get("s3SecretAccessKey") as string) || "";
      if (newSecret) await setAppSetting("backup.s3.secretAccessKey", newSecret);
    } else if (destination === "SFTP") {
      await setAppSetting("backup.sftp.host", formData.get("sftpHost") as string);
      await setAppSetting("backup.sftp.port", formData.get("sftpPort") as string);
      await setAppSetting("backup.sftp.username", formData.get("sftpUsername") as string);
      await setAppSetting("backup.sftp.remotePath", formData.get("sftpRemotePath") as string);
      await setAppSetting("backup.sftp.hostKeyFingerprint", fingerprint);

      const newPassword = (formData.get("sftpPassword") as string) || "";
      if (newPassword) await setAppSetting("backup.sftp.password", newPassword);

      const newKey = (formData.get("sftpPrivateKey") as string) || "";
      if (newKey) await setAppSetting("backup.sftp.privateKey", newKey);
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save backup settings." };
  }

  // #363 — these settings show on more than one Settings page (the
  // Household tab summarises them), so refresh the whole section.
  revalidatePath("/settings", "layout");
  revalidatePath("/settings/backups");
  return { success: "Backup destination saved." };
}

// #363 — the Settings pickers write these cron strings; Advanced lets an
// admin type one, so check it before storing. The scheduler re-reads them
// every minute, so a change applies without a restart.
function invalidCron(value: FormDataEntryValue | null): string | null {
  if (typeof value !== "string" || value.trim() === "") return "Choose a schedule.";
  const expr = value.trim();
  // Five fields only: the scheduler checks once a minute, so a seconds field
  // (which node-cron would accept) could make the job never run.
  if (expr.split(/\s+/).length !== 5) return `"${expr}" isn't a valid cron expression. Use five fields: minute hour day month weekday.`;
  return cron.validate(expr) ? null : `"${expr}" isn't a valid cron expression.`;
}

export async function saveReminderSchedule(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const reminderCron = formData.get("reminderCron");
  const cronError = invalidCron(reminderCron);
  if (cronError) return { error: cronError };
  const defaultDays = String(formData.get("reminderDefaultDays") ?? "").trim();
  if (defaultDays !== "" && !/^\d+(\s*,\s*\d+)*$/.test(defaultDays)) {
    return { error: "Default reminder thresholds must be whole numbers of days, comma-separated." };
  }

  try {
    await setAppSetting("reminder.cron", String(reminderCron).trim());
    await setAppSetting("reminder.defaultDays", defaultDays);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save the reminder schedule." };
  }

  revalidatePath("/settings/reminders");
  revalidatePath("/settings/household");
  return { success: "Reminder schedule saved." };
}

// #243 — how often Cost reviews come round, or Off (ADR 0005). Switching
// them on, or choosing a shorter interval, stores the household's day, so
// Contracts that have never been reviewed count from then and aren't Overdue
// at once.
export async function saveCostReviewSetting(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const raw = formData.get("costReviewMonths");
  const months = typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : null;
  const off = raw === "off";
  if (!off && (months == null || months < 1 || months > MAX_COST_REVIEW_MONTHS)) {
    return { error: `Choose Off, or a whole number of months from 1 to ${MAX_COST_REVIEW_MONTHS}.` };
  }

  try {
    const before = await getCostReviewSetting();
    // A shorter interval counts from today too, or every Contract not yet
    // reviewed could be Overdue the moment it's saved.
    const shorter = months != null && before.months != null && months < before.months;
    if (!off && (before.months == null || before.since == null || shorter)) {
      await setAppSetting("costReview.since", await getHouseholdToday());
    }
    await setAppSetting("costReview.months", off ? "off" : String(months));
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save the cost review setting." };
  }

  revalidatePath("/", "layout");
  return { success: off ? "Cost reviews switched off." : "Cost reviews saved." };
}

export async function saveBackupSchedule(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const backupCron = formData.get("backupCron");
  const cronError = invalidCron(backupCron);
  if (cronError) return { error: cronError };
  const retention = Number(formData.get("retentionCount"));
  if (!Number.isInteger(retention) || retention < 1) {
    return { error: "Backup retention must be a whole number of at least 1." };
  }

  try {
    await setAppSetting("backup.cron", String(backupCron).trim());
    await setAppSetting("backup.retentionCount", String(retention));
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save the backup schedule." };
  }

  revalidatePath("/settings/backups");
  revalidatePath("/settings/household");
  return { success: "Backup schedule saved." };
}

// An empty value clears the setting, so the server's TZ applies again.
export async function saveHouseholdTimeZone(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const timeZone = formData.get("householdTimeZone");
  // Any IANA zone name the runtime knows; offsets like "+05:00" aren't names.
  if (typeof timeZone !== "string" || (timeZone !== "" && !(/^[A-Za-z]/.test(timeZone) && isValidTimeZone(timeZone)))) {
    return { error: "Invalid timezone." };
  }

  try {
    await setAppSetting("household.timezone", timeZone);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save the household timezone." };
  }

  revalidatePath("/settings/household");
  revalidatePath("/settings");
  return { success: "Household timezone saved." };
}

// #453 — an empty value clears the setting, so the first admin's preferred
// currency applies again.
export async function saveHouseholdCurrency(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  const raw = formData.get("householdCurrency");
  const currency = typeof raw === "string" ? raw.trim().toUpperCase() : null;
  if (currency === null || (currency !== "" && !isCurrencyCode(currency))) {
    return { error: "Must be an ISO 4217 currency code, such as AUD or USD." };
  }
  // New members start with this as their preferred currency, so it must be
  // one the preference and record currency selects offer.
  if (currency !== "" && !isOfferedCurrency(currency)) {
    return { error: "Pick one of the listed currencies." };
  }

  try {
    await setAppSetting("household.currency", currency);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save the household currency." };
  }

  revalidatePath("/settings/household");
  return { success: "Household currency saved." };
}

// Clears a single sensitive setting (e.g. remove a password / token entirely)
export async function clearAppSetting(key: string): Promise<ActionState> {
  await requireAdmin();

  const CLEARABLE = new Set([
    "smtp.password",
    "ntfy.token",
    "barcode.apiKey",
    "backup.s3.secretAccessKey",
    "backup.sftp.password",
    "backup.sftp.privateKey",
    "aviationstack.apiKey",
  ]);
  if (!CLEARABLE.has(key)) return { error: "Cannot clear that setting." };

  try {
    await setAppSetting(key, ""); // empty string → deletes the row
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to clear setting." };
  }

  // #363 — these settings show on more than one Settings page (the
  // Household tab summarises them), so refresh the whole section.
  revalidatePath("/settings", "layout");
  return { success: "Setting cleared." };
}

export async function saveAviationStackSettings(
  _prevState: ActionState,
  formData: FormData,
): Promise<ActionState> {
  await requireAdmin();

  try {
    const newKey = (formData.get("aviationstackApiKey") as string) || "";
    if (newKey) await setAppSetting("aviationstack.apiKey", newKey);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to save flight status settings." };
  }

  // #363 — these settings show on more than one Settings page (the
  // Household tab summarises them), so refresh the whole section.
  revalidatePath("/settings", "layout");
  return { success: "Flight status settings saved." };
}

export async function testSmtpSettings(): Promise<ActionState> {
  const session = await requireAdmin();
  if (!session?.user.email) {
    return { error: "Your account has no email address to send a test to." };
  }
  if (!(await isSmtpConfigured())) {
    return { error: "SMTP isn't configured yet. Save the settings first." };
  }

  try {
    await sendTestEmail(session.user.email);
    return { success: `Test email sent to ${session.user.email}.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to send test email." };
  }
}

export async function testNtfySettings(): Promise<ActionState> {
  await requireAdmin();
  if (!(await isNtfyConfigured())) {
    return { error: "ntfy isn't configured yet. Save the settings first." };
  }

  try {
    await sendTestNtfy();
    return { success: "Test notification sent." };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to send test notification." };
  }
}

export async function testEmailIngestConnection(): Promise<ActionState> {
  await requireAdmin();
  if (!(await isEmailIngestionConfigured())) {
    return { error: "Email ingestion isn't configured yet. Save the settings first." };
  }

  const config = await getEmailIngestConfig();
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.pass },
    logger: false,
  });

  try {
    await client.connect();
    await client.getMailboxLock(config.mailbox).then((lock) => lock.release());
    return { success: `Connected to ${config.host} and opened "${config.mailbox}".` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Failed to connect." };
  } finally {
    await client.logout().catch(() => client.close());
  }
}

export async function testOllamaConnection(): Promise<ActionState> {
  await requireAdmin();

  const ollama = await getOllamaConfig();
  if (!ollama.baseUrl) return { error: "No Ollama base URL configured." };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await aiProviderFetch(`${ollama.baseUrl.replace(/\/$/, "")}/api/tags`, {
      signal: controller.signal,
    });
    if (!res.ok) {
      if (isAiEgressProxyConfigured() && isEgressProxyRefusal(res.status)) {
        return {
          error: `The AI egress proxy refused or failed the request (HTTP ${res.status}). Check its logs (docker compose logs pipelock); a LAN Ollama needs its address in Pipelock's ssrf.ip_allowlist.`,
        };
      }
      return { error: `Ollama responded with ${failureMessage(res.status)}.` };
    }

    const data = (await res.json()) as { models?: { name: string }[] };
    const names = data.models?.map((m) => m.name) ?? [];
    if (ollama.model && names.length > 0 && !names.some((n) => n === ollama.model || n.startsWith(`${ollama.model}:`))) {
      return {
        success: `Connected, but model "${ollama.model}" wasn't found. Available: ${
          names.slice(0, 5).join(", ") || "none"
        }.`,
      };
    }
    return { success: `Connected. ${names.length} model${names.length === 1 ? "" : "s"} available.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Connection failed." };
  } finally {
    clearTimeout(timeout);
  }
}
