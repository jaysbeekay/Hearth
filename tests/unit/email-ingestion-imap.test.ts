import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";

const { prisma, config } = vi.hoisted(() => ({
  prisma: {
    processedEmailMessage: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn() },
    inboxDocument: { create: vi.fn() },
  },
  config: {
    host: "fake-imap",
    port: 993,
    secure: true,
    user: "fixture@example.com",
    pass: "fixture-password",
    mailbox: "INBOX",
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma }));
vi.mock("@/lib/appSettings", () => ({
  isEmailIngestionConfigured: vi.fn().mockResolvedValue(true),
  getEmailIngestConfig: vi.fn().mockResolvedValue(config),
  getAppSetting: vi.fn().mockResolvedValue(""),
  setAppSetting: vi.fn(),
}));
vi.mock("@/lib/storage", () => ({ saveInboxDocument: vi.fn().mockResolvedValue({ storedName: "stored.pdf", size: 3, sha256: "hash" }) }));
vi.mock("@/lib/documents/textExtraction", () => ({ extractSearchableText: vi.fn().mockResolvedValue("receipt text") }));
vi.mock("@/lib/documents/inboxIntake", () => ({ computeInboxIntake: vi.fn().mockResolvedValue({ status: "PENDING", guessedType: "INVOICE" }) }));

import { setAppSetting } from "@/lib/appSettings";
import { runEmailIngestion, type EmailIngestionClient } from "@/lib/emailIngestion/scheduler";
import { addRecentSkipped, MAX_RECENT_SKIPPED, parseRecentSkipped, RECENT_SKIPPED_KEY } from "@/lib/emailIngestion/parser";

function fakeClient(messages: Buffer[], asStream = false): EmailIngestionClient {
  return {
    connect: vi.fn().mockResolvedValue(undefined),
    getMailboxLock: vi.fn().mockResolvedValue({ release: vi.fn() }),
    search: vi.fn().mockResolvedValue(messages.map((_, i) => i + 1)),
    download: vi.fn().mockImplementation(async (uid: number) => ({ content: asStream ? Readable.from([messages[uid - 1]]) : messages[uid - 1] })),
    messageFlagsAdd: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    close: vi.fn(),
  };
}

