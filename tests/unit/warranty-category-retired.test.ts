// #458 — a Contract can't be given the Warranty Category any more: a
// Warranty belongs on an Item. A Contract that already has it keeps it and
// stays editable until it is moved.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { createContractCommand, updateContractCommand, WarrantyCategoryRetiredError } from "@/lib/commands/contracts";
import { guessContractCategory } from "@/lib/contractCategoryGuess";
import { IMPORT_TOOL_INPUTS } from "@/lib/mcp/imports";
import { contractCategoryChoices } from "@/lib/utils";
import { contractSchema, NEW_CONTRACT_CATEGORIES } from "@/lib/validation/contract";
import { z } from "zod";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const db = setupTestDb();
let actorId: string;
beforeEach(async () => {
  actorId = (await createTestUser()).id;
});

const input = (category: string) =>
  contractSchema.parse({ title: "Extended cover", category, provider: "Shop", renewalType: "FIXED_TERM", endDate: "2030-01-01" });

describe("the Warranty contract category", () => {
  it("is refused on a new Contract, and nothing is saved", async () => {
    await expect(createContractCommand(input("WARRANTY"), actorId)).rejects.toThrow(WarrantyCategoryRetiredError);
    expect(await db.prisma.contract.count()).toBe(0);
  });

  it("can't be given to an existing Contract", async () => {
    const contract = await createContractCommand(input("OTHER"), actorId);
    await expect(updateContractCommand(contract.id, { category: "WARRANTY" }, actorId)).rejects.toThrow("Add this as a warranty, not a contract.");
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: contract.id } })).category).toBe("OTHER");
  });

  it("stays on a Contract that already has it, which can still be edited or moved to another Category", async () => {
    const old = await db.prisma.contract.create({ data: { ...input("WARRANTY"), createdById: actorId } });
    await updateContractCommand(old.id, { category: "WARRANTY", title: "Fridge cover" }, actorId);
    expect(await db.prisma.contract.findUniqueOrThrow({ where: { id: old.id } })).toMatchObject({ category: "WARRANTY", title: "Fridge cover" });
    await updateContractCommand(old.id, { category: "OTHER" }, actorId);
    expect((await db.prisma.contract.findUniqueOrThrow({ where: { id: old.id } })).category).toBe("OTHER");
  });

  it("is offered by a form only for a Contract that has it", () => {
    const values = (current?: string) => contractCategoryChoices(current).map(([value]) => value);
    expect(values()).not.toContain("WARRANTY");
    expect(values("OTHER")).not.toContain("WARRANTY");
    expect(values("WARRANTY")).toContain("WARRANTY");
    expect(values()).toEqual([...NEW_CONTRACT_CATEGORIES]);
  });

  it("isn't guessed from a scan or accepted in an import proposal", () => {
    expect(guessContractCategory("Samsung", "Mobile phone warranty")).toBeUndefined();
    const category = z.object({ category: IMPORT_TOOL_INPUTS.CONTRACT.category });
    expect(category.safeParse({ category: "WARRANTY" }).success).toBe(false);
    expect(category.safeParse({ category: "OTHER" }).success).toBe(true);
  });
});
