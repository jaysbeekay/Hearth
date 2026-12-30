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

const { POST } = await import("@/app/api/sync/route");
const db = setupTestDb();

beforeEach(async () => {
  session.user = { id: (await createTestUser()).id, role: "MEMBER" };
});

const send = async () => {
  const body = new FormData();
  body.append("operations", JSON.stringify([{ id: "op-1", entity: "product", operation: "create", formValues: { description: "Kettle" } }]));
  body.append("file:op-1:invoiceFile", new File(["%PDF-1.4\nreceipt\n"], "invoice.pdf", { type: "application/pdf" }));
  const response = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body }));
  return ((await response.json()) as { results: { success: boolean; error?: string }[] }).results[0];
};

it("keeps its answer, so sending it again doesn't add the record twice", async () => {
  const first = await send();
  expect(first).toMatchObject({ success: false, error: expect.stringContaining("Add the file again") });
  expect(await db.prisma.product.count()).toBe(1);

  await db.prisma.appSetting.deleteMany({ where: { key: ITEMS_SWITCHING_SETTING } });
  expect(await send()).toMatchObject({ success: false, error: expect.stringContaining("Add the file again") });
  expect(await db.prisma.product.count()).toBe(1);
});