describe("email ingestion IMAP seam", () => {
  it("files a real MIME attachment and skips an unparseable message", async () => {
    const validMessage = Buffer.from(
      "From: sender@example.com\r\nMessage-ID: <fixture-1>\r\nContent-Type: multipart/mixed; boundary=abc\r\n\r\n--abc\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=receipt.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\ndGRl\r\n--abc--\r\n",
    );
    const client = fakeClient([validMessage, Buffer.from("not an RFC822 message")]);

    const result = await runEmailIngestion(() => client);

    expect(result.checked).toBe(2);
    expect(result.ingested).toBe(1);
    expect(result.skipped).toBe(1);
    expect(client.messageFlagsAdd).toHaveBeenCalledTimes(2);
    expect(prisma.inboxDocument.create).toHaveBeenCalledTimes(1);
    expect(prisma.processedEmailMessage.create).toHaveBeenCalledTimes(2);
  });

  // imapflow's download() hands back a Readable, not a Buffer (v2 types say so).
  it("parses a message delivered as a stream, as imapflow does", async () => {
    vi.clearAllMocks();
    const message = Buffer.from(
      "From: sender@example.com\r\nMessage-ID: <fixture-stream>\r\nContent-Type: multipart/mixed; boundary=abc\r\n\r\n--abc\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=receipt.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\ndGRl\r\n--abc--\r\n",
    );
    const result = await runEmailIngestion(() => fakeClient([message], true));
    expect(result.ingested).toBe(1);
    expect(prisma.inboxDocument.create).toHaveBeenCalledTimes(1);
  });

  // #711: with an allowed-senders list, mail from anyone else is skipped and
  // marked read, and nothing reaches the Inbox. It isn't recorded as
  // processed, so marking it unread brings it back in; the last sender
  // skipped is saved for the settings page (#711 review).
  it("skips senders not on the allowed list and files mail from those on it", async () => {
    vi.clearAllMocks();
    const mail = (from: string, id: string) =>
      Buffer.from(
        `From: ${from}\r\nMessage-ID: <${id}>\r\nContent-Type: multipart/mixed; boundary=abc\r\n\r\n--abc\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=receipt.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\ndGRl\r\n--abc--\r\n`,
      );
    Object.assign(config, { allowedSenders: "me@example.com, @family.example" });
    try {
      const client = fakeClient([
        mail("stranger@elsewhere.example", "a"),
        mail("Me <ME@example.com>", "b"),
        mail("kid@family.example", "c"),
        mail("someone@notfamily.example", "d"),
        // #735: a group's members are checked too.
        mail("me@example.com, Team: stranger@group.example;", "e"),
      ]);
      const result = await runEmailIngestion(() => client);

      expect(result).toEqual({ checked: 5, ingested: 2, skipped: 3 });
      expect(prisma.inboxDocument.create).toHaveBeenCalledTimes(2);
      expect(prisma.processedEmailMessage.create).toHaveBeenCalledTimes(2);
      expect(client.messageFlagsAdd).toHaveBeenCalledTimes(5);
      // Both skipped senders stay listed, newest first (#711 review).
      const calls = vi.mocked(setAppSetting).mock.calls;
      expect(calls.every(([key]) => key === RECENT_SKIPPED_KEY)).toBe(true);
      const [, saved] = calls[calls.length - 1];
      expect(parseRecentSkipped(saved).map((entry) => entry.from)).toEqual([
        "me@example.com, stranger@group.example",
        "someone@notfamily.example",
        "stranger@elsewhere.example",
      ]);
      const filedFrom = prisma.inboxDocument.create.mock.calls.map((call) => call[0]?.data?.fromAddress);
      expect(filedFrom).toEqual(["ME@example.com", "kid@family.example"]);
    } finally {
      Object.assign(config, { allowedSenders: "" });
    }
  });

  // #711 review: a typo in the list (e.g. in EMAIL_INGEST_ALLOWED_SENDERS,
  // which the form can't check) matched nothing, so every message was
  // marked read and skipped. Now nothing is fetched, and mail stays unread.
  it("checks no mail while the allowed senders list has an entry that isn't an address", async () => {
    vi.clearAllMocks();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    Object.assign(config, { allowedSenders: "family.example, me@example.com" });
    try {
      const client = fakeClient([Buffer.from("From: me@example.com\r\n\r\nhi")]);
      const result = await runEmailIngestion(() => client);

      expect(result).toEqual({ checked: 0, ingested: 0, skipped: 0 });
      expect(client.connect).not.toHaveBeenCalled();
      expect(client.messageFlagsAdd).not.toHaveBeenCalled();
      expect(error.mock.calls[0][0]).toContain("family.example");
    } finally {
      Object.assign(config, { allowedSenders: "" });
      error.mockRestore();
    }
  });

  it("keeps the skipped list bounded and each sender short", () => {
    let recent = parseRecentSkipped("not json");
    expect(recent).toEqual([]);
    for (let i = 0; i < MAX_RECENT_SKIPPED + 5; i++) recent = addRecentSkipped(recent, `s${i}@x.example`, `t${i}`);
    expect(recent).toHaveLength(MAX_RECENT_SKIPPED);
    expect(recent[0].from).toBe(`s${MAX_RECENT_SKIPPED + 4}@x.example`);
    expect(addRecentSkipped([], "a".repeat(5000), "t")[0].from).toHaveLength(200);
    expect(parseRecentSkipped(JSON.stringify([{ from: "x", at: "y" }, { from: 1 }]))).toEqual([{ from: "x", at: "y" }]);
  });
});
