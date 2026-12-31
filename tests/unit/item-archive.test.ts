// #355 — archiving an Item: the household no longer has it. It leaves the
// list, Needs attention and the export, keeps its Warranty and Documents,
// and comes back with one action.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { archiveItem, unarchiveItem } from "@/lib/actions/items";
import { getDueContext, setAppSetting } from "@/lib/appSettings";
import { archiveItemCommand, createItemCommand, deleteItemCommand, restoreItemCommand, unarchiveItemCommand, updateItemCommand } from "@/lib/commands/items";
import { RecordNotFoundError, StaleEditError } from "@/lib/commands/shared";
import { ITEMS_CANONICAL_SETTING, ItemsNotCanonicalError } from "@/lib/items/canonical";
import { archivedItemRows, itemListRows } from "@/lib/items/itemList";
import { ownedItemRows } from "@/lib/items/warrantyRows";
import { loadDueSelection } from "@/lib/listDue";
import { parseListFilters } from "@/lib/recordFilters";
import { itemSchema } from "@/lib/validation/item";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb();
const load = (id: string) => db.prisma.item.findUniqueOrThrow({ where: { id }, include: { warranty: true } });

let actorId: string;
let itemId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
  session.user = { id: actorId, role: "MEMBER" };
  await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
  itemId = (await createItemCommand(itemSchema.parse({ description: "Old telly", hasWarranty: "true", warrantyEndDate: "2031-05-01" }), actorId)).id;
});

describe("archiving an Item", () => {
  it("sets the date once, keeps the Warranty, and restoring clears it", async () => {
    await archiveItemCommand(itemId, actorId);
    const archived = await load(itemId);
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(archived.warranty?.endDate?.toISOString()).toBe("2031-05-01T00:00:00.000Z");

    // Archiving again keeps the first date.
    await archiveItemCommand(itemId, actorId);
    expect((await load(itemId)).archivedAt).toEqual(archived.archivedAt);

    await unarchiveItemCommand(itemId, actorId);
    expect((await load(itemId)).archivedAt).toBeNull();
  });

  it("leaves the list, the Due filter and the export, and sits in the Archived section", async () => {
    const due = await loadDueSelection(["warranty"], await getDueContext(new Date()));
    const listed = async () => (await itemListRows(undefined, parseListFilters({}), due)).map((row) => row.description);
    expect(await listed()).toEqual(["Old telly"]);

    await archiveItemCommand(itemId, actorId);
    expect(await listed()).toEqual([]);
    expect((await ownedItemRows()).length).toBe(0);
    expect((await archivedItemRows()).map((row) => [row.description, row.item.href])).toEqual([["Old telly", `/items/${itemId}`]]);
    // A search of the list narrows the Archived section too.
    expect([(await archivedItemRows("telly")).length, (await archivedItemRows("kettle")).length]).toEqual([1, 0]);

    await unarchiveItemCommand(itemId, actorId);
    expect(await listed()).toEqual(["Old telly"]);
    expect(await archivedItemRows()).toEqual([]);
  });

  it("is refused for an Item in Trash, one that doesn't exist, and an edit from an older copy", async () => {
    await expect(archiveItemCommand("missing", actorId)).rejects.toThrow(RecordNotFoundError);
    await expect(archiveItemCommand(itemId, actorId, { baseUpdatedAt: "2020-01-01T00:00:00.000Z" })).rejects.toThrow(StaleEditError);
    await deleteItemCommand(itemId);
    await expect(archiveItemCommand(itemId, actorId)).rejects.toThrow(RecordNotFoundError);
    await expect(unarchiveItemCommand(itemId, actorId)).rejects.toThrow(RecordNotFoundError);
    expect((await load(itemId)).archivedAt).toBeNull();
  });

  it("stays archived through an edit, and through Trash and back", async () => {
    await archiveItemCommand(itemId, actorId);
    await updateItemCommand(itemId, { description: "Older telly" }, actorId);
    await deleteItemCommand(itemId);
    await restoreItemCommand(itemId);
    expect(await load(itemId)).toMatchObject({ description: "Older telly", deletedAt: null, archivedAt: expect.any(Date) });
  });

  it("is refused before Items are switched on", async () => {
    await db.prisma.appSetting.deleteMany({ where: { key: ITEMS_CANONICAL_SETTING } });
    await expect(archiveItemCommand(itemId, actorId)).rejects.toThrow(ItemsNotCanonicalError);
    await expect(unarchiveItemCommand(itemId, actorId)).rejects.toThrow(ItemsNotCanonicalError);
    expect((await load(itemId)).archivedAt).toBeNull();
  });
});

describe("the Archive actions", () => {
  it("archive and restore for a member, and say when the Item is gone", async () => {
    expect(await archiveItem(itemId)).toEqual({ success: "Archived." });
    expect((await load(itemId)).archivedAt).not.toBeNull();
    expect(await unarchiveItem(itemId)).toEqual({ success: "Restored." });
    expect((await load(itemId)).archivedAt).toBeNull();
    expect(await archiveItem("missing")).toEqual({ error: "Item not found." });
  });

  it("refuse a read-only member and a signed-out caller", async () => {
    const member = session.user;
    for (const user of [{ id: actorId, role: "READONLY" }, null]) {
      session.user = user;
      await expect(archiveItem(itemId)).rejects.toThrow();
    }
    expect((await load(itemId)).archivedAt).toBeNull();
    session.user = member;
    await archiveItem(itemId);
    for (const user of [{ id: actorId, role: "READONLY" }, null]) {
      session.user = user;
      await expect(unarchiveItem(itemId)).rejects.toThrow();
    }
    expect((await load(itemId)).archivedAt).not.toBeNull();
  });
});
