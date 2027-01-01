// A change saved offline must end up as if it had been saved online. The sync
// handlers (src/app/api/sync/entityHandlers.ts) repeat the server actions'
// steps, so a step added to one and not the other is a silent difference
// (#1114). Each case here saves the same full form both ways, each into an
// empty database, and compares every row of every table.
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb, createTestUser, resetTestDb, setModuleEnabled } from "../helpers/testDb";
import { ENTITY_SYNC_CONFIGS } from "@/app/api/sync/entityHandlers";
import { POST } from "@/app/api/sync/route";
import * as contracts from "@/lib/actions/contracts";
import * as home from "@/lib/actions/home";
import * as inventory from "@/lib/actions/inventory";
import * as items from "@/lib/actions/items";
import * as products from "@/lib/actions/products";
import * as trips from "@/lib/actions/trips";
import * as vehicles from "@/lib/actions/vehicles";
import * as wealth from "@/lib/actions/wealth";
import { setAppSetting } from "@/lib/appSettings";
import { ITEMS_CANONICAL_SETTING } from "@/lib/items/canonical";
import { MODULE_KEYS } from "@/lib/modules/registry";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
const session = vi.hoisted(() => ({ user: null as { id: string; role: string } | null }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => (session.user ? session : null)) }));

const db = setupTestDb({ resetBetweenTests: false });

type Values = Record<string, string>;
type Action = (state: null, form: FormData) => Promise<unknown>;
interface Case {
  // The records this one belongs to or links to, oldest first. The last is its parent.
  within?: string[];
  /** Every field the form sends. `links` fills in ids that are only known once they exist. */
  values: Values;
  links?: (ids: Values) => Values;
  /** What an edit sends. Every other field is sent blank, which clears it. */
  edit: Values;
  files?: string[];
  items?: true;
  create: (parentId: string) => Action;
  update?: (id: string, parentId: string) => Action;
}

const DATES = { startDate: "2026-03-01", endDate: "2027-03-01" };
const MONEY = { cost: "12.50", currency: "NZD" };
const SCAN = {
  extractionUsed: "1",
  confirmExtraction: "1",
  extractionReviewFields: JSON.stringify([{ fieldName: "currency", value: "NZD", source: "heuristic", confidence: 0.7 }]),
};
const PURCHASE = {
  description: "Kettle", manufacturer: "Acme", model: "K1", vendor: "Shop", serialNumber: "S1", barcode: "123",
  purchaseDate: "2026-03-01", warrantyEndDate: "2028-03-01", price: "99.95", currency: "NZD", notes: "Note",
  reminderDaysBefore: "14", isTaxDeductible: "on",
};

