// #762 — the Inbox Document command, driven through each of its writers: the
// upload actions, the fallback for a failed attach, email ingestion and the
// text extraction job. Real rows and real files; only text extraction, the
// session and the mailbox are stubbed.
import { readdirSync, readFileSync, statSync, utimesSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUser, setupTestDb } from "../helpers/testDb";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/documents/textExtraction", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/documents/textExtraction")>()),
  extractSearchableText: vi.fn(),
}));
vi.mock("@/lib/appSettings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/appSettings")>()),
  isEmailIngestionConfigured: vi.fn(async () => true),
  getEmailIngestConfig: vi.fn(async () => ({ host: "h", port: 993, secure: true, user: "u", pass: "p", mailbox: "INBOX" })),
}));
// Real storage; wrapped so a test can make removing a file fail.
vi.mock("@/lib/storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storage")>();
  return { ...actual, deleteInboxDocument: vi.fn(actual.deleteInboxDocument) };
});

import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import {
  attachInboxDocumentAsVersion,
  classifyInboxDocument,
  discardInboxDocument,
  keepInboxDocumentSeparate,
  saveSharedFileToInbox,
  saveToInbox,
} from "@/lib/actions/import";
import { addDocumentCommand } from "@/lib/commands/documents";
import { addInboxDocumentCommand, deleteInboxDocumentCommand } from "@/lib/commands/inboxDocuments";
import { RecordNotFoundError } from "@/lib/commands/shared";
import { reconcileDocumentStore } from "@/lib/documentStore";
import { saveFileToInboxFallback } from "@/lib/documents/inboxFallback";
import { queueDocumentExtraction } from "@/lib/documents/queueExtraction";
import { extractSearchableText } from "@/lib/documents/textExtraction";
import { runEmailIngestion } from "@/lib/emailIngestion/scheduler";
import { runOneJob } from "@/lib/jobs/runner";
import { deleteInboxDocument } from "@/lib/storage";
import { UploadRejectedError } from "@/lib/uploadValidation";

const db = setupTestDb();
const PDF = "%PDF-1.4\n% scan\n";

let userId: string;

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(extractSearchableText).mockResolvedValue("some words");
  userId = (await createTestUser()).id;
  signIn("MEMBER");
});

function signIn(role: string) {
  vi.mocked(auth).mockResolvedValue({ user: { id: userId, role } } as never);
}

function pdf(name = "scan.pdf") {
  return new File([PDF], name, { type: "application/pdf" });
}

function form(values: Record<string, string | File>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(values)) fd.set(key, value);
  return fd;
}

function inboxFiles() {
  try {
    return readdirSync(path.join(db.uploadsDir, "inbox"));
  } catch {
    return [];
  }
}

const rows = () => db.prisma.inboxDocument.findMany();
const inboxed = () => addInboxDocumentCommand({ file: pdf(), uploadedById: userId });
const contract = () =>
  db.prisma.contract.create({ data: { title: "Power", category: "OTHER", provider: "Acme", createdById: userId } });

/** The Inbox holds exactly these Documents, each with its file. */
async function expectInbox(...storedNames: string[]) {
  expect((await rows()).map((r) => r.storedName).sort()).toEqual([...storedNames].sort());
  expect(inboxFiles().sort()).toEqual([...storedNames].sort());
}

// Files are per test file, not per test, so each starts from an empty Inbox.
beforeEach(async () => {
  const actual = await vi.importActual<typeof import("@/lib/storage")>("@/lib/storage");
  for (const name of inboxFiles()) await actual.deleteInboxDocument(name);
});

