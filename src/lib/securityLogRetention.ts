import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";

// #836 — the Security log keeps a deleted member's email address for 90 days,
// long enough to look into anything that led up to it, then replaces it.

export const DELETED_EMAIL_RETENTION_DAYS = 90;
export const DELETED_MEMBER = "Deleted member";

const DAY_MS = 24 * 60 * 60_000;

/**
 * Addresses whose latest deletion is at least 90 days old. An address that a
 * current member uses is left alone: the log is then about them, and it is
 * replaced only once they have been deleted for 90 days in turn.
 */
export async function expiredDeletedEmails(client: Prisma.TransactionClient, now: Date): Promise<string[]> {
  const deletions = await client.securityEventLog.findMany({
    where: { type: "USER_DELETED", email: { contains: "@" } },
    select: { email: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  const latest = new Map(deletions.map((d) => [(d.email ?? "").toLowerCase(), d.createdAt.getTime()]));
  const cutoff = now.getTime() - DELETED_EMAIL_RETENTION_DAYS * DAY_MS;
  const expired = [...latest].filter(([, deletedAt]) => deletedAt <= cutoff).map(([email]) => email);
  if (expired.length === 0) return [];
  const current = await client.user.findMany({ select: { email: true } });
  const inUse = new Set(current.map((user) => user.email.toLowerCase()));
  return expired.filter((email) => !inUse.has(email));
}

/** Replaces the whole address wherever it stands, but not inside a longer one (ann@x.com in joann@x.com). */
export function replaceEmail(text: string, email: string): string {
  // Only A to Z, as SQLite's lower() does, so positions stay the same.
  const lower = text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  let result = "";
  let from = 0;
  for (let at = lower.indexOf(email); at !== -1; at = lower.indexOf(email, at + email.length)) {
    const end = at + email.length;
    const insideLonger = /(?:[\w+.-]|\w')$/.test(text.slice(0, at)) || /^(?:[\w-]|\.\w)/.test(text.slice(end));
    if (insideLonger) continue;
    result += text.slice(from, at) + DELETED_MEMBER;
    from = end;
  }
  return result + text.slice(from);
}

async function scrub(tx: Prisma.TransactionClient, email: string): Promise<void> {
  const mentions = await tx.$queryRaw<{ id: string; detail: string }[]>`
    SELECT "id", "detail" FROM "security_event_logs" WHERE instr(lower("detail"), ${email}) > 0`;
  for (const { id, detail } of mentions) {
    const replaced = replaceEmail(detail, email);
    if (replaced !== detail) await tx.$executeRaw`UPDATE "security_event_logs" SET "detail" = ${replaced} WHERE "id" = ${id}`;
  }
  await tx.$executeRaw`UPDATE "security_event_logs" SET "email" = ${DELETED_MEMBER} WHERE lower("email") = ${email}`;
}

/**
 * The SECURITY_LOG_SCRUB job. Each address is done in one transaction that
 * checks again first, so a member added back meanwhile isn't affected and a
 * failure leaves the address whole, to be tried again. Its USER_DELETED entry
 * is replaced too, so a second run finds nothing to do.
 */
export async function scrubDeletedEmails(now: Date = new Date()): Promise<void> {
  let failed = false;
  for (const email of await expiredDeletedEmails(prisma, now)) {
    try {
      await prisma.$transaction(
        async (tx) => {
          if ((await expiredDeletedEmails(tx, now)).includes(email)) await scrub(tx, email);
        },
        { timeout: 60_000 },
      );
    } catch (error) {
      // The other addresses are still replaced; the job fails at the end.
      failed = true;
      console.error("[security] couldn't replace a deleted member's email address in the Security log:", error);
    }
  }
  if (failed) throw new Error("Couldn't replace a deleted member's email address in the Security log");
}

/** Whether the latest run to finish an attempt failed, for the Security page. */
export async function scrubFailing(): Promise<boolean> {
  const latest = await prisma.backgroundJob.findFirst({
    where: { type: "SECURITY_LOG_SCRUB", OR: [{ status: "DONE" }, { lastError: { not: null } }] },
    orderBy: { createdAt: "desc" },
    select: { status: true },
  });
  return latest !== null && latest.status !== "DONE";
}
