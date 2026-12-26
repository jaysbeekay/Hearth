// #581 — an Inbox Document filed onto an existing Service record,
// Maintenance record, Trip segment, Rental statement or Trade. Driven
// through the action with real rows, files, triggers and Search; only the
// session and the Inbox's text extraction are stubbed.
import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestUser, setModuleEnabled, setupTestDb } from "../helpers/testDb";
import type { ModuleKey } from "@/lib/modules/registry";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/documents/textExtraction", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/documents/textExtraction")>()),
  extractSearchableText: vi.fn(),
}));

import { auth } from "@/lib/auth";
import { fileInboxDocumentOntoRecord } from "@/lib/actions/import";
import { addInboxDocumentCommand } from "@/lib/commands/inboxDocuments";
import { extractSearchableText } from "@/lib/documents/textExtraction";
import { GET as search } from "@/app/api/search/route";

const db = setupTestDb();
const MODULES: ModuleKey[] = ["TRAVEL", "HOME", "VEHICLES", "WEALTH"];

type Kind = Parameters<typeof fileInboxDocumentOntoRecord>[1];
interface Owner {
  ownerId: string;
  href: string;
  // The owner's parent with a Trash, if it has one.
  trashParent?: () => Promise<unknown>;
  trashOwner: () => Promise<unknown>;
}

let userId: string;

beforeEach(async () => {
  vi.clearAllMocks();
  // Files are per test file, not per test, so each starts from an empty Inbox.
  rmSync(path.join(db.uploadsDir, "inbox"), { recursive: true, force: true });
  vi.mocked(extractSearchableText).mockResolvedValue("replaced the timing belt");
  userId = (await createTestUser()).id;
  signIn("MEMBER");
  for (const key of MODULES) await setModuleEnabled(key, true);
});

function signIn(role: string | null) {
  vi.mocked(auth).mockResolvedValue((role ? { user: { id: userId, role } } : null) as never);
}

function inboxed(name = "scan.pdf") {
  return addInboxDocumentCommand({
    file: new File(["%PDF-1.4\n% scan\n"], name, { type: "application/pdf" }),
    uploadedById: userId,
  });
}

function inboxFiles() {
  const dir = path.join(db.uploadsDir, "inbox");
  return existsSync(dir) ? readdirSync(dir) : [];
}

const now = new Date();
const OWNERS: Record<Kind, { module: ModuleKey; label: string; table: string; make: () => Promise<Owner> }> = {
  VEHICLE_ITEM: {
    module: "VEHICLES",
    label: "Service record",
    table: "vehicle_item_documents",
    make: async () => {
      const vehicle = await db.prisma.vehicle.create({ data: { label: "Corolla", createdById: userId } });
      const item = await db.prisma.vehicleItem.create({ data: { vehicleId: vehicle.id, type: "SERVICE", title: "Logbook service" } });
      return {
        ownerId: item.id,
        href: `/vehicles/${vehicle.id}`,
        trashParent: () => db.prisma.vehicle.update({ where: { id: vehicle.id }, data: { deletedAt: now } }),
        trashOwner: () => db.prisma.vehicleItem.update({ where: { id: item.id }, data: { deletedAt: now } }),
      };
    },
  },
  HOME_ITEM: {
    module: "HOME",
    label: "Maintenance record",
    table: "home_item_documents",
    make: async () => {
      const prop = await db.prisma.property.create({ data: { label: "House", createdById: userId } });
      const item = await db.prisma.homeItem.create({ data: { propertyId: prop.id, type: "MAINTENANCE", title: "Gutter clean" } });
      return {
        ownerId: item.id,
        href: `/home/${prop.id}`,
        trashParent: () => db.prisma.property.update({ where: { id: prop.id }, data: { deletedAt: now } }),
        trashOwner: () => db.prisma.homeItem.update({ where: { id: item.id }, data: { deletedAt: now } }),
      };
    },
  },
  TRIP_SEGMENT: {
    module: "TRAVEL",
    label: "Segment",
    table: "trip_segment_documents",
    make: async () => {
      const trip = await db.prisma.trip.create({ data: { title: "Japan", createdById: userId } });
      const seg = await db.prisma.tripSegment.create({ data: { tripId: trip.id, type: "FLIGHT", title: "SYD-NRT" } });
      return {
        ownerId: seg.id,
        href: `/travel/${trip.id}`,
        trashParent: () => db.prisma.trip.update({ where: { id: trip.id }, data: { deletedAt: now } }),
        trashOwner: () => db.prisma.tripSegment.update({ where: { id: seg.id }, data: { deletedAt: now } }),
      };
    },
  },
  RENTAL_STATEMENT: {
    module: "HOME",
    label: "Statement",
    table: "rental_statement_documents",
    make: async () => {
      const prop = await db.prisma.property.create({ data: { label: "Unit 4", createdById: userId } });
      const s = await db.prisma.rentalStatement.create({ data: { propertyId: prop.id, periodStart: new Date("2026-02-01") } });
      return {
        ownerId: s.id,
        href: `/home/${prop.id}/rental`,
        trashParent: () => db.prisma.property.update({ where: { id: prop.id }, data: { deletedAt: now } }),
        trashOwner: () => db.prisma.rentalStatement.update({ where: { id: s.id }, data: { deletedAt: now } }),
      };
    },
  },
  TRADE: {
    module: "WEALTH",
    label: "Trade",
    table: "trade_documents",
    make: async () => {
      const pf = await db.prisma.portfolio.create({ data: { name: "Shares", createdById: userId } });
      const h = await db.prisma.holding.create({ data: { portfolioId: pf.id, ticker: "VAS" } });
      const t = await db.prisma.trade.create({
        data: { holdingId: h.id, type: "BUY", date: new Date("2026-01-02"), units: 10, pricePerUnit: 90 },
      });
      return {
        ownerId: t.id,
        href: `/wealth/portfolios/${pf.id}/holdings/${h.id}`,
        trashOwner: () => db.prisma.trade.update({ where: { id: t.id }, data: { deletedAt: now } }),
      };
    },
  },
};
const KINDS = Object.keys(OWNERS) as Kind[];

