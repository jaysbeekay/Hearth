// #380 part C: once Items are switched on, the Assistant's Warranty
// proposals read and write Items, and its Inventory tool reads them without
// the Inventory module.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, setModuleEnabled } from "../helpers/testDb";
import { createProductFromAssistant, updateProductFromAssistant } from "@/lib/actions/products";
import { setAppSetting } from "@/lib/appSettings";
import { ASSISTANT_ENABLED_KEY } from "@/lib/assistant/enablement";
import { assistantToolModules, getAvailableTools, runTool, type ToolContext } from "@/lib/chat/tools";
import { createItemCommand, deleteItemCommand } from "@/lib/commands/items";
import { createInventoryItemCommand } from "@/lib/commands/inventory";
import { createProductCommand } from "@/lib/commands/products";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { inventoryItemSchema } from "@/lib/validation/inventory";
import { itemSchema } from "@/lib/validation/item";
import { productSchema } from "@/lib/validation/product";
import { auth } from "@/lib/auth";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();
const switchOn = () => setAppSetting(ITEMS_CANONICAL_SETTING, "1");

let userId: string;
let ctx: ToolContext;
beforeEach(async () => {
  vi.clearAllMocks();
  userId = (await createTestUser()).id;
  ctx = { userId, role: "MEMBER", enabledModules: new Set() };
  vi.mocked(auth).mockResolvedValue({ user: { id: userId, role: "MEMBER" } } as never);
  await setAppSetting(ASSISTANT_ENABLED_KEY, "true");
});

type Proposal = { proposed?: boolean; error?: string; entityId?: string; label?: string; data?: Record<string, unknown>; currentValues?: Record<string, unknown> };
const propose = async (input: Record<string, unknown>) => JSON.parse(await runTool("propose_update_product", input, ctx)) as Proposal;
const itemWith = (id: string) => db.prisma.item.findUniqueOrThrow({ where: { id }, include: { warranty: true } });

describe("the Assistant's tools", () => {
  it("offers list_inventory_items without the Inventory module only once Items are switched on", async () => {
    const names = async () => getAvailableTools("MEMBER", await assistantToolModules(new Set())).map((tool) => tool.name);
    expect(await names()).not.toContain("list_inventory_items");
    await switchOn();
    expect(await names()).toContain("list_inventory_items");
    const item = await createItemCommand(itemSchema.parse({ description: "Ladder" }), userId);
    const listed = await runTool("list_inventory_items", {}, { ...ctx, enabledModules: await assistantToolModules(new Set()) });
    expect(listed).toContain(item.id);
  });
});

describe("a Warranty proposal once Items are switched on", () => {
  it("creates an Item with a Warranty", async () => {
    await switchOn();
    const result = await createProductFromAssistant({ description: "Kettle", warrantyEndDate: "2031-05-01", currency: "NZD" });
    if (!result.success) throw new Error(result.error);
    const item = await itemWith(result.productId);
    expect([item.description, item.currency, item.warranty?.endDate?.getUTCFullYear()]).toEqual(["Kettle", "NZD", 2031]);
    expect(await db.prisma.product.count()).toBe(0);
  });

  it("proposes and saves a change to the Item, found by its own id or its Warranty's old id", async () => {
    const product = await createProductCommand(productSchema.parse({ description: "Dishwasher", price: 500, warrantyEndDate: "2030-01-01" }), userId);
    await switchOn();
    const item = await db.prisma.item.findFirstOrThrow({ where: { legacyProductId: product.id } });
    for (const id of [item.id, product.id]) {
      const proposal = await propose({ productId: id, warrantyEndDate: "2032-03-01" });
      expect(proposal).toMatchObject({ proposed: true, entityId: item.id, label: "Dishwasher", data: { warrantyEndDate: "2032-03-01T00:00:00.000Z" } });
      expect(String(proposal.currentValues?.warrantyEndDate)).toContain("2030-01-01");
    }
    expect(await updateProductFromAssistant(product.id, { price: 450, warrantyEndDate: "2032-03-01" })).toEqual({ success: true, productId: product.id });
    const saved = await itemWith(item.id);
    expect([saved.price, saved.description, saved.warranty?.endDate?.getUTCFullYear()]).toEqual([450, "Dishwasher", 2032]);
    expect((await db.prisma.product.findUniqueOrThrow({ where: { id: product.id } })).price).toBe(500);
    // By the Item's own id, which is what the proposal card carries.
    expect((await updateProductFromAssistant(item.id, { notes: "Under the bench" })).success).toBe(true);
    expect((await itemWith(item.id)).notes).toBe("Under the bench");
  });

  it("changes an Item made from a Warranty and an Inventory item, whose dates may be out of order", async () => {
    const product = await createProductCommand(productSchema.parse({ description: "Dishwasher", warrantyEndDate: "2024-01-01" }), userId);
    await setModuleEnabled("INVENTORY", true);
    await createInventoryItemCommand(
      inventoryItemSchema.parse({ label: "Bosch dishwasher", category: "APPLIANCE", purchaseDate: "2024-06-01", location: "Kitchen", warrantyProductId: product.id }),
      userId,
    );
    await switchOn();
    const item = await db.prisma.item.findFirstOrThrow({ where: { legacyProductId: product.id } });
    expect([item.purchaseDate?.toISOString().slice(0, 10), item.location]).toEqual(["2024-06-01", "Kitchen"]);

    // A change that moves no date isn't held up by dates it didn't set.
    expect(await propose({ productId: item.id, notes: "Serviced" })).toMatchObject({ proposed: true });
    expect((await updateProductFromAssistant(item.id, { notes: "Serviced" })).success).toBe(true);
    const saved = await itemWith(item.id);
    expect([saved.notes, saved.location, saved.warranty?.endDate?.getUTCFullYear()]).toEqual(["Serviced", "Kitchen", 2024]);
    // One that moves a date is still checked.
    expect(await propose({ productId: item.id, purchaseDate: "2024-07-01" })).toEqual({ error: "Warranty end date can't be before the purchase date." });
  });

  it("refuses a Warranty's details on an Item with no Warranty, an Item in Trash and an unknown id", async () => {
    await switchOn();
    const item = await createItemCommand(itemSchema.parse({ description: "Ladder" }), userId);
    expect(await propose({ productId: item.id, warrantyEndDate: "2032-03-01" })).toEqual({ error: "Add a warranty to set its details." });
    expect(await updateProductFromAssistant(item.id, { warrantyEndDate: "2032-03-01" })).toEqual({ success: false, error: "Add a warranty to set its details." });
    expect(await propose({ productId: item.id, notes: "In the shed" })).toMatchObject({ proposed: true, label: "Ladder" });

    await deleteItemCommand(item.id);
    expect(await propose({ productId: item.id, notes: "x" })).toEqual({ error: "No product with that id." });
    expect((await updateProductFromAssistant(item.id, { notes: "x" })).success).toBe(false);
    expect(await updateProductFromAssistant("nope", { notes: "x" })).toEqual({ success: false, error: "Warranty not found." });
  });

  it("refuses a read-only member", async () => {
    await switchOn();
    vi.mocked(auth).mockResolvedValue({ user: { id: userId, role: "READONLY" } } as never);
    await expect(createProductFromAssistant({ description: "Kettle" })).rejects.toThrow("read-only");
    expect(JSON.parse(await runTool("propose_update_product", { productId: "x", notes: "y" }, { ...ctx, role: "READONLY" }))).toEqual({
      error: "Your account has read-only access.",
    });
    expect(await db.prisma.item.count()).toBe(0);
  });
});
