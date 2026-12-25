import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser } from "../helpers/testDb";
import { createContractCommand } from "@/lib/commands/contracts";
import * as contractCommands from "@/lib/commands/contracts";
import { contractSchema } from "@/lib/validation/contract";
import { confirmAllExtractions } from "@/lib/actions/review";
import { getPendingExtractionReview } from "@/lib/documents/extractionReview";
import { auth } from "@/lib/auth";

// #358 — "Confirm all" on the Quick check screen against a real database:
// each record is confirmed on its own, a failure doesn't stop the rest, and
// a record changed since the page loaded is refused, not overwritten.

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));

const db = setupTestDb();
let actorId: string;

beforeEach(async () => {
  const user = await createTestUser();
  actorId = user.id;
  vi.mocked(auth).mockResolvedValue({ user: { ...user, role: "MEMBER" }, expires: "" } as never);
});

async function pendingContract(title: string, startDate: string) {
  const contract = await createContractCommand(
    contractSchema.parse({
      title,
      category: "OTHER",
      provider: "Provider",
      renewalType: "MANUAL_RENEWAL",
      startDate,
      endDate: "2027-06-01",
    }),
    actorId,
    { extractionPending: true },
  );
  await db.prisma.extractionReviewField.create({
    data: { ownerType: "CONTRACT", ownerId: contract.id, contractId: contract.id, fieldName: "endDate", value: "2027-06-01", source: "ocr" },
  });
  return contract;
}

function form(rows: { id: string; title: string; endDate: string; version: string }[]) {
  const fd = new FormData();
  for (const row of rows) {
    fd.append("record", `CONTRACT:${row.id}`);
    fd.set(`CONTRACT:${row.id}:label`, row.title);
    fd.set(`CONTRACT:${row.id}:version`, row.version);
    fd.set(`CONTRACT:${row.id}:reviewField:endDate`, row.endDate);
  }
  return fd;
}

const pending = async (id: string) => (await db.prisma.contract.findUniqueOrThrow({ where: { id } })).extractionPending;

