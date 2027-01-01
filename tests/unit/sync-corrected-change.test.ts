// #1173: a queued change that was refused, with nothing saved, goes through
// once it is corrected or what refused it has passed. One that was saved
// still can't be applied twice (#249).
import { NextRequest } from "next/server";
import { beforeEach, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { POST } from "@/app/api/sync/route";
import { createContractCommand } from "@/lib/commands/contracts";
import { contractSchema } from "@/lib/validation/contract";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();
let userId: string;
beforeEach(async () => {
  userId = (await createTestUser()).id;
  session.user = { id: userId, role: "MEMBER" };
});

// Always the same id, as the app keeps it when a waiting change is edited.
async function send(op: Record<string, unknown>, file?: File) {
  const body = new FormData();
  body.append("operations", JSON.stringify([{ id: "op-1", ...op }]));
  if (file) body.append("file:op-1:invoiceFile", file);
  const response = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body }));
  return ((await response.json()) as { results: { success: boolean; error?: string }[] }).results[0];
}
const warranty = (formValues: Record<string, string>) => ({ entity: "product", operation: "create", formValues });

it("saves a new record once its missing value is filled in, and only once", async () => {
  expect(await send(warranty({ description: "" }))).toMatchObject({ success: false });
  expect(await send(warranty({ description: "Kettle" }))).toMatchObject({ success: true });
  expect(await send(warranty({ description: "Kettle" }))).toMatchObject({ success: true });
  expect(await db.prisma.product.count()).toBe(1);
});

it("saves a new record whose dates the command refused, once they are corrected", async () => {
  const dates = { description: "Kettle", purchaseDate: "2027-01-01" };
  expect(await send(warranty({ ...dates, warrantyEndDate: "2026-01-01" }))).toMatchObject({ success: false });
  expect(await db.prisma.product.count()).toBe(0);
  expect(await send(warranty({ ...dates, warrantyEndDate: "2028-01-01" }))).toMatchObject({ success: true });
});

it("applies a corrected edit of an existing record", async () => {
  const values = { title: "Power", category: "OTHER", provider: "Acme", renewalType: "MANUAL_RENEWAL", currency: "AUD" };
  const { id } = await createContractCommand(contractSchema.parse(values), userId);
  const edit = (title: string) => ({ entity: "contract", operation: "update", entityId: id, formValues: { ...values, title } });
  expect(await send(edit(""))).toMatchObject({ success: false });
  expect(await send(edit("Gas"))).toMatchObject({ success: true });
  expect(await db.prisma.contract.findUniqueOrThrow({ where: { id } })).toMatchObject({ title: "Gas" });
});

it("saves a record refused while its module was off, once it is on", async () => {
  const vehicle = { entity: "vehicle", operation: "create", formValues: { label: "Car" } };
  await setModuleEnabled("VEHICLES", false);
  expect(await send(vehicle)).toMatchObject({ success: false, error: expect.stringContaining("module is disabled") });
  await setModuleEnabled("VEHICLES", true);
  expect(await send(vehicle)).toMatchObject({ success: true });
});

it("doesn't add the record again when it was saved and only its file was refused", async () => {
  const notAFile = new File(["MZ"], "setup.exe", { type: "application/x-msdownload" });
  expect(await send(warranty({ description: "Kettle" }), notAFile)).toMatchObject({ success: false });
  expect(await send(warranty({ description: "Kettle" }))).toMatchObject({ success: false });
  expect(await db.prisma.product.count()).toBe(1);
});