const CASES: Record<string, Case> = {
  contract: {
    within: ["property", "vehicle"],
    values: {
      ...DATES, ...MONEY, ...SCAN, title: "Power", category: "OTHER", provider: "Acme", contractNumber: "C1",
      renewalType: "MANUAL_RENEWAL", noticePeriodDays: "30", billingFrequency: "MONTHLY", status: "ACTIVE",
      contactName: "Sam", contactPhone: "123", contactEmail: "sam@example.test", notes: "Note",
      reminderDaysBefore: "14", isTaxDeductible: "on",
    },
    links: ({ property, vehicle }) => ({ propertyId: property, vehicleId: vehicle }),
    edit: { title: "Gas", category: "OTHER", provider: "Acme", renewalType: "AUTO_RENEW", currency: "NZD" },
    files: ["file"],
    create: () => contracts.createContract,
    update: (id) => contracts.updateContract.bind(null, id),
  },
  product: {
    within: ["property"],
    values: { ...PURCHASE, ...SCAN },
    links: ({ property }) => ({ propertyId: property }),
    edit: { description: "Toaster", currency: "NZD" },
    files: ["invoiceFile", "photoFile"],
    create: () => products.createProduct,
    update: (id) => products.updateProduct.bind(null, id),
  },
  item: {
    within: ["property"],
    values: { ...PURCHASE, ...SCAN, category: "APPLIANCE", location: "Kitchen", hasWarranty: "on", warrantyRegistered: "on", warrantyExtended: "on" },
    links: ({ property }) => ({ propertyId: property }),
    edit: { description: "Toaster", currency: "NZD" },
    files: ["invoiceFile", "photoFile"],
    items: true,
    create: () => items.createItem,
    update: (id) => items.updateItem.bind(null, id),
  },
  vehicle: {
    values: {
      label: "Car", make: "Acme", model: "Z", year: "2020", colour: "Red", licensePlate: "ABC", vin: "V1",
      regoExpiry: "2027-03-01", insuranceExpiry: "2027-04-01", nextServiceDue: "2027-05-01", reminderDaysBefore: "14", notes: "Note",
    },
    edit: { label: "Van" },
    create: () => vehicles.createVehicle,
    update: (id) => vehicles.updateVehicle.bind(null, id),
  },
  vehicleItem: {
    within: ["vehicle"],
    values: { ...MONEY, type: "SERVICE", title: "Service", provider: "Acme", date: "2026-03-01", notes: "Note" },
    edit: { type: "SERVICE", title: "Big service", currency: "NZD" },
    files: ["file"],
    create: (vehicleId) => vehicles.addVehicleItem.bind(null, vehicleId),
    update: (id, vehicleId) => vehicles.updateVehicleItem.bind(null, vehicleId, id),
  },
  trip: {
    values: { ...DATES, title: "Japan", destination: "Tokyo", notes: "Note" },
    edit: { title: "Korea" },
    create: () => trips.createTrip,
    update: (id) => trips.updateTrip.bind(null, id),
  },
  tripSegment: {
    within: ["trip"],
    values: {
      ...DATES, ...MONEY, type: "FLIGHT", title: "Flight", provider: "Acme", confirmationCode: "X1", location: "Gate 1",
      notes: "Note", flightNumber: "AC1", departureIata: "SYD", arrivalIata: "HND",
    },
    edit: { type: "LODGING", title: "Hotel", currency: "NZD" },
    files: ["file"],
    create: (tripId) => trips.addTripSegment.bind(null, tripId),
    update: (id, tripId) => trips.updateTripSegment.bind(null, tripId, id),
  },
  property: {
    values: {
      label: "House", street: "1 Main St", suburb: "Town", state: "NSW", postcode: "2000", country: "Australia",
      lat: "-33.8", lng: "151.2", notes: "Note", occupancyStatus: "RENTED",
    },
    edit: { label: "Flat", occupancyStatus: "VACANT" },
    create: () => home.createProperty,
    update: (id) => home.updateProperty.bind(null, id),
  },
  homeItem: {
    within: ["property"],
    values: { ...MONEY, type: "REPAIR", title: "Tap", provider: "Acme", date: "2026-03-01", isTaxDeductible: "on", notes: "Note" },
    edit: { type: "REPAIR", title: "Sink", currency: "NZD" },
    files: ["file"],
    create: (propertyId) => home.addHomeItem.bind(null, propertyId),
    update: (id, propertyId) => home.updateHomeItem.bind(null, propertyId, id),
  },
  rentalAgreement: {
    within: ["property"],
    values: {
      tenantName: "Sam", weeklyRent: "500", managementFeePercent: "5", leaseStart: "2026-03-01", leaseEnd: "2027-03-01",
      bondAmount: "2000", currency: "NZD", notes: "Note", reminderDaysBefore: "14",
    },
    edit: { weeklyRent: "550", currency: "NZD" },
    create: (propertyId) => home.createRentalAgreement.bind(null, propertyId),
    update: (id, propertyId) => home.updateRentalAgreement.bind(null, propertyId, id),
  },
  rentalStatement: {
    within: ["property"],
    values: {
      periodStart: "2026-03-01", periodEnd: "2026-03-31", statementDate: "2026-04-01", grossRent: "2000",
      managementFee: "100", otherDeductions: "50", netAmount: "1850", currency: "NZD", notes: "Note",
    },
    edit: { grossRent: "2100", currency: "NZD" },
    files: ["file"],
    create: (propertyId) => home.createRentalStatement.bind(null, propertyId),
    update: (id, propertyId) => home.updateRentalStatement.bind(null, propertyId, id),
  },
  inventoryItem: {
    within: ["product"],
    values: {
      label: "Drill", category: "TOOL", brand: "Acme", model: "D1", serialNumber: "S1", purchaseDate: "2026-03-01",
      purchasePrice: "50", currency: "NZD", location: "Shed", notes: "Note", warrantyRegistered: "on", warrantyExtended: "on",
    },
    links: ({ product }) => ({ warrantyProductId: product }),
    edit: { label: "Saw", category: "TOOL", currency: "NZD" },
    files: ["file"],
    create: () => inventory.createInventoryItem,
    update: (id) => inventory.updateInventoryItem.bind(null, id),
  },
  portfolio: {
    values: { name: "Shares", description: "Long term", currency: "NZD", costMethod: "AVERAGE" },
    edit: { name: "Funds", currency: "NZD", costMethod: "FIFO" },
    create: () => wealth.createPortfolio,
    update: (id) => wealth.updatePortfolio.bind(null, id),
  },
  holding: {
    within: ["portfolio"],
    values: { ticker: "abc", name: "Abc Ltd", assetClass: "ETF", exchange: "NZX" },
    edit: { ticker: "abd", assetClass: "SHARE" },
    create: (portfolioId) => wealth.createHolding.bind(null, portfolioId),
    update: (id, portfolioId) => wealth.updateHolding.bind(null, portfolioId, id),
  },
  trade: {
    within: ["portfolio", "holding"],
    values: { type: "BUY", date: "2026-03-01", units: "10", pricePerUnit: "5", fees: "1", currency: "NZD", fxRate: "0.9", notes: "Note" },
    edit: { type: "BUY", date: "2026-03-02", units: "11", pricePerUnit: "6", currency: "NZD" },
    files: ["file"],
    create: (holdingId) => wealth.createTrade.bind(null, holdingId),
    update: (id, holdingId) => wealth.updateTrade.bind(null, holdingId, id),
  },
  propertyValuation: {
    within: ["property"],
    values: { valuedAt: "2026-03-01", value: "900000", currency: "NZD", source: "Agent", notes: "Note" },
    edit: {},
    create: (propertyId) => wealth.createPropertyValuation.bind(null, propertyId),
  },
};

