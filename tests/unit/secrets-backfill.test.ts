import { afterEach, describe, expect, it, vi } from "vitest";
import { setupTestDb } from "../helpers/testDb";

// #740 — encrypting secrets saved before ENCRYPTION_KEY was set runs at
// startup. A failure was only written to the console, so the secrets stayed
// in the clear with nothing an admin could see.

const backfills = vi.hoisted(() => ({
  settings: vi.fn<() => Promise<number>>(),
  webhooks: vi.fn<() => Promise<void>>(),
}));
vi.mock("@/lib/appSettings", () => ({ backfillAppSettingSecrets: backfills.settings }));
vi.mock("@/lib/webhookSecret", () => ({ backfillWebhookSecrets: backfills.webhooks }));

const { backfillStoredSecrets } = await import("@/lib/secretsBackfill");

const db = setupTestDb();

const events = () =>
  db.prisma.securityEventLog.findMany({ where: { type: "SECRETS_ENCRYPTION_FAILED" }, orderBy: { detail: "asc" } });

afterEach(() => {
  vi.restoreAllMocks();
  backfills.settings.mockReset();
  backfills.webhooks.mockReset();
});

describe("backfillStoredSecrets", () => {
  it("records nothing when both backfills succeed", async () => {
    backfills.settings.mockResolvedValue(2);
    backfills.webhooks.mockResolvedValue();
    vi.spyOn(console, "log").mockImplementation(() => {});
    await backfillStoredSecrets();
    expect(await events()).toEqual([]);
  });

  it("records each failure in the Security log, without the error text, and still runs the other", async () => {
    backfills.webhooks.mockRejectedValue(new Error("SQLITE_BUSY secret=hunter2"));
    backfills.settings.mockRejectedValue(new Error("SQLITE_READONLY smtp-pass"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(backfillStoredSecrets()).resolves.toBeUndefined();

    const logged = await events();
    expect(logged.map((event) => event.detail)).toEqual([
      expect.stringMatching(/^Settings secrets/),
      expect.stringMatching(/^Webhook signing secrets/),
    ]);
    for (const event of logged) {
      expect(event.detail).not.toMatch(/hunter2|smtp-pass|SQLITE/);
    }
    expect(backfills.settings).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledTimes(2);
  });
});
