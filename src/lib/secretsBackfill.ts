import { prisma } from "@/lib/prisma";
import { logSecurityEvent } from "@/lib/securityEventLog";

// Startup encryption of secrets saved before ENCRYPTION_KEY was set (#710).
// Kept out of instrumentation.ts so its failure path can be tested (#740).

const STILL_PLAIN = "couldn't be encrypted at startup and stay unencrypted. Restart Hearth to try again, or save them again.";

/** A repeat of the same failure within this window isn't logged again. */
const REPEAT_WINDOW_MS = 24 * 60 * 60_000;

type SecretSet = "Webhook signing secrets" | "Settings secrets";
const SETS: SecretSet[] = ["Webhook signing secrets", "Settings secrets"];

// The failures from the latest run, in memory as well as in the Security log:
// a locked or read-only database that stops the backfill can stop the log
// write too (#753 review). On globalThis because instrumentation.ts and the
// pages are bundled separately and would otherwise each get their own copy.
const state = globalThis as typeof globalThis & { __hearthSecretsBackfillFailed?: Set<SecretSet> };

/** The secret sets the latest startup couldn't encrypt, for the Security page. */
export function secretsBackfillFailures(): SecretSet[] {
  const failed = state.__hearthSecretsBackfillFailed;
  return failed ? SETS.filter((set) => failed.has(set)) : [];
}

async function recordFailure(set: SecretSet, error: unknown): Promise<void> {
  console.error(`[security] ${set.toLowerCase()} backfill failed:`, error);
  (state.__hearthSecretsBackfillFailed ??= new Set()).add(set);
  const detail = `${set} ${STILL_PLAIN}`;
  try {
    const recent = await prisma.securityEventLog.findFirst({
      where: { type: "SECRETS_ENCRYPTION_FAILED", detail, createdAt: { gte: new Date(Date.now() - REPEAT_WINDOW_MS) } },
      select: { id: true },
    });
    if (recent) return;
  } catch {
    // The same database fault; still try to log it below.
  }
  // The error itself only goes to the console: its text can carry stored values.
  await logSecurityEvent({ type: "SECRETS_ENCRYPTION_FAILED", detail });
}

/**
 * Runs both backfills. A failure doesn't stop the server or the other
 * backfill. It is shown on Settings > Security while it's current, and
 * logged there once a day while it keeps happening.
 */
export async function backfillStoredSecrets(): Promise<void> {
  try {
    const { backfillWebhookSecrets } = await import("@/lib/webhookSecret");
    await backfillWebhookSecrets();
    state.__hearthSecretsBackfillFailed?.delete("Webhook signing secrets");
  } catch (error) {
    await recordFailure("Webhook signing secrets", error);
  }

  try {
    const { backfillAppSettingSecrets } = await import("@/lib/appSettings");
    const count = await backfillAppSettingSecrets();
    if (count > 0) console.log(`[security] encrypted ${count} setting(s) at rest`);
    state.__hearthSecretsBackfillFailed?.delete("Settings secrets");
  } catch (error) {
    await recordFailure("Settings secrets", error);
  }
}
