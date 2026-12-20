import { logSecurityEvent } from "@/lib/securityEventLog";

// Startup encryption of secrets saved before ENCRYPTION_KEY was set (#710).
// Kept out of instrumentation.ts so its failure path can be tested (#740).

const STILL_PLAIN = "couldn't be encrypted at startup and stay unencrypted. Restart Hearth to try again, or save them again.";

/**
 * Runs both backfills. A failure doesn't stop the server or the other
 * backfill, but it is recorded in Settings > Security so an admin sees the
 * secrets are still in the clear. The error itself only goes to the console:
 * its text can carry stored values.
 */
export async function backfillStoredSecrets(): Promise<void> {
  try {
    const { backfillWebhookSecrets } = await import("@/lib/webhookSecret");
    await backfillWebhookSecrets();
  } catch (error) {
    console.error("[security] webhook secret backfill failed:", error);
    await logSecurityEvent({ type: "SECRETS_ENCRYPTION_FAILED", detail: `Webhook signing secrets ${STILL_PLAIN}` });
  }

  try {
    const { backfillAppSettingSecrets } = await import("@/lib/appSettings");
    const count = await backfillAppSettingSecrets();
    if (count > 0) console.log(`[security] encrypted ${count} setting(s) at rest`);
  } catch (error) {
    console.error("[security] settings backfill failed:", error);
    await logSecurityEvent({ type: "SECRETS_ENCRYPTION_FAILED", detail: `Settings secrets ${STILL_PLAIN}` });
  }
}
