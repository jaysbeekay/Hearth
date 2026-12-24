import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractInventoryItemFields } from "@/lib/documents/inventoryItemFieldExtraction";
import { extractWithByok } from "@/lib/ai/extract";

vi.mock("@/lib/ai/extract", () => ({ extractWithByok: vi.fn(async () => null), isByokConfigured: () => true }));
vi.mock("@/lib/appSettings", () => ({ isOllamaConfigured: async () => false, getOllamaConfig: vi.fn() }));

const scan = (text: string) =>
  extractInventoryItemFields(text, { buffer: Buffer.from("x"), mimeType: "image/png", byokUser: {} as never });

describe("when an Item scan asks the AI (#802)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("asks when only the shop and one field were read", async () => {
    expect((await scan("Harbour Appliances\nTotal: $1,299.00")).fields.brand).toBeUndefined();
    expect(extractWithByok).toHaveBeenCalledOnce();
  });

  // #798 — the rules never find an Item's name, so it's asked for.
  it("asks for the name when the model and serial number were read, and keeps those", async () => {
    vi.mocked(extractWithByok).mockResolvedValueOnce('{"label": "Washing machine", "model": "WRONG"}');
    const { fields, source } = await scan("Model: WAN28281AU\nSerial number: FD0123456789");
    expect(fields).toMatchObject({ label: "Washing machine", model: "WAN28281AU", serialNumber: "FD0123456789" });
    expect(source).toBe("byok");
    expect(extractWithByok).toHaveBeenCalledOnce();
  });
});