const pdf = (name: string) => new File(["%PDF-1.4\n%%EOF\n"], name, { type: "application/pdf" });

async function saveOnline(action: Action, values: Values, files: string[] = []) {
  const form = new FormData();
  for (const [name, value] of Object.entries(values)) form.append(name, value);
  for (const name of files) form.append(name, pdf(`${name}.pdf`));
  const state = (await action(null, form)) as { error?: string } | undefined;
  expect(state?.error).toBeUndefined();
}

async function saveThroughSync(op: Record<string, unknown>, files: string[] = []) {
  const body = new FormData();
  body.append("operations", JSON.stringify([{ id: "op-1", ...op }]));
  for (const name of files) body.append(`file:op-1:${name}`, pdf(`${name}.pdf`));
  const response = await POST(new NextRequest("http://localhost/api/sync", { method: "POST", body }));
  expect((await response.json()).results).toEqual([{ id: "op-1", success: true }]);
}

async function onlyId(entity: string) {
  // Each entity is named after its Prisma model.
  const model = db.prisma[entity as "contract"];
  const rows = await model.findMany({ select: { id: true } });
  expect(rows, entity).toHaveLength(1);
  return rows[0].id;
}

// Every row of every table. Generated ids and the time of the save differ
// between two runs, so ids become the order they first appear in, and times
// from this run become "now".
async function everythingSaved() {
  const tables = await db.prisma.$queryRawUnsafe<{ name: string }[]>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%document_search_fts%'
     AND name NOT IN ('_prisma_migrations', 'sync_operation_receipts') ORDER BY name`,
  );
  const ids = new Map<string, string>();
  const stable = (value: unknown): unknown => {
    if (typeof value === "bigint") return Number(value);
    if (value instanceof Date || (typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value))) {
      return Math.abs(Date.now() - new Date(value).getTime()) < 10 * 60_000 ? "now" : new Date(value).toISOString();
    }
    if (typeof value !== "string") return value;
    return value.replace(/\bc[a-z0-9]{24}\b|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, (id) => {
      if (!ids.has(id)) ids.set(id, `id ${ids.size + 1}`);
      return ids.get(id)!;
    });
  };
  const saved: Record<string, unknown[]> = {};
  for (const { name } of tables) {
    const rows = await db.prisma.$queryRawUnsafe<Record<string, unknown>[]>(`SELECT * FROM "${name}" ORDER BY rowid`);
    if (rows.length > 0) saved[name] = rows.map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, stable(value)])));
  }
  return saved;
}

/** A fresh household holding the records `test` belongs to. Returns their ids. */
async function startAgain(test: Case) {
  await resetTestDb();
  const user = await createTestUser({ name: "Sam", email: "sam@example.test" });
  session.user = { id: user.id, role: "MEMBER" };
  for (const key of MODULE_KEYS) await setModuleEnabled(key, true);
  if (test.items) await setAppSetting(ITEMS_CANONICAL_SETTING, "1");
  const ids: Values = {};
  let parentId = "";
  for (const entity of test.within ?? []) {
    const { create, values } = CASES[entity];
    await saveOnline(create(parentId), values);
    parentId = ids[entity] = await onlyId(entity);
  }
  return { parentId, values: { ...test.values, ...test.links?.(ids) } };
}

beforeEach(() => vi.clearAllMocks());

describe.each(Object.entries(CASES))("%s", (entity, test) => {
  it("is created the same offline as online", async () => {
    const online = await startAgain(test);
    await saveOnline(test.create(online.parentId), online.values, test.files);
    const expected = await everythingSaved();

    const offline = await startAgain(test);
    await saveThroughSync({ entity, operation: "create", parentId: offline.parentId, formValues: offline.values }, test.files);
    expect(await everythingSaved()).toEqual(expected);
  });

  it.runIf(test.update)("is edited the same offline as online", async () => {
    const edited = async (save: (id: string, parentId: string, values: Values) => Promise<void>) => {
      const { parentId, values } = await startAgain(test);
      await saveOnline(test.create(parentId), values);
      const blank = Object.fromEntries(Object.keys(values).filter((name) => values[name] !== "on").map((name) => [name, name in SCAN ? values[name] : ""]));
      await save(await onlyId(entity), parentId, { ...blank, ...test.edit });
      return everythingSaved();
    };
    const expected = await edited((id, parentId, values) => saveOnline(test.update!(id, parentId), values));
    expect(await edited((entityId, parentId, formValues) => saveThroughSync({ entity, operation: "update", entityId, parentId, formValues }))).toEqual(expected);
  });

  // So a field added to a record is compared too, rather than left out of both.
  it("fills in every field of the form", () => {
    const ids = { property: "p", vehicle: "v", product: "w" };
    const sent = { ...test.values, ...test.links?.(ids) };
    expect(Object.keys(ENTITY_SYNC_CONFIGS[entity].schema!.shape).filter((field) => !(field in sent))).toEqual([]);
  });
});

it("covers every kind of record that can be saved offline", () => {
  const saved = Object.keys(ENTITY_SYNC_CONFIGS).filter((entity) => ENTITY_SYNC_CONFIGS[entity].create);
  expect(Object.keys(CASES).sort()).toEqual(saved.sort());
});
