// Review finding on #1074: a queued create with a file, where the move to
// Items starts between the record being saved and its file being attached,
// must not be sent again (it would add the record twice).
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { setAppSetting } from "@/lib/appSettings";
import { ITEMS_SWITCHING_SETTING } from "@/lib/items/canonical";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));
// The hold lands just before the file is attached.
vi.mock("@/lib/commands/documents", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/commands/documents")>();
  return {
    ...actual,
    addDocumentCommand: async (...args: Parameters<typeof actual.addDocumentCommand>) => {
      await setAppSetting(ITEMS_SWITCHING_SETTING, `other-run|${new Date().toISOString()}`);
      return actual.addDocumentCommand(...args);
    },
  };
});

const inbox = vi.hoisted(() => ({ fails: false }));
vi.mock("@/lib/commands/inboxDocuments", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/commands/inboxDocuments")>();
  return {
    ...actual,
    addInboxDocumentCommand: async (...args: Parameters<typeof actual.addInboxDocumentCommand>) => {
      if (inbox.fails) throw new Error("disk full");
      return actual.addInboxDocumentCommand(...args);
    },
  };
});

const { POST } = await import("@/app/api/sync/route");
const db = setupTestDb();

beforeEach(async () => {
  session.user = { id: (await createTestUser()).id, role: "MEMBER" };
  inbox.fails = false;
});

const send = async () => {
  const body = new FormData();
  body.append("operations", JSON.stringify([{ id: "op-1", entity: "product", operation: "create", formValues: { description: "Kettle" } }]));
  body.append("file:op-1:invoiceFile", new File(["%PDF-1.4\nreceipt\n"], "invoice.pdf", { type: "application/pdf" }));
  const response = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body }));
  return ((await response.json()) as { results: { success: boolean; error?: string }[] }).results[0];
};

it("saves the record once, and its file waits in the Inbox", async () => {
  expect(await send()).toMatchObject({ success: true });
  expect(await db.prisma.product.count()).toBe(1);
  expect(await db.prisma.productDocument.count()).toBe(0);
  expect((await db.prisma.inboxDocument.findMany()).map((doc) => doc.filename)).toEqual(["invoice.pdf"]);

  // Sent again, it gets the same answer and adds nothing.
  await db.prisma.appSetting.deleteMany({ where: { key: ITEMS_SWITCHING_SETTING } });
  expect(await send()).toMatchObject({ success: true });
  expect(await db.prisma.product.count()).toBe(1);
  expect(await db.prisma.inboxDocument.count()).toBe(1);
});

it("reports the change as failed, once, when the Inbox can't take the file either", async () => {
  inbox.fails = true;
  expect(await send()).toMatchObject({ success: false, error: expect.stringContaining("Add the file again") });
  await db.prisma.appSetting.deleteMany({ where: { key: ITEMS_SWITCHING_SETTING } });
  expect(await send()).toMatchObject({ success: false, error: expect.stringContaining("Add the file again") });
  expect(await db.prisma.product.count()).toBe(1);
});