// The filed rows of one kind, straight from its table.
function filed(kind: Kind) {
  return db.prisma.$queryRawUnsafe<
    { id: string; filename: string; extractedText: string | null; extractionStatus: string | null }[]
  >(`SELECT id, filename, "extractedText", "extractionStatus" FROM ${OWNERS[kind].table}`);
}

async function filedAnywhere() {
  return (await Promise.all(KINDS.map(filed))).flat().length;
}

async function documentHits(q: string) {
  const res = await search(new NextRequest(`http://localhost/api/search?q=${encodeURIComponent(q)}`));
  const body = (await res.json()) as { groups: Record<string, { href: string; matchedInDocument?: boolean }[]> };
  return body.groups.Documents ?? [];
}

describe.each(KINDS)("filing an Inbox Document onto a %s", (kind) => {
  it("carries its text over: searchable at once, nothing queued, and out of the Inbox", async () => {
    const owner = await OWNERS[kind].make();
    const doc = await inboxed("invoice.pdf");

    const result = await fileInboxDocumentOntoRecord(doc.id, kind, owner.ownerId);

    const rows = await filed(kind);
    expect(rows).toEqual([
      expect.objectContaining({ filename: "invoice.pdf", extractedText: "replaced the timing belt", extractionStatus: "COMPLETED" }),
    ]);
    expect(result).toEqual({ success: "Filed.", id: rows[0].id });
    expect(await db.prisma.backgroundJob.count()).toBe(0);
    expect(await documentHits("timing belt")).toEqual([
      expect.objectContaining({ href: owner.href, matchedInDocument: true }),
    ]);
    expect(await db.prisma.inboxDocument.count()).toBe(0);
    expect(inboxFiles()).toEqual([]);
  });

  it("queues extraction, as an upload does, when the Inbox read no text", async () => {
    vi.mocked(extractSearchableText).mockResolvedValue(null);
    const owner = await OWNERS[kind].make();
    const doc = await inboxed();

    expect(await fileInboxDocumentOntoRecord(doc.id, kind, owner.ownerId)).toMatchObject({ success: "Filed." });

    const rows = await filed(kind);
    expect(rows).toEqual([expect.objectContaining({ extractedText: null, extractionStatus: "PENDING" })]);
    const jobs = await db.prisma.backgroundJob.findMany();
    expect(jobs.map((j) => [j.type, JSON.parse(j.payload).kind, JSON.parse(j.payload).id])).toEqual([
      ["OCR_DOCUMENT", kind, rows[0].id],
    ]);
    expect(await db.prisma.inboxDocument.count()).toBe(0);
  });

  it("is refused while its module is disabled, and the Document stays in the Inbox", async () => {
    const owner = await OWNERS[kind].make();
    const doc = await inboxed();
    await setModuleEnabled(OWNERS[kind].module, false);

    const result = await fileInboxDocumentOntoRecord(doc.id, kind, owner.ownerId);

    expect(result.error).toMatch(/disabled/i);
    expect(await filed(kind)).toEqual([]);
    expect(await db.prisma.inboxDocument.count()).toBe(1);
    expect(inboxFiles()).toEqual([doc.storedName]);
  });

  it("is refused for a record that's missing, in Trash, or under a parent in Trash", async () => {
    const doc = await inboxed();
    const notFound = { error: `${OWNERS[kind].label} not found.` };
    expect(await fileInboxDocumentOntoRecord(doc.id, kind, "no-such-id")).toEqual(notFound);

    const underTrash = await OWNERS[kind].make();
    if (underTrash.trashParent) {
      await underTrash.trashParent();
      expect(await fileInboxDocumentOntoRecord(doc.id, kind, underTrash.ownerId)).toEqual(notFound);
    }
    const inTrash = await OWNERS[kind].make();
    await inTrash.trashOwner();
    expect(await fileInboxDocumentOntoRecord(doc.id, kind, inTrash.ownerId)).toEqual(notFound);

    expect(await filed(kind)).toEqual([]);
    expect(inboxFiles()).toEqual([doc.storedName]);
  });
});