describe("adding to the Inbox", () => {
  it("saves an upload's row and file, and refreshes the pages that list it", async () => {
    const result = await saveToInbox(form({ file: pdf() }));

    const [row] = await rows();
    expect(result).toEqual({ success: "Saved to inbox.", id: row.id, href: "/documents/inbox" });
    expect(row).toMatchObject({
      filename: "scan.pdf",
      mimeType: "application/pdf",
      size: PDF.length,
      extractedText: "some words",
      uploadedById: userId,
      source: "WEB",
      fromAddress: null,
      status: "NEEDS_CLASSIFICATION",
    });
    await expectInbox(row.storedName);
    expect(vi.mocked(revalidatePath).mock.calls.flat()).toEqual(["/documents/inbox", "/documents"]);
  });

  it("refuses a mislabelled file before writing anything", async () => {
    const file = new File(["not a pdf"], "x.pdf", { type: "application/pdf" });
    await expect(addInboxDocumentCommand({ file, uploadedById: userId })).rejects.toThrow(UploadRejectedError);
    await expectInbox();
  });

  it("removes the file again when its row can't be written", async () => {
    await expect(addInboxDocumentCommand({ file: pdf(), uploadedById: "nobody" })).rejects.toThrow();
    vi.mocked(extractSearchableText).mockRejectedValueOnce(new Error("crashed"));
    await expect(inboxed()).rejects.toThrow("crashed");
    await expectInbox();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("takes a file that couldn't be attached, or returns null when that fails too", async () => {
    const saved = await saveFileToInboxFallback(pdf(), userId);
    const [row] = await rows();
    expect(saved).toEqual({ id: row.id });
    await expectInbox(row.storedName);

    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await saveFileToInboxFallback(pdf(), "nobody")).toBeNull();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
    await expectInbox(row.storedName);
  });

  it("files an email's attachments with their sender, and skips one that's mislabelled", async () => {
    const attachment = (name: string, body: string) =>
      `--abc\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=${name}\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(body).toString("base64")}\r\n`;
    const message = Buffer.from(
      `From: sender@example.com\r\nMessage-ID: <inbox-command>\r\nContent-Type: multipart/mixed; boundary=abc\r\n\r\n${attachment("receipt.pdf", PDF)}${attachment("fake.pdf", "not a pdf")}--abc--\r\n`,
    );
    const result = await runEmailIngestion(() => ({
      connect: async () => {},
      getMailboxLock: async () => ({ release: () => {} }),
      search: async () => [1],
      download: async () => ({ content: message }),
      messageFlagsAdd: async () => {},
      logout: async () => {},
      close: () => {},
    }));

    expect(result).toEqual({ checked: 1, ingested: 1, skipped: 1 });
    const [row] = await rows();
    expect(row).toMatchObject({
      filename: "receipt.pdf",
      mimeType: "application/pdf",
      source: "EMAIL",
      fromAddress: "sender@example.com",
      uploadedById: null,
    });
    await expectInbox(row.storedName);
    // It runs in the job runner, where revalidatePath would throw.
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe("leaving the Inbox", () => {
  it("discards the row and its file together", async () => {
    const [gone, kept] = [await inboxed(), await inboxed()];
    expect(await discardInboxDocument(gone.id)).toEqual({ success: "Discarded." });
    await expectInbox(kept.storedName);
    expect(await discardInboxDocument(gone.id)).toEqual({ error: "Document not found." });
    await expect(deleteInboxDocumentCommand(gone.id)).rejects.toThrow(RecordNotFoundError);
  });

  it("files it as a Contract, and keeps it when the form is refused", async () => {
    const doc = await inboxed();
    const refused = await classifyInboxDocument(doc.id, "CONTRACT", form({ title: "" }));
    expect(refused.error).toBeTruthy();
    await expectInbox(doc.storedName);

    const fields = form({ title: "Power", category: "OTHER", provider: "Acme", renewalType: "MANUAL_RENEWAL" });
    const { id } = await classifyInboxDocument(doc.id, "CONTRACT", fields);
    expect(await db.prisma.document.count({ where: { contractId: id } })).toBe(1);
    await expectInbox();
  });

  it("attaches it as a new version", async () => {
    const { id: ownerId } = await contract();
    const old = await addDocumentCommand("CONTRACT", ownerId, { file: pdf("old.pdf") });
    const doc = await inboxed();
    expect(await attachInboxDocumentAsVersion(doc.id, "CONTRACT", ownerId, old.id)).toEqual({
      success: "Attached as a new version.",
    });
    expect(await db.prisma.document.findFirst({ where: { supersedesId: old.id } })).toMatchObject({ filename: "scan.pdf" });
    await expectInbox();
  });

  // The row is gone by then, so undoing the new version would lose the
  // Document altogether.
  it("keeps the new version when only removing the Inbox file fails", async () => {
    const { id: ownerId } = await contract();
    const old = await addDocumentCommand("CONTRACT", ownerId, { file: pdf("old.pdf") });
    const doc = await inboxed();
    vi.mocked(deleteInboxDocument).mockRejectedValueOnce(new Error("EPERM"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await attachInboxDocumentAsVersion(doc.id, "CONTRACT", ownerId, old.id);

    expect(result.error).toBeUndefined();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
    expect(await db.prisma.document.count({ where: { supersedesId: old.id } })).toBe(1);
    expect(await rows()).toEqual([]);

    // The daily sweep removes the file left behind.
    expect(inboxFiles()).toEqual([doc.storedName]);
    const anHourAgo = new Date(Date.now() - 60 * 60_000);
    utimesSync(path.join(db.uploadsDir, "inbox", doc.storedName), anHourAgo, anHourAgo);
    await reconcileDocumentStore();
    expect(inboxFiles()).toEqual([]);
  });

  // Someone else discards the Document while it's being filed: a trigger
  // removes its Inbox row as soon as the new record or version is written.
  async function whileDiscardedOn<T>(table: string, run: () => Promise<T>) {
    await db.prisma.$executeRawUnsafe(
      `CREATE TRIGGER discard_inbox AFTER INSERT ON ${table} BEGIN DELETE FROM inbox_documents; END`,
    );
    try {
      return await run();
    } finally {
      await db.prisma.$executeRawUnsafe("DROP TRIGGER discard_inbox");
    }
  }

  it("still reports a Contract as saved when the Document left the Inbox meanwhile", async () => {
    const doc = await inboxed();
    const fields = form({ title: "Power", category: "OTHER", provider: "Acme", renewalType: "MANUAL_RENEWAL" });
    const result = await whileDiscardedOn("contracts", () => classifyInboxDocument(doc.id, "CONTRACT", fields));
    expect(result).toMatchObject({ success: "Saved" });
    expect(await db.prisma.contract.count()).toBe(1);
    expect(await db.prisma.document.count({ where: { contractId: result.id } })).toBe(1);
  });

  it("says so, and keeps no new version, when the Document left the Inbox while being attached", async () => {
    const { id: ownerId } = await contract();
    const old = await addDocumentCommand("CONTRACT", ownerId, { file: pdf("old.pdf") });
    const doc = await inboxed();
    const result = await whileDiscardedOn("documents", () =>
      attachInboxDocumentAsVersion(doc.id, "CONTRACT", ownerId, old.id),
    );
    expect(result).toEqual({ error: "Document not found." });
    expect(await db.prisma.document.count()).toBe(1);
  });

  it("takes the new version back when it couldn't leave the Inbox", async () => {
    const { id: ownerId } = await contract();
    const old = await addDocumentCommand("CONTRACT", ownerId, { file: pdf("old.pdf") });
    const doc = await inboxed();
    await db.prisma.$executeRawUnsafe(
      `CREATE TRIGGER keep_inbox BEFORE DELETE ON inbox_documents BEGIN SELECT RAISE(ABORT, 'locked'); END`,
    );
    try {
      await expect(attachInboxDocumentAsVersion(doc.id, "CONTRACT", ownerId, old.id)).rejects.toThrow();
    } finally {
      await db.prisma.$executeRawUnsafe("DROP TRIGGER keep_inbox");
    }
    expect(await db.prisma.document.count({ where: { supersedesId: old.id } })).toBe(0);
    await expectInbox(doc.storedName);
  });
});

describe("keeping a possible duplicate separate", () => {
  it("puts it back by whether its type was guessed", async () => {
    const [plain, guessed] = [await inboxed(), await inboxed()];
    await db.prisma.inboxDocument.updateMany({ data: { status: "POSSIBLE_DUPLICATE" } });
    await db.prisma.inboxDocument.update({ where: { id: guessed.id }, data: { guessedType: "PRODUCT" } });
    for (const { id } of [plain, guessed]) {
      expect(await keepInboxDocumentSeparate(id)).toEqual({ success: "Kept as a separate document." });
    }
    expect(Object.fromEntries((await rows()).map((r) => [r.id, r.status]))).toEqual({
      [plain.id]: "NEEDS_CLASSIFICATION",
      [guessed.id]: "NEEDS_REVIEW",
    });
    expect(await keepInboxDocumentSeparate("missing")).toEqual({ error: "Document not found." });
  });
});

it("refuses a READONLY member every Inbox write", async () => {
  const doc = await inboxed();
  signIn("READONLY");
  await expect(saveToInbox(form({ file: pdf() }))).rejects.toThrow("read-only");
  await expect(classifyInboxDocument(doc.id, "CONTRACT", form({}))).rejects.toThrow("read-only");
  await expect(discardInboxDocument(doc.id)).rejects.toThrow("read-only");
  await expect(keepInboxDocumentSeparate(doc.id)).rejects.toThrow("read-only");
  await expect(attachInboxDocumentAsVersion(doc.id, "CONTRACT", "o", "d")).rejects.toThrow("read-only");
  await expectInbox(doc.storedName);
});

// #1112 — the phone app's upload of a file another app sent it.
describe("a file shared from the phone app", () => {
  it("is saved to the Inbox once, however often the same upload is repeated", async () => {
    const first = await saveSharedFileToInbox(form({ file: pdf("warranty.pdf") }));
    expect(first).toMatchObject({ success: "Saved to inbox.", href: "/documents/inbox" });
    // The answer was lost, so the phone sends it again.
    expect(await saveSharedFileToInbox(form({ file: pdf("warranty.pdf") }))).toEqual(first);
    expect(await rows()).toHaveLength(1);
    // Another member's copy, or one picked in the browser, is its own Document.
    const other = await createTestUser();
    vi.mocked(auth).mockResolvedValue({ user: { id: other.id, role: "MEMBER" } } as never);
    expect((await saveSharedFileToInbox(form({ file: pdf("warranty.pdf") }))).id).not.toBe(first.id);
    expect(await rows()).toHaveLength(2);
  });

  it("is saved once when the phone sends it again before the first upload has finished", async () => {
    const [first, second] = await Promise.all([
      saveSharedFileToInbox(form({ file: pdf("warranty.pdf") })),
      saveSharedFileToInbox(form({ file: pdf("warranty.pdf") })),
    ]);
    expect(second).toEqual(first);
    expect(await rows()).toHaveLength(1);
    // Nothing is left claimed: a different file goes in as usual.
    await saveSharedFileToInbox(form({ file: new File([PDF, "other"], "receipt.pdf", { type: "application/pdf" }) }));
    expect(await rows()).toHaveLength(2);
  });

  it("tells a READONLY member instead of throwing, and throws when signed out", async () => {
    signIn("READONLY");
    expect(await saveSharedFileToInbox(form({ file: pdf() }))).toEqual({ error: "Your account has read-only access." });
    vi.mocked(auth).mockResolvedValue(null as never);
    await expect(saveSharedFileToInbox(form({ file: pdf() }))).rejects.toThrow("Not signed in");
    await expectInbox();
  });

  it("refuses what the Inbox refuses", async () => {
    expect(await saveSharedFileToInbox(form({}))).toEqual({ error: "Choose a file to upload." });
    const big = new File([PDF, new Uint8Array(15 * 1024 * 1024)], "big.pdf", { type: "application/pdf" });
    expect(await saveSharedFileToInbox(form({ file: big }))).toEqual({ error: "File is too large (15MB max)." });
    const script = new File(["#!/bin/sh\necho hi\n"], "warranty.pdf", { type: "application/pdf" });
    expect((await saveSharedFileToInbox(form({ file: script }))).error).toContain("don't match any supported format");
    await expectInbox();
  });
});

// What that upload can't get past is what this action refuses.
it("refuses an Inbox upload that is signed out, empty, too large or not a document", async () => {
  vi.mocked(auth).mockResolvedValue(null as never);
  await expect(saveToInbox(form({ file: pdf() }))).rejects.toThrow("Not signed in");

  signIn("MEMBER");
  expect(await saveToInbox(form({}))).toEqual({ error: "Choose a file to upload." });
  expect(await saveToInbox(form({ file: new File([], "empty.pdf", { type: "application/pdf" }) }))).toEqual({
    error: "Choose a file to upload.",
  });
  const big = new File([PDF, new Uint8Array(15 * 1024 * 1024)], "big.pdf", { type: "application/pdf" });
  expect(await saveToInbox(form({ file: big }))).toEqual({ error: "File is too large (15MB max)." });
  const script = new File(["#!/bin/sh\necho hi\n"], "warranty.pdf", { type: "application/pdf" });
  expect(await saveToInbox(form({ file: script }))).toEqual({
    error: "That file's contents don't match any supported format. Use PDF, Word, or image files.",
  });
  await expectInbox();
});

describe("the text extraction job", () => {
  const queue = (doc: { id: string; storedName: string; mimeType: string }) =>
    queueDocumentExtraction({ kind: "inbox", id: doc.id, storedName: doc.storedName, mimeType: doc.mimeType });
  const job = () => db.prisma.backgroundJob.findFirstOrThrow();

  it("records the text it found, or that there was none", async () => {
    for (const [text, status] of [["new words", "COMPLETED"], [null, "FAILED"]] as const) {
      const doc = await inboxed();
      vi.mocked(extractSearchableText).mockResolvedValueOnce(text);
      await queue(doc);
      await runOneJob();
      expect(await db.prisma.inboxDocument.findUnique({ where: { id: doc.id } })).toMatchObject({
        extractedText: text,
        extractionStatus: status,
      });
    }
    expect(await db.prisma.backgroundJob.count({ where: { status: "DONE" } })).toBe(2);
  });

  it("finishes quietly when the Document left the Inbox before its turn", async () => {
    const doc = await inboxed();
    await queue(doc);
    await discardInboxDocument(doc.id);
    await runOneJob();
    expect(await job()).toMatchObject({ status: "DONE", lastError: null });
  });

  it("finishes quietly when the Document leaves the Inbox while it's being read", async () => {
    const doc = await inboxed();
    await queue(doc);
    vi.mocked(extractSearchableText).mockImplementationOnce(async () => {
      await deleteInboxDocumentCommand(doc.id);
      return "too late";
    });
    await runOneJob();
    expect(await job()).toMatchObject({ status: "DONE", lastError: null });
    await expectInbox();
  });
});

// ADR 0003: no other module writes the table or its files.
it("has no Inbox writer outside the command", () => {
  const src = path.join(__dirname, "..", "..", "src");
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return name === "generated" ? [] : files(full);
      return /\.tsx?$/.test(name) ? [full] : [];
    });
  const write = /\binboxDocument\s*\.\s*(create|update|upsert|delete)|\b(save|delete)InboxDocument\s*\(/;
  const writers = files(src)
    .filter((file) => write.test(readFileSync(file, "utf8").replaceAll(/export async function \w+/g, "")))
    .map((file) => path.relative(src, file).replaceAll(path.sep, "/"));
  expect(writers).toEqual(["lib/commands/inboxDocuments.ts"]);
});
