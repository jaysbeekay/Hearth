import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { createClient, type InValue } from "@libsql/client";
import { ADMIN_EMAIL, DATABASE_URL, FIXTURES_FILE, type Fixtures } from "./env";

// One record of every kind, written straight to the database, and the path of
// every signed-in page, for checks that have to look at all of them. Items
// (/items) are left out: they're hidden behind ITEMS_PREVIEW. /settings/app and /settings/webhooks only redirect.

const DAY = 86_400_000;
const inDays = (days: number) => new Date(Date.now() + days * DAY).toISOString();

export async function seedEveryPage(): Promise<string[]> {
  const db = createClient({ url: DATABASE_URL });
  const now = new Date().toISOString();
  const insert = async (table: string, row: Record<string, InValue>) => {
    const values: Record<string, InValue> = { id: randomUUID(), ...row };
    const columns = Object.keys(values);
    await db.execute({
      sql: `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
      args: Object.values(values),
    });
    return String(values.id);
  };
  try {
    const { rows } = await db.execute({ sql: "SELECT id FROM users WHERE email = ?", args: [ADMIN_EMAIL] });
    const createdById = String(rows[0].id);
    const owned = { createdById, updatedAt: now };
    const file = () => ({ filename: "Every page.pdf", storedName: `${randomUUID()}.pdf`, mimeType: "application/pdf", size: 1024 });

    const property = await insert("properties", { ...owned, label: "Every page home", street: "1 Hearth Street", isRented: 1, occupancyStatus: "RENTED" });
    const homeItem = await insert("home_items", { propertyId: property, type: "REPAIR", title: "Every page repair", date: inDays(-40), cost: 1234567.89, updatedAt: now });
    const agreement = await insert("rental_agreements", { propertyId: property, tenantName: "Every page tenant", weeklyRent: 500, leaseStart: inDays(-100), leaseEnd: inDays(200), updatedAt: now });
    const statement = await insert("rental_statements", { propertyId: property, statementDate: inDays(-10), grossRent: 2000, netAmount: 1800, updatedAt: now });

    const vehicle = await insert("vehicles", { ...owned, label: "Every page car", make: "Toyota", licensePlate: "HEARTH", regoExpiry: inDays(12) });
    const vehicleItem = await insert("vehicle_items", { vehicleId: vehicle, type: "SERVICE", title: "Every page service", date: inDays(-30), cost: 1234567.89, updatedAt: now });

    const contract = await insert("contracts", {
      ...owned, title: "Every page contract", category: "CAR_INSURANCE", provider: "Every page insurer", contractNumber: "EP-1", contactPhone: "03 9000 0000",
      contactEmail: "help@example.com", endDate: inDays(10), cost: 89, billingFrequency: "MONTHLY", vehicleId: vehicle, notes: "Paid by card.",
    });
    const older = await insert("documents", { contractId: contract, ...file(), filename: "Every page, last year.pdf" });
    await insert("documents", { contractId: contract, ...file(), supersedesId: older, category: "POLICY" });
    await insert("contracts", { ...owned, title: "Every page deleted contract", category: "OTHER", provider: "Every page", deletedAt: now });
    // Expired, so its Dashboard row has every button.
    await insert("contracts", { ...owned, title: "Every page expired contract", category: "OTHER", provider: "Every page", endDate: inDays(-5) });
    const review = await insert("contracts", { ...owned, title: `Every page contract to review ${randomUUID()}`, category: "OTHER", provider: "Every page", extractionPending: 1 });
    await insert("extraction_review_fields", {
      ownerType: "CONTRACT", ownerId: review, contractId: review, fieldName: "provider", value: "Every page", source: "heuristic", confidence: 0.8, updatedAt: now,
    });

    const product = await insert("products", { ...owned, description: "Every page laptop", vendor: "Tech Store", purchaseDate: inDays(-300), warrantyEndDate: inDays(20), price: 2400 });
    await insert("product_documents", { productId: product, ...file() });
    const inventory = await insert("inventory_items", { ...owned, label: "Every page camera", category: "ELECTRONICS", purchasePrice: 900, warrantyProductId: product });

    const portfolio = await insert("portfolios", { ...owned, name: "Every page portfolio" });
    const holding = await insert("holdings", { portfolioId: portfolio, ticker: "EVRY", name: "Every page shares", updatedAt: now });
    const trade = await insert("trades", { holdingId: holding, type: "BUY", date: inDays(-60), units: 10, pricePerUnit: 5, updatedAt: now });

    await insert("inbox_documents", { ...file(), uploadedById: createdById, guessedType: "CONTRACT" });
    await insert("mcp_import_proposals", {
      kind: "PRODUCT", tokenLabel: "every-page", summary: "Every page kettle", data: JSON.stringify({ description: "Every page kettle" }),
    });

    // An Assistant and document extraction that are set up, and a past conversation.
    for (const [key, value] of [["assistant.enabled", "true"], ["chat.provider", "OLLAMA"], ["ai.provider", "OLLAMA"]]) {
      await db.execute({
        sql: `INSERT INTO app_settings ("key", "value", "updatedAt") VALUES (?, ?, ?) ON CONFLICT ("key") DO UPDATE SET "value" = excluded."value", "encrypted" = 0`,
        args: [key, value, now],
      });
    }
    await insert("chat_threads", { createdById, title: "Every page conversation", updatedAt: now });

    const { tripAId: trip } = JSON.parse(fs.readFileSync(FIXTURES_FILE, "utf8")) as Fixtures;
    const segments = await db.execute({ sql: "SELECT id FROM trip_segments WHERE tripId = ?", args: [trip] });
    const wealth = `/wealth/portfolios/${portfolio}`;

    return [
      "/dashboard", "/calendar", "/reminders", "/review", "/spend", "/help", "/assistant", "/import",
      "/documents", "/documents/inbox", "/documents/imports",
      "/contracts", "/contracts/new", `/contracts/${contract}`, `/contracts/${review}`, `/contracts/${contract}/edit`, `/contracts/${contract}/renew`,
      "/products", "/products/new", `/products/${product}`, `/products/${product}/edit`,
      "/vehicles", "/vehicles/new", `/vehicles/${vehicle}`, `/vehicles/${vehicle}/edit`, `/vehicles/${vehicle}/items/new`, `/vehicles/${vehicle}/items/${vehicleItem}/edit`,
      "/home", "/home/new", `/home/${property}`, `/home/${property}/edit`, `/home/${property}/items/new`, `/home/${property}/items/${homeItem}/edit`,
      `/home/${property}/rental`, `/home/${property}/rental/agreements/new`, `/home/${property}/rental/agreements/${agreement}/edit`,
      `/home/${property}/rental/statements/new`, `/home/${property}/rental/statements/${statement}/edit`,
      "/inventory", "/inventory/new", `/inventory/${inventory}`, `/inventory/${inventory}/edit`,
      "/travel", "/travel/new", `/travel/${trip}`, `/travel/${trip}/edit`, `/travel/${trip}/segments/new`, `/travel/${trip}/segments/${segments.rows[0].id}/edit`,
      "/wealth", "/wealth/portfolios", "/wealth/portfolios/new", wealth, `${wealth}/edit`, `${wealth}/import`, `${wealth}/holdings/new`,
      `${wealth}/holdings/${holding}`, `${wealth}/holdings/${holding}/edit`, `${wealth}/holdings/${holding}/trades/new`, `${wealth}/holdings/${holding}/trades/${trade}/edit`,
      "/settings",
      ...["ai", "backups", "household", "ingestion", "integrations", "modules", "passkeys", "reminders", "security", "trash", "users"].map((page) => `/settings/${page}`),
    ];
  } finally {
    db.close();
  }
}