describe("filing onto a record: who and what is refused", () => {
  it.each([
    ["signed out", null, "Not signed in"],
    ["read-only", "READONLY", "read-only"],
  ])("refuses a %s caller", async (_name, role, message) => {
    const owner = await OWNERS.VEHICLE_ITEM.make();
    const doc = await inboxed();
    signIn(role);

    await expect(fileInboxDocumentOntoRecord(doc.id, "VEHICLE_ITEM", owner.ownerId)).rejects.toThrow(message);

    expect(await filedAnywhere()).toBe(0);
    expect(await db.prisma.inboxDocument.count()).toBe(1);
  });

  it("refuses a kind it doesn't file onto, and an id that isn't text", async () => {
    const owner = await OWNERS.VEHICLE_ITEM.make();
    const contract = await db.prisma.contract.create({
      data: { title: "Power", category: "OTHER", provider: "Acme", renewalType: "MANUAL_RENEWAL", createdById: userId },
    });
    const doc = await inboxed();
    const refused = { error: "Record not found." };

    expect(await fileInboxDocumentOntoRecord(doc.id, "CONTRACT" as never, contract.id)).toEqual(refused);
    expect(await fileInboxDocumentOntoRecord(doc.id, "nonsense" as never, owner.ownerId)).toEqual(refused);
    expect(await fileInboxDocumentOntoRecord(doc.id, "VEHICLE_ITEM", { not: "text" } as never)).toEqual(refused);

    expect(await db.prisma.document.count()).toBe(0);
    expect(await filedAnywhere()).toBe(0);
    expect(await db.prisma.inboxDocument.count()).toBe(1);
  });

  it("says so for an Inbox Document that doesn't exist", async () => {
    const owner = await OWNERS.VEHICLE_ITEM.make();
    expect(await fileInboxDocumentOntoRecord({ not: "text" } as never, "VEHICLE_ITEM", owner.ownerId)).toEqual({
      error: "Document not found.",
    });
    expect(await fileInboxDocumentOntoRecord("no-such-id", "VEHICLE_ITEM", owner.ownerId)).toEqual({
      error: "Document not found.",
    });
    expect(await filedAnywhere()).toBe(0);
  });

  it("refuses a file whose bytes don't match its type, and keeps it in the Inbox", async () => {
    const owner = await OWNERS.VEHICLE_ITEM.make();
    const doc = await inboxed();
    await db.prisma.inboxDocument.update({ where: { id: doc.id }, data: { mimeType: "image/png" } });

    const result = await fileInboxDocumentOntoRecord(doc.id, "VEHICLE_ITEM", owner.ownerId);

    expect(result.error).toMatch(/labelled image\/png/);
    expect(await filedAnywhere()).toBe(0);
    expect(inboxFiles()).toEqual([doc.storedName]);
  });
});

describe("filing onto a record: leaving the Inbox", () => {
  function ownerFiles(ownerId: string) {
    const dir = path.join(db.uploadsDir, "vehicle-items", ownerId);
    return existsSync(dir) ? readdirSync(dir) : [];
  }

  it("says so, and keeps nothing filed, when the Document left the Inbox meanwhile", async () => {
    const owner = await OWNERS.VEHICLE_ITEM.make();
    const doc = await inboxed();
    await db.prisma.$executeRawUnsafe(
      "CREATE TRIGGER discard_inbox AFTER INSERT ON vehicle_item_documents BEGIN DELETE FROM inbox_documents; END",
    );
    let result;
    try {
      result = await fileInboxDocumentOntoRecord(doc.id, "VEHICLE_ITEM", owner.ownerId);
    } finally {
      await db.prisma.$executeRawUnsafe("DROP TRIGGER discard_inbox");
    }
    expect(result).toEqual({ error: "Document not found." });
    expect(await filed("VEHICLE_ITEM")).toEqual([]);
    expect(await documentHits("timing belt")).toEqual([]);
  });

  it("takes the filed Document back when it couldn't leave the Inbox", async () => {
    const owner = await OWNERS.VEHICLE_ITEM.make();
    const doc = await inboxed();
    await db.prisma.$executeRawUnsafe(
      "CREATE TRIGGER keep_inbox BEFORE DELETE ON inbox_documents BEGIN SELECT RAISE(ABORT, 'locked'); END",
    );
    try {
      await expect(fileInboxDocumentOntoRecord(doc.id, "VEHICLE_ITEM", owner.ownerId)).rejects.toThrow();
    } finally {
      await db.prisma.$executeRawUnsafe("DROP TRIGGER keep_inbox");
    }
    expect(await filed("VEHICLE_ITEM")).toEqual([]);
    expect(ownerFiles(owner.ownerId)).toEqual([]);
    expect(inboxFiles()).toEqual([doc.storedName]);
  });
});
