// #380: the admin's "Move to items" action, which runs the switch-over.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { auth } from "@/lib/auth";
import { moveToItems } from "@/lib/actions/itemsSwitchOver";
import { revalidatePath } from "next/cache";
import { setAppSetting } from "@/lib/appSettings";
import { ITEMS_CANONICAL_SETTING, ITEMS_SWITCHING_SETTING, itemsAreCanonical } from "@/lib/items/canonical";
import { switchOverToItems } from "@/lib/items/switchOver";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
// The real read of the switch, wrapped so one test can make it fail.
vi.mock("@/lib/items/canonical", async (original) => {
  const actual = await original<typeof import("@/lib/items/canonical")>();
  return { ...actual, itemsAreCanonical: vi.fn(actual.itemsAreCanonical) };
});
// The real switch-over, wrapped so one test can make it fail.
vi.mock("@/lib/items/switchOver", async (original) => {
  const actual = await original<typeof import("@/lib/items/switchOver")>();
  return { ...actual, switchOverToItems: vi.fn(actual.switchOverToItems) };
});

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
    expect(await moveToItems(null, form({ backupConfirmed: "on", acceptMissingFiles: "-1" }))).toMatchObject({
      error: expect.stringMatching(/whole number/),
      field: "acceptMissingFiles",
    });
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

  it("says the move failed, and logs why, when it breaks for another reason", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(switchOverToItems).mockRejectedValueOnce(new Error("disk full"));

    const state = await moveToItems(null, form({ backupConfirmed: "on" }));

    expect(state).toEqual({ error: "The move failed and your records were not moved. Check the server logs, then try again." });
    expect(logged).toHaveBeenCalledWith("Move to items failed", "disk full");
    expect(await itemsAreCanonical()).toBe(false);
    logged.mockRestore();
  });

  it("doesn't say nothing changed when the move went through and failed afterwards", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(revalidatePath).mockClear();
    vi.mocked(switchOverToItems).mockImplementationOnce(async () => {
      await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
      throw new Error("clean-up failed");
    });

    expect(await moveToItems(null, form({ backupConfirmed: "on" }))).toEqual({ success: "Done. Warranties and inventory are now one list of items." });
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("says it can't tell, not that nothing moved, when the switch can't be read after a failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.mocked(switchOverToItems).mockRejectedValueOnce(new Error("database is locked"));
    vi.mocked(itemsAreCanonical).mockRejectedValueOnce(new Error("database is locked"));

    expect(await moveToItems(null, form({ backupConfirmed: "on" }))).toEqual({
      error: "Hearth couldn't tell whether the move finished. Reload this page to see before trying again.",
    });
  });

  it("refuses while another move is running", async () => {
    await db.prisma.appSetting.create({ data: { key: ITEMS_SWITCHING_SETTING, value: `other|${new Date().toISOString()}` } });

    expect(await moveToItems(null, form({ backupConfirmed: "on" }))).toEqual({
      error: "Nothing was changed. The move stopped because:",
      problems: ["a move to items is already running"],
    });
    expect(await itemsAreCanonical()).toBe(false);
  });

  it("lets only one of two moves started together run", async () => {
    const user = await createTestUser();
    await db.prisma.product.create({ data: { description: "Fridge", currency: "AUD", createdById: user.id } });

    const states = await Promise.all([moveToItems(null, form({ backupConfirmed: "on" })), moveToItems(null, form({ backupConfirmed: "on" }))]);

    // Whichever lost was refused or found the move done; neither is told it failed.
    expect(states.every((state) => state?.success || state?.problems?.[0] === "a move to items is already running")).toBe(true);
    expect(states.some((state) => state?.success)).toBe(true);
    expect(await db.prisma.item.count()).toBe(1);
    expect(await itemsAreCanonical()).toBe(true);
  });
});
