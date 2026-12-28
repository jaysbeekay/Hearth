// #380: the admin's "Move to items" action, which runs the switch-over.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { moveToItems } from "@/lib/actions/itemsSwitchOver";
import { itemsAreCanonical } from "@/lib/items/canonical";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();

function form(fields: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

function signedInAs(role: "ADMIN" | "MEMBER" | "READONLY" | null) {
  vi.mocked(auth).mockResolvedValue((role ? { user: { id: "u", role } } : null) as never);
}

describe("the Move to items action", () => {
  beforeEach(() => signedInAs("ADMIN"));

  it.each([null, "MEMBER", "READONLY"] as const)("refuses %s", async (role) => {
    signedInAs(role);
    expect(await moveToItems(null, form({ backupConfirmed: "on" }))).toEqual({ error: "Only admins can move the household's records." });
    expect(await itemsAreCanonical()).toBe(false);
  });

  it("asks for the backup to be confirmed", async () => {
    expect((await moveToItems(null, form({})))?.error).toMatch(/backup/);
    expect(await itemsAreCanonical()).toBe(false);
  });

  it("refuses a missing-files number that isn't a whole number", async () => {
    expect((await moveToItems(null, form({ backupConfirmed: "on", acceptMissingFiles: "-1" })))?.error).toMatch(/whole number/);
    expect(await itemsAreCanonical()).toBe(false);
  });

  it("tells the admin every reason the move stopped, and changes nothing", async () => {
    const user = await createTestUser();
    const product = await db.prisma.product.create({ data: { description: "Fridge", currency: "AUD", createdById: user.id } });
    await db.prisma.productDocument.create({ data: { filename: "a.pdf", storedName: "a.pdf", mimeType: "application/pdf", size: 5, productId: product.id } });

    const state = await moveToItems(null, form({ backupConfirmed: "on" }));

    expect(state?.error).toMatch(/Nothing was changed/);
    expect(state?.problems).toEqual([expect.stringMatching(/^1 document file\(s\) are missing/)]);
    expect(await itemsAreCanonical()).toBe(false);

    // The admin accepts exactly that number, and the move goes through.
    expect(await moveToItems(null, form({ backupConfirmed: "on", acceptMissingFiles: "1" }))).toEqual({
      success: "Done. Warranties and inventory are now one list of items.",
    });
    expect(await itemsAreCanonical()).toBe(true);
    expect(await moveToItems(null, form({ backupConfirmed: "on" }))).toEqual({ success: "Your records have already moved to items." });
  });
});