describe("Confirm all", () => {
  it("confirms the valid records and keeps the invalid one waiting, saying which", async () => {
    const a = await pendingContract("Gym", "2026-01-01");
    const b = await pendingContract("Phone", "2026-01-01");
    const c = await pendingContract("Power", "2026-01-01");

    const result = await confirmAllExtractions(
      null,
      form([
        { id: a.id, title: "Gym", endDate: "2027-07-01", version: a.updatedAt.toISOString() },
        // Ends before it starts.
        { id: b.id, title: "Phone", endDate: "2025-01-01", version: b.updatedAt.toISOString() },
        { id: c.id, title: "Power", endDate: "2027-08-01", version: c.updatedAt.toISOString() },
      ]),
    );

    expect(result?.error).toMatch(/^2 confirmed\. Fix this one and confirm again: Phone: /);
    expect(await pending(a.id)).toBe(false);
    expect(await pending(b.id)).toBe(true);
    expect(await pending(c.id)).toBe(false);

    // Confirming again only touches what's still waiting.
    const fresh = await db.prisma.contract.findUniqueOrThrow({ where: { id: b.id } });
    const retry = await confirmAllExtractions(
      null,
      form([{ id: b.id, title: "Phone", endDate: "2027-09-01", version: fresh.updatedAt.toISOString() }]),
    );
    expect(retry).toEqual({ success: "1 record confirmed." });
    expect(await pending(b.id)).toBe(false);
  });

  it("refuses a record someone edited after the page loaded, keeping their edit", async () => {
    const a = await pendingContract("Gym", "2026-01-01");
    const loaded = a.updatedAt.toISOString();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await db.prisma.contract.update({ where: { id: a.id }, data: { endDate: new Date("2027-12-31T00:00:00.000Z") } });

    const result = await confirmAllExtractions(null, form([{ id: a.id, title: "Gym", endDate: "2027-07-01", version: loaded }]));

    expect(result?.error).toMatch(/Gym: someone changed it since this page loaded/);
    const row = await db.prisma.contract.findUniqueOrThrow({ where: { id: a.id } });
    expect(row.endDate).toEqual(new Date("2027-12-31T00:00:00.000Z"));
    expect(row.extractionPending).toBe(true);
  });

  it("says so when a record was deleted after the page loaded", async () => {
    const a = await pendingContract("Gym", "2026-01-01");
    const b = await pendingContract("Phone", "2026-01-01");
    await db.prisma.contract.update({ where: { id: a.id }, data: { deletedAt: new Date() } });

    const result = await confirmAllExtractions(
      null,
      form([
        { id: a.id, title: "Gym", endDate: "2027-07-01", version: a.updatedAt.toISOString() },
        { id: b.id, title: "Phone", endDate: "2027-07-01", version: b.updatedAt.toISOString() },
      ]),
    );

    expect(result).toEqual({ success: "1 record confirmed. Gym was deleted since this page loaded." });
    expect(await pending(b.id)).toBe(false);
  });

  it("carries on past an unexpected failure and reports it", async () => {
    const a = await pendingContract("Gym", "2026-01-01");
    const b = await pendingContract("Phone", "2026-01-01");
    const confirm = vi.spyOn(contractCommands, "confirmContractExtractionCommand");
    confirm.mockRejectedValueOnce(new Error("database is locked"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await confirmAllExtractions(
      null,
      form([
        { id: a.id, title: "Gym", endDate: "2027-07-01", version: a.updatedAt.toISOString() },
        { id: b.id, title: "Phone", endDate: "2027-07-01", version: b.updatedAt.toISOString() },
      ]),
    );

    expect(result?.error).toBe("1 confirmed. Fix this one and confirm again: Gym: couldn't be confirmed, please try again");
    expect(await pending(a.id)).toBe(true);
    expect(await pending(b.id)).toBe(false);
    confirm.mockRestore();
  });
});

// #920 — the review screens show the currency beside the amount.
it("gives the record's currency with its amount, and with nothing else", async () => {
  const contract = await pendingContract("Power", "2026-06-01");
  await db.prisma.contract.update({ where: { id: contract.id }, data: { cost: 45, currency: "EUR" } });
  await db.prisma.extractionReviewField.create({
    data: { ownerType: "CONTRACT", ownerId: contract.id, contractId: contract.id, fieldName: "cost", value: "45", source: "heuristic" },
  });
  const pending = await getPendingExtractionReview("CONTRACT", contract.id);
  expect(new Map(pending.map((field) => [field.fieldName, field.currency]))).toEqual(
    new Map([["cost", "EUR"], ["endDate", undefined]]),
  );
});

// #958 — a billing frequency read by the scan is checked here too.
describe("a scanned billing frequency", () => {
  async function pendingWithFrequency(scanned: boolean) {
    const contract = await createContractCommand(
      contractSchema.parse({
        title: "Gym",
        category: "OTHER",
        provider: "Provider",
        renewalType: "MANUAL_RENEWAL",
        endDate: "2027-06-01",
        cost: "45",
        billingFrequency: "MONTHLY",
      }),
      actorId,
      { extractionPending: true },
    );
    await db.prisma.extractionReviewField.create({
      data: {
        ownerType: "CONTRACT",
        ownerId: contract.id,
        contractId: contract.id,
        fieldName: scanned ? "billingFrequency" : "endDate",
        value: scanned ? "MONTHLY" : "2027-06-01",
        source: "heuristic",
      },
    });
    return contract;
  }

  function frequencyForm(contract: { id: string; updatedAt: Date }, frequency: string) {
    const fd = new FormData();
    fd.append("record", `CONTRACT:${contract.id}`);
    fd.set(`CONTRACT:${contract.id}:label`, "Gym");
    fd.set(`CONTRACT:${contract.id}:version`, contract.updatedAt.toISOString());
    fd.set(`CONTRACT:${contract.id}:reviewField:billingFrequency`, frequency);
    return fd;
  }

  const saved = (id: string) => db.prisma.contract.findUniqueOrThrow({ where: { id } });

  it("is listed with the record's value, and a change is saved and confirmed", async () => {
    const contract = await pendingWithFrequency(true);
    expect(await getPendingExtractionReview("CONTRACT", contract.id)).toMatchObject([
      { fieldName: "billingFrequency", currentValue: "MONTHLY" },
    ]);

    expect(await confirmAllExtractions(null, frequencyForm(contract, "ANNUALLY"))).toEqual({ success: "1 record confirmed." });

    expect(await saved(contract.id)).toMatchObject({ billingFrequency: "ANNUALLY", extractionPending: false });
    expect(await getPendingExtractionReview("CONTRACT", contract.id)).toEqual([]);
  });

  it("is cleared by Not set", async () => {
    const contract = await pendingWithFrequency(true);
    await confirmAllExtractions(null, frequencyForm(contract, ""));
    expect(await saved(contract.id)).toMatchObject({ billingFrequency: null, extractionPending: false });
  });

  it("refuses a value that isn't a frequency, leaving the record waiting", async () => {
    const contract = await pendingWithFrequency(true);
    const result = await confirmAllExtractions(null, frequencyForm(contract, "FORTNIGHTLY"));
    expect(result?.error).toBe("0 confirmed. Fix this one and confirm again: Gym: Choose a billing frequency from the list");
    expect(await saved(contract.id)).toMatchObject({ billingFrequency: "MONTHLY", extractionPending: true });
  });

  it("isn't listed or written when it was typed by hand", async () => {
    const contract = await pendingWithFrequency(false);
    expect((await getPendingExtractionReview("CONTRACT", contract.id)).map((f) => f.fieldName)).toEqual(["endDate"]);

    // A crafted form can't change a field that isn't waiting for review.
    await confirmAllExtractions(null, frequencyForm(contract, "ANNUALLY"));
    expect(await saved(contract.id)).toMatchObject({ billingFrequency: "MONTHLY", extractionPending: false });
  });
});
