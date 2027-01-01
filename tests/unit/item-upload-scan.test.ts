// #380: the Upload scan offers the Item type without the Inventory module once Items are switched on.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, setModuleEnabled } from "../helpers/testDb";
import { setAppSetting } from "@/lib/appSettings";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { extractForImport } from "@/lib/documents/importExtraction";
import { POST } from "@/app/api/import/extract/route";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: async () => ({ user: { id: "u1", role: "MEMBER" } }) }));
vi.mock("@/lib/ai/extract", () => ({ getByokConfig: async () => null }));
vi.mock("@/lib/uploadValidation", async (original) => ({
  ...(await original<typeof import("@/lib/uploadValidation")>()),
  readValidatedUploadDetails: async () => ({ buffer: Buffer.from("x"), mimeType: "application/pdf" }),
}));
vi.mock("@/lib/documents/importExtraction", () => ({ extractForImport: vi.fn(async () => ({ guessedType: null, results: {} })) }));

setupTestDb();

function upload() {
  const body = new FormData();
  body.set("file", new File(["x"], "receipt.pdf", { type: "application/pdf" }));
  return new NextRequest("http://localhost/api/import/extract", { method: "POST", body });
}

const inventoryOffered = () => vi.mocked(extractForImport).mock.calls.at(-1)?.[2].inventoryEnabled;

describe("the Upload scan's Item type", () => {
  beforeEach(() => vi.mocked(extractForImport).mockClear());

  it("follows the Inventory module before the switch-over, and is always offered after it", async () => {
    await setModuleEnabled("INVENTORY", false);
    expect((await POST(upload())).status).toBe(200);
    expect(inventoryOffered()).toBe(false);

    await setModuleEnabled("INVENTORY", true);
    await POST(upload());
    expect(inventoryOffered()).toBe(true);

    await setModuleEnabled("INVENTORY", false);
    await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
    await POST(upload());
    expect(inventoryOffered()).toBe(true);
  });
});
