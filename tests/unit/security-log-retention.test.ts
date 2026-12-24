// #836 — a deleted member's email address leaves the Security log after 90 days.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

import { queueOwedScheduledJobs } from "@/lib/jobs/owed";
import { runPendingJobs } from "@/lib/jobs/runner";
import { removeMember } from "@/lib/removeMember";
import { DELETED_MEMBER, replaceEmail, scrubDeletedEmails, scrubFailing } from "@/lib/securityLogRetention";

const db = setupTestDb();
const DAY = 24 * 60 * 60_000;
const DELETED_AT = new Date("2026-10-01T22:30:00.000Z");
const EXPIRES = new Date(DELETED_AT.getTime() + 90 * DAY);
const EMAIL = "ann@example.test";

const log = (type: "USER_DELETED" | "LOGIN_FAILED" | "ROLE_CHANGED", email: string | null, createdAt: Date, detail?: string) =>
  db.prisma.securityEventLog.create({ data: { type, email, createdAt, detail } });
const entries = async () =>
  (await db.prisma.securityEventLog.findMany({ orderBy: { createdAt: "asc" } })).map((e) => [e.email, e.detail]);
const scrubJobs = () => db.prisma.backgroundJob.findMany({ where: { type: "SECURITY_LOG_SCRUB" }, orderBy: { createdAt: "asc" } });

