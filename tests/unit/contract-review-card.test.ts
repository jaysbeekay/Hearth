// #937 — a Contract saved from Upload or the Inbox had no billing frequency
// and was always Manual renewal.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { importContract } from "@/lib/actions/import";
import { heuristicExtract } from "@/lib/documents/fieldExtraction";
import { scannedBillingFrequency } from "@/lib/documents/contractReviewCard";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

setupTestDb();

beforeEach(async () => {
  const { id } = await createTestUser();
  vi.mocked(auth).mockResolvedValue({ user: { id, role: "MEMBER" } } as never);
});

function form(values: Record<string, string>) {
  const fd = new FormData();
  for (const [key, value] of Object.entries(values)) fd.append(key, value);
  return fd;
}

const CONTRACT = { title: "Car insurance", category: "CAR_INSURANCE", provider: "Acme", cost: "1245.50", currency: "ZAR" };

describe("the Contract review card's billing frequency", () => {
  it.each([
    ["Acme Insurance\nMonthly premium: R 1,245.50\nRenewal date: 1 March 2027", "MONTHLY"],
    ["Acme Insurance\nAnnual premium: R 14,946.00", "ANNUALLY"],
  ])("is read from the document's own wording", (text, frequency) => {
    expect(heuristicExtract(text).billingFrequency).toBe(frequency);
  });

  it("pre-selects only a frequency the form offers", () => {
    expect(scannedBillingFrequency("MONTHLY")).toBe("MONTHLY");
    expect(scannedBillingFrequency("ONE_OFF")).toBe("ONE_OFF");
    // An AI's own spelling, or nothing at all, leaves it Not set.
    expect(scannedBillingFrequency("monthly")).toBe("");
    expect(scannedBillingFrequency("Every month")).toBe("");
    expect(scannedBillingFrequency(undefined)).toBe("");
  });
});

describe("a Contract saved from the review card", () => {
  const saved = async (values: Record<string, string>) => {
    const { id } = await importContract(form({ ...CONTRACT, ...values }));
    return prisma.contract.findUnique({ where: { id } });
  };

  it("keeps the billing frequency and renewal type that were chosen", async () => {
    expect(await saved({ billingFrequency: "MONTHLY", renewalType: "AUTO_RENEW" })).toMatchObject({
      cost: 1245.5,
      billingFrequency: "MONTHLY",
      renewalType: "AUTO_RENEW",
    });
  });

  it("can still be saved with no billing frequency", async () => {
    expect(await saved({ billingFrequency: "", renewalType: "MANUAL_RENEWAL" })).toMatchObject({
      billingFrequency: null,
      renewalType: "MANUAL_RENEWAL",
    });
  });

  it("is refused with a frequency that isn't one of the form's", async () => {
    const result = await importContract(form({ ...CONTRACT, billingFrequency: "monthly", renewalType: "MANUAL_RENEWAL" }));
    expect(result.error).toBeTruthy();
    expect(await prisma.contract.count()).toBe(0);
  });
});

// The review panel can only correct the fields it lists, so a row for any
// other field would stay pending where nobody sees it.
describe("the provenance kept for a scanned Contract", () => {
  const scanned = (fieldName: string, value: string) => ({ fieldName, value, source: "heuristic", confidence: 0.7 });

  it("is only for the fields the review panel can show", async () => {
    const { id } = await importContract(
      form({
        ...CONTRACT,
        billingFrequency: "MONTHLY",
        renewalType: "MANUAL_RENEWAL",
        extractionUsed: "1",
        confirmExtraction: "0",
        extractionReviewFields: JSON.stringify([
          scanned("cost", "1245.50"),
          scanned("billingFrequency", "MONTHLY"),
          scanned("contractNumber", "POL-1"),
          scanned("passwordHash", "x"),
        ]),
      }),
    );
    const rows = await prisma.extractionReviewField.findMany({ where: { ownerId: id }, select: { fieldName: true } });
    expect(rows.map((row) => row.fieldName)).toEqual(["cost"]);
    // The frequency itself is saved on the Contract.
    expect(await prisma.contract.findUnique({ where: { id } })).toMatchObject({ billingFrequency: "MONTHLY", extractionPending: true });
  });
});

