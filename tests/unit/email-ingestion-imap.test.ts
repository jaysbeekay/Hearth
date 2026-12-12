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
  setAppSetting: vi.fn(),
}));
vi.mock("@/lib/storage", () => ({ saveInboxDocument: vi.fn().mockResolvedValue({ storedName: "stored.pdf", size: 3, sha256: "hash" }) }));
vi.mock("@/lib/documents/textExtraction", () => ({ extractSearchableText: vi.fn().mockResolvedValue("receipt text") }));
vi.mock("@/lib/documents/inboxIntake", () => ({ computeInboxIntake: vi.fn().mockResolvedValue({ status: "PENDING", guessedType: "INVOICE" }) }));

import { setAppSetting } from "@/lib/appSettings";
import { runEmailIngestion, type EmailIngestionClient } from "@/lib/emailIngestion/scheduler";
import { LAST_SKIPPED_KEY } from "@/lib/emailIngestion/parser";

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
      ]);
      const result = await runEmailIngestion(() => client);

      expect(result).toEqual({ checked: 4, ingested: 2, skipped: 2 });
      expect(prisma.inboxDocument.create).toHaveBeenCalledTimes(2);
      expect(prisma.processedEmailMessage.create).toHaveBeenCalledTimes(2);
      expect(client.messageFlagsAdd).toHaveBeenCalledTimes(4);
      expect(vi.mocked(setAppSetting).mock.calls.map(([key, value]) => [key, JSON.parse(value).from])).toEqual([
        [LAST_SKIPPED_KEY, "stranger@elsewhere.example"],
        [LAST_SKIPPED_KEY, "someone@notfamily.example"],
      ]);
      const filedFrom = prisma.inboxDocument.create.mock.calls.map((call) => call[0]?.data?.fromAddress);
      expect(filedFrom).toEqual(["ME@example.com", "kid@family.example"]);
    } finally {
      Object.assign(config, { allowedSenders: "" });
    }
  });
});