/** One minute of the scheduler: queue what's owed, then run the scrub. */
async function tick(at: Date) {
  vi.setSystemTime(at);
  const queued = await queueOwedScheduledJobs(at);
  await db.prisma.backgroundJob.deleteMany({ where: { type: { not: "SECURITY_LOG_SCRUB" } } });
  await runPendingJobs(5);
  return queued.includes("SECURITY_LOG_SCRUB");
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(DELETED_AT);
});
afterEach(async () => {
  await db.prisma.$executeRawUnsafe("DROP TRIGGER IF EXISTS refuse_scrub");
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("replacing a deleted member's address", () => {
  it("does nothing a minute before 90 days, and replaces it everywhere at 90 days", async () => {
    await log("LOGIN_FAILED", "Ann@Example.test", new Date(+DELETED_AT - 400 * DAY));
    await log("ROLE_CHANGED", "other@example.test", new Date(+DELETED_AT - DAY), `changed by ${EMAIL}, joann@example.test`);
    await log("USER_DELETED", EMAIL, DELETED_AT, "deleted their own account");
    await log("LOGIN_FAILED", EMAIL, new Date(+DELETED_AT + 5 * DAY));
    const before = await entries();

    expect(await tick(new Date(+EXPIRES - 60_000))).toBe(false);
    expect(await entries()).toEqual(before);

    expect(await tick(EXPIRES)).toBe(true);
    expect(await entries()).toEqual([
      [DELETED_MEMBER, null],
      ["other@example.test", `changed by ${DELETED_MEMBER}, joann@example.test`],
      [DELETED_MEMBER, "deleted their own account"],
      [DELETED_MEMBER, null],
    ]);

    // Nothing left to do, so nothing is queued again, and a second run changes nothing.
    const after = await entries();
    expect(await tick(new Date(+EXPIRES + 2 * DAY))).toBe(false);
    await scrubDeletedEmails();
    expect(await entries()).toEqual(after);
  });

  it("catches up when the server was down past the day", async () => {
    await log("USER_DELETED", EMAIL, DELETED_AT);
    expect(await tick(new Date(+EXPIRES + 200 * DAY))).toBe(true);
    expect(await entries()).toEqual([[DELETED_MEMBER, null]]);
  });

  it("counts from the entry that removing a member writes", async () => {
    await createTestUser({ role: "ADMIN" });
    const leaving = await createTestUser({ email: EMAIL });
    await db.prisma.$executeRaw`DELETE FROM "security_event_logs"`;
    await removeMember(leaving.id, "deleted by an admin");
    expect(await entries()).toEqual([[EMAIL, "deleted by an admin"]]);
    // The row's own timestamp is the database clock's, so pin it.
    await db.prisma.securityEventLog.updateMany({ data: { createdAt: DELETED_AT } });
    expect(await tick(EXPIRES)).toBe(true);
    expect(await entries()).toEqual([[DELETED_MEMBER, "deleted by an admin"]]);
  });

  it("leaves an address a current member uses, until 90 days after their own deletion", async () => {
    await log("USER_DELETED", EMAIL, DELETED_AT);
    const back = await createTestUser({ email: EMAIL });
    expect(await tick(new Date(+EXPIRES + DAY))).toBe(false);
    await scrubDeletedEmails();
    expect(await entries()).toEqual([[EMAIL, null]]);

    await db.prisma.user.delete({ where: { id: back.id } });
    const again = new Date(+EXPIRES + 2 * DAY);
    await log("USER_DELETED", EMAIL, again);
    expect(await tick(new Date(+again + 90 * DAY - 60_000))).toBe(false);
    expect(await tick(new Date(+again + 90 * DAY))).toBe(true);
    expect(await entries()).toEqual([[DELETED_MEMBER, null], [DELETED_MEMBER, null]]);
  });
});

describe("when it fails", () => {
  it("changes nothing, tells an admin, and clears once a later run works", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await log("ROLE_CHANGED", null, new Date(+DELETED_AT - DAY), `by ${EMAIL}`);
    await log("USER_DELETED", EMAIL, DELETED_AT);
    const before = await entries();
    await db.prisma.$executeRawUnsafe(
      `CREATE TRIGGER refuse_scrub BEFORE UPDATE OF "email" ON "security_event_logs" BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
    );
    expect(await scrubFailing()).toBe(false);
    expect(await tick(EXPIRES)).toBe(true);
    // The detail was replaced first, then rolled back with the rest.
    expect(await entries()).toEqual(before);
    expect(await scrubFailing()).toBe(true);
    expect((await scrubJobs())[0].lastError).not.toContain(EMAIL);
    expect(console.error).toHaveBeenCalled();

    // Out of attempts: not queued every minute, but again after an hour.
    await db.prisma.backgroundJob.updateMany({ data: { status: "FAILED", activeDedupeKey: null, createdAt: EXPIRES } });
    expect(await tick(new Date(+EXPIRES + 60_000))).toBe(false);
    expect(await scrubFailing()).toBe(true);
    await db.prisma.$executeRawUnsafe("DROP TRIGGER refuse_scrub");
    expect(await tick(new Date(+EXPIRES + 61 * 60_000))).toBe(true);
    expect(await entries()).toEqual([[null, `by ${DELETED_MEMBER}`], [DELETED_MEMBER, null]]);
    expect(await scrubFailing()).toBe(false);
  });

  it("still replaces the other addresses, and reports the failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await log("USER_DELETED", EMAIL, DELETED_AT);
    await log("USER_DELETED", "bob@example.test", new Date(+DELETED_AT + 1000));
    await db.prisma.$executeRawUnsafe(
      `CREATE TRIGGER refuse_scrub BEFORE UPDATE OF "email" ON "security_event_logs" WHEN OLD."email" = '${EMAIL}' BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
    );
    await expect(scrubDeletedEmails(new Date(+EXPIRES + DAY))).rejects.toThrow("Couldn't replace");
    expect(await entries()).toEqual([[EMAIL, null], [DELETED_MEMBER, null]]);
  });
});

describe("replaceEmail", () => {
  it("replaces whole addresses only, whatever the case or punctuation round them", () => {
    const D = DELETED_MEMBER;
    for (const [text, expected] of [
      ["<Ann@Example.test>: 550, 'ann@example.test' ann@example.test.", `<${D}>: 550, '${D}' ${D}.`],
      ["joann@example.test x.ann@example.test o'ann@example.test", "joann@example.test x.ann@example.test o'ann@example.test"],
      ["ann@example.test.au ann@example.test-er.org", "ann@example.test.au ann@example.test-er.org"],
      ["annXexampleYtest", "annXexampleYtest"],
    ]) {
      expect(replaceEmail(text, EMAIL)).toBe(expected);
    }
  });
});
