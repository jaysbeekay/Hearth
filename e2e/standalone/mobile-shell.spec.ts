import { createClient } from "@libsql/client";
import { expect, test } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { axeViolations } from "../axe";
import { colourLook, filledPrimaryButtons, switchMode } from "./buttons";
import { tooSmallHitAreas } from "./hitArea";

const shellUrl = pathToFileURL(`${process.cwd()}/ios-shell/www/index.html`).toString();

test.beforeEach(async ({ page }, testInfo) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") pageErrors.push(message.text());
  });

  await page.addInitScript(() => {
    // A seed puts test flags, preferences, files and rows in place before the
    // app starts (see reloadStandalone). It travels in window.name, which
    // survives a reload synchronously; file:// localStorage written just
    // before a reload is not always there after it. The flags go in first,
    // since the fixture rows below read them.
    let seed: { local?: Record<string, string>; preferences?: Record<string, string>; files?: Record<string, string>; rows?: Record<string, unknown[]> } | null = null;
    try {
      seed = window.name.startsWith("hearth-test-seed:") ? JSON.parse(window.name.slice("hearth-test-seed:".length)) : null;
    } catch {
      seed = null;
    }
    window.name = "";
    for (const [key, value] of Object.entries(seed?.local ?? {})) localStorage.setItem(key, value);
    // Fixture flags ("hearth-test-*") come from the page URL's query string,
    // set by reloadWithTestFlags, or from localStorage: a seed's flags (above)
    // and flags a test sets on the open page without reloading.
    const testFlag = (key: string) => new URLSearchParams(location.search).get(key) ?? localStorage.getItem(key);
    const preferences = new Map<string, string>();
    const sqliteRuns: { statement: string; values: unknown[]; transaction?: boolean }[] = [];
    const scheduledNotifications: unknown[] = [];
    // Hearth's entries in Android's notification settings (#1205).
    const reminderChannels = new Set<string>();
    let notificationTapped: ((action: { notification: unknown }) => void) | null = null;
    const fileWrites: { directory?: string; path?: string; data?: string }[] = [];
    const fileDeletes: { directory?: string; path?: string }[] = [];
    // Files written through the Filesystem mock, by "DIRECTORY:path" (#226).
    const files = new Map<string, string>();
    // When each file was last written, for Filesystem.readdir's mtime.
    const fileTimes = new Map<string, number>();
    // Every Share.share call, with the text of each shared file at the time.
    const shares: { files: string[]; contents: (string | null)[] }[] = [];
    const backupExclusions: string[][] = [];
    // Folder removals, backup exclusions and staged-file writes, in order (#492).
    const folderEvents: { op: string; path?: string; paths?: string[]; ifExists?: boolean }[] = [];
    // Every Dialog, Action Sheet and Haptics call (#950).
    const nativeCalls: { plugin: string; options: unknown }[] = [];
    // A file another app sent to Hearth (HearthSharePlugin, #1112), for the
    // tests that set "hearth-test-shared-file": the file waiting at launch
    // ("none" for nothing yet), and every call the shell makes.
    type SharedFile = { id?: string; name?: string; mimeType?: string; data?: string; error?: string };
    const sharedFiles: Record<string, SharedFile> = {
      pdf: { name: "warranty.pdf", mimeType: "application/pdf", data: btoa("%PDF-1.7\n% from an email\n") },
      "too-large": { error: "too-large" },
      empty: { name: "empty.pdf", mimeType: "application/pdf", data: "" },
      "not-a-document": { name: "notes.pdf", mimeType: "application/pdf", data: btoa("just some text") },
    };
    let sharedFileCount = 0;
    const sharedFileNamed = (name: string): SharedFile | null => (sharedFiles[name] ? { id: `shared-${(sharedFileCount += 1)}`, ...sharedFiles[name] } : null);
    let sharedFile = sharedFileNamed(testFlag("hearth-test-shared-file") === "two" ? "pdf" : testFlag("hearth-test-shared-file") ?? "");
    let sharedFileArrived: (() => void) | null = null;
    const sharedFileCalls: string[] = [];
    let sharedFileClearFails = false;
    let renames = 0;
    const fileKey = (args: { directory?: string; path?: string }) => `${args.directory ?? ""}:${args.path ?? ""}`;
    // See Filesystem.stat in the mock.
    let strictFiles = false;
    const rowsByTable: Record<string, unknown[]> = {
      local_profile: [
        {
          id: "local",
          display_name: "Hearth standalone",
          default_currency: "AUD",
          created_at: "2099-01-01T00:00:00.000Z",
          updated_at: "2099-01-01T00:00:00.000Z",
          version: 1,
        },
      ],
      contracts: [
        {
          id: "contract-1",
          title: "Broadband Plan",
          category: "UTILITIES",
          provider: "Fibre Co",
          contract_number: "BB-123",
          end_date: "2099-06-30",
          cost: 89,
          currency: "AUD",
          billing_frequency: "MONTHLY",
          status: "ACTIVE",
          reminder_days_before: "30,14,7,1",
          extraction_pending: 1,
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      // #353 — Broadband Plan's previous Term.
      contract_terms: [
        {
          id: "term-1",
          contract_id: "contract-1",
          start_date: "2097-07-01",
          end_date: "2098-06-30",
          cost: 80,
          currency: "AUD",
          billing_frequency: "MONTHLY",
          document_id: "document-contract-2097",
          created_at: "2098-06-20T00:00:00.000Z",
        },
      ],
      products: [
        {
          id: "product-1",
          description: "Laptop",
          manufacturer: "Example",
          model: "Pro 14",
          vendor: "Tech Store",
          warranty_end_date: "2099-03-15",
          price: 2400,
          currency: "AUD",
          reminder_days_before: "30,14,7,1",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      vehicles: [
        {
          id: "vehicle-1",
          label: "Family Car",
          make: "Toyota",
          model: "RAV4",
          license_plate: "HEARTH",
          rego_expiry: "2099-04-20",
          insurance_expiry: "2099-05-20",
          next_service_due: "2099-06-01",
          reminder_days_before: "30,14,7,1",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      vehicle_items: [
        {
          id: "vehicle-item-1",
          vehicle_id: "vehicle-1",
          type: "SERVICE",
          title: "Annual service",
          provider: "Local Mechanic",
          date: "2099-01-15",
          cost: 450,
          currency: "AUD",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      properties: [
        {
          id: "property-1",
          label: "Home",
          street: "1 Hearth Street",
          suburb: "Melbourne",
          state: "VIC",
          country: "Australia",
          occupancy_status: "OWNER_OCCUPIED",
          // Rental tracking on, so its current Tenancy's lease end gets Reminders (#388).
          is_rented: 1,
          estimated_value: 900000,
          currency: "AUD",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      home_items: [
        {
          id: "home-item-1",
          property_id: "property-1",
          type: "INSURANCE",
          title: "Home insurance",
          provider: "Safe Home",
          date: "2099-02-01",
          cost: 1200,
          currency: "AUD",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      rental_agreements: [
        {
          id: "rental-agreement-1",
          property_id: "property-1",
          tenant_name: "Alex Tenant",
          weekly_rent: 650,
          management_fee_percent: 7.5,
          lease_start: "2099-01-01",
          lease_end: "2099-12-31",
          bond_amount: 2600,
          currency: "AUD",
          notes: "Baseline lease",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      rental_statements: [
        {
          id: "rental-statement-1",
          property_id: "property-1",
          period_start: "2099-01-01",
          period_end: "2099-01-31",
          statement_date: "2099-02-01",
          gross_rent: 2600,
          management_fee: 195,
          other_deductions: 30,
          net_amount: 2375,
          currency: "AUD",
          notes: "January statement",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      inventory_items: [
        {
          id: "inventory-1",
          label: "Camera",
          category: "ELECTRONICS",
          brand: "Example",
          model: "X100",
          purchase_price: 1800,
          currency: "AUD",
          location: "Office",
          warranty_product_id: "product-1",
          warranty_registered: 1,
          warranty_extended: 0,
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      trips: [
        {
          id: "trip-1",
          title: "Japan Holiday",
          destination: "Tokyo",
          start_date: "2099-09-01",
          end_date: "2099-09-14",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      trip_segments: [
        {
          id: "trip-segment-1",
          trip_id: "trip-1",
          type: "FLIGHT",
          title: "Flight to Tokyo",
          provider: "Example Air",
          confirmation_code: "TOKYO1",
          start_date: "2099-09-01",
          cost: 1600,
          currency: "AUD",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      portfolios: [
        {
          id: "portfolio-1",
          name: "Family Portfolio",
          description: "Long-term investments",
          currency: "AUD",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      holdings: [
        {
          id: "holding-1",
          portfolio_id: "portfolio-1",
          ticker: "VAS",
          name: "Vanguard Australian Shares",
          asset_class: "ETF",
          exchange: "XASX",
          units: 10,
          average_price: 90,
          market_price: 100,
          currency: "AUD",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      trades: [
        {
          id: "trade-1",
          portfolio_id: "portfolio-1",
          holding_id: "holding-1",
          ticker: "VAS",
          type: "BUY",
          trade_date: "2099-01-05",
          units: 10,
          price_per_unit: 90,
          fees: 9.5,
          currency: "AUD",
          updated_at: "2099-01-01T00:00:00.000Z",
        },
      ],
      documents: [
        {
          id: "document-1",
          owner_type: "vehicle",
          owner_id: "vehicle-1",
          filename: "insurance.pdf",
          storage_key: "insurance.pdf",
          mime_type: "application/pdf",
          size: 1024,
          sha256: "duplicate-hash",
          important: 0,
          is_head: 1,
          uploaded_at: "2099-01-01T00:00:00.000Z",
        },
        // #455 — Documents for the Trash tests, picked by
        // the "hearth-test-doc-versions" flag (see docVersionRows).
        ...docVersionRows(testFlag("hearth-test-doc-versions") ?? ""),
        // #353 — Broadband Plan's paperwork: the prior Term's (linked to
        // term-1), the current policy, and a newer receipt. Only for the
        // tests that ask (withContractDocuments), since the document tests
        // count what's listed.
        ...(testFlag("hearth-test-contract-documents") !== "1" ? [] : [
          ["document-contract-2097", "broadband-2097.pdf", "POLICY", "2097-07-01T00:00:00.000Z"],
          ["document-contract-2098", "broadband-2098.pdf", "POLICY", "2098-07-01T00:00:00.000Z"],
          ["document-contract-receipt", "broadband-receipt.pdf", "RECEIPT", "2099-01-02T00:00:00.000Z"],
        ].map(([id, filename, kind, uploadedAt]) => ({
          id,
          owner_type: "contract",
          owner_id: "contract-1",
          filename,
          storage_key: filename,
          mime_type: "application/pdf",
          size: 1024,
          kind,
          important: 0,
          is_head: 1,
          uploaded_at: uploadedAt,
        }))),
      ],
      inbox_documents: [
        {
          id: "inbox-1",
          filename: "receipt.pdf",
          storage_key: "receipt.pdf",
          mime_type: "application/pdf",
          size: 2048,
          status: "POSSIBLE_DUPLICATE",
          sha256: "duplicate-hash",
          uploaded_at: "2099-01-02T00:00:00.000Z",
        },
      ],
      reminder_delivery_logs: [
        {
          id: "reminder-log-1",
          owner_type: "PRODUCT",
          owner_id: "product-1",
          field: "",
          channel: "local",
          threshold_days: 30,
          status: "SCHEDULED",
          sent_at: "2099-02-13T00:00:00.000Z",
        },
      ],
    };
    // "hearth-test-no-properties": the Home module is on but has no
    // Properties yet, so the warranty form shows its "add one" hint (#616).
    if (testFlag("hearth-test-no-properties")) rowsByTable.properties = [];
    // "hearth-test-empty-db": a freshly unlocked phone with no records yet,
    // only the profile row every install has (#491).
    if (testFlag("hearth-test-empty-db")) {
      for (const table of Object.keys(rowsByTable)) if (table !== "local_profile") rowsByTable[table] = [];
    }

    // #455 — Broadband Plan's three-version Document (v1 <- v2 <- v3), and
    // variations on it. "1": all live. "middle": v2 in Trash. "expired":
    // v1 <- v2 <- v3 <- v4 with v2 and v3 both past retention in Trash and a
    // fresh Trash entry. "many": 25 expired Trash entries. "cycle": two live
    // versions that each supersede the other. "tip": a trashed newer version
    // on the vehicle's document.
    function docVersionRows(mode: string) {
      const base = { owner_type: "contract", owner_id: "contract-1", mime_type: "application/pdf", size: 1024, important: 0, deleted_at: null as string | null };
      const version = (id: string, supersedesId: string | null, uploadedAt: string, extra: Record<string, unknown> = {}) => ({
        ...base,
        id,
        filename: `${id.replace("version-", "lease-v")}.pdf`,
        storage_key: `${id.replace("version-", "lease-v")}.pdf`,
        supersedes_id: supersedesId,
        is_head: 0,
        uploaded_at: uploadedAt,
        ...extra,
      });
      if (mode === "1" || mode === "middle") {
        return [
          version("version-1", null, "2099-01-01T00:00:00.000Z"),
          version("version-2", "version-1", "2099-01-02T00:00:00.000Z", { deleted_at: mode === "middle" ? "2099-01-04T00:00:00.000Z" : null }),
          version("version-3", "version-2", "2099-01-03T00:00:00.000Z", { is_head: 1 }),
        ];
      }
      if (mode === "shared") {
        // A trashed version whose file a live duplicate import still uses.
        return [
          version("version-1", null, "2099-01-01T00:00:00.000Z", { is_head: 1 }),
          version("version-2", null, "2099-01-02T00:00:00.000Z", { deleted_at: "2099-01-04T00:00:00.000Z" }),
          { ...base, id: "copy-of-2", filename: "lease-copy.pdf", storage_key: "lease-v2.pdf", supersedes_id: null, is_head: 1, uploaded_at: "2099-01-03T00:00:00.000Z" },
        ];
      }
      if (mode === "expired") {
        return [
          version("version-1", null, "2099-01-01T00:00:00.000Z"),
          version("version-2", "version-1", "2099-01-02T00:00:00.000Z", { deleted_at: "2099-01-10T00:00:00.000Z" }),
          version("version-3", "version-2", "2099-01-03T00:00:00.000Z", { deleted_at: "2099-01-10T12:00:00.000Z" }),
          version("version-4", "version-3", "2099-01-20T00:00:00.000Z", { is_head: 1 }),
          // Trashed at the newest moment in the database: never past retention.
          { ...base, id: "fresh-trash", filename: "fresh-trash.pdf", storage_key: "fresh-trash.pdf", supersedes_id: null, is_head: 1, uploaded_at: "2099-01-05T00:00:00.000Z", deleted_at: "2099-01-20T00:00:00.000Z" },
        ];
      }
      if (mode === "many") {
        return [
          version("version-live", null, "2099-02-20T00:00:00.000Z", { is_head: 1 }),
          ...Array.from({ length: 25 }, (_, index) => ({
            ...base,
            id: `trash-${String(index).padStart(2, "0")}`,
            filename: `trash-${index}.pdf`,
            storage_key: `trash-${index}.pdf`,
            supersedes_id: null,
            is_head: 1,
            uploaded_at: `2099-01-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`,
            deleted_at: `2099-01-${String(index + 1).padStart(2, "0")}T06:00:00.000Z`,
          })),
        ];
      }
      if (mode === "cycle") {
        return [
          version("version-1", "version-2", "2099-01-01T00:00:00.000Z"),
          version("version-2", "version-1", "2099-01-02T00:00:00.000Z"),
        ];
      }
      if (mode === "tip") {
        return [{
          ...base,
          owner_type: "vehicle",
          owner_id: "vehicle-1",
          id: "document-1b",
          filename: "insurance-2.pdf",
          storage_key: "insurance-2.pdf",
          sha256: "other-hash",
          supersedes_id: "document-1",
          is_head: 0,
          uploaded_at: "2099-01-02T00:00:00.000Z",
          deleted_at: "2099-01-03T00:00:00.000Z",
        }];
      }
      return [];
    }

    function rowsFor(statement: string, values: unknown[] = []) {
      const match = statement.match(/FROM\s+([a-z_]+)/i);
      if (!match) return [];
      const table = match[1];
      const rows = rowsByTable[table] ?? [];
      const metadataKey = table === "schema_metadata" ? /key = '([a-z_]+)'/.exec(statement)?.[1] : undefined;
      if (metadataKey) return (rows as { key?: unknown }[]).filter((row) => row.key === metadataKey);
      // The Items' switch-over marker, and the Items in use (#380).
      if (table === "items" && /deleted_at IS NULL/i.test(statement)) {
        const byId = /WHERE id = \?/i.test(statement);
        return (rows as { id?: unknown; deleted_at?: string | null }[]).filter((row) => !row.deleted_at && (!byId || row.id === values[0]));
      }
      if (table === "documents") {
        // Each clause narrows the rows, like the WHERE it mirrors.
        let documents = rows as { id?: string; deleted_at?: string | null; storage_key?: string; uploaded_at?: string }[];
        let next = 0;
        if (/WHERE id = \?/i.test(statement)) {
          const wanted = values[next++];
          documents = documents.filter((row) => row.id === wanted);
        }
        if (/storage_key = \?/i.test(statement)) {
          const key = values[next++];
          documents = documents.filter((row) => row.storage_key === key);
        }
        if (/AND id <> \?/i.test(statement)) {
          const id = values[next++];
          documents = documents.filter((row) => row.id !== id);
        }
        if (/deleted_at IS NOT NULL/i.test(statement)) documents = documents.filter((row) => row.deleted_at);
        else if (/deleted_at IS NULL/i.test(statement)) documents = documents.filter((row) => !row.deleted_at);
        if (/deleted_at < \?/i.test(statement)) {
          const cutoff = String(values[next++]);
          documents = documents.filter((row) => (row.deleted_at ?? "") < cutoff);
        }
        if (/ORDER BY uploaded_at DESC/i.test(statement)) documents = [...documents].sort((a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at)));
        if (/LIMIT \?/i.test(statement)) documents = documents.slice(0, Number(values[next++]));
        return documents;
      }
      if (table === "inbox_documents" && /WHERE id = \?/i.test(statement)) {
        return (rows as { id?: string; deleted_at?: string | null }[]).filter((row) => row.id === values[0] && (!/deleted_at IS NULL/i.test(statement) || !row.deleted_at));
      }
      if (table === "inbox_documents" && /storage_key = \?/i.test(statement)) {
        return (rows as { storage_key?: string; deleted_at?: string | null }[]).filter((row) => row.storage_key === values[0] && (!/deleted_at IS NULL/i.test(statement) || !row.deleted_at));
      }
      if (table === "holdings" && /portfolio_id\s*=\s*\?/i.test(statement) && /ticker\s*=\s*\?/i.test(statement)) {
        const [portfolioId, ticker] = values;
        return rows.filter((row) => {
          const holding = row as { portfolio_id?: string; ticker?: string };
          return holding.portfolio_id === portfolioId && holding.ticker === ticker;
        });
      }
      if (table === "trades" && /holding_id\s*=\s*\?/i.test(statement) && /trade_date\s*=\s*\?/i.test(statement)) {
        const [holdingId, tradeDate, type, units, pricePerUnit] = values;
        return rows.filter((row) => {
          const trade = row as { holding_id?: string; trade_date?: string; type?: string; units?: number; price_per_unit?: number };
          return trade.holding_id === holdingId && trade.trade_date === tradeDate && trade.type === type && trade.units === units && trade.price_per_unit === pricePerUnit;
        });
      }
      return rows;
    }

    // Applies the statements the tests follow across renders to the rows. A
    // Document statement that matches none of the patterns throws, so a new
    // statement shape can't silently do nothing (#455).
    function applyStatement(statement: string, values: unknown[]) {
      const sql = statement.trim();
      // A Replace restore clears each table, then writes the backup's rows (#226).
      const clearTable = /^DELETE FROM ([a-z_]+)$/i.exec(sql);
      if (clearTable) {
        rowsByTable[clearTable[1]] = [];
        return;
      }
      // A staged Item no record stands behind any more (#380).
      if (/^DELETE FROM items WHERE id = \?$/i.test(sql)) {
        rowsByTable.items = ((rowsByTable.items ?? []) as { id?: unknown }[]).filter((row) => row.id !== values[0]);
        return;
      }
      const restoreRow = /^INSERT OR REPLACE INTO ([a-z_]+) \(([^)]+)\) VALUES/i.exec(sql);
      // The Items' switch-over marker (#380).
      if (restoreRow?.[1] === "schema_metadata" && /'items_switched_on'/.test(sql)) {
        rowsByTable.schema_metadata = [...(rowsByTable.schema_metadata ?? []), { key: "items_switched_on", value: "1" }];
        return;
      }
      // schema_metadata rows by key: a restore's commit marker (#226), the
      // new-phone offer's "Start fresh" (#491).
      const metadataKey = restoreRow?.[1] === "schema_metadata" ? /VALUES \('([a-z_]+)', \?\)/.exec(sql)?.[1] : undefined;
      if (metadataKey) {
        rowsByTable.schema_metadata = [...((rowsByTable.schema_metadata ?? []) as { key?: unknown }[]).filter((row) => row.key !== metadataKey), { key: metadataKey, value: values[0] }];
        return;
      }
      if (restoreRow && !["documents", "local_profile", "schema_metadata"].includes(restoreRow[1])) {
        const columns = restoreRow[2].split(",").map((column) => column.trim());
        const row = Object.fromEntries(columns.map((column, index) => [column, values[index]]));
        rowsByTable[restoreRow[1]] = [...((rowsByTable[restoreRow[1]] ?? []) as { id?: unknown }[]).filter((candidate) => candidate.id !== row.id), row];
        return;
      }
      // Tenancy edits and deletes land in the rows, so a resync of local
      // Reminders sees them (#388); a deleted contract goes too (#455), and
      // so does archiving a Vehicle or Property (#355); a saved contract's link (#456).
      const rowUpdate = /^UPDATE (rental_agreements|contracts|products|vehicles|properties|items) SET (.+) WHERE id = \?$/i.exec(sql);
      if (rowUpdate && (!["contracts", "products"].includes(rowUpdate[1]) || /deleted_at = \?|vehicle_id = \?|snoozed_until = \?|last_cost_review_at = \?|^status = \?|^category = \?/.test(rowUpdate[2]))) {
        const table = rowUpdate[1];
        const id = values[values.length - 1];
        const columns = [...rowUpdate[2].matchAll(/(\w+) = \?/g)].map((m) => m[1]);
        const rows = (rowsByTable[table] ?? []) as Record<string, unknown>[];
        const row = rows.find((candidate) => candidate.id === id);
        if (row) {
          columns.forEach((column, index) => {
            row[column] = values[index];
          });
          // #243 - a Cost review answer's Undo checks the version it wrote.
          if (/last_cost_review_at = \?, last_cost_review_by = \?, updated_at = \?, version = version \+ 1/.test(rowUpdate[2])) row.version = Number(row.version) + 1;
          if (row.deleted_at) rowsByTable[table] = rows.filter((candidate) => candidate !== row);
        }
      }
      // A saved contract lands in the rows, so the next render reads back what the form wrote (#456).
      // So does a saved Item (#380).
      const contractInsert = /^INSERT INTO (contracts|items) \(([^)]+)\) VALUES \(([^)]+)\)$/i.exec(sql);
      if (contractInsert) {
        const columns = contractInsert[2].split(",").map((column) => column.trim());
        const placeholders = contractInsert[3].split(",").map((placeholder) => placeholder.trim());
        let next = 0;
        const row: Record<string, unknown> = {};
        columns.forEach((column, index) => {
          row[column] = placeholders[index] === "?" ? values[next++] : Number(placeholders[index]);
        });
        rowsByTable[contractInsert[1]] = [...(rowsByTable[contractInsert[1]] ?? []), row];
      }
      if (/^(UPDATE|DELETE FROM|INSERT( OR REPLACE)? INTO) documents\b/i.test(sql)) applyDocumentStatement(sql, values);
      // A moved Contract's Reminder attempts go to its Item (#458).
      if (sql === "UPDATE reminder_delivery_logs SET owner_type = ?, owner_id = ? WHERE owner_type = ? AND owner_id = ? AND field = ?") {
        const [ownerType, ownerId, fromType, fromId, field] = values;
        for (const log of (rowsByTable.reminder_delivery_logs ?? []) as Record<string, unknown>[]) {
          if (log.owner_type === fromType && log.owner_id === fromId && log.field === field) Object.assign(log, { owner_type: ownerType, owner_id: ownerId });
        }
      }
      if (/INSERT OR REPLACE INTO local_profile/i.test(statement) || (/INSERT OR IGNORE INTO local_profile/i.test(statement) && !rowsByTable.local_profile?.length)) {
        const [previous] = (rowsByTable.local_profile ?? []) as { created_at?: string; version?: number }[];
        // Settings bumps the version and keeps created_at; a first launch or a
        // restore writes the columns it names.
        const saved = /COALESCE/i.test(statement);
        const columns = /\(([^)]+)\)/.exec(statement)?.[1].split(",").map((column) => column.trim()) ?? [];
        const named = Object.fromEntries(columns.map((column, index) => [column, values[index]]));
        rowsByTable.local_profile = [
          {
            id: String(values[0] ?? "local"),
            display_name: String(values[1] ?? "Hearth standalone"),
            default_currency: String(values[2] ?? "AUD"),
            created_at: saved ? (previous?.created_at ?? values[4]) : named.created_at,
            updated_at: saved ? values[5] : named.updated_at,
            version: saved ? (previous?.version ?? 0) + 1 : (named.version ?? 1),
          },
        ];
      }
    }

    function applyDocumentStatement(sql: string, values: unknown[]) {
      const documents = (rowsByTable.documents ?? []) as Record<string, unknown>[];
      // The purge's two statements act only while the row is still in Trash.
      const guardedRelink = /^UPDATE documents SET supersedes_id = \?, version = version \+ 1 WHERE supersedes_id = \? AND EXISTS \(SELECT 1 FROM documents WHERE id = \? AND deleted_at IS NOT NULL\)$/i.test(sql);
      if (guardedRelink) {
        if (documents.some((row) => row.id === values[2] && row.deleted_at)) {
          for (const row of documents.filter((candidate) => candidate.supersedes_id === values[1])) row.supersedes_id = values[0];
        }
        return;
      }
      if (/^DELETE FROM documents WHERE id = \? AND deleted_at IS NOT NULL$/i.test(sql)) {
        rowsByTable.documents = documents.filter((row) => !(row.id === values[0] && row.deleted_at));
        return;
      }
      // A Warranty contract's Documents move to its Item (#458).
      if (/^UPDATE documents SET owner_type = \?, owner_id = \?, version = version \+ 1 WHERE owner_type = \? AND owner_id = \?$/i.test(sql)) {
        for (const row of documents.filter((candidate) => candidate.owner_type === values[2] && candidate.owner_id === values[3])) Object.assign(row, { owner_type: values[0], owner_id: values[1] });
        return;
      }
      const update = /^UPDATE documents SET (.+) WHERE (id|supersedes_id) = \?$/i.exec(sql);
      if (update) {
        let next = 0;
        const assignments = update[1].split(", ").map((part) => {
          const [column, expression] = part.split(" = ");
          if (expression === "?") return [column, values[next++]] as const;
          if (expression === "NULL") return [column, null] as const;
          if (/^\d+$/.test(expression)) return [column, Number(expression)] as const;
          if (expression === "version + 1") return null;
          throw new Error(`Mock: unsupported assignment in: ${sql}`);
        });
        const whereValue = values[next];
        for (const row of documents.filter((candidate) => candidate[update[2]] === whereValue)) {
          for (const assignment of assignments) if (assignment) row[assignment[0]] = assignment[1];
        }
        return;
      }
      if (/^DELETE FROM documents$/i.test(sql)) {
        rowsByTable.documents = [];
        return;
      }
      if (/^DELETE FROM documents WHERE id = \?$/i.test(sql)) {
        rowsByTable.documents = documents.filter((row) => row.id !== values[0]);
        return;
      }
      const insert = /^INSERT( OR REPLACE)? INTO documents \(([^)]+)\) VALUES \((.+)\)$/i.exec(sql);
      if (insert) {
        const columns = insert[2].split(",").map((column) => column.trim());
        const placeholders = insert[3].split(",").map((part) => part.trim());
        let next = 0;
        const row: Record<string, unknown> = { deleted_at: null };
        columns.forEach((column, index) => {
          row[column] = placeholders[index] === "?" ? values[next++] : Number(placeholders[index]);
        });
        rowsByTable.documents = [...documents.filter((candidate) => candidate.id !== row.id), row];
        return;
      }
      throw new Error(`Mock: unhandled documents statement: ${sql}`);
    }

    // "hearth-test-new-install": nothing has ever been saved on this phone.
    if (testFlag("hearth-test-new-install") === "1") for (const table of Object.keys(rowsByTable)) rowsByTable[table] = [];
    // The seed's preferences, files and rows (an interrupted restore).
    try {
      for (const [key, value] of Object.entries(seed?.preferences ?? {})) preferences.set(key, value);
      for (const [key, value] of Object.entries(seed?.files ?? {})) {
        files.set(key, value);
        // Seeded files were written long before this launch.
        fileTimes.set(key, 0);
        strictFiles = true;
      }
      for (const [table, rows] of Object.entries(seed?.rows ?? {})) rowsByTable[table] = [...(rowsByTable[table] ?? []), ...rows];
    } catch {
      // No seed.
    }
    // The phone's clipboard as the SecureClipboard plugin sees it.
    // `changeCount` goes up on every write, as UIPasteboard's does; a test
    // that bumps it stands for a copy made in another app.
    const nativeClipboard = { value: "", changeCount: 0, writes: [] as { value: string; expiresInMs?: number }[] };
    let clipboardWrittenAt: number | null = null;
    (window as Window & { Capacitor?: unknown; __hearthStandaloneTest?: unknown }).__hearthStandaloneTest = {
      nativeClipboard,
      sqliteRuns,
      scheduledNotifications,
      reminderChannels,
      tapNotification: (notification: unknown) => notificationTapped?.({ notification }),
      fileWrites,
      fileDeletes,
      files,
      fileTimes,
      shares,
      backupExclusions,
      folderEvents,
      nativeCalls,
      sharedFileCalls,
      shareFile: (name: string) => {
        sharedFile = sharedFileNamed(name);
        sharedFileArrived?.();
      },
      // The native side says again that the same file is waiting.
      sharedFileStillWaiting: () => sharedFileArrived?.(),
      failSharedFileClear: (fail: boolean) => (sharedFileClearFails = fail),
      preferences,
      get renames() {
        return renames;
      },
      rowsByTable,
      // "hearth-test-items-canonical" = "1" runs the shell with Items switched on (#380).
      itemsCanonical: testFlag("hearth-test-items-canonical") === "1",
    };
    (window as Window & { Capacitor?: unknown; __hearthStandaloneTest?: unknown }).Capacitor = {
      // "hearth-test-platform" = "android" runs the shell as on Android.
      getPlatform: () => testFlag("hearth-test-platform") ?? "ios",
      Plugins: {
        CapacitorSQLite: {
          createConnection: async () => ({}),
          open: async () => ({}),
          execute: async () => ({ changes: { changes: 0 } }),
          run: async ({ statement, values = [] }: { statement: string; values?: unknown[] }) => {
            sqliteRuns.push({ statement, values });
            applyStatement(statement, values);
            return { changes: { changes: 1 } };
          },
          query: async ({ statement, values = [] }: { statement: string; values?: unknown[] }) => {
            // "hearth-test-query-error" names text whose queries fail.
            const failing = testFlag("hearth-test-query-error");
            if (failing && statement.includes(failing)) throw new Error("Bridge timed out");
            const rows = rowsFor(statement, values) as Record<string, unknown>[];
            // The iOS plugin puts a row of column names before any results (#782).
            const ios = (testFlag("hearth-test-platform") ?? "ios") === "ios";
            return { values: ios && rows.length > 0 ? [{ ios_columns: Object.keys(rows[0]) }, ...rows] : rows };
          },
          // Recorded like run(), one entry per statement, tagged so a test
          // can tell the statements went in together.
          executeSet: async ({ set, transaction }: { set: { statement: string; values?: unknown[] }[]; transaction?: boolean }) => {
            for (const item of set) {
              sqliteRuns.push({ statement: item.statement, values: item.values ?? [], transaction });
              applyStatement(item.statement, item.values ?? []);
            }
            // "hearth-test-crash-at-commit": the app dies right after a
            // restore's transaction commits.
            if (testFlag("hearth-test-crash-at-commit") === "1" && set.some((item) => item.statement.includes("last_restore_id"))) await new Promise(() => undefined);
            // "hearth-test-reject-after-commit": the transaction commits, then
            // the bridge call fails anyway.
            if (testFlag("hearth-test-reject-after-commit") === "1" && set.some((item) => item.statement.includes("last_restore_id"))) throw new Error("Bridge timed out");
            return { changes: { changes: set.length } };
          },
          isSecretStored: async () => ({ result: true }),
          setEncryptionSecret: async () => ({}),
          isDatabase: async () => ({ result: true }),
          isDatabaseEncrypted: async () => ({ result: true }),
        },
        Preferences: {
          get: async ({ key }: { key: string }) => ({ value: preferences.get(key) ?? null }),
          set: async ({ key, value }: { key: string; value: string }) => {
            // "hearth-test-pref-set-error" names a preference key whose save fails.
            if (testFlag("hearth-test-pref-set-error") === key) throw new Error("Preferences unavailable");
            preferences.set(key, value);
          },
          remove: async ({ key }: { key: string }) => {
            preferences.delete(key);
          },
        },
        Filesystem: {
          writeFile: async (args: { directory?: string; path?: string; data?: string }) => {
            // "hearth-test-inbox-write-error": an Inbox file can't be saved.
            if (testFlag("hearth-test-inbox-write-error") && String(args.path).includes("/inbox/")) throw new Error("Disk full");
            // "hearth-test-pause-at-staging": a restore's first staged file
            // waits until the test calls __hearthResumeStaging(), so the test
            // can act while the backup is being checked (#491).
            if (testFlag("hearth-test-pause-at-staging") && String(args.path).startsWith("standalone-restore-staging/")) {
              localStorage.removeItem("hearth-test-pause-at-staging");
              await new Promise((resolve) => {
                (window as unknown as { __hearthResumeStaging?: () => void }).__hearthResumeStaging = () => resolve(undefined);
              });
            }
            fileWrites.push(args);
            if (String(args.path).startsWith("standalone-restore-staging/")) folderEvents.push({ op: "write", path: String(args.path) });
            if (String(args.path).startsWith("standalone-restore-staging/")) strictFiles = true;
            files.set(fileKey(args), args.data ?? "");
            fileTimes.set(fileKey(args), Date.now());
            return {};
          },
          appendFile: async (args: { directory?: string; path?: string; data?: string }) => {
            if (String(args.path).startsWith("standalone-restore-staging/")) folderEvents.push({ op: "write", path: String(args.path) });
            if (String(args.path).startsWith("standalone-restore-staging/")) strictFiles = true;
            // "hearth-test-append-error": appends fail (a full disk mid-export).
            if (testFlag("hearth-test-append-error") && String(args.path).startsWith("hearth-backups/")) throw new Error("Disk full");
            files.set(fileKey(args), (files.get(fileKey(args)) ?? "") + (args.data ?? ""));
            fileTimes.set(fileKey(args), Date.now());
          },
          readFile: async (args: { directory?: string; path?: string }) => {
            // "hearth-test-unreadable-file" names a path fragment whose
            // reads fail, to test a backup that can't read every document.
            const unreadable = testFlag("hearth-test-unreadable-file");
            if (unreadable && String(args.path).includes(unreadable)) throw new Error("File does not exist");
            return { data: files.get(fileKey(args)) ?? "JVBERi0=" };
          },
          // "hearth-test-missing-files": comma-separated storage keys whose
          // file is gone (e.g. the app died mid-purge).
          stat: async (args: { directory?: string; path?: string }) => {
            const missing = (testFlag("hearth-test-missing-files") ?? "").split(",").filter(Boolean);
            if (missing.some((key) => args.path?.endsWith(`/${key}`))) throw new Error("File does not exist");
            // "hearth-test-stat-error": stat fails for a reason other than "not found".
            if (testFlag("hearth-test-stat-error")) throw new Error("Disk error");
            if (files.has(fileKey(args))) return { type: "file", size: (files.get(fileKey(args)) ?? "").length };
            // The fixture rows' documents stand for files on disk that the mock
            // never wrote. Restore tests need exact files instead: once a test
            // stages a restore, or starts from seeded files, a file is there
            // only if it is in `files`.
            if (strictFiles) throw new Error("File does not exist");
            return { type: "file", size: 1024 };
          },
          getUri: async (args: { directory?: string; path?: string }) => ({ uri: `file:///${String(args.directory).toLowerCase()}/${args.path}` }),
          mkdir: async () => ({}),
          readdir: async (args: { directory?: string; path?: string }) => {
            // An empty path lists the directory itself.
            const prefix = args.path ? `${fileKey(args)}/` : fileKey(args);
            const entries = new Map<string, { name: string; type: string; mtime: number }>();
            for (const key of files.keys()) {
              if (!key.startsWith(prefix)) continue;
              const [name, ...rest] = key.slice(prefix.length).split("/");
              entries.set(name, { name, type: rest.length > 0 ? "directory" : "file", mtime: fileTimes.get(key) ?? Date.now() });
            }
            if (entries.size === 0) throw new Error("Directory does not exist");
            return { files: [...entries.values()] };
          },
          rmdir: async (args: { directory?: string; path?: string }) => {
            folderEvents.push({ op: "rmdir", path: String(args.path) });
            for (const key of [...files.keys()]) if (key.startsWith(`${fileKey(args)}/`)) files.delete(key);
          },
          rename: async (args: { directory?: string; from: string; to: string }) => {
            // "hearth-test-rename-error" names a path fragment whose moves
            // fail, to test that a restore puts every file back.
            const failing = testFlag("hearth-test-rename-error");
            if (failing && args.to.includes(failing)) throw new Error("Disk full");
            const from = `${args.directory}:${args.from}`;
            const isFolder = !files.has(from) && [...files.keys()].some((key) => key.startsWith(`${from}/`));
            if (!files.has(from) && !isFolder) throw new Error("File does not exist");
            if (!isFolder) {
              files.set(`${args.directory}:${args.to}`, files.get(from) ?? "");
              files.delete(from);
            }
            // A folder moves with everything in it.
            for (const key of [...files.keys()]) {
              if (!key.startsWith(`${from}/`)) continue;
              files.set(`${args.directory}:${args.to}${key.slice(from.length)}`, files.get(key) ?? "");
              files.delete(key);
            }
            // "hearth-test-crash-at-rename" = N: the app dies right after
            // its Nth move (the call never returns).
            renames += 1;
            if (Number(testFlag("hearth-test-crash-at-rename")) === renames) await new Promise(() => undefined);
            // "hearth-test-pause-at-rename" = N: the Nth move waits until the
            // test calls __hearthResumeRename(), to interleave an edit.
            if (Number(testFlag("hearth-test-pause-at-rename")) === renames) {
              await new Promise((resolve) => {
                (window as unknown as { __hearthResumeRename?: () => void }).__hearthResumeRename = () => resolve(undefined);
              });
            }
          },
          deleteFile: async (args: { directory?: string; path?: string }) => {
            const delay = Number(testFlag("hearth-test-delete-file-delay") ?? 0);
            if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
            const failure = testFlag("hearth-test-delete-file-error");
            if (failure === "missing") throw new Error("File does not exist");
            if (failure === "other") throw new Error("Disk error");
            fileDeletes.push(args);
            files.delete(fileKey(args));
            return {};
          },
        },
        // "hearth-test-no-secure-clipboard" leaves the plugin out, as in a
        // plain browser.
        ...(testFlag("hearth-test-no-secure-clipboard")
          ? {}
          : {
              SecureClipboard: {
                write: async ({ value, expiresInMs }: { value: string; expiresInMs?: number }) => {
                  nativeClipboard.value = value;
                  nativeClipboard.changeCount += 1;
                  nativeClipboard.writes.push({ value, expiresInMs });
                  clipboardWrittenAt = nativeClipboard.changeCount;
                  return {};
                },
                clearIfUnchanged: async () => {
                  if (clipboardWrittenAt == null) return { cleared: false, changed: true };
                  const ours = clipboardWrittenAt === nativeClipboard.changeCount;
                  clipboardWrittenAt = null;
                  if (ours) {
                    nativeClipboard.value = "";
                    nativeClipboard.changeCount += 1;
                  }
                  return { cleared: ours, changed: !ours };
                },
              },
            }),
        // iOS's backup exclusion (#492): records each call's folder names.
        BackupExclusion: {
          excludeFolders: async ({ paths, ifExists }: { paths: string[]; ifExists?: boolean }) => {
            backupExclusions.push([...paths]);
            folderEvents.push({ op: "exclude", paths: [...paths], ifExists: Boolean(ifExists) });
            // "hearth-test-backup-exclusion" = "error": iOS refuses to mark the folders.
            if (testFlag("hearth-test-backup-exclusion") === "error") throw new Error("Operation not permitted");
            return {};
          },
        },
        // #950: "hearth-test-native-confirm" = "accept" or "cancel" gives the
        // shell the native Dialog and Action Sheet plugins, which answer every
        // confirmation that way. "hold" leaves the sheet open until the test
        // calls window.__hearthAnswerConfirm(index), and "error" fails it.
        // Without the flag the shell has neither plugin, as outside the apps,
        // and asks with the browser's confirm.
        ...(testFlag("hearth-test-native-confirm")
          ? {
              Dialog: {
                confirm: async (options: unknown) => {
                  nativeCalls.push({ plugin: "Dialog", options });
                  return { value: testFlag("hearth-test-native-confirm") === "accept" };
                },
              },
              ActionSheet: {
                showActions: async (options: unknown) => {
                  nativeCalls.push({ plugin: "ActionSheet", options });
                  const outcome = testFlag("hearth-test-native-confirm");
                  if (outcome === "error") throw new Error("The sheet could not open");
                  if (outcome === "hold") {
                    const index = await new Promise<number>((resolve) => {
                      (window as Window & { __hearthAnswerConfirm?: (index: number) => void }).__hearthAnswerConfirm = resolve;
                    });
                    return { index, canceled: false };
                  }
                  // A tap outside the sheet answers with the Cancel button's index.
                  return { index: testFlag("hearth-test-native-confirm") === "accept" ? 0 : 1, canceled: false };
                },
              },
            }
          : {}),
        // "hearth-test-haptics" = "error": the phone can't play it.
        Haptics: {
          notification: async (options: unknown) => {
            nativeCalls.push({ plugin: "Haptics", options });
            if (testFlag("hearth-test-haptics") === "error") throw new Error("Haptics unavailable");
          },
        },
        // "hearth-test-share" = "cancel" (the user closes the share sheet) or
        // "error" (it fails); otherwise sharing succeeds.
        Share: {
          share: async ({ files: uris = [] }: { files?: string[] }) => {
            const contents = uris.map((uri) => {
              const key = [...files.keys()].find((candidate) => uri === `file:///${candidate.replace(":", "/").replace(/^([A-Z]+)/, (directory) => directory.toLowerCase())}`);
              return key ? files.get(key) ?? null : null;
            });
            shares.push({ files: uris, contents });
            const outcome = testFlag("hearth-test-share");
            if (outcome === "cancel") throw new Error("Share canceled");
            if (outcome === "error") throw new Error("No app can handle this file");
            return { activityType: "com.apple.DocumentManagerUICore.SaveToFiles" };
          },
        },
        LocalNotifications: {
          // "hearth-test-notifications" is what the phone's Settings say.
          checkPermissions: async () => {
            const display = testFlag("hearth-test-notifications") ?? "granted";
            if (display === "error") throw new Error("No answer");
            return { display };
          },
          requestPermissions: async () => {
            localStorage.setItem("hearth-test-asked", "true");
            return { display: testFlag("hearth-test-notifications") ?? "granted" };
          },
          // "hearth-test-channel" = "error": Android can't make or remove the
          // settings entry. An iPhone has none, and always refuses.
          createChannel: async ({ id }: { id: string }) => {
            if (testFlag("hearth-test-channel") === "error" || testFlag("hearth-test-platform") !== "android") throw new Error("Could not make the channel");
            reminderChannels.add(id);
          },
          deleteChannel: async ({ id }: { id: string }) => {
            if (testFlag("hearth-test-channel") === "error" || testFlag("hearth-test-platform") !== "android") throw new Error("Could not remove the channel");
            reminderChannels.delete(id);
          },
          schedule: async ({ notifications = [] }: { notifications?: unknown[] }) => {
            // "hearth-test-schedule" = "error": the phone refuses; "never": it doesn't answer.
            if (testFlag("hearth-test-schedule") === "error") throw new Error("Could not schedule");
            if (testFlag("hearth-test-schedule") === "never") return new Promise<never>(() => {});
            // As on the phone, scheduling an id again replaces it.
            const idOf = (notification: unknown) => (notification as { id?: unknown }).id;
            const replaced = new Set(notifications.map(idOf));
            scheduledNotifications.splice(0, scheduledNotifications.length, ...scheduledNotifications.filter((held) => !replaced.has(idOf(held))), ...notifications);
            return {};
          },
          cancel: async ({ notifications = [] }: { notifications?: { id: unknown }[] }) => {
            // "hearth-test-cancel" = "error": the phone can't cancel; "never": it doesn't answer.
            if (testFlag("hearth-test-cancel") === "error") throw new Error("Could not cancel");
            if (testFlag("hearth-test-cancel") === "never") return new Promise<never>(() => {});
            const cancelled = new Set(notifications.map((notification) => notification.id));
            const kept = scheduledNotifications.filter((notification) => !cancelled.has((notification as { id?: unknown }).id));
            scheduledNotifications.splice(0, scheduledNotifications.length, ...kept);
            return {};
          },
          // "hearth-test-pending" = "lost": the phone dropped them all.
          getPending: async () => ({ notifications: testFlag("hearth-test-pending") === "lost" ? [] : [...scheduledNotifications] }),
          // A test taps a Reminder with __hearthStandaloneTest.tapNotification.
          addListener: async (event: string, listener: (action: { notification: unknown }) => void) => {
            if (event === "localNotificationActionPerformed") notificationTapped = listener;
            return { remove: async () => undefined };
          },
        },
        // On-device scanning/OCR (HearthScanPlugin), only for the tests that
        // ask (withHearthScan): without it the shell hides Scan and Read text.
        // "no-scanner" mimics a device without a document camera (or, on
        // Android, without Play services): text recognition only.
        // "slow-ocr" holds recognizeText until the test calls
        // window.__hearthReleaseOcr(). "euros" scans an amount in EUR, "lease" a
        // tenancy agreement and "receipt" a receipt.
        ...(!["1", "no-scanner", "slow-ocr", "euros", "lease", "receipt"].includes(testFlag("hearth-test-hearth-scan") ?? "") ? {} : {
          HearthScan: {
            isAvailable: async () => ({
              scanner: testFlag("hearth-test-hearth-scan") !== "no-scanner",
              textRecognition: true,
            }),
            scanDocument: async () => ({
              cancelled: false,
              pdf: btoa("%PDF-1.7\n% scanned on device\n"),
              pageCount: 2,
              text: testFlag("hearth-test-hearth-scan") === "lease" ? [
                "Residential Tenancy Agreement",
                "starting on 14 11 2098",
                "ending on 13 11 2099",
                "The rent is $650.00",
              ].join("\n") : testFlag("hearth-test-hearth-scan") === "receipt" ? [
                "Harbour Appliances",
                "Invoice date: 14/11/2098",
                "Total: $1,149.00",
                "Manufacturer warranty: 24 months",
              ].join("\n") : [
                "Acme Insurance Ltd",
                "Policy number: POL-12345",
                "Start date: 01/07/2099",
                "Expiry date: 30/06/2100",
                testFlag("hearth-test-hearth-scan") === "euros" ? "Annual premium EUR 1234.50" : "Annual premium $1234.50",
                "claims@acme.example",
              ].join("\n"),
            }),
            recognizeText: async ({ mimeType }: { mimeType: string }) => {
              if (testFlag("hearth-test-hearth-scan") === "slow-ocr") {
                await new Promise<void>((resolve) => {
                  (window as Window & { __hearthReleaseOcr?: () => void }).__hearthReleaseOcr = resolve;
                });
              }
              return { text: `Recognised ${mimeType} text` };
            },
          },
        }),
        ...(!testFlag("hearth-test-shared-file") ? {} : {
          HearthShare: {
            pending: async () => {
              sharedFileCalls.push("pending");
              const waiting = sharedFile ?? {};
              // "two": another file replaces the first just after it is read.
              if (testFlag("hearth-test-shared-file") === "two" && sharedFileCalls.length === 1) {
                sharedFile = sharedFileNamed("pdf");
                sharedFileArrived?.();
              }
              return waiting;
            },
            // As the native side: with an id, only that file is forgotten.
            clear: async ({ id }: { id?: string } = {}) => {
              sharedFileCalls.push("clear");
              if (sharedFileClearFails) throw new Error("Bridge timed out");
              if (id === undefined || id === sharedFile?.id) sharedFile = null;
            },
            addListener: async (_event: string, listener: () => void) => {
              sharedFileArrived = listener;
              return { remove: async () => undefined };
            },
          },
        }),
        ServerConfig: {
          getServerUrl: async () => ({ url: "" }),
          importClientCertificate: async () => ({ label: "Test certificate" }),
        },
        // This suite exercises standalone mode's data/UI, not the purchase
        // gate itself (see paywall.spec.ts) — always entitled here so the
        // existing "Use on this device" flow below reaches standalone mode.
        Purchases: {
          configure: async () => ({}),
          getCustomerInfo: async () => ({ customerInfo: { entitlements: { active: { standalone_mode: { identifier: "standalone_mode", isActive: true } } } } }),
          getOfferings: async () => ({ current: null, all: {} }),
          purchasePackage: async () => ({ productIdentifier: "standalone_unlock", customerInfo: { entitlements: { active: { standalone_mode: { identifier: "standalone_mode", isActive: true } } } } }),
          restorePurchases: async () => ({ customerInfo: { entitlements: { active: { standalone_mode: { identifier: "standalone_mode", isActive: true } } } } }),
        },
      },
    };
  });

  // #951: the standalone-android project runs its tests as on Android.
  await page.goto(testInfo.project.name.endsWith("android") ? `${shellUrl}?hearth-test-platform=android` : shellUrl);
  await expect(page.getByRole("button", { name: "Use on this device" })).toBeVisible();
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#standalone-screen")).toBeVisible();
  // So a renamed project can't quietly run its tests as on iOS.
  await expect(page.locator("html")).toHaveAttribute("data-platform", testInfo.project.name.endsWith("android") ? "android" : "ios");
  expect(pageErrors).toEqual([]);
});

test("standalone shell follows the 0.16 mobile navigation shape", async ({ page }) => {
  await expect(page.locator(".bottom-nav .nav-item")).toHaveCount(5);
  await expect(page.locator(".bottom-nav .nav-item")).toHaveText([
    "Dashboard",
    "Contracts",
    "Warranties",
    "Documents",
    "More",
  ]);

  await expect(page.locator("#view-title")).toHaveText("Dashboard");
  await expect(page.locator(".bottom-nav").getByRole("button", { name: "Contracts", exact: true })).toBeVisible();
  await expect(page.locator(".bottom-nav").getByRole("button", { name: "Warranties", exact: true })).toBeVisible();
  await expect(page.locator(".bottom-nav").getByRole("button", { name: "Documents", exact: true })).toBeVisible();
  await expect(page.locator(".bottom-nav").getByRole("button", { name: "More", exact: true })).toBeVisible();
});

test("standalone screens have no kicker above their titles and speak to the person (#947)", async ({ page }) => {
  const upperCased = () =>
    page.locator("#standalone-screen").evaluate((root) =>
      [...root.querySelectorAll("*")]
        .filter((el) => getComputedStyle(el).textTransform === "uppercase" && (el.textContent ?? "").trim() !== "")
        .map((el) => (el.textContent ?? "").trim()),
    );
  await expect(page.locator("#view-title")).toHaveText("Dashboard");
  await expect(page.locator("#view-kicker")).toHaveCount(0);
  await expect(page.locator(".mobile-header p")).toHaveCount(0);
  await expect(page.locator("#mobile-view .kicker")).toHaveCount(0);
  expect(await upperCased()).toEqual([]);

  // A record's own screen has none either.
  await page.locator("#mobile-view [data-open-record]").first().click();
  await expect(page.locator("#view-title")).toHaveText("Details");
  await expect(page.locator("#mobile-view .hero-card h2")).toBeVisible();
  await expect(page.locator("#mobile-view .kicker")).toHaveCount(0);

  await page.locator(".bottom-nav").getByRole("button", { name: "More", exact: true }).click();
  await expect(page.locator("#view-title")).toHaveText("More");
  await expect(page.getByRole("heading", { name: "More Hearth" })).toHaveCount(0);
  await expect(page.locator("#mobile-view")).not.toContainText("baseline");
  for (const nav of ["spend", "calendar", "reminders", "import", "assistant", "settings", "help"]) {
    await page.locator(`#mobile-view button[data-nav="${nav}"]`).click();
    await expect(page.locator("#view-title")).not.toHaveText("More");
    await expect(page.locator("#mobile-view .hero-card h2").first()).toBeVisible();
    await expect(page.locator("#mobile-view .kicker")).toHaveCount(0);
    await expect(page.locator("#mobile-view")).not.toContainText(/baseline|0\.16|phone-first shell/);
    expect(await upperCased()).toEqual([]);
    await page.locator(".bottom-nav").getByRole("button", { name: "More", exact: true }).click();
  }

  // The attention line agrees with its count.
  const summary = (count: number) => page.evaluate((n) => (window as unknown as { attentionSummary: (n: number) => string }).attentionSummary(n), count);
  expect(await summary(0)).toBe("Nothing needs attention.");
  expect(await summary(1)).toBe("1 thing needs a look.");
  expect(await summary(2)).toBe("2 things need a look.");
});

test("standalone tabs show an icon above a label that fits at 320px (#814)", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    let previousLabelEnd = -Infinity;
    for (const name of ["Dashboard", "Contracts", "Warranties", "Documents", "More"]) {
      // The exact name also shows that the icon adds nothing to it.
      const tab = page.locator(".bottom-nav").getByRole("button", { name, exact: true });
      const icon = tab.locator("svg");
      await expect(icon).toBeVisible();
      await expect(icon).toHaveAttribute("aria-hidden", "true");
      const { button, svg, label, holder, stroke, color } = await tab.evaluate((el) => {
        const box = (r: DOMRect) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
        const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)).nextNode()!;
        const range = document.createRange();
        range.selectNodeContents(text);
        const drawing = el.querySelector("svg")!;
        return {
          button: box(el.getBoundingClientRect()),
          svg: box(drawing.getBoundingClientRect()),
          label: box(range.getBoundingClientRect()),
          holder: box(text.parentElement!.getBoundingClientRect()),
          stroke: getComputedStyle(drawing).stroke,
          color: getComputedStyle(el).color,
        };
      });
      expect(svg.bottom, name).toBeLessThanOrEqual(label.top);
      expect(stroke, name).toBe(color);
      expect(label.left, name).toBeGreaterThanOrEqual(button.left);
      expect(label.right, name).toBeLessThanOrEqual(button.right);
      expect(label.bottom, name).toBeLessThanOrEqual(button.bottom);
      // The whole label shows, none of it cut short.
      expect(label.right - label.left, name).toBeLessThanOrEqual(holder.right - holder.left + 0.1);
      expect(label.left - previousLabelEnd, `${name} runs into the tab before it`).toBeGreaterThanOrEqual(4);
      previousLabelEnd = label.right;
      expect(button.right - button.left, name).toBeGreaterThanOrEqual(44);
      expect(button.bottom - button.top, name).toBeGreaterThanOrEqual(44);
    }
  }

  // The page leaves room for the bar, so its last card isn't covered.
  const [barHeight, room] = await page.evaluate(() => [
    document.querySelector(".bottom-nav")!.getBoundingClientRect().height,
    parseFloat(getComputedStyle(document.querySelector(".mobile-app")!).paddingBottom),
  ]);
  expect(barHeight).toBeLessThanOrEqual(room);
});

// Android's font size setting multiplies the WebView's text after the page has
// chosen a size, and after a minimum of 8px, so the page can't undo it. No
// browser setting does that here, so the test forces the enlarged size.
for (const [width, scale] of [[320, 1.3], [320, 2], [390, 1.3], [390, 2]] as const) {
  test(`standalone tabs all stay on screen with text ${scale}x bigger at ${width}px (#814)`, { tag: "@android" }, async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    const nav = page.locator(".bottom-nav");
    await page.addStyleTag({ content: `.bottom-nav .nav-item { font-size: ${12 * scale}px; }` });
    // Two frames, for anything that reacts to the new size.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

    const tabs = await nav.locator(".nav-item").evaluateAll((items) =>
      items.map((el) => {
        const text = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, (n) => (n.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP)).nextNode()!;
        const range = document.createRange();
        range.selectNodeContents(text);
        const [tab, label, holder] = [el.getBoundingClientRect(), range.getBoundingClientRect(), text.parentElement!.getBoundingClientRect()];
        // What shows of the label, which may be cut short.
        return { tab: { left: tab.left, right: tab.right, top: tab.top, height: tab.height }, left: Math.max(label.left, holder.left), right: Math.min(label.right, holder.right) };
      }),
    );
    let previousRight = 0;
    for (const { tab, left, right } of tabs) {
      expect(tab.right).toBeLessThanOrEqual(width + 0.5);
      expect(tab.right - tab.left).toBeGreaterThanOrEqual(43.9);
      expect(tab.height).toBeGreaterThanOrEqual(44);
      expect(left - previousRight).toBeGreaterThanOrEqual(previousRight === 0 ? 2 : 4);
      previousRight = right;
    }
    expect(previousRight).toBeLessThanOrEqual(width);
    // A label that is cut short is still the tab's whole name.
    for (const name of ["Dashboard", "Contracts", "Warranties", "Documents", "More"]) {
      await expect(nav.getByRole("button", { name, exact: true })).toBeVisible();
    }
    // A real click, near More's outer edge.
    await page.mouse.click(tabs[4].tab.right - 4, tabs[4].tab.top + 24);
    await expect(page.locator("#view-title")).toHaveText("More");
  });
}

// How a tab is drawn: its colours, its icon's fill, and what is drawn around it.
function tabLook(tab: import("@playwright/test").Locator) {
  return tab.evaluate((el) => {
    const shape = el.querySelector("svg > :first-child")!;
    const pseudo = (which: string) => {
      const style = getComputedStyle(el, which);
      return style.content === "none" ? "none" : { width: style.width, height: style.height, radius: style.borderTopLeftRadius };
    };
    return {
      colour: getComputedStyle(el).color,
      iconColour: getComputedStyle(el.querySelector("svg")!).color,
      fill: getComputedStyle(shape).fill,
      before: pseudo("::before"),
      after: pseudo("::after"),
    };
  });
}

test("standalone tab bar on Android marks the current tab with a pill behind a filled icon (#951)", async ({ page }) => {
  await reloadWithTestFlags(page, { "hearth-test-platform": "android" });
  const nav = page.locator(".bottom-nav");
  const [accent, foreground] = await page.evaluate(() =>
    ["--accent", "--foreground"].map((token) => {
      const probe = document.createElement("div");
      probe.style.color = `var(${token})`;
      document.body.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }),
  );
  for (const name of ["Dashboard", "Contracts", "More"]) {
    await nav.getByRole("button", { name }).click();
    await expect(nav.getByRole("button", { name })).toHaveAttribute("aria-current", /.+/);
    expect(await tabLook(nav.getByRole("button", { name })), name).toEqual({
      colour: foreground,
      iconColour: accent,
      fill: accent,
      before: { width: "56px", height: "32px", radius: "999px" },
      after: "none",
    });
    // The pill sits behind the icon, centred on it.
    const [pill, icon] = await nav.getByRole("button", { name }).evaluate((el) => {
      const [tab, svg, before] = [el.getBoundingClientRect(), el.querySelector("svg")!.getBoundingClientRect(), getComputedStyle(el, "::before")];
      return [
        { x: tab.left + tab.width / 2, y: tab.top + parseFloat(before.top) + parseFloat(before.height) / 2 },
        { x: svg.left + svg.width / 2, y: svg.top + svg.height / 2 },
      ];
    });
    expect(Math.abs(pill.x - icon.x), name).toBeLessThanOrEqual(0.5);
    expect(Math.abs(pill.y - icon.y), name).toBeLessThanOrEqual(0.5);
  }
  expect(await tabLook(nav.getByRole("button", { name: "Documents" }))).toMatchObject({ fill: "none", before: "none", after: "none" });
  // The label has one weight, so the tabs don't move when the current one changes.
  const weights = await nav.locator(".nav-item").evaluateAll((items) => items.map((el) => getComputedStyle(el).fontWeight));
  expect(new Set(weights)).toEqual(new Set(["500"]));
  // The last record screen clears the taller bar.
  await nav.getByRole("button", { name: "Contracts" }).click();
  const [lastBottom, barTop] = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const rows = document.querySelectorAll("#mobile-view > *");
    return [rows[rows.length - 1].getBoundingClientRect().bottom, document.querySelector(".bottom-nav")!.getBoundingClientRect().top];
  });
  expect(lastBottom).toBeLessThanOrEqual(barTop);

  // The title starts where the Back arrow ends, at the start of the bar.
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  const [back, title] = [await page.locator("#back-button").boundingBox(), await page.locator("#view-title").boundingBox()];
  expect(title!.x - (back!.x + back!.width)).toBeLessThanOrEqual(8.5);

  // On a narrow phone the taller bar still fits: no label is cut, the page
  // clears the bar, and the pill narrows to stay inside More's tab.
  await page.setViewportSize({ width: 320, height: 640 });
  await nav.getByRole("button", { name: "More" }).click();
  const narrow = await page.evaluate(() => {
    const more = document.querySelector('.nav-item[data-nav="more"]')!;
    return {
      cut: [...document.querySelectorAll(".nav-item span")].filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
      bar: document.querySelector(".bottom-nav")!.getBoundingClientRect().height,
      padding: parseFloat(getComputedStyle(document.querySelector(".mobile-app")!).paddingBottom),
      tab: more.getBoundingClientRect().width,
      pill: parseFloat(getComputedStyle(more, "::before").width),
    };
  });
  expect(narrow.cut).toEqual([]);
  expect(narrow.bar).toBeLessThanOrEqual(narrow.padding);
  expect(narrow.pill).toBeLessThan(56);
  expect(narrow.pill).toBeLessThanOrEqual(narrow.tab);
  expect(await tooSmallHitAreas(page)).toEqual([]);
});

test("standalone nav and chips expose the current entry beyond colour (#616)", async ({ page }) => {
  const accent = await page.evaluate(() => {
    // The computed --accent, as the rgb() string a background resolves to.
    const probe = document.createElement("div");
    probe.style.background = "var(--accent)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return colour;
  });

  const nav = page.locator(".bottom-nav");
  await expect(nav.getByRole("button", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
  await expect(nav.locator("[aria-current]")).toHaveCount(1);

  await nav.getByRole("button", { name: "Contracts" }).click();
  await expect(nav.getByRole("button", { name: "Contracts" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("button", { name: "Dashboard" })).not.toHaveAttribute("aria-current", /.*/);
  // #951: the current tab has a filled icon, not just the accent colour, and
  // no line along its top edge; the others are outlines.
  expect(await tabLook(nav.getByRole("button", { name: "Contracts" }))).toEqual({ colour: accent, iconColour: accent, fill: accent, before: "none", after: "none" });
  expect(await tabLook(nav.getByRole("button", { name: "Dashboard" }))).toMatchObject({ fill: "none", before: "none", after: "none" });
  expect((await tabLook(nav.getByRole("button", { name: "Dashboard" }))).colour).not.toBe(accent);
  // More has only dots, which are drawn heavier when it is current.
  const dots = () => nav.locator('[data-nav="more"] circle').first().evaluate((el) => getComputedStyle(el).strokeWidth);
  expect(await dots()).toBe("2px");
  await nav.getByRole("button", { name: "More" }).click();
  expect(await dots()).toBe("3px");
  await nav.getByRole("button", { name: "Contracts" }).click();

  // #949: the bottom bar is the only navigation here; the list has no row of
  // record-type tabs repeating it.
  await expect(page.locator("#mobile-view [aria-current]")).toHaveCount(0);

  const chips = page.locator('.chips[aria-label="Filters"] .chip');
  const chip = (name: string) => chips.and(page.getByRole("button", { name, exact: true }));
  await expect(chip("All")).toHaveAttribute("aria-pressed", "true");
  const widthBefore = (await chip("Needs attention").boundingBox())!.width;
  await chip("Needs attention").click();
  await expect(chip("Needs attention")).toHaveAttribute("aria-pressed", "true");
  await expect(chip("All")).toHaveAttribute("aria-pressed", "false");
  // A pressed chip shows its check mark (hidden from screen readers, so the
  // name stays "Needs attention"), and pressing it doesn't change its width.
  await expect(chip("Needs attention").locator(".chip-check")).toBeVisible();
  await expect(chip("Needs attention").locator(".chip-check")).toHaveAttribute("aria-hidden", "true");
  await expect(chip("All").locator(".chip-check")).toBeHidden();
  expect((await chip("Needs attention").boundingBox())!.width).toBe(widthBefore);

  // A record's detail screen sits under its section: "true", not a second page.
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  await expect(nav.getByRole("button", { name: "Contracts" })).toHaveAttribute("aria-current", "true");

  // The Documents filters are toggle chips too.
  await nav.getByRole("button", { name: "Documents" }).click();
  const docChips = page.locator('.chips[aria-label="Document filters"] .chip');
  await expect(docChips.and(page.getByRole("button", { name: "All", exact: true }))).toHaveAttribute("aria-pressed", "true");
  await docChips.and(page.getByRole("button", { name: "Important", exact: true })).click();
  await expect(docChips.and(page.getByRole("button", { name: "Important", exact: true }))).toHaveAttribute("aria-pressed", "true");
  await expect(docChips.and(page.getByRole("button", { name: "All", exact: true }))).toHaveAttribute("aria-pressed", "false");
});

// Also run by the standalone-android project, where the least is 48px (#951).
test("standalone interactive elements have a 44px hit area, 48px on Android (#616, #951)", { tag: "@android" }, async ({ page }) => {
  const nav = page.locator(".bottom-nav");
  const view = page.locator("#mobile-view");
  const title = page.locator("#view-title");
  const check = async (screen: string) => {
    expect(await tooSmallHitAreas(page), screen).toEqual([]);
  };

  await check("Dashboard");
  await page.emulateMedia({ colorScheme: "dark" });
  await check("Dashboard (dark)");
  await page.emulateMedia({ colorScheme: "light" });

  await nav.getByRole("button", { name: "Contracts" }).click();
  await check("Contracts");
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  await expect(page.getByRole("button", { name: "Copy Contract number" })).toBeVisible();
  await check("Contract detail");
  // The Copy button's text is at least 12px.
  const copySize = await page.locator(".inline-copy").first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(copySize).toBeGreaterThanOrEqual(12);

  await nav.getByRole("button", { name: "Documents" }).click();
  await check("Documents");
  await view.getByRole("button", { name: "Recently deleted documents" }).click();
  await expect(title).toHaveText("Recently deleted documents");
  await check("Recently deleted documents");

  for (const [navKey, screen] of [
    ["search", "Search"],
    ["reminders", "Reminders"],
    ["settings", "Settings"],
    ["help", "Help"],
  ] as const) {
    await nav.getByRole("button", { name: "More" }).click();
    await check("More");
    await view.locator(`button[data-nav="${navKey}"]`).click();
    await expect(title).toHaveText(screen);
    await check(screen);
  }
  // #834: checked above with the rest of Help.
  await nav.getByRole("button", { name: "More" }).click();
  await view.locator('button[data-nav="help"]').click();
  const policy = view.getByRole("link", { name: "Privacy policy" });
  await expect(policy).toHaveAttribute("href", "https://github.com/jaysbeekay/Hearth/blob/main/PRIVACY.md");
  await expect(policy).toHaveAttribute("target", "_blank");

  // A module screen and its detail.
  await nav.getByRole("button", { name: "More" }).click();
  await view.locator('button[data-record-type="vehicles"]').click();
  await check("Vehicles");
  await page.getByRole("button", { name: /Family Car/ }).click();
  await check("Vehicle detail");

  await nav.getByRole("button", { name: "Warranties" }).click();
  await view.getByRole("button", { name: "Add", exact: true }).click();
  await expect(title).toHaveText("Add record");
  await check("Add warranty");
});

test("axe finds nothing on the standalone screens (#837)", async ({ page }) => {
  test.setTimeout(180_000);
  const nav = page.locator(".bottom-nav");
  const view = page.locator("#mobile-view");
  const title = page.locator("#view-title");
  const check = async (screen: string) => {
    expect.soft(await axeViolations(page), screen).toEqual([]);
  };
  await expect.soft(page.getByRole("main")).toHaveCount(1);
  await check("Dashboard");

  for (const [tab, record, form] of [
    ["Contracts", /Broadband Plan/, "contracts"],
    ["Warranties", /Laptop/, "products"],
  ] as const) {
    await nav.getByRole("button", { name: tab }).click();
    await check(tab);
    await view.getByRole("button", { name: "Add", exact: true }).click();
    await expect(title).toHaveText("Add record");
    await check(`${tab}, add`);
    await nav.getByRole("button", { name: tab }).click();
    await page.getByRole("button", { name: record }).click();
    await check(`${tab}, detail`);
    await view.locator(`button[data-form-type="${form}"][data-id]`).first().click();
    await check(`${tab}, edit`);
  }

  await nav.getByRole("button", { name: "Documents" }).click();
  await check("Documents");
  await view.getByRole("button", { name: "Recently deleted documents" }).click();
  await expect(title).toHaveText("Recently deleted documents");
  await check("Recently deleted documents");

  await nav.getByRole("button", { name: "More" }).click();
  await check("More");
  for (const screen of ["Search", "Calendar", "Spend", "Reminders", "Import", "Assistant", "Settings", "Help"]) {
    await nav.getByRole("button", { name: "More" }).click();
    await view.locator(`button[data-nav="${screen.toLowerCase()}"]`).click();
    await check(screen);
  }

  for (const [recordType, record] of [
    ["vehicles", /Family Car/],
    ["properties", /Home.*1 Hearth Street/],
    ["inventoryItems", /Camera/],
    ["trips", /Japan Holiday/],
    ["portfolios", /Family Portfolio/],
  ] as const) {
    await nav.getByRole("button", { name: "More" }).click();
    await view.locator(`button[data-record-type="${recordType}"]`).click();
    await check(recordType);
    await page.getByRole("button", { name: record }).first().click();
    await check(`${recordType}, detail`);
  }
});

// iOS's own date field sticks out of its card. Chromium's doesn't, so the fit
// passes here either way: what this pins is `appearance: none`, the rule that
// fixes it on iOS. The fit itself has to be checked on a simulator or phone.
test("standalone date fields give up the browser's own look, on every form", async ({ page }) => {
  const dateFields = (form: string) =>
    page.locator('#mobile-view .form-card input[type="date"]').evaluateAll(
      (inputs, form) =>
        inputs.map((input) => {
          const { appearance } = getComputedStyle(input);
          const fits = input.getBoundingClientRect().right <= input.closest(".form-card")!.getBoundingClientRect().right;
          return { field: `${form} ${(input as HTMLInputElement).name}`, appearance, fits };
        }),
      form,
    );

  const found: Awaited<ReturnType<typeof dateFields>> = [];
  for (const form of [
    "contracts", "products", "vehicles", "vehicleItems", "homeItems", "rentalAgreements",
    "rentalStatements", "inventoryItems", "trips", "tripSegments", "trades",
  ]) {
    // The shell is a classic script, so its functions are globals.
    await page.evaluate(`openForm("${form}")`);
    await expect(page.locator(`form[data-save-type="${form}"]`)).toBeVisible();
    found.push(...(await dateFields(form)));
  }
  await openBroadbandRenewal(page);
  found.push(...(await dateFields("contractRenewal")));
  await page.evaluate('openSnoozeForm("contracts", "contract-1")');
  await expect(page.locator("form[data-snooze-form]")).toBeVisible();
  found.push(...(await dateFields("snooze")));

  // Every date field in the shell's source, so a new form can't be missed.
  const written = readFileSync(`${process.cwd()}/ios-shell/www/app.js`, "utf8").match(/type="date"/g)!.length;
  // The Vehicle form uses the one in vehicleDateField() twice.
  expect(found).toHaveLength(written + 1);

  expect(found.filter(({ appearance, fits }) => appearance !== "none" || !fits)).toEqual([]);
});

test("standalone Contract detail that needs review has one filled primary button, Confirm details (#630)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  await expect(page.getByText("Confirm details before reminders run")).toBeVisible();
  await expect(page.locator('button[data-form-type="contractRenewal"]')).toBeVisible();

  expect(await filledPrimaryButtons(page)).toEqual(["Confirm details"]);
  // One Edit, in the record's actions row; the review banner doesn't repeat it.
  await expect(page.locator('#mobile-view button[data-form-type="contracts"][data-id]')).toHaveCount(1);
  for (const selector of ['button[data-form-type="contracts"][data-id]', 'button[data-form-type="contractRenewal"]']) {
    expect(await colourLook(page, selector), selector).toEqual({ fill: "transparent", text: "accent", border: "border-control" });
  }
  expect(await colourLook(page, "[data-delete-record]")).toEqual({ fill: "transparent", text: "danger", border: "border-control" });
});

test("standalone Delete and the other buttons on a tinted inbox card keep a surface fill (#630)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  expect(await colourLook(page, "[data-delete-document]")).toEqual({ fill: "transparent", text: "danger", border: "border-control" });
  // On a warning/danger card the tint would leave the control border under
  // 3:1, so the buttons sit on the surface colour instead.
  expect(await colourLook(page, ".warning-card [data-delete-inbox-document]")).toEqual({ fill: "surface", text: "danger", border: "border-control" });
  expect(await colourLook(page, ".warning-card [data-open-inbox-document]")).toEqual({ fill: "surface", text: "accent", border: "border-control" });
  expect(await colourLook(page, '.warning-card form[data-file-inbox-id] button[type="submit"]')).toEqual({ fill: "surface", text: "accent", border: "border-control" });
});

test("standalone status toast's Undo is quiet, not a second filled button (#630)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await page.locator(".record-card").filter({ hasText: "insurance.pdf" }).getByRole("button", { name: "Delete" }).click();
  const undo = page.locator("#standalone-status").getByRole("button", { name: "Undo" });
  await expect(undo).toBeVisible();
  expect(await colourLook(page, "#standalone-status .status-action")).toEqual({ fill: "transparent", text: "accent", border: "none" });
  expect(await filledPrimaryButtons(page)).toEqual(["Upload document"]);
});

test("standalone danger badges keep their tint and tone text (#630, #412)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    rows.contracts.push({ id: "contract-lapsed", title: "Lapsed Gym", category: "OTHER", end_date: "2000-01-01", status: "ACTIVE", currency: "AUD", updated_at: "2099-01-01T00:00:00.000Z" });
  });
  await reloadStandalone(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  const badge = page.locator(".record-card").filter({ hasText: "Lapsed Gym" }).locator(".badge.danger");
  await expect(badge).toHaveCount(1);
  expect(await colourLook(page, '.record-card:has-text("Lapsed Gym") .badge.danger')).toEqual({ fill: "danger-soft", text: "danger", border: "none" });
});

test("standalone a disabled button is dimmed and not-allowed (#630)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  const add = page.locator("#mobile-view").getByRole("button", { name: "Add", exact: true });
  await add.evaluate((el) => {
    (el as HTMLButtonElement).disabled = true;
  });
  const look = await add.evaluate((el) => ({ opacity: getComputedStyle(el).opacity, cursor: getComputedStyle(el).cursor }));
  expect(look).toEqual({ opacity: "0.5", cursor: "not-allowed" });
});

test("the warranty form and page say Brand, as the server does (#792)", async ({ page }) => {
  const view = page.locator("#mobile-view");
  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await view.getByRole("button", { name: "Add", exact: true }).click();
  await expect(view.getByLabel("Brand")).toBeVisible();
  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await view.getByRole("button", { name: /Laptop/ }).first().click();
  await expect(view.getByText("Brand", { exact: true })).toBeVisible();
  await expect(view.getByText("Manufacturer")).toHaveCount(0);
});

test("contract and warranty forms say what a blank end date costs (#789)", async ({ page }) => {
  const nav = page.locator(".bottom-nav");
  const view = page.locator("#mobile-view");
  const note = view.getByText("Without an end date, Hearth can't remind you.");
  for (const [tab, field] of [["Contracts", "endDate"], ["Warranties", "warrantyEndDate"]] as const) {
    await nav.getByRole("button", { name: tab }).click();
    await view.getByRole("button", { name: "Add", exact: true }).click();
    await expect(note, tab).toBeVisible();
    await view.locator(`[name="${field}"]`).fill("2030-01-31");
    await expect(note, tab).toBeHidden();
    await view.locator(`[name="${field}"]`).fill("");
    await expect(note, tab).toBeVisible();
    page.once("dialog", (dialog) => dialog.accept());
  }
});

test("a warranty length offers the end date it gives, and isn't saved (#941)", async ({ page }) => {
  const view = page.locator("#mobile-view");
  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await view.getByRole("button", { name: "Add", exact: true }).click();
  const length = view.getByLabel("Warranty length (months)");
  const end = view.locator('[name="warrantyEndDate"]');
  const savedWarranties = () =>
    page.evaluate(() =>
      (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest.sqliteRuns.filter(
        (run) => run.statement.includes("INSERT INTO products") && run.values.includes("Length Kettle"),
      ),
    );

  // Without a purchase date there's nothing to count from.
  await length.fill("24");
  await expect(view.getByText("Add a purchase date to work out the end date.")).toBeVisible();
  await expect(view.getByRole("button", { name: /^Use / })).toBeHidden();
  await length.fill("two years");
  await expect(view.getByText("Enter a whole number of months, up to 600.")).toBeVisible();
  // Typing a length alone is nothing to lose: the form isn't marked as changed.
  expect(await page.evaluate("state.formDirty")).toBe(false);

  await view.locator('[name="purchaseDate"]').fill("2026-08-31");
  await length.fill("18");
  const offer = view.getByRole("button", { name: /^Use .*\b2028\b.* \(18 months from purchase\)$/ });
  await expect(offer).toBeVisible();
  // The date is only offered: nothing is filled in until it's taken.
  await expect(end).toHaveValue("");
  // Enter in the calculator doesn't save the form, though it is complete.
  await view.getByLabel("Description").fill("Length Kettle");
  await length.press("Enter");
  await expect(length).toBeVisible();
  expect(await savedWarranties()).toEqual([]);

  await offer.click();
  await expect(end).toHaveValue("2028-02-29");
  await expect(length).toBeHidden();
  await expect(view.getByText("Without an end date, Hearth can't remind you.")).toBeHidden();

  // Clearing the end date brings the calculator back.
  await end.fill("");
  await expect(length).toBeVisible();
  await expect(length).toHaveValue("18");
  await view.getByRole("button", { name: /^Use .*\b2028\b.* \(18 months from purchase\)$/ }).click();

  // Saved: the end date, and nothing about the length.
  await page.locator('form[data-save-type="products"]').getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await savedWarranties()).length).toBe(1);
  const [saved] = await savedWarranties();
  expect(saved.values).toContain("2028-02-29");
  expect(saved.statement).not.toMatch(/month|length/i);
  expect(saved.values.filter((value) => value === "18" || value === 18)).toEqual([]);
});

// #789, #806 — a Contract that renews by itself needs a notice period to be
// reminded of, not an end date.
test("a contract that renews by itself asks for a notice period, on the form and the record (#789, #806)", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2099-09-06T12:00:00"));
  await reloadStandalone(page);
  const view = page.locator("#mobile-view");
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await view.getByRole("button", { name: "Add", exact: true }).click();
  const endNote = view.getByText("Without an end date, Hearth can't remind you.");
  const noticeNote = view.getByText(
    "This contract renews automatically, so Hearth reminds you before the notice deadline, not the end date. Add a notice period to get reminders.",
  );
  const bothNote = view.getByText("Add an end date and a notice period to get reminders.");
  const renewal = view.getByLabel("Renewal type");
  const notice = view.getByLabel("Notice period (days)");
  const endDate = view.locator('input[name="endDate"]');
  await expect(endNote).toBeVisible();
  await expect(noticeNote).toBeHidden();
  await renewal.selectOption({ label: "Auto-renews" });
  // Both are missing, so the note names both; then only the one that is.
  await expect(endNote).toBeHidden();
  await expect(bothNote).toBeVisible();
  await expect(noticeNote).toBeHidden();
  await notice.fill("30");
  await expect(bothNote).toBeHidden();
  await expect(endNote).toBeVisible();
  await endDate.fill("2099-10-16");
  await expect(endNote).toBeHidden();
  await expect(noticeNote).toBeHidden();
  await notice.fill("0");
  await expect(noticeNote).toBeVisible();
  await renewal.selectOption({ label: "Manual renewal" });
  await expect(noticeNote).toBeHidden();
  await endDate.fill("");
  await expect(endNote).toBeVisible();
  await renewal.selectOption({ label: "Auto-renews" });
  await expect(bothNote).toBeVisible();

  // It still saves, and the record gives the reason with a way to fix it.
  await view.locator('input[name="title"]').fill("Quiet Cover");
  await view.locator('input[name="provider"]').fill("Insurer");
  await endDate.fill("2099-10-16");
  await view.getByRole("button", { name: "Save" }).click();
  await view.getByRole("button", { name: /Quiet Cover/ }).click();
  await expect(view).toContainText("No reminders: this contract renews automatically and has no notice period.");
  await expect(view).not.toContainText("Reminds you");

  await view.getByRole("button", { name: "Add notice period" }).click();
  await expect(renewal).toHaveValue("AUTO_RENEW");
  await notice.fill("30");
  await view.getByRole("button", { name: "Save" }).click();
  await expect(view).toContainText("Cancel by");
  await expect(view).toContainText("30, 14, 7 and 1 days before (default)");
  await expect(view).not.toContainText("No reminders:");

  // Past the notice deadline it says when the contract renews, then that its date has gone.
  await page.clock.setFixedTime(new Date("2099-09-17T12:00:00"));
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await view.getByRole("button", { name: /Quiet Cover/ }).click();
  await expect(view).toContainText("The notice deadline has passed. This contract renews on 16 Oct 2099.");
  await expect(view.getByRole("button", { name: "Add notice period" })).toHaveCount(0);
});

// #957 — as on the web (#937): a cost with no billing frequency isn't counted
// in the monthly total or Spending, and the form and the record say so.
test("the contract form says when a cost has no billing frequency (#957)", async ({ page }) => {
  const view = page.locator("#mobile-view");
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await view.getByRole("button", { name: "Add", exact: true }).click();
  const note = view.getByText(
    "This cost won't count toward the dashboard's monthly total or Spending until a billing frequency is set.",
  );
  const cost = view.locator('input[name="cost"]');
  const billing = view.getByLabel("Billing");
  await expect(note).toBeHidden();
  await cost.fill("0");
  await expect(note).toBeVisible();
  await cost.fill("49.95");
  await expect(note).toBeVisible();
  await billing.selectOption("MONTHLY");
  await expect(note).toBeHidden();
  await billing.selectOption("");
  await expect(note).toBeVisible();
  await cost.fill("");
  await expect(note).toBeHidden();
});

test("a contract with a cost but no billing frequency offers to add one (#957)", async ({ page }) => {
  const view = page.locator("#mobile-view");
  const nav = page.locator(".bottom-nav");
  const missing = "There's no billing frequency, so this cost isn't counted in the monthly total or Spending.";
  await nav.getByRole("button", { name: "Contracts" }).click();
  await view.getByRole("button", { name: "Add", exact: true }).click();
  await view.locator('input[name="title"]').fill("Uncounted Gym");
  await view.locator('input[name="provider"]').fill("Gym Co");
  await view.locator('input[name="cost"]').fill("49.95");
  await view.getByRole("button", { name: "Save" }).click();
  await view.getByRole("button", { name: /Uncounted Gym/ }).click();
  await expect(view).toContainText(missing);

  // The form opens with its note showing, since the saved cost has no frequency.
  await view.getByRole("button", { name: "Add billing frequency" }).click();
  await expect(
    view.getByText("This cost won't count toward the dashboard's monthly total or Spending until a billing frequency is set."),
  ).toBeVisible();
  await view.getByLabel("Billing").selectOption("MONTHLY");
  await view.getByRole("button", { name: "Save" }).click();
  await expect(view.locator(".hero-card")).toContainText("Uncounted Gym");
  await expect(view).toContainText("a month");
  await expect(view).not.toContainText(missing);
  await expect(view.getByRole("button", { name: "Add billing frequency" })).toHaveCount(0);

  // With both saved, the edit form opens with no note.
  await view.getByRole("button", { name: "Edit" }).click();
  await expect(view.locator('input[name="cost"]')).toHaveValue("49.95");
  await expect(
    view.getByText("This cost won't count toward the dashboard's monthly total or Spending until a billing frequency is set."),
  ).toBeHidden();
});

test("standalone screens have at most one filled primary button (#630)", async ({ page }) => {
  const nav = page.locator(".bottom-nav");
  const view = page.locator("#mobile-view");
  const title = page.locator("#view-title");
  const check = async (screen: string) => {
    const filled = await filledPrimaryButtons(page);
    expect(filled.length, `${screen}: ${filled.join(", ")}`).toBeLessThanOrEqual(1);
  };
  const openFromMore = async (navKey: string, screen: string) => {
    await nav.getByRole("button", { name: "More" }).click();
    await view.locator(`button[data-nav="${navKey}"]`).click();
    await expect(title).toHaveText(screen);
    await check(screen);
  };
  const openModule = async (recordType: string, record: RegExp, screen: string) => {
    await nav.getByRole("button", { name: "More" }).click();
    await view.locator(`button[data-record-type="${recordType}"]`).click();
    await check(screen);
    await page.getByRole("button", { name: record }).first().click();
    await check(`${screen} detail`);
  };

  await check("Dashboard");
  await nav.getByRole("button", { name: "Contracts" }).click();
  await check("Contracts");
  await view.getByRole("button", { name: "Add", exact: true }).click();
  await expect(title).toHaveText("Add record");
  await check("Add contract");
  await nav.getByRole("button", { name: "Contracts" }).click();
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  await check("Contract detail");
  await view.locator('button[data-form-type="contractRenewal"]').click();
  await check("Renew contract");

  await nav.getByRole("button", { name: "Warranties" }).click();
  await page.getByRole("button", { name: /Laptop/ }).click();
  await check("Warranty detail");
  await view.locator('button[data-form-type="products"][data-id]').first().click();
  await check("Edit warranty");

  await nav.getByRole("button", { name: "Documents" }).click();
  await check("Documents");
  await view.getByRole("button", { name: "Recently deleted documents" }).click();
  await expect(title).toHaveText("Recently deleted documents");
  await check("Recently deleted documents");

  await nav.getByRole("button", { name: "More" }).click();
  await check("More");
  for (const [navKey, screen] of [
    ["search", "Search"],
    ["reminders", "Reminders"],
    ["import", "Import"],
    ["assistant", "Assistant"],
    ["settings", "Settings"],
    ["help", "Help"],
  ] as const) {
    await openFromMore(navKey, screen);
  }
  // Help's Switch mode is secondary, as on Settings.
  expect(await filledPrimaryButtons(page)).toEqual([]);

  await openModule("vehicles", /Family Car/, "Vehicles");
  await openModule("properties", /Home.*1 Hearth Street/, "Properties");
  await openModule("inventoryItems", /Camera/, "Inventory");
  await openModule("trips", /Japan Holiday/, "Travel");
  await openModule("portfolios", /Family Portfolio/, "Wealth");
});

test("standalone warranty form's inline \"add one\" link has its hit area inside its hint (#616)", { tag: "@android" }, async ({ page }) => {
  await reloadWithTestFlags(page, { "hearth-test-no-properties": "1" });
  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await page.locator("#mobile-view").getByRole("button", { name: "Add", exact: true }).click();
  const link = page.locator(".field-hint .link-button");
  await expect(link).toHaveText("add one");
  expect(await tooSmallHitAreas(page)).toEqual([]);

  // The link's hit area stays inside its own hint, so it can't sit over the
  // field above or below it.
  const { hint, area } = await link.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const before = getComputedStyle(el, "::before");
    const top = box.top + parseFloat(before.top) + new DOMMatrix(before.transform).m42;
    const h = el.closest(".field-hint")!.getBoundingClientRect();
    return { hint: { top: h.top, bottom: h.bottom }, area: { top, bottom: top + parseFloat(before.height) } };
  });
  expect(area.top).toBeGreaterThanOrEqual(hint.top - 0.5);
  expect(area.bottom).toBeLessThanOrEqual(hint.bottom + 0.5);
});

test("standalone dashboard header and stats remain readable on mobile", async ({ page }) => {
  const titleBox = await page.locator("#view-title").boundingBox();
  expect(titleBox).not.toBeNull();
  expect(titleBox!.x + titleBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  // #950: Switch mode is in Settings and Help, not in every screen's header.
  await expect(page.locator(".mobile-header button:visible")).toHaveCount(0);

  await expect(page.locator("#back-button")).not.toHaveAttribute("hidden", "");
  await expect(page.locator("#back-button")).toHaveAttribute("aria-hidden", "true");

  const statValueColor = await page.locator("[data-dashboard-figures] .detail-value").first().evaluate((node) => {
    return window.getComputedStyle(node).color;
  });
  expect(statValueColor).not.toBe("rgb(255, 255, 255)");
  expect(statValueColor).not.toBe("rgba(255, 255, 255, 0)");
});

test("standalone shell exposes baseline modules and tools from More", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await expect(page.locator("#view-title")).toHaveText("More");

  for (const recordType of ["vehicles", "properties", "inventoryItems", "trips", "portfolios"]) {
    await expect(page.locator(`#mobile-view button[data-record-type="${recordType}"]`)).toBeVisible();
  }
  // Modules are listed A-Z, matching the web nav (#597).
  await expect(page.locator("#mobile-view button[data-record-type] h3")).toHaveText([
    "Inventory",
    "Properties",
    "Travel",
    "Vehicles",
    "Wealth",
  ]);

  for (const nav of ["search", "spend", "calendar", "reminders", "import", "assistant", "settings", "help"]) {
    await expect(page.locator(`#mobile-view button[data-nav="${nav}"]`)).toBeVisible();
  }
});

test("standalone shell routes core records, documents, search, and wealth trade history", async ({ page }) => {
  // #332's terminology rename applies to the view title (typeLabel); the
  // space-constrained bottom nav keeps the original short labels.
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await expect(page.locator("#view-title")).toHaveText("Contracts");
  await expect(page.getByRole("button", { name: /Broadband Plan/ })).toBeVisible();

  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await expect(page.locator("#view-title")).toHaveText("Warranties");
  await expect(page.getByRole("button", { name: /Laptop/ })).toBeVisible();

  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await expect(page.locator("#view-title")).toHaveText("Documents");
  await expect(page.getByText("insurance.pdf")).toBeVisible();
  await expect(page.getByText("receipt.pdf")).toBeVisible();

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="search"]').click();
  await expect(page.locator("#view-title")).toHaveText("Search");
  await page.locator("#global-search").fill("laptop");
  await expect(page.getByRole("button", { name: /Laptop/ })).toBeVisible();
  await page.locator("#back-button").click();
  await expect(page.locator("#view-title")).toHaveText("More");

  await page.getByRole("button", { name: /Wealth/ }).click();
  await expect(page.locator("#view-title")).toHaveText("Wealth");
  await expect(page.getByRole("button", { name: /Family Portfolio/ })).toBeVisible();
  await page.getByRole("button", { name: /Family Portfolio/ }).click();
  await expect(page.getByRole("heading", { name: "Trade history" })).toBeVisible();
  await expect(page.getByRole("button", { name: /BUY VAS/ })).toBeVisible();
});

test("standalone Assistant finds records for every word it suggests (#877)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="assistant"]').click();
  const box = page.locator("#assistant-query");
  const results = page.locator("#assistant-results");
  // Read from the page, so a reworded suggestion is checked too.
  const placeholder = (await box.getAttribute("placeholder")) ?? "";
  const hint = (await results.textContent())?.match(/search for (.+) dates/)?.[1] ?? "";
  const suggested = [...placeholder.matchAll(/“(.+?)”/g)].map((m) => m[1]).concat(hint.split(/, (?:or )?/));
  expect(suggested.length).toBeGreaterThanOrEqual(7);

  const finds: [RegExp, RegExp][] = [
    [/^warranty$/, /Laptop/],
    [/^(rego|registration)$/, /Family Car/],
    [/^insurance$/, /Family Car/],
    [/^contract$/, /Broadband Plan/],
    [/^portfolio$/, /Family Portfolio/],
  ];
  // Both words for a registration work, whichever one is suggested.
  for (const word of new Set([...suggested, "rego", "registration"])) {
    const record = finds.find(([pattern]) => pattern.test(word))?.[1];
    expect(record, `no expected record for "${word}"`).toBeDefined();
    await box.fill(word);
    await expect(results.getByRole("button", { name: record }).first(), word).toBeVisible();
  }

  // Other kinds, and Search, which shares the lookup.
  await page.locator("#back-button").click();
  await page.locator('#mobile-view button[data-nav="search"]').click();
  for (const [word, record] of [["vehicles", /Family Car/], ["Trip", /Japan Holiday/], ["tenancy", /Alex Tenant/], ["trades", /BUY VAS/]] as const) {
    await page.locator("#global-search").fill(word);
    await expect(page.locator("#search-results").getByRole("button", { name: record }).first(), word).toBeVisible();
  }
});

test("standalone Search lists records that say the word before ones that are only of that kind (#877)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const laptop = rows.products[0] as Record<string, unknown>;
    // More Warranties than the 60 results Search shows.
    for (let i = 0; i < 70; i += 1) rows.products.push({ ...laptop, id: `bulk-${i}`, description: `Gadget ${i}` });
    (rows.trips[0] as Record<string, unknown>).notes = "Bring the warranty card";
    Object.assign(rows.vehicles[0] as Record<string, unknown>, { rego_expiry: null, insurance_expiry: null });
    rows.vehicles.unshift({ id: "vehicle-sold", label: "Sold Van", archived_at: "2098-01-01T00:00:00.000Z", updated_at: "2099-02-01T00:00:00.000Z" });
  });
  await reloadStandalone(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="search"]').click();
  const cards = page.locator("#search-results .record-card");
  await page.locator("#global-search").fill("warranty");
  await expect(cards.first()).toContainText("Japan Holiday");
  await expect(cards).toHaveCount(60);
  // Two letters are too few to mean a kind of record.
  await page.locator("#global-search").fill("wa");
  await expect(cards.filter({ hasText: "Gadget" })).toHaveCount(0);
  // A Vehicle with neither date isn't found by them.
  await page.locator("#global-search").fill("rego");
  await expect(cards.filter({ hasText: "Family Car" })).toHaveCount(0);
  // Archived ones come after the household's current ones.
  await page.locator("#global-search").fill("vehicle");
  await expect(page.locator('#search-results [data-open-record="vehicles"] h3')).toHaveText(["Family Car", "Sold Van"]);
});

test("standalone property screens expose 0.16 tenancies and statements", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: /Properties/ }).click();
  await expect(page.locator("#view-title")).toHaveText("Properties");
  await page.getByRole("button", { name: /Home.*1 Hearth Street/ }).click();

  await expect(page.getByRole("heading", { name: "Tenancy", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tenancies" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Tenancy · Alex Tenant/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Rental statements" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Statement · 1 Feb 2099/ })).toBeVisible();

  await page.getByRole("button", { name: /Tenancy · Alex Tenant/ }).click();
  await expect(page.getByText("Weekly rent")).toBeVisible();
  await expect(page.getByText("$650.00", { exact: true })).toBeVisible();
  await page.locator("#back-button").click();

  await page.locator('button[data-form-type="rentalStatements"]').click();
  await expect(page.locator("#view-title")).toHaveText("Add record");
  await page.locator('input[name="statementDate"]').fill("2099-03-01");
  await page.locator('input[name="grossRent"]').fill("2600");
  await page.locator('input[name="managementFee"]').fill("195");
  await page.locator('input[name="otherDeductions"]').fill("30");
  await page.locator('form[data-save-type="rentalStatements"]').getByRole("button", { name: "Save" }).click();

  await expect(page.locator("#standalone-status")).toContainText("Saved");
  const runs = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
  expect(runs.some((run) => run.statement.includes("INSERT INTO rental_statements") && run.values.includes("property-1") && run.values.includes(2375))).toBe(true);

  // Amounts take as many decimals as the currency picked, and an amount worked
  // out from them is rounded to the same (#912 review).
  await page.locator('button[data-form-type="rentalStatements"]').click();
  await page.locator('input[name="statementDate"]').fill("2099-04-01");
  const gross = page.locator('input[name="grossRent"]');
  await gross.fill("12.345");
  const refused = () => gross.evaluate((input: HTMLInputElement) => input.validity.stepMismatch);
  expect(await refused()).toBe(true);
  await page.locator('select[name="currency"]').selectOption("KWD");
  expect(await refused()).toBe(false);
  await page.locator('input[name="managementFee"]').fill("0.1");
  await page.locator('form[data-save-type="rentalStatements"]').getByRole("button", { name: "Save" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Saved");
  const saved = await page.evaluate(() =>
    (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } })
      .__hearthStandaloneTest?.sqliteRuns.findLast((run) => run.statement.includes("INSERT INTO rental_statements"))?.values,
  );
  expect(saved).toEqual(expect.arrayContaining([12.345, 0.1, 12.245, "KWD"]));
});

test("standalone shell exposes 0.16 document parity actions", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await expect(page.locator(".record-card").filter({ hasText: "receipt.pdf" }).getByText("Possible duplicate")).toBeVisible();
  await expect(page.getByText(/Likely duplicate/)).toBeVisible();

  await page.getByRole("button", { name: "Mark important" }).click();
  let runs = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
  expect(runs.some((run) => run.statement.includes("UPDATE documents SET important = ?") && run.values.includes(1) && run.values.includes("document-1"))).toBe(true);

  await page.locator('form[data-file-inbox-id="inbox-1"] select[name="target"]').selectOption("vehicle|vehicle-1");
  await page.locator('form[data-file-inbox-id="inbox-1"]').getByRole("button", { name: "File document" }).click();
  runs = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
  expect(runs.some((run) => run.statement.includes("UPDATE documents SET is_head = 0") && run.values.includes("document-1"))).toBe(true);
  expect(runs.some((run) => run.statement.includes("INSERT INTO documents") && run.values.includes("document-1"))).toBe(true);
});

// #820 — as on the web, the label follows the Category, live.
test("standalone a contract's number is called Policy number for insurance", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const form = page.locator('form[data-save-type="contracts"]');
  await expect(form.getByLabel("Contract number")).toHaveValue("BB-123");
  await form.locator('select[name="category"]').selectOption("CAR_INSURANCE");
  await expect(form.getByLabel("Policy number")).toHaveValue("BB-123");
  await expect(form.getByLabel("Contract number")).toHaveCount(0);
  await form.locator('select[name="category"]').selectOption("LOAN");
  await expect(form.getByLabel("Contract number")).toHaveValue("BB-123");
});

test("standalone detail screens expose copyable baseline identifiers", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  await expect(page.getByText("Confirm details before reminders run")).toBeVisible();
  await expect(page.getByText("Details need review; reminders are held until confirmed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy Contract number" })).toBeVisible();
  await page.getByRole("button", { name: "Copy Contract number" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Copied");
  await page.getByRole("button", { name: "Confirm details" }).click();
  const runs = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
  expect(runs.some((run) => run.statement.includes("UPDATE contracts SET extraction_pending = 0") && run.values.includes("contract-1"))).toBe(true);
});

test("standalone reminders hold unconfirmed records and record local schedule history", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await expect(page.getByText("Last scheduled 13 Feb 2099 (30d)")).toBeVisible();
  await page.getByRole("button", { name: "Enable reminders" }).click();

  const snapshot = await page.evaluate(() => {
    return (window as Window & {
      __hearthStandaloneTest?: {
        sqliteRuns: { statement: string; values: unknown[] }[];
        scheduledNotifications: { isExactNotification?: boolean; schedule?: { allowWhileIdle?: boolean }; extra?: { recordId?: string } }[];
      };
    }).__hearthStandaloneTest;
  });
  expect(snapshot?.scheduledNotifications.some((notification) => notification.extra?.recordId === "contract-1")).toBe(false);
  // #787: an exact alarm would send Android people to its settings page.
  expect(snapshot?.scheduledNotifications.length).toBeGreaterThan(0);
  expect(snapshot?.scheduledNotifications.every((notification) => notification.isExactNotification === false)).toBe(true);
  // #1193: Android holds an ordinary alarm back while the phone is idle.
  expect(snapshot?.scheduledNotifications.every((notification) => notification.schedule?.allowWhileIdle === true)).toBe(true);
  expect(snapshot?.sqliteRuns.some((run) => run.statement.includes("INSERT INTO reminder_delivery_logs") && run.values.includes("SCHEDULED"))).toBe(true);
});

test("standalone says when notifications are off in the phone's Settings, and reschedules once they're back (#898)", async ({ page }) => {
  const setPermission = (display: string) =>
    page.evaluate((value) => {
      localStorage.setItem("hearth-test-notifications", value);
      document.dispatchEvent(new Event("visibilitychange"));
    }, display);
  const openReminders = async () => {
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await page.locator('#mobile-view button[data-nav="reminders"]').click();
  };
  const scheduled = () =>
    page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { scheduledNotifications: unknown[] } }).__hearthStandaloneTest.scheduledNotifications.length);
  const card = page.locator("section.card").filter({ has: page.getByRole("heading", { name: "Phone reminders", exact: true }) });
  const off = card.getByText("Notifications are off for Hearth. Turn them on in the phone's Settings.", { exact: true });
  const badge = card.locator(".section-title .badge");

  await openReminders();
  await expect(badge).toHaveText("Off");
  await expect(off).toHaveCount(0);
  await page.getByRole("button", { name: "Enable reminders" }).click();
  await expect(badge).toHaveText("On");
  const before = await scheduled();
  expect(before).toBeGreaterThan(0);

  for (const display of ["denied", "prompt"]) {
    await setPermission(display);
    await expect(off).toBeVisible();
    await expect(badge).toHaveText("Off");
    await setPermission("granted");
    await expect(badge).toHaveText("On");
    await expect(off).toHaveCount(0);
  }
  // A check that fails changes nothing, whichever it said before.
  await setPermission("error");
  await expect(badge).toHaveText("On");
  await setPermission("prompt");
  await expect(off).toBeVisible();
  await setPermission("error");
  await expect(badge).toHaveText("Off");

  // Saving something doesn't make the phone ask; Resync reminders does.
  const asked = () => page.evaluate(() => localStorage.getItem("hearth-test-asked"));
  await setPermission("prompt");
  await page.getByRole("button", { name: "Save default" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Notifications are off for Hearth.");
  expect(await asked()).toBeNull();
  await page.getByRole("button", { name: "Resync reminders" }).click();
  await expect.poll(asked).toBe("true");
  await expect(off).toBeVisible();

  // Turned back on while the app was closed: opening it schedules them again.
  await setPermission("denied");
  await expect(off).toBeVisible();
  // The saved settings outlive the app; the mock's are gone with the page.
  await page.addInitScript(() => {
    const saved = JSON.parse(localStorage.getItem("hearth-test-saved-settings") ?? "[]") as [string, string][];
    const { preferences } = (window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string> } }).__hearthStandaloneTest;
    for (const [key, value] of saved) preferences.set(key, value);
  });
  const restart = async () => {
    await page.evaluate(() => {
      const { preferences } = (window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string> } }).__hearthStandaloneTest;
      const kept = [...preferences].filter(([key]) => key !== "hearth.mobile.runtimeMode");
      localStorage.setItem("hearth-test-saved-settings", JSON.stringify(kept));
    });
    await reloadStandalone(page);
  };
  await restart();
  await openReminders();
  await expect(off).toBeVisible();
  expect(await scheduled()).toBe(0);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="settings"]').click();
  await expect(page.locator(".detail-row").filter({ has: page.getByText("Phone reminders", { exact: true }) })).toContainText("Off in the phone's Settings");
  await page.evaluate(() => localStorage.setItem("hearth-test-notifications", "granted"));
  await restart();
  await expect.poll(scheduled).toBe(before);
  await openReminders();
  await expect(badge).toHaveText("On");
});

// iOS keeps only the soonest 64 pending notifications and drops the rest
// without saying. So the app schedules the soonest 60, and adds the later
// ones as the earlier ones pass, when it's next opened.
test("standalone schedules the soonest 60 reminders, and the rest once there's room", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const plan = { category: "OTHER", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", cost: 20, currency: "AUD", billing_frequency: "MONTHLY", reminder_days_before: "30,14,7,1", updated_at: "2099-01-01T00:00:00.000Z" };
    // 20 plans, 4 Reminders each: one ends each day from 1 August.
    for (let i = 0; i < 20; i += 1) {
      rows.contracts.push({ ...plan, id: `many-${i}`, title: `Many Plan ${i}`, end_date: `2099-08-${String(i + 1).padStart(2, "0")}` });
    }
  });
  await page.clock.setFixedTime(new Date("2099-06-01T09:00:00"));
  await reloadStandalone(page);
  const many = () =>
    page.evaluate(() =>
      ((window as unknown as { __hearthStandaloneTest: { scheduledNotifications: { schedule: { at: string | Date }; extra?: { recordId?: string } }[] } }).__hearthStandaloneTest.scheduledNotifications)
        .filter((n) => (n.extra?.recordId ?? "").startsWith("many-"))
        .map((n) => new Date(n.schedule.at).toISOString().slice(0, 10))
        .sort(),
    );
  const total = () =>
    page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { scheduledNotifications: unknown[] } }).__hearthStandaloneTest.scheduledNotifications.length);

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await page.getByRole("button", { name: "Enable reminders" }).click();
  await expect(page.locator("#standalone-status")).toContainText("60 reminders scheduled.");
  expect(await total()).toBe(60);
  // The 1-day Reminders of the last plans are the latest, so they wait.
  const first = await many();
  expect(first).not.toContain("2099-08-19");
  expect(first.at(-1)! < "2099-08-19").toBe(true);

  // Coming back with nothing passed schedules nothing again.
  const logs = () =>
    page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string }[] } }).__hearthStandaloneTest.sqliteRuns.filter((run) => run.statement.includes("INSERT INTO reminder_delivery_logs")).length);
  const before = await logs();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  expect(await logs()).toBe(before);

  // A month on, the earlier ones have passed: opening the app adds the rest.
  // The phone has also lost the ones it held (a force-stop, a restore to a
  // new phone) while the list of them survived: the top-up puts those back.
  await page.evaluate(() => {
    localStorage.setItem("hearth-test-pending", "lost");
    (window as unknown as { __hearthStandaloneTest: { scheduledNotifications: unknown[] } }).__hearthStandaloneTest.scheduledNotifications.length = 0;
  });
  await page.clock.setFixedTime(new Date("2099-07-20T09:00:00"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(many).toContain("2099-08-19");
  await page.evaluate(() => localStorage.removeItem("hearth-test-pending"));
  expect(await total()).toBeLessThanOrEqual(60);
  expect(await total()).toBe(
    await page.evaluate(() => JSON.parse((window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string> } }).__hearthStandaloneTest.preferences.get("hearth.mobile.scheduledReminderIds") ?? "[]").length as number),
  );
  // Only the ones it added went in the history, not all 60 again.
  expect((await logs()) - before).toBeLessThan(60);

  // A build without the limit asked for all of them and kept every id, though
  // the phone held 64: that is put right the next time the app is opened.
  const storedIds = () =>
    page.evaluate(() => JSON.parse((window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string> } }).__hearthStandaloneTest.preferences.get("hearth.mobile.scheduledReminderIds") ?? "[]").length as number);
  await page.evaluate(() => {
    const { preferences } = (window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string> } }).__hearthStandaloneTest;
    const ids = JSON.parse(preferences.get("hearth.mobile.scheduledReminderIds") ?? "[]") as number[];
    preferences.set("hearth.mobile.scheduledReminderIds", JSON.stringify([...ids, ...Array.from({ length: 20 }, (_, i) => 5000 + i)]));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect.poll(storedIds).toBeLessThanOrEqual(60);

  // A Reminder that's no longer wanted, which the phone fails to cancel, stays
  // on the list, so the next sync cancels it (#1101). Each top-up here is
  // started by taking a wanted Reminder off the phone and the list.
  const topUpWith = (stale: boolean) =>
    page.evaluate((stale) => {
      const { preferences, scheduledNotifications } = (window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string>; scheduledNotifications: { id: number }[] } }).__hearthStandaloneTest;
      const ids = JSON.parse(preferences.get("hearth.mobile.scheduledReminderIds") ?? "[]") as number[];
      const wanted = ids.filter((id) => id !== 4242);
      const missing = wanted.pop();
      scheduledNotifications.splice(0, scheduledNotifications.length, ...scheduledNotifications.filter((n) => n.id !== missing));
      if (stale) scheduledNotifications.push({ id: 4242 });
      preferences.set("hearth.mobile.scheduledReminderIds", JSON.stringify([...wanted, ...(stale || ids.includes(4242) ? [4242] : [])]));
      document.dispatchEvent(new Event("visibilitychange"));
      return missing;
    }, stale);
  const listed = () =>
    page.evaluate(() => JSON.parse((window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string> } }).__hearthStandaloneTest.preferences.get("hearth.mobile.scheduledReminderIds") ?? "[]") as number[]);
  await page.evaluate(() => localStorage.setItem("hearth-test-cancel", "error"));
  const putBack = await topUpWith(true);
  await expect.poll(listed).toContain(putBack);
  expect(await listed()).toContain(4242);
  await page.evaluate(() => localStorage.removeItem("hearth-test-cancel"));
  const putBackAgain = await topUpWith(false);
  await expect.poll(listed).toContain(putBackAgain);
  expect(await listed()).not.toContain(4242);
  expect(await storedIds()).toBe(await total());

  // A top-up the phone refuses is tried once, not each time the app comes back.
  await page.evaluate(() => localStorage.setItem("hearth-test-schedule", "error"));
  await page.clock.setFixedTime(new Date("2099-07-30T09:00:00"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator("#standalone-status")).toContainText("Could not schedule");
  // The ones already on the phone stay, and stay known, so they still fire
  // and can still be cancelled. The refused ones are listed with them, in case
  // the phone took some of them.
  expect(await total()).toBeGreaterThan(0);
  expect(await listed()).toEqual(
    expect.arrayContaining(await page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { scheduledNotifications: { id: number }[] } }).__hearthStandaloneTest.scheduledNotifications.map((n) => n.id))),
  );
  const failed = () =>
    page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest.sqliteRuns.filter((run) => run.statement.includes("INSERT INTO reminder_delivery_logs") && run.values.includes("FAILED")).length);
  const failedOnce = await failed();
  expect(failedOnce).toBeGreaterThan(0);
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  expect(await failed()).toBe(failedOnce);
});

// #1205: standalone mode had a scheduler of its own, with its own entry in
// Android's settings. The first start after the update moves onto the shared one.
test.describe("moving onto the shared reminder scheduler (#1205)", () => {
  type Held = { id: number; channelId?: string; schedule?: { at: string }; extra?: { source?: string; recordId?: string } };
  type Phone = { preferences: Map<string, string>; scheduledNotifications: Held[]; reminderChannels: Set<string>; sqliteRuns: { statement: string; values: unknown[] }[]; rowsByTable: Record<string, { id?: string }[]>; updates?: number };
  const OLD_CHANNEL = "hearth-standalone-reminders";

  const phone = (page: ShellPage) =>
    page.evaluate(() => {
      const { preferences, scheduledNotifications, reminderChannels, sqliteRuns, updates } = (window as unknown as { __hearthStandaloneTest: Phone }).__hearthStandaloneTest;
      const history = sqliteRuns.filter((run) => run.statement.includes("INSERT INTO reminder_delivery_logs"));
      return {
        updates: updates ?? 0,
        of: scheduledNotifications.map(({ extra }) => extra?.recordId),
        at: scheduledNotifications.map(({ schedule }) => new Date(schedule?.at ?? 0).getTime()).sort((a, b) => a - b),
        held: scheduledNotifications.map(({ id, channelId, extra }) => ({ id, channelId, source: extra?.source })),
        ids: scheduledNotifications.map(({ id }) => id).sort((a, b) => a - b),
        listed: (JSON.parse(preferences.get("hearth.mobile.scheduledReminderIds") ?? "[]") as number[]).sort((a, b) => a - b),
        on: preferences.get("hearth.mobile.localRemindersEnabled"),
        channels: [...reminderChannels],
        set: history.filter((run) => run.values.includes("SCHEDULED")).length,
        failed: history.filter((run) => run.values.includes("FAILED")).length,
      };
    });
  /** Closes the app and opens it again, with the phone as it was, or as `change` leaves it. */
  async function restart(page: ShellPage, flags: Record<string, string>, change: "as it was" | "before the update" | "before the update, off" | "off, with one the list lost" = "as it was", deleted?: string) {
    await page.evaluate(
      ({ change, OLD_CHANNEL, deleted }) => {
        const { preferences, scheduledNotifications, reminderChannels } = (window as unknown as { __hearthStandaloneTest: Phone }).__hearthStandaloneTest;
        const settings = new Map([...preferences].filter(([key]) => key !== "hearth.mobile.runtimeMode"));
        let held = [...scheduledNotifications];
        let channels = [...reminderChannels];
        if (change === "off, with one the list lost") {
          settings.set("hearth.mobile.localRemindersEnabled", "false");
          settings.set("hearth.mobile.scheduledReminderIds", "[]");
        } else if (change !== "as it was") {
          settings.delete("hearth.mobile.sharedReminderScheduler");
          held = held.map((n) => ({ ...n, channelId: OLD_CHANNEL }));
          // One for a deleted record, which the old list lost; and the connected mode's own.
          held.push({ id: 4242, channelId: OLD_CHANNEL, extra: { source: "hearth-standalone" } }, { id: 77, channelId: "hearth-reminders", extra: { source: "hearth-server" } });
          channels = [OLD_CHANNEL];
          if (change === "before the update, off") settings.set("hearth.mobile.localRemindersEnabled", "false");
        }
        localStorage.setItem("hearth-test-phone", JSON.stringify({ settings: [...settings], held, channels, deleted }));
      },
      { change, OLD_CHANNEL, deleted },
    );
    await reloadStandalone(page, flags);
  }

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const saved = JSON.parse(localStorage.getItem("hearth-test-phone") ?? "null") as { settings: [string, string][]; held: Held[]; channels: string[]; deleted?: string } | null;
      const phone = (window as unknown as { __hearthStandaloneTest: Phone }).__hearthStandaloneTest;
      const { preferences, scheduledNotifications, reminderChannels, rowsByTable } = phone;
      saved?.settings.forEach(([key, value]) => preferences.set(key, value));
      scheduledNotifications.push(...(saved?.held ?? []));
      saved?.channels.forEach((id) => reminderChannels.add(id));
      rowsByTable.products = rowsByTable.products.filter((row) => !saved?.deleted || row.id !== saved.deleted);
      const plugin = (window as unknown as { Capacitor: { Plugins: { LocalNotifications: { schedule: (set: unknown) => Promise<unknown> } } } }).Capacitor.Plugins.LocalNotifications;
      const { schedule } = plugin;
      plugin.schedule = (set) => {
        phone.updates = (phone.updates ?? 0) + 1;
        return schedule(set);
      };
    });
    await reloadStandalone(page, { "hearth-test-platform": "android" });
  });
  async function openReminders(page: ShellPage) {
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await page.locator('#mobile-view button[data-nav="reminders"]').click();
  }
  async function enable(page: ShellPage) {
    await openReminders(page);
    await page.getByRole("button", { name: "Enable reminders" }).click();
    await expect(page.locator("#standalone-status")).toContainText("scheduled.");
  }

  test("leaves one settings entry, no doubles and no leftovers, and adds nothing to the history", async ({ page }) => {
    await enable(page);
    const wanted = await phone(page);
    expect(wanted.ids.length).toBeGreaterThan(0);

    await restart(page, {}, "before the update");
    await expect.poll(async () => (await phone(page)).channels).toEqual(["hearth-reminders"]);
    const after = await phone(page);
    // The other mode's went too, as standalone mode started (#1187).
    expect(after.ids).toEqual(wanted.ids);
    expect(after.held.every((n) => n.channelId === "hearth-reminders")).toBe(true);
    expect(after.listed).toEqual(wanted.ids);
    expect(after.set).toBe(0);

    // Once only.
    await restart(page, {});
    await openReminders(page);
    expect(await phone(page)).toMatchObject({ ids: after.ids, channels: ["hearth-reminders"] });
  });

  for (const broken of ["hearth-test-schedule", "hearth-test-channel"]) {
    test(`finishes at the next start when it was stopped part-way (${broken})`, async ({ page }) => {
      await enable(page);
      const wanted = await phone(page);
      await restart(page, { [broken]: "error" }, "before the update");
      await expect(page.locator("#standalone-status")).toContainText("Could not");
      // The Reminders it had are still set, on the entry they were set with.
      const stopped = await phone(page);
      expect(stopped.ids).toEqual(expect.arrayContaining(wanted.ids));
      expect(stopped.channels).toContain(OLD_CHANNEL);

      await restart(page, { [broken]: "" });
      await expect.poll(async () => (await phone(page)).channels).toEqual(["hearth-reminders"]);
      expect((await phone(page)).ids).toEqual(wanted.ids);
    });
  }

  test("clears what was left when phone reminders are off", async ({ page }) => {
    await enable(page);
    await restart(page, {}, "before the update, off");
    await expect.poll(async () => (await phone(page)).channels).toEqual([]);
    expect((await phone(page)).ids).toEqual([]);
  });

  test("clears one its list lost when phone reminders are off", async ({ page }) => {
    await enable(page);
    await restart(page, {}, "off, with one the list lost");
    await expect(page.locator("#view-title")).toHaveText("Dashboard");
    await expect.poll(async () => (await phone(page)).ids).toEqual([]);
  });

  test("a deleted record's reminders go at the next start when the app was closed before they could", async ({ page }) => {
    await enable(page);
    const before = await phone(page);
    expect(before.of).toContain("product-1");
    await restart(page, {}, "as it was", "product-1");
    await expect.poll(async () => (await phone(page)).of).not.toContain("product-1");
    const after = await phone(page);
    expect(after.of).toEqual(before.of.filter((id) => id !== "product-1"));
    expect([after.listed, after.set]).toEqual([after.ids, 0]);

    await restart(page, {}, "as it was", "product-1");
    await openReminders(page);
    expect((await phone(page)).updates).toBe(0);
  });

  test("a reminder that has shown, which Android still lists, doesn't set them all again", async ({ page }) => {
    await enable(page);
    const before = await phone(page);
    await page.clock.setFixedTime(before.at[0] + 60_000);
    await restart(page, {});
    await openReminders(page);
    expect(await phone(page)).toMatchObject({ updates: 0, ids: before.ids });
  });

  test("says so, and counts nothing as scheduled, when Android can't make the settings entry (#1194)", async ({ page }) => {
    await page.evaluate(() => localStorage.setItem("hearth-test-channel", "error"));
    await openReminders(page);
    await page.getByRole("button", { name: "Enable reminders" }).click();
    await expect(page.locator("#standalone-status")).toContainText("Could not make the channel");
    const after = await phone(page);
    expect([after.ids, after.set, after.on]).toEqual([[], 0, undefined]);
    expect(after.failed).toBeGreaterThan(0);

    // The next one that works is in the history too.
    await page.evaluate(() => localStorage.removeItem("hearth-test-channel"));
    await page.getByRole("button", { name: "Enable reminders" }).click();
    await expect.poll(async () => (await phone(page)).set).toBe(after.failed);
  });

  test("says so when the phone never answers", async ({ page }) => {
    await page.evaluate(() => localStorage.setItem("hearth-test-schedule", "never"));
    await openReminders(page);
    await page.getByRole("button", { name: "Enable reminders" }).click();
    await expect(page.locator("#standalone-status")).toContainText("didn't respond", { timeout: 10_000 });
    expect((await phone(page)).on).toBeUndefined();
  });

  test("stays on when Turn off can't cancel the reminders", async ({ page }) => {
    await enable(page);
    const before = await phone(page);
    await page.evaluate(() => localStorage.setItem("hearth-test-cancel", "error"));
    await page.getByRole("button", { name: "Turn off" }).click();
    await expect(page.locator("#standalone-status")).toContainText("Could not cancel");
    expect(await phone(page)).toMatchObject({ on: "true", listed: before.ids });

    await page.evaluate(() => localStorage.removeItem("hearth-test-cancel"));
    await page.getByRole("button", { name: "Turn off" }).click();
    await expect(page.locator("#standalone-status")).toContainText("turned off");
    expect(await phone(page)).toMatchObject({ on: "false", ids: [] });
  });
});

// #1187: each mode's Reminders stay on the phone when its page goes, so the
// other mode has to take them off.
test.describe("switching modes stops the other mode's reminders (#1187)", () => {
  type Held = { id: number; channelId?: string; schedule?: { at: string | Date }; extra?: { source?: string } };
  type Saved = { settings: [string, string][]; held: Held[]; channels: string[]; url: string; asked: boolean };
  type Phone = { preferences: Map<string, string>; scheduledNotifications: Held[]; reminderChannels: Set<string>; navigations: string[]; saved: (change?: Partial<Saved>) => string };
  const SERVER = "https://hearth.example.com";
  const FROM_SERVER: Held = { id: 77, channelId: "hearth-reminders", extra: { source: "hearth-server" } };

  test.beforeEach(async ({ page }) => {
    // What the phone keeps when the app's page is replaced: settings,
    // notifications and the server's address.
    await page.addInitScript(() => {
      const app = window as unknown as { __hearthStandaloneTest: Phone; Capacitor: { Plugins: Record<string, unknown> } };
      const phone = app.__hearthStandaloneTest;
      const kept = JSON.parse(localStorage.getItem("hearth-test-phone") ?? "null") as Saved | null;
      kept?.settings.forEach(([key, value]) => phone.preferences.set(key, value));
      phone.scheduledNotifications.push(...(kept?.held ?? []));
      kept?.channels.forEach((id) => phone.reminderChannels.add(id));
      let url = kept?.url ?? "";
      let asked = kept?.asked ?? false;
      phone.navigations = [];
      (phone as unknown as { onConnectedNavigate: (url: string) => void }).onConnectedNavigate = (to) => phone.navigations.push(to);
      phone.saved = (change = {}) => {
        const state: Saved = { settings: [...phone.preferences], held: [...phone.scheduledNotifications], channels: [...phone.reminderChannels], url, asked: false, ...change };
        const flags = Object.fromEntries(Object.entries(localStorage).filter(([key]) => key.startsWith("hearth-test-")));
        return `hearth-test-seed:${JSON.stringify({ local: { ...flags, "hearth-test-phone": JSON.stringify(state) } })}`;
      };
      app.Capacitor.Plugins.ServerConfig = {
        getServerUrl: async () => ({ url, opened: false }),
        takeChooserRequest: async () => {
          const answer = { asked };
          asked = false;
          return answer;
        },
        // As the native side: saves the address, then loads the app's page again.
        setServerUrl: async (to: { url: string }) => {
          url = to.url;
          setTimeout(() => {
            window.name = phone.saved();
            location.reload();
          }, 50);
        },
      };
    });
    await reloadStandalone(page, { "hearth-test-platform": "android" });
  });

  const phone = (page: ShellPage) =>
    page.evaluate(() => {
      const { preferences, scheduledNotifications, reminderChannels, navigations } = (window as unknown as { __hearthStandaloneTest: Phone }).__hearthStandaloneTest;
      const idsOf = (source: string) => scheduledNotifications.filter((n) => n.extra?.source === source).map((n) => n.id).sort((a, b) => a - b);
      return {
        standalone: idsOf("hearth-standalone"),
        server: idsOf("hearth-server"),
        at: scheduledNotifications.filter((n) => n.extra?.source === "hearth-standalone").map((n) => new Date(n.schedule!.at).getTime()),
        on: preferences.get("hearth.mobile.localRemindersEnabled"),
        channels: [...reminderChannels],
        navigations,
      };
    });
  /** The app's own page loads again: a new start of the app, or the native side coming back to it. */
  async function load(page: ShellPage, how: "a new start" | "the server failed" | "Change server or mode", flags: Record<string, string> = {}) {
    await page.evaluate(
      ({ how, flags }) => {
        for (const [key, value] of Object.entries(flags)) localStorage.setItem(key, value);
        if (how !== "the server failed") {
          localStorage.removeItem("lastConnectAttempt");
          sessionStorage.clear();
        }
        window.name = (window as unknown as { __hearthStandaloneTest: Phone }).__hearthStandaloneTest.saved({ asked: how === "Change server or mode" });
      },
      { how, flags },
    );
    await page.reload();
  }
  const hold = (page: ShellPage, notification: Held) =>
    page.evaluate((held) => void (window as unknown as { __hearthStandaloneTest: Phone }).__hearthStandaloneTest.scheduledNotifications.push(held), notification);
  async function enable(page: ShellPage) {
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await page.locator('#mobile-view button[data-nav="reminders"]').click();
    await page.getByRole("button", { name: "Enable reminders" }).click();
    await expect(page.locator("#standalone-status")).toContainText("scheduled.");
    const { standalone } = await phone(page);
    expect(standalone.length).toBeGreaterThan(1);
    return standalone;
  }
  async function switchMode(page: ShellPage) {
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await page.locator('#mobile-view button[data-nav="settings"]').click();
    await page.locator("#mobile-view").getByRole("button", { name: "Switch mode" }).click();
    await expect(page.locator("#mode-screen")).toBeVisible();
  }
  async function connect(page: ShellPage, url = SERVER) {
    await page.getByRole("button", { name: "Connect to my server" }).click();
    await page.locator("#server-url").fill(url);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
  }
  const opened = (page: ShellPage, url = SERVER) => expect.poll(async () => (await phone(page)).navigations).toEqual([url]);
  async function useOnThisDevice(page: ShellPage) {
    await page.getByRole("button", { name: "Use on this device" }).click();
    await expect(page.locator("#standalone-screen")).toBeVisible();
  }

  test("opening a server stops this phone's, and coming back after New Year sets the ones still to come", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2098-12-31T08:00:00"));
    await enable(page);
    const before = await phone(page);
    await hold(page, FROM_SERVER);

    await switchMode(page);
    await connect(page);
    await opened(page);
    expect(await phone(page)).toMatchObject({ standalone: [], server: [77], on: "true" });

    await load(page, "Change server or mode");
    expect((await phone(page)).server).toEqual([77]);
    // Past the first one's 9 o'clock, so that one isn't set again.
    const first = Math.min(...before.at);
    expect(new Date(first).getFullYear()).toBe(2099);
    await page.clock.setFixedTime(first + 60_000);
    await useOnThisDevice(page);
    const toCome = before.at.filter((at) => at > first).sort();
    await expect.poll(async () => (await phone(page)).at.sort()).toEqual(toCome);
    await expect.poll(async () => (await phone(page)).server).toEqual([]);
    expect((await phone(page)).on).toBe("true");
  });

  test("looking at the other mode, or at the http warning, changes nothing", async ({ page }) => {
    const standalone = await enable(page);
    await hold(page, FROM_SERVER);
    const untouched = { standalone, server: [77] };

    await switchMode(page);
    await page.getByRole("button", { name: "Connect to my server" }).click();
    await expect(page.locator("#connected-screen")).toBeVisible();
    await page.locator("#server-url").fill("http://192.168.1.20:3000");
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.locator("#http-warning-screen")).toBeVisible();
    expect(await phone(page)).toMatchObject(untouched);
    // Closed there: the next start asks for an address again.
    await load(page, "a new start");
    await expect(page.locator("#connected-screen")).toBeVisible();
    expect(await phone(page)).toMatchObject(untouched);
  });

  test("a server that can't be reached costs nothing once you're back on this device", async ({ page }) => {
    const standalone = await enable(page);
    await switchMode(page);
    await connect(page);
    await opened(page);
    await load(page, "the server failed");
    await expect(page.locator("#connected-status")).toContainText("Could not reach");
    await page.locator("#connected-screen").getByRole("button", { name: "Back" }).click();
    await useOnThisDevice(page);
    await expect.poll(async () => (await phone(page)).standalone).toEqual(standalone);
  });

  for (const cancel of ["error", "never"]) {
    test(`a phone that can't cancel (${cancel}) still opens the server, and the next start tries again`, async ({ page }) => {
      const standalone = await enable(page);
      await page.evaluate((value) => localStorage.setItem("hearth-test-cancel", value), cancel);
      await switchMode(page);
      await connect(page);
      await opened(page);
      expect((await phone(page)).standalone).toEqual(standalone);

      await load(page, "a new start", { "hearth-test-cancel": "" });
      await opened(page);
      expect((await phone(page)).standalone).toEqual([]);
    });

    test(`a phone that can't cancel (${cancel}) still opens standalone mode, and the next start tries again`, async ({ page }) => {
      await hold(page, FROM_SERVER);
      await load(page, "a new start", { "hearth-test-cancel": cancel });
      await expect(page.locator("#view-title")).toHaveText("Dashboard");
      expect((await phone(page)).server).toEqual([77]);

      await load(page, "a new start", { "hearth-test-cancel": "" });
      await expect.poll(async () => (await phone(page)).server).toEqual([]);
    });
  }

  test("a server that failed tries the cancel again when the app's page is back", async ({ page }) => {
    await enable(page);
    await page.evaluate(() => localStorage.setItem("hearth-test-cancel", "error"));
    await switchMode(page);
    await connect(page);
    await opened(page);
    await load(page, "the server failed", { "hearth-test-cancel": "" });
    await expect(page.locator("#connected-status")).toContainText("Could not reach");
    await expect.poll(async () => (await phone(page)).standalone).toEqual([]);
  });

  test("Back while the app is still connecting opens no server, and the reminders are set again", async ({ page }) => {
    const standalone = await enable(page);
    await page.evaluate(() => localStorage.setItem("hearth-test-cancel", "never"));
    await switchMode(page);
    await connect(page);
    await expect(page.locator("#connected-status")).toContainText("Connecting to");
    // The app's page loads again first, and waits there for the phone.
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).includes("hearth-test-phone"))).toBe(true);
    await page.locator("#connected-screen").getByRole("button", { name: "Back" }).click();
    await page.evaluate(() => localStorage.removeItem("hearth-test-cancel"));
    await useOnThisDevice(page);
    await page.waitForTimeout(2500);
    expect((await phone(page)).navigations).toEqual([]);
    await expect(page.locator("#standalone-screen")).toBeVisible();
    await expect.poll(async () => (await phone(page)).standalone, { timeout: 15_000 }).toEqual(standalone);
  });

  test("a different server stops the last one's, and the same one doesn't", async ({ page }) => {
    await switchMode(page);
    await connect(page);
    await opened(page);
    await hold(page, FROM_SERVER);
    await load(page, "a new start");
    await opened(page);
    expect((await phone(page)).server).toEqual([77]);

    await load(page, "Change server or mode");
    await connect(page, "https://other.example.com");
    await opened(page, "https://other.example.com");
    expect((await phone(page)).server).toEqual([]);
  });

  test("someone who updates while connected loses the old settings entry and its reminders", async ({ page }) => {
    await switchMode(page);
    await connect(page);
    await opened(page);
    await hold(page, { id: 4242, channelId: "hearth-standalone-reminders", schedule: { at: "2099-02-01T09:00:00" }, extra: { source: "hearth-standalone" } });
    await page.evaluate(() => {
      const { preferences, reminderChannels } = (window as unknown as { __hearthStandaloneTest: Phone }).__hearthStandaloneTest;
      preferences.delete("hearth.mobile.sharedReminderScheduler");
      reminderChannels.add("hearth-standalone-reminders");
    });
    await load(page, "a new start");
    await opened(page);
    const after = await phone(page);
    expect([after.standalone, after.channels]).toEqual([[], []]);
  });

  test("the first screen says so", async ({ page }) => {
    await switchMode(page);
    await expect(page.locator("#mode-screen")).toContainText("Reminders for records on this phone stop while you're connected to a server");
  });
});

// Android's own limit is 500 alarms, so it keeps far more.
test("standalone schedules every reminder on Android when there are 80", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const plan = { category: "OTHER", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", cost: 20, currency: "AUD", billing_frequency: "MONTHLY", reminder_days_before: "30,14,7,1", updated_at: "2099-01-01T00:00:00.000Z" };
    for (let i = 0; i < 20; i += 1) {
      rows.contracts.push({ ...plan, id: `many-${i}`, title: `Many Plan ${i}`, end_date: `2099-08-${String(i + 1).padStart(2, "0")}` });
    }
  });
  await page.clock.setFixedTime(new Date("2099-06-01T09:00:00"));
  await reloadStandalone(page, { "hearth-test-platform": "android" });
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await page.getByRole("button", { name: "Enable reminders" }).click();
  await expect(page.locator("#standalone-status")).toContainText("reminders scheduled.");
  const many = await page.evaluate(() =>
    ((window as unknown as { __hearthStandaloneTest: { scheduledNotifications: { extra?: { recordId?: string } }[] } }).__hearthStandaloneTest.scheduledNotifications).filter((n) => (n.extra?.recordId ?? "").startsWith("many-")).length,
  );
  expect(many).toBe(80);
});

test("tapping a standalone reminder opens its record", async ({ page }) => {
  const tap = (extra: Record<string, unknown>) =>
    page.evaluate((extra) => (window as unknown as { __hearthStandaloneTest: { tapNotification: (n: unknown) => void } }).__hearthStandaloneTest.tapNotification({ id: 1, extra }), extra);
  const heading = page.locator("#mobile-view .hero-card h2");

  await tap({ source: "hearth-standalone", recordType: "contracts", recordId: "contract-1" });
  await expect(heading).toHaveText("Broadband Plan");

  // Not one of this app's, or a record that has gone: the screen stays.
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  const more = await page.locator("#mobile-view").innerHTML();
  await tap({ source: "hearth-server", url: "/contracts/contract-1" });
  await tap({ source: "hearth-standalone", recordType: "contracts", recordId: "gone" });
  await tap({ source: "hearth-standalone", recordType: "nonsense", recordId: "contract-1" });
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  expect(await page.locator("#mobile-view").innerHTML()).toBe(more);

  // A Lease's opens its Property, also one from a build that didn't say so.
  await tap({ source: "hearth-standalone", recordType: "rentalAgreements", recordId: "rental-agreement-1" });
  await expect(heading).toHaveText("Home");
  // Back goes to the Dashboard, not a list it didn't come from.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.locator("#view-title")).toHaveText("Dashboard");

  // A half-filled form stays.
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.locator("#mobile-view").getByRole("button", { name: "Add", exact: true }).click();
  const title = page.locator('#mobile-view form[data-save-type] input[name="title"]');
  await title.fill("Half typed");
  await tap({ source: "hearth-standalone", recordType: "contracts", recordId: "contract-1" });
  await expect(title).toHaveValue("Half typed");
});

test("standalone reminder setup states are neutral and counted once (#412)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();

  // The Broadband Plan is held for review: it can't run, so it is Missing
  // setup only, not also Due soon, and its badge is neutral.
  const miniCard = (title: string) => page.locator(".mini-card").filter({ hasText: title }).locator("strong");
  await expect(miniCard("Due soon / overdue")).toHaveText("0");
  await expect(miniCard("Missing setup")).toHaveText("1");

  const held = page.locator(".record-card").filter({ hasText: "Broadband Plan" });
  await expect(held).not.toHaveClass(/warning-card|danger-card/);
  const badge = held.locator(".badge").filter({ hasText: "Held" });
  await expect(badge).not.toHaveClass(/warning|danger/);
  const colours = await badge.evaluate((el) => {
    const muted = getComputedStyle(document.documentElement).getPropertyValue("--muted").trim();
    const probe = document.createElement("span");
    probe.style.color = muted;
    document.body.append(probe);
    const expected = getComputedStyle(probe).color;
    probe.remove();
    return { actual: getComputedStyle(el).color, expected };
  });
  expect(colours.actual).toBe(colours.expected);
});

type BackupHarness = {
  fileWrites: { directory?: string; path?: string; data?: string; encoding?: string }[];
  files: Map<string, string>;
  fileTimes: Map<string, number>;
  shares: { files: string[]; contents: (string | null)[] }[];
  preferences: Map<string, string>;
  sqliteRuns: { statement: string; values: unknown[]; transaction?: boolean }[];
  rowsByTable: Record<string, { id?: string; title?: string }[]>;
};

async function openBackupSettings(page: ShellPage) {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="settings"]').click();
  await expect(page.getByRole("heading", { name: "Back up this phone" })).toBeVisible();
}

// Exports through Settings and returns the backup file's text (#226).
async function exportBackup(page: ShellPage, password = "correct horse battery") {
  const form = page.locator("form[data-export-standalone-backup-form]");
  await form.getByLabel("Backup password").fill(password);
  await form.getByLabel("Confirm password").fill(password);
  await form.getByRole("button", { name: "Export and share" }).click();
  await continuePastSavePasswordStep(page, password);
  await expect(page.locator("#standalone-status")).toContainText(/Backup hearth-standalone-\S+ shared/);
  // The text is what the share sheet was handed: the cache copy is gone.
  return page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    const write = harness.fileWrites.findLast((candidate) => candidate.path?.startsWith("hearth-backups/hearth-standalone-"));
    return { write: write ? { directory: write.directory, path: write.path, encoding: write.encoding } : null, text: harness.shares.at(-1)?.contents[0] ?? "" };
  });
}

// Fills in the export form and stops at the save-your-password step.
async function startExport(page: ShellPage, password = "correct horse battery") {
  const form = page.locator("form[data-export-standalone-backup-form]");
  await form.getByLabel("Backup password").fill(password);
  await form.getByLabel("Confirm password").fill(password);
  await form.getByRole("button", { name: "Export and share" }).click();
  await expect(page.locator("[data-save-backup-password]")).toBeVisible();
}

// What the export left behind: backup files in the cache, shares, and the
// recorded last backup.
function exportState(page: ShellPage) {
  return page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    return {
      cacheFiles: [...harness.files.keys()].filter((key) => key.startsWith("CACHE:hearth-backups/")),
      shares: harness.shares.length,
      sharedText: harness.shares.at(-1)?.contents[0] ?? null,
      lastBackupAt: harness.preferences.get("hearth.mobile.lastBackupAt") ?? null,
    };
  });
}

// The one-time "save this in your password manager" step before an export.
async function continuePastSavePasswordStep(page: ShellPage, password: string) {
  const step = page.locator("[data-save-backup-password]");
  await expect(step.getByRole("heading", { name: "Save this password in your password manager" })).toBeVisible();
  await expect(step.getByLabel("Backup password")).toHaveValue(password);
  await step.getByRole("button", { name: "I've saved it, export now" }).click();
}

async function restoreFile(page: ShellPage, text: string, options: { password?: string; mode?: "replace" | "merge"; confirm?: boolean; name?: string } = {}) {
  const form = page.locator("form[data-import-standalone-backup-form]");
  await form.locator('input[type="file"]').setInputFiles({ name: options.name ?? "backup.hearthbackup", mimeType: "application/octet-stream", buffer: Buffer.from(text) });
  if (options.password != null) await form.getByLabel("Backup password").fill(options.password);
  await form.getByLabel("Restore mode").selectOption(options.mode ?? "replace");
  await form.getByLabel(/I understand Replace deletes/).setChecked(options.confirm ?? true);
  await form.getByRole("button", { name: "Restore backup" }).click();
}

function backupWrites(page: ShellPage) {
  return page.evaluate(() => (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest.fileWrites.filter((write) => write.path?.startsWith("hearth-backups/")));
}

function backupHarness(page: ShellPage) {
  return page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    return { sqliteRuns: harness.sqliteRuns, rowsByTable: harness.rowsByTable };
  });
}

test("standalone backups are encrypted, leave no shared copy, and restore everything", async ({ page }) => {
  await openBackupSettings(page);
  const { write, text } = await exportBackup(page);
  // The copy handed to the share sheet is deleted once it is shared (iOS).
  expect((await exportState(page)).cacheFiles).toEqual([]);
  // Built in the app cache, not the public Documents folder (#226).
  expect(write).toEqual({ directory: "CACHE", path: expect.stringMatching(/^hearth-backups\/hearth-standalone-\d{4}-\d{2}-\d{2}-\d{6}-[0-9a-f]{6}\.hearthbackup$/), encoding: "utf8" });
  const [headerLine, ...records] = text.trim().split("\n");
  expect(JSON.parse(headerLine)).toMatchObject({ kind: "hearth-standalone-backup", formatVersion: 2, cipher: "AES-256-GCM" });
  // Manifest, at least one document part, and the end record.
  expect(records.length).toBeGreaterThanOrEqual(3);
  expect(text).not.toContain("Broadband Plan");
  await expect(page.locator(".detail-row", { hasText: "Last backup" })).not.toContainText("Never");

  // A record added after the backup is gone after a Replace restore.
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    harness.rowsByTable.contracts.push({ id: "contract-after-backup", title: "Added later" });
  });
  await restoreFile(page, text, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  const { sqliteRuns, rowsByTable } = await backupHarness(page);
  const restoreRuns = sqliteRuns.filter((run) => run.transaction === true);
  expect(restoreRuns.some((run) => run.statement === "DELETE FROM contracts")).toBe(true);
  expect(restoreRuns.some((run) => run.statement.startsWith("INSERT OR REPLACE INTO contracts"))).toBe(true);
  expect(rowsByTable.contracts.map((row) => row.id)).not.toContain("contract-after-backup");
  expect(rowsByTable.contracts.map((row) => row.title)).toContain("Broadband Plan");
});

test("standalone restore refuses a wrong password, a cut-off file and an unconfirmed Replace", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);

  await restoreFile(page, text, { password: "not the password" });
  await expect(page.locator("#standalone-status")).toContainText("Wrong backup password");

  const truncated = text.trim().split("\n").slice(0, -1).join("\n");
  await restoreFile(page, truncated, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("incomplete");

  await restoreFile(page, text, { password: "correct horse battery", confirm: false });
  await expect(page.locator("#standalone-status")).toContainText("Tick the box");

  const { sqliteRuns } = await backupHarness(page);
  expect(sqliteRuns.some((run) => run.transaction === true && run.statement.startsWith("DELETE FROM"))).toBe(false);
});

test("standalone backup passwords must match and be long enough", async ({ page }) => {
  await openBackupSettings(page);
  const form = page.locator("form[data-export-standalone-backup-form]");
  await form.getByLabel("Backup password").fill("correct horse battery");
  await form.getByLabel("Confirm password").fill("correct horse batteryX");
  await form.getByRole("button", { name: "Export and share" }).click();
  await expect(page.locator("#standalone-status")).toContainText("do not match");
  // 12 characters at least, with a passphrase hint (#226).
  await expect(form.getByLabel("Backup password")).toHaveAttribute("minlength", "12");
  await expect(form.locator("#backup-password-hint")).toContainText("four or more random words");
  await expect(page.locator("[data-save-backup-password]")).toHaveCount(0);
});

test("standalone export shows the new backup password once, to save in a password manager", async ({ page }) => {
  await openBackupSettings(page);
  const form = page.locator("form[data-export-standalone-backup-form]");
  await expect(form.getByLabel("Backup password")).toHaveAttribute("autocomplete", "new-password");
  await form.getByLabel("Backup password").fill("correct horse battery");
  await form.getByLabel("Confirm password").fill("correct horse battery");
  await form.getByRole("button", { name: "Export and share" }).click();
  const step = page.locator("[data-save-backup-password]");
  await expect(step).toContainText("can't be opened");
  await expect(step.getByLabel("Backup password")).toHaveValue("correct horse battery");
  await expect(step.getByRole("button", { name: "Copy" })).toBeVisible();
  // No backup is made until the step is passed.
  expect((await backupWrites(page)).length).toBe(0);

  // Cancel makes no backup and the password is gone.
  await step.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Backup not made");
  await expect(step).toHaveCount(0);
  expect((await backupWrites(page)).length).toBe(0);

  // Leaving Settings ends the step too: it is never shown a second time.
  await form.getByLabel("Backup password").fill("correct horse battery");
  await form.getByLabel("Confirm password").fill("correct horse battery");
  await form.getByRole("button", { name: "Export and share" }).click();
  await expect(step).toBeVisible();
  await page.locator(".bottom-nav").getByRole("button", { name: "Dashboard" }).click();
  await openBackupSettings(page);
  await expect(step).toHaveCount(0);
  await expect(form).toBeVisible();
});

test("standalone export deletes the cache copy whether sharing succeeds, is cancelled or fails, and keeps the password to try again", async ({ page }) => {
  await openBackupSettings(page);
  await startExport(page);
  const step = page.locator("[data-save-backup-password]");
  const plannedName = (await step.locator("[data-backup-planned-name] strong").textContent()) ?? "";
  expect(plannedName).toMatch(/^hearth-standalone-\d{4}-\d{2}-\d{2}-\d{6}-[0-9a-f]{6}\.hearthbackup$/);

  // Cancelled: nothing left in the cache, not counted, password kept.
  await page.evaluate(() => localStorage.setItem("hearth-test-share", "cancel"));
  await step.getByRole("button", { name: "I've saved it, export now" }).click();
  await expect(page.locator("#standalone-status")).toContainText("sharing was cancelled");
  expect(await exportState(page)).toMatchObject({ cacheFiles: [], shares: 1, lastBackupAt: null });
  await expect(step.getByLabel("Backup password")).toHaveValue("correct horse battery");

  // Failed: the same.
  await page.evaluate(() => localStorage.setItem("hearth-test-share", "error"));
  await step.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#standalone-status")).toContainText("No app can handle this file");
  expect(await exportState(page)).toMatchObject({ cacheFiles: [], shares: 2, lastBackupAt: null });
  await expect(step.getByRole("button", { name: "Try again" })).toBeVisible();

  // Shared: counted, cache copy gone, step over.
  await page.evaluate(() => localStorage.removeItem("hearth-test-share"));
  await step.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#standalone-status")).toContainText(`Backup ${plannedName} shared`);
  const shared = await exportState(page);
  expect(shared).toMatchObject({ cacheFiles: [], shares: 3 });
  expect(shared.lastBackupAt).not.toBeNull();
  await expect(step).toHaveCount(0);
  // Every attempt used the planned name, and the backup opens with the
  // password saved before the first one.
  const uris = await page.evaluate(() => (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest.shares.map((share) => share.files[0]));
  expect(uris.every((uri) => uri.endsWith(`/hearth-backups/${plannedName}`))).toBe(true);
  await restoreFile(page, shared.sharedText ?? "", { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
});

test("standalone export that fails part-way leaves no partial file", async ({ page }) => {
  await openBackupSettings(page);
  await startExport(page);
  await page.evaluate(() => localStorage.setItem("hearth-test-append-error", "1"));
  await page.locator("[data-save-backup-password]").getByRole("button", { name: "I've saved it, export now" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Disk full");
  expect(await exportState(page)).toMatchObject({ cacheFiles: [], shares: 0, lastBackupAt: null });
  await expect(page.locator("[data-save-backup-password]").getByRole("button", { name: "Try again" })).toBeVisible();
  await page.evaluate(() => localStorage.removeItem("hearth-test-append-error"));
});

test("standalone export on Android leaves the shared copy for the app it went to, and sweeps it an hour later", async ({ page }) => {
  await reloadWithTestFlags(page, { "hearth-test-platform": "android" });
  await openBackupSettings(page);
  await exportBackup(page);
  const first = (await exportState(page)).cacheFiles;
  expect(first).toHaveLength(1);

  // A cancelled share is still deleted at once: no app was given it.
  await page.evaluate(() => localStorage.setItem("hearth-test-share", "cancel"));
  await startExport(page);
  await page.locator("[data-save-backup-password]").getByRole("button", { name: "I've saved it, export now" }).click();
  await expect(page.locator("#standalone-status")).toContainText("sharing was cancelled");
  expect((await exportState(page)).cacheFiles).toEqual(first);
  await page.evaluate(() => localStorage.removeItem("hearth-test-share"));
  await page.locator("[data-save-backup-password]").getByRole("button", { name: "Cancel" }).click();

  // An hour on, the next export sweeps the first copy.
  await page.evaluate((key) => {
    (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest.fileTimes.set(key, Date.now() - 61 * 60 * 1000);
  }, first[0]);
  await exportBackup(page);
  const second = (await exportState(page)).cacheFiles;
  expect(second).toHaveLength(1);
  expect(second).not.toEqual(first);

  // And a launch sweeps an old copy too.
  await page.evaluate((files) => {
    window.name = `hearth-test-seed:${JSON.stringify({ files })}`;
  }, { [second[0]]: "old backup" });
  await relaunchStandalone(page);
  await expect.poll(async () => (await exportState(page)).cacheFiles).toEqual([]);
});

type ClipboardHarness = { nativeClipboard: { value: string; changeCount: number; writes: { value: string; expiresInMs?: number }[] } };
const nativeClipboard = (page: ShellPage) =>
  page.evaluate(() => {
    const { value, changeCount, writes } = (window as unknown as { __hearthStandaloneTest: ClipboardHarness }).__hearthStandaloneTest.nativeClipboard;
    return { value, changeCount, writes: [...writes] };
  });

test("standalone save-password step masks the password and leaves no trace once left", async ({ page }) => {
  await page.clock.install();
  await reloadStandalone(page);
  await openBackupSettings(page);
  await startExport(page);
  const field = page.locator("[data-backup-password-value]");
  await expect(field).toHaveAttribute("type", "text");
  expect(await filledPrimaryButtons(page)).toEqual(["Save profile"]);
  await page.locator("[data-save-backup-password]").getByRole("button", { name: "Copy" }).click();
  await expect(page.locator("#standalone-status")).toContainText("clears the clipboard after a minute");
  await expect(field).toHaveAttribute("type", "password");
  // Copied through the native plugin, with the same one-minute expiry.
  expect((await nativeClipboard(page)).writes).toEqual([{ value: "correct horse battery", expiresInMs: 60_000 }]);
  await field.focus();
  await expect(field).toHaveAttribute("type", "text");
  await page.locator("[data-save-backup-password] h3").click();
  await expect(field).toHaveAttribute("type", "password");

  // A minute later the clipboard no longer holds it.
  await page.clock.fastForward(61_000);
  await page.locator("[data-save-backup-password] h3").click();
  await expect.poll(async () => (await nativeClipboard(page)).value).toBe("");

  // Back ends the step.
  await page.locator("#back-button").click();
  await openBackupSettings(page);
  await expect(page.locator("[data-save-backup-password]")).toHaveCount(0);
});

test("standalone copied backup password leaves a later copy from another app alone", async ({ page }) => {
  await page.clock.install();
  await reloadStandalone(page);
  await openBackupSettings(page);
  await startExport(page);
  await page.locator("[data-save-backup-password]").getByRole("button", { name: "Copy" }).click();
  await expect(page.locator("#standalone-status")).toContainText("clears the clipboard after a minute");
  expect((await nativeClipboard(page)).value).toBe("correct horse battery");

  // Within the minute the user copies something in another app.
  await page.evaluate(() => {
    const clipboard = (window as unknown as { __hearthStandaloneTest: ClipboardHarness }).__hearthStandaloneTest.nativeClipboard;
    clipboard.value = "address from another app";
    clipboard.changeCount += 1;
  });
  await page.clock.fastForward(61_000);
  await page.locator("[data-save-backup-password] h3").click();
  await page.locator("[data-save-backup-password] h3").click();
  expect((await nativeClipboard(page)).value).toBe("address from another app");
});

test("standalone copied backup password is cleared through the web clipboard without the native plugin", async ({ page }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.clock.install();
  await reloadWithTestFlags(page, { "hearth-test-no-secure-clipboard": "1" });
  await openBackupSettings(page);
  await startExport(page);
  await page.locator("[data-save-backup-password]").getByRole("button", { name: "Copy" }).click();
  await expect(page.locator("#standalone-status")).toContainText("clears the clipboard after a minute");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("correct horse battery");
  await page.clock.fastForward(61_000);
  await page.locator("[data-save-backup-password] h3").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("");
});

test("standalone Merge restores a document that was filed from the Inbox", async ({ page }) => {
  await openBackupSettings(page);
  // The backup is made after inbox-1 was filed to a contract: a documents
  // row now shares its file, and the Inbox row is soft-deleted.
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    const inbox = (harness.rowsByTable.inbox_documents as unknown as Record<string, unknown>[]).find((row) => row.id === "inbox-1");
    if (inbox) Object.assign(inbox, { deleted_at: "2099-01-05T00:00:00.000Z", version: 2 });
    (harness.rowsByTable.documents as unknown as Record<string, unknown>[]).push({
      id: "document-filed",
      owner_type: "contract",
      owner_id: "contract-1",
      filename: "receipt.pdf",
      storage_key: "receipt.pdf",
      mime_type: "application/pdf",
      size: 1024,
      kind: "RECEIPT",
      important: 0,
      is_head: 1,
      uploaded_at: "2099-01-05T00:00:00.000Z",
      deleted_at: null,
      version: 1,
    });
  });
  const { text } = await exportBackup(page);
  // This phone is from before the filing.
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    const inbox = (harness.rowsByTable.inbox_documents as unknown as Record<string, unknown>[]).find((row) => row.id === "inbox-1");
    if (inbox) Object.assign(inbox, { deleted_at: null, version: 1 });
    harness.rowsByTable.documents = harness.rowsByTable.documents.filter((row) => row.id !== "document-filed");
  });
  await restoreFile(page, text, { password: "correct horse battery", mode: "merge", confirm: false });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  const { rowsByTable } = await backupHarness(page);
  expect(rowsByTable.documents.map((row) => row.id)).toContain("document-filed");
  expect((rowsByTable.inbox_documents as unknown as Record<string, unknown>[]).find((row) => row.id === "inbox-1")?.deleted_at).toBe("2099-01-05T00:00:00.000Z");
});

// #712 — a restored document's type is used for the Blob the phone opens, so
// a crafted backup could make a "document" open as a web page. Restore keeps
// only types uploads allow; anything else becomes a plain download type.
test("standalone restore keeps only allowed document types", async ({ page }) => {
  await openBackupSettings(page);
  await page.evaluate(() => {
    const harness: BackupHarness = Reflect.get(window, "__hearthStandaloneTest");
    const rows: Record<string, unknown>[] = harness.rowsByTable.documents;
    rows.push(
      { ...rows[0], id: "document-html", storage_key: rows[0].storage_key, mime_type: "text/html", version: 1 },
      { ...rows[0], id: "document-png", storage_key: rows[0].storage_key, mime_type: "image/png", version: 1 },
    );
  });
  const { text } = await exportBackup(page);
  await restoreFile(page, text, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  const { sqliteRuns } = await backupHarness(page);
  const inserted = (id: string) =>
    sqliteRuns.find((run) => run.statement.startsWith("INSERT OR REPLACE INTO documents") && run.values.includes(id));
  expect(inserted("document-html")?.values).toContain("application/octet-stream");
  expect(inserted("document-html")?.values).not.toContain("text/html");
  expect(inserted("document-png")?.values).toContain("image/png");
});

// #734 — the other half of #712: opening a restored document never uses a type
// uploads don't allow, even on a row restored before Restore checked types.
test("standalone opens a restored text/html document as a plain download type", async ({ page }) => {
  await openBackupSettings(page);
  await page.evaluate(() => {
    const harness: BackupHarness = Reflect.get(window, "__hearthStandaloneTest");
    const rows: Record<string, unknown>[] = harness.rowsByTable.documents;
    rows.push({ ...rows[0], id: "document-html", owner_type: "contract", owner_id: "contract-1", filename: "crafted.html", mime_type: "text/html", version: 1 });
  });
  const { text } = await exportBackup(page);
  await restoreFile(page, text, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("Restored");

  const opened = await page.evaluateHandle(() => {
    const blobTypes = new Map<string, string>();
    const types: (string | undefined)[] = [];
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob: Blob) => {
      const url = createObjectURL(blob);
      blobTypes.set(url, blob.type);
      return url;
    };
    window.open = (url) => {
      types.push(blobTypes.get(String(url)));
      return null;
    };
    return types;
  });
  const openButton = documentCard(page, "crafted.html").getByRole("button", { name: "Open", exact: true });
  await openBroadbandPlan(page);
  await openButton.click();
  await expect.poll(() => opened.jsonValue()).toEqual(["application/octet-stream"]);

  // The same document as an older restore left it, with the backup's type.
  await page.evaluate(() => {
    const harness: BackupHarness = Reflect.get(window, "__hearthStandaloneTest");
    const row = (harness.rowsByTable.documents as Record<string, unknown>[]).find((candidate) => candidate.id === "document-html");
    if (!row) throw new Error("document-html was not restored");
    row.mime_type = "text/html";
  });
  await openBroadbandPlan(page);
  await openButton.click();
  await expect.poll(() => opened.jsonValue()).toEqual(["application/octet-stream", "application/octet-stream"]);
});

test("standalone Merge keeps a local edit that ties on version unless the backup's is later", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  // contract-1 edited on this phone after the backup, at the same version;
  // product-1 has the same version but an older edit than the backup's.
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    const contract = (harness.rowsByTable.contracts as unknown as Record<string, unknown>[]).find((row) => row.id === "contract-1");
    if (contract) Object.assign(contract, { title: "Edited on this phone", updated_at: "2099-12-31T00:00:00.000Z" });
    const product = (harness.rowsByTable.products as unknown as Record<string, unknown>[]).find((row) => row.id === "product-1");
    if (product) Object.assign(product, { description: "Stale local name", updated_at: "1999-01-01T00:00:00.000Z" });
  });
  await restoreFile(page, text, { password: "correct horse battery", mode: "merge", confirm: false });
  await expect(page.locator("#standalone-status")).toContainText("kept");
  const { rowsByTable } = await backupHarness(page);
  expect(rowsByTable.contracts.find((row) => row.id === "contract-1")?.title).toBe("Edited on this phone");
  expect((rowsByTable.products as unknown as Record<string, unknown>[]).find((row) => row.id === "product-1")?.description).toBe("Laptop");
});

test("standalone restore runs once when it is submitted twice", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  const form = page.locator("form[data-import-standalone-backup-form]");
  await form.locator('input[type="file"]').setInputFiles({ name: "backup.hearthbackup", mimeType: "application/octet-stream", buffer: Buffer.from(text) });
  await form.getByLabel("Backup password").fill("correct horse battery");
  await form.getByLabel(/I understand Replace deletes/).check();
  await form.evaluate((element: HTMLFormElement) => {
    element.requestSubmit();
    element.requestSubmit();
  });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  const { sqliteRuns } = await backupHarness(page);
  expect(sqliteRuns.filter((run) => run.transaction === true && run.statement === "DELETE FROM contracts")).toHaveLength(1);
});

test("standalone restore whose commit is reported as failed after it committed finishes instead of rolling back", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    harness.files.set("DATA:standalone-documents/insurance.pdf", "LOCAL");
    localStorage.setItem("hearth-test-reject-after-commit", "1");
  });
  await restoreFile(page, text, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  const state = await page.evaluate(() => {
    localStorage.removeItem("hearth-test-reject-after-commit");
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    return {
      insurance: harness.files.get("DATA:standalone-documents/insurance.pdf"),
      leftovers: [...harness.files.keys()].filter((key) => key.startsWith("DATA:standalone-restore-")),
      journal: harness.preferences.has("hearth.mobile.restoreJournal"),
    };
  });
  // The backup's file stays with the backup's rows; nothing is rolled back.
  expect(state.insurance).not.toBe("LOCAL");
  expect(state.leftovers).toEqual([]);
  expect(state.journal).toBe(false);
});

test("standalone offers to delete unencrypted backups an older version left, never by itself", async ({ page }) => {
  await page.evaluate(() => {
    const files = {
      "DOCUMENTS:hearth-backups/hearth-standalone-2026-01-01.json": "{}",
      "DOCUMENTS:hearth-backups/hearth-standalone-2026-02-01.json": "{}",
      "DOCUMENTS:hearth-backups/notes.txt": "keep",
    };
    window.name = `hearth-test-seed:${JSON.stringify({ files })}`;
  });
  await relaunchStandalone(page);
  const card = page.locator("[data-legacy-backup-notice]");
  await expect(card).toContainText("2 unencrypted backups from an older version are on this phone. Export an encrypted backup, then delete these.");
  // #630: the card's Delete is secondary, so the dashboard keeps one primary button.
  expect(await filledPrimaryButtons(page)).toEqual(["Back up now"]);
  const legacyFiles = () => page.evaluate(() => [...(window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest.files.keys()].filter((key) => key.startsWith("DOCUMENTS:")).sort());

  // "Not now" hides it from the dashboard and deletes nothing.
  await card.getByRole("button", { name: "Not now" }).click();
  await expect(card).toHaveCount(0);
  expect(await legacyFiles()).toHaveLength(3);

  // Settings still offers Delete; declining the confirm keeps the files.
  await openBackupSettings(page);
  // #630: Save profile stays Settings' one primary button; backup actions are secondary.
  expect(await filledPrimaryButtons(page)).toEqual(["Save profile"]);
  page.once("dialog", (dialog) => dialog.dismiss());
  await card.getByRole("button", { name: "Delete" }).click();
  expect(await legacyFiles()).toHaveLength(3);

  page.once("dialog", (dialog) => dialog.accept());
  await card.getByRole("button", { name: "Delete" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Deleted 2 unencrypted backups.");
  await expect(card).toHaveCount(0);
  expect(await legacyFiles()).toEqual(["DOCUMENTS:hearth-backups/notes.txt"]);
});

test("standalone still merges an older unencrypted JSON backup", async ({ page }) => {
  await openBackupSettings(page);
  const backup = {
    kind: "hearth-standalone-backup",
    version: 1,
    schemaVersion: 7,
    exportedAt: "2099-01-01T00:00:00.000Z",
    tables: {
      // A backup from before #355 has no archived_at: the Vehicle imports as not Archived.
      vehicles: [{ id: "vehicle-imported", label: "Old Backup Car", created_at: "2099-01-01T00:00:00.000Z", updated_at: "2099-01-01T00:00:00.000Z", version: 1 }],
      contracts: [
        {
          id: "contract-imported",
          title: "Imported Contract",
          category: "OTHER",
          provider: "Backup Provider",
          status: "ACTIVE",
          currency: "AUD",
          reminder_days_before: "30,14,7,1",
          extraction_pending: 0,
          is_tax_deductible: 0,
          created_at: "2099-01-01T00:00:00.000Z",
          updated_at: "2099-01-01T00:00:00.000Z",
          version: 1,
        },
      ],
      // A crafted path is refused before it becomes a file path.
      inboxDocuments: [{ id: "inbox-bad", filename: "x.pdf", storage_key: "../../escape.pdf", file_data: "JVBERi0=" }],
    },
  };
  await restoreFile(page, JSON.stringify(backup), { mode: "merge", confirm: false, name: "hearth-backup.json" });
  await expect(page.locator("#standalone-status")).toContainText("Hearth cannot read");

  backup.tables.inboxDocuments = [];
  await restoreFile(page, JSON.stringify(backup), { mode: "merge", confirm: false, name: "hearth-backup.json" });
  await expect(page.locator("#standalone-status")).toContainText("unencrypted older backup");
  const { sqliteRuns, rowsByTable } = await backupHarness(page);
  expect(sqliteRuns.some((run) => run.statement.includes("INSERT OR REPLACE INTO contracts") && run.values.includes("contract-imported"))).toBe(true);
  const importedVehicle = sqliteRuns.find((run) => run.statement.includes("INSERT OR REPLACE INTO vehicles") && run.values.includes("vehicle-imported"));
  // Columns the old backup doesn't have are left out, so they take their
  // defaults rather than a NULL a NOT NULL column refuses.
  const vehicleColumns = importedVehicle?.statement.match(/\(([^)]*)\)/)?.[1].split(", ") ?? [];
  expect(vehicleColumns).toEqual(expect.arrayContaining(["id", "label", "version"]));
  expect(vehicleColumns).not.toContain("archived_at");
  // Merge keeps what was already on the phone.
  expect(rowsByTable.contracts.map((row) => row.title)).toContain("Broadband Plan");
  expect(sqliteRuns.some((run) => run.statement.startsWith("DELETE FROM"))).toBe(false);
});

for (const mode of ["merge", "replace"] as const) {
  test(`standalone restores a backup an iPhone made with the column-name row in it, by ${mode} (#782)`, async ({ page }) => {
    await openBackupSettings(page);
    const contract = {
      id: "contract-from-iphone",
      title: "From An iPhone",
      category: "OTHER",
      status: "ACTIVE",
      currency: "AUD",
      created_at: "2099-01-01T00:00:00.000Z",
      updated_at: "2099-01-01T00:00:00.000Z",
      version: 1,
    };
    const backup = {
      kind: "hearth-standalone-backup",
      version: 1,
      schemaVersion: 7,
      tables: { contracts: [{ ios_columns: Object.keys(contract) }, contract] },
    };
    await restoreFile(page, JSON.stringify(backup), { mode, name: "hearth-backup.json" });
    await expect(page.locator("#standalone-status")).toContainText("Restored 1 record");
    const { rowsByTable } = await backupHarness(page);
    expect(rowsByTable.contracts.map((row) => row.title)).toContain("From An iPhone");
  });
}

test("standalone drops the iOS plugin's column-name row from every query (#782)", async ({ page }) => {
  await page.locator('.bottom-nav [data-record-type="contracts"]').click();
  await expect(page.locator('[data-open-record="contracts"]')).toHaveCount(1);
  await expect(page.locator('[data-open-record="contracts"]')).toContainText("Broadband Plan");

  const { mock, backup } = await page.evaluate(async () => {
    const shell = window as unknown as {
      Capacitor: { Plugins: { CapacitorSQLite: { query: (args: { statement: string }) => Promise<{ values: Record<string, unknown>[] }> } } };
      readBackupTables: () => Promise<{ tables: Record<string, Record<string, unknown>[]> }>;
    };
    return {
      mock: (await shell.Capacitor.Plugins.CapacitorSQLite.query({ statement: "SELECT * FROM contracts" })).values,
      backup: (await shell.readBackupTables()).tables,
    };
  });
  // The mock does return the row, as the iOS plugin does.
  expect(mock[0]).toHaveProperty("ios_columns");
  const rows = Object.values(backup).flat();
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.filter((row) => "ios_columns" in row)).toEqual([]);
});

test("standalone dashboard asks for a backup until one is made", async ({ page }) => {
  await expect(page.locator("[data-backup-nudge]")).toContainText("Nothing on this phone has been backed up yet");
  await openBackupSettings(page);
  await exportBackup(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "Dashboard" }).click();
  await expect(page.getByRole("heading", { name: "What needs attention" })).toBeVisible();
  await expect(page.locator("[data-backup-nudge]")).toHaveCount(0);
});

// #491: a new phone restores through the first screen's offer, not Settings.
const newPhoneOffer = (page: ShellPage) => page.locator("[data-new-phone-restore]");

async function restoreThroughOffer(page: ShellPage, text: string, password: string) {
  const form = page.locator("form[data-new-phone-restore-form]");
  await form.getByLabel("Backup file").setInputFiles({ name: "backup.hearthbackup", mimeType: "application/octet-stream", buffer: Buffer.from(text) });
  await form.getByLabel("Backup password").fill(password);
  await form.getByRole("button", { name: "Restore backup" }).click();
}

// Exports this phone's fixture data with Wealth hidden, then "moves" to a new
// phone: a reload with an empty database and no files or preferences.
async function exportThenOpenNewPhone(page: ShellPage) {
  await openBackupSettings(page);
  await page.locator(".module-setting-card").filter({ has: page.getByRole("heading", { name: "Wealth" }) }).getByRole("button", { name: "Hide module" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Wealth hidden");
  const { text } = await exportBackup(page);
  await reloadWithTestFlags(page, { "hearth-test-empty-db": "1" });
  return text;
}

test("standalone does not offer Restore from a backup when the phone has records (#491)", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "What needs attention" })).toBeVisible();
  await expect(newPhoneOffer(page)).toHaveCount(0);
});

test("standalone new phone restores records, Documents and settings from the first screen (#491)", async ({ page }) => {
  const text = await exportThenOpenNewPhone(page);
  await expect(newPhoneOffer(page)).toBeVisible();
  expect((await backupHarness(page)).rowsByTable.contracts).toEqual([]);

  await restoreThroughOffer(page, text, "correct horse battery");
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  await expect(newPhoneOffer(page)).toHaveCount(0);

  const restored = await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    return {
      contracts: harness.rowsByTable.contracts.map((row) => row.title),
      documents: harness.rowsByTable.documents.map((row) => row.id),
      documentFiles: [...harness.files.keys()].filter((key) => key.includes(":standalone-documents/")),
      modules: harness.preferences.get("hearth.mobile.enabledStandaloneModules") ?? null,
    };
  });
  expect(restored.contracts).toContain("Broadband Plan");
  expect(restored.documents.length).toBeGreaterThan(0);
  expect(restored.documentFiles.length).toBeGreaterThan(0);
  expect(restored.modules).not.toBeNull();
  expect(restored.modules).not.toContain("portfolios");
  // Hidden on the old phone, so hidden here too.
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("button", { name: /Wealth/ })).toHaveCount(0);
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await expect(page.getByText("Broadband Plan").first()).toBeVisible();
});

test("standalone new-phone restore that is cancelled or fails leaves the phone empty and the offer shown (#491)", async ({ page }) => {
  const text = await exportThenOpenNewPhone(page);
  const form = page.locator("form[data-new-phone-restore-form]");
  const emptyAndOffered = async () => {
    await expect(newPhoneOffer(page)).toBeVisible();
    const { sqliteRuns, rowsByTable } = await backupHarness(page);
    expect(sqliteRuns.some((run) => run.transaction === true)).toBe(false);
    expect(rowsByTable.contracts).toEqual([]);
    expect(rowsByTable.documents).toEqual([]);
  };

  // The file picker is closed without choosing a file.
  const chooser = page.waitForEvent("filechooser");
  await form.locator(".file-picker-button").click();
  await (await chooser).setFiles([]);
  await form.getByRole("button", { name: "Restore backup" }).click();
  await emptyAndOffered();

  await restoreThroughOffer(page, text, "not the password");
  await expect(page.locator("#standalone-status")).toContainText("Wrong backup password");
  await emptyAndOffered();

  const truncated = text.trim().split("\n").slice(0, -1).join("\n");
  await restoreThroughOffer(page, truncated, "correct horse battery");
  await expect(page.locator("#standalone-status")).toContainText("incomplete");
  await emptyAndOffered();

  // And it still works after all that.
  await restoreThroughOffer(page, text, "correct horse battery");
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  await expect(newPhoneOffer(page)).toHaveCount(0);
});

test("standalone new-phone restore refuses to replace records added since the offer was shown (#491)", async ({ page }) => {
  const text = await exportThenOpenNewPhone(page);
  await expect(newPhoneOffer(page)).toBeVisible();
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    harness.rowsByTable.contracts.push({ id: "contract-new-phone", title: "Added on the new phone" });
  });
  await restoreThroughOffer(page, text, "correct horse battery");
  await expect(page.locator("#standalone-status")).toContainText("already has records");
  // Redrawn: the phone has a record, so the offer is gone.
  await expect(newPhoneOffer(page)).toHaveCount(0);
  const { sqliteRuns, rowsByTable } = await backupHarness(page);
  expect(sqliteRuns.some((run) => run.transaction === true)).toBe(false);
  expect(rowsByTable.contracts.map((row) => row.id)).toEqual(["contract-new-phone"]);
});

test("standalone new-phone restore checks again for records added while the backup was being checked (#491)", async ({ page }) => {
  const text = await exportThenOpenNewPhone(page);
  await page.evaluate(() => localStorage.setItem("hearth-test-pause-at-staging", "1"));
  await restoreThroughOffer(page, text, "correct horse battery");
  await expect(page.locator("#standalone-status")).toContainText("Checking backup");
  await page.waitForFunction(() => typeof (window as unknown as { __hearthResumeStaging?: () => void }).__hearthResumeStaging === "function");
  // A record lands while the backup is being decrypted and staged.
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    harness.rowsByTable.contracts.push({ id: "contract-during-check", title: "Added during the check" });
    (window as unknown as { __hearthResumeStaging: () => void }).__hearthResumeStaging();
  });
  await expect(page.locator("#standalone-status")).toContainText("already has records");
  const { sqliteRuns, rowsByTable } = await backupHarness(page);
  expect(sqliteRuns.some((run) => run.transaction === true)).toBe(false);
  expect(rowsByTable.contracts.map((row) => row.id)).toEqual(["contract-during-check"]);
  await expect(newPhoneOffer(page)).toHaveCount(0);
});

test("standalone new-phone restore refuses when a Document goes to Trash while the backup is being checked (#491)", async ({ page }) => {
  const text = await exportThenOpenNewPhone(page);
  await page.evaluate(() => localStorage.setItem("hearth-test-pause-at-staging", "1"));
  await restoreThroughOffer(page, text, "correct horse battery");
  await expect(page.locator("#standalone-status")).toContainText("Checking backup");
  await page.waitForFunction(() => typeof (window as unknown as { __hearthResumeStaging?: () => void }).__hearthResumeStaging === "function");
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest;
    harness.rowsByTable.documents.push({ id: "trashed-during-check", owner_type: "contract", owner_id: "gone", filename: "old.pdf", storage_key: "old.pdf", mime_type: "application/pdf", size: 10, is_head: 1, uploaded_at: "2099-01-01T00:00:00.000Z", deleted_at: "2099-01-02T00:00:00.000Z" });
    (window as unknown as { __hearthResumeStaging: () => void }).__hearthResumeStaging();
  });
  await expect(page.locator("#standalone-status")).toContainText("already has records");
  const { sqliteRuns, rowsByTable } = await backupHarness(page);
  expect(sqliteRuns.some((run) => run.transaction === true)).toBe(false);
  expect(rowsByTable.documents.map((row) => row.id)).toEqual(["trashed-during-check"]);
});

test("standalone Start fresh keeps the offer hidden after a relaunch, in the database not Preferences (#491)", async ({ page }) => {
  await reloadWithTestFlags(page, { "hearth-test-empty-db": "1" });
  await newPhoneOffer(page).getByRole("button", { name: "Start fresh" }).click();
  await expect(newPhoneOffer(page)).toHaveCount(0);
  const saved = await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]>; preferences: Map<string, string> } }).__hearthStandaloneTest;
    return { metadata: harness.rowsByTable.schema_metadata ?? [], preferences: [...harness.preferences.keys()] };
  });
  expect(saved.metadata).toContainEqual({ key: "new_phone_offer_dismissed", value: "true" });
  expect(saved.preferences.some((key) => /newPhone/i.test(key))).toBe(false);

  // Relaunch with that database: the offer stays hidden.
  await page.evaluate((metadata) => {
    window.name = `hearth-test-seed:${JSON.stringify({ rows: { schema_metadata: metadata } })}`;
  }, saved.metadata);
  await page.reload();
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#standalone-screen")).toBeVisible();
  await expect(page.getByRole("heading", { name: "What needs attention" })).toBeVisible();
  await expect(newPhoneOffer(page)).toHaveCount(0);
});

test("standalone does not offer Restore from a backup when the only Document is in Trash (#491)", async ({ page }) => {
  await page.evaluate(() => {
    const trashed = { id: "trashed-only", owner_type: "contract", owner_id: "gone", filename: "old.pdf", storage_key: "old.pdf", mime_type: "application/pdf", size: 10, is_head: 1, uploaded_at: "2099-01-01T00:00:00.000Z", deleted_at: "2099-01-02T00:00:00.000Z" };
    window.name = `hearth-test-seed:${JSON.stringify({ rows: { documents: [trashed] } })}`;
  });
  await reloadWithTestFlags(page, { "hearth-test-empty-db": "1" });
  await expect(page.getByRole("heading", { name: "What needs attention" })).toBeVisible();
  await expect(newPhoneOffer(page)).toHaveCount(0);
});

// After the Items switch-over the old Warranty rows stay in their table, but
// they are no longer the records: only the tables in use count (#380).
test("standalone new-phone restore with Items on isn't stopped by a Warranty row left from before Items (#491)", async ({ page }) => {
  const text = await exportThenOpenNewPhone(page);
  await reloadWithTestFlags(page, { "hearth-test-empty-db": "1", "hearth-test-items-canonical": "1" });
  await expect(newPhoneOffer(page)).toBeVisible();
  await page.evaluate(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    rows.products = [{ id: "left-behind", description: "From before Items", deleted_at: null, version: 1 }];
  });

  await restoreThroughOffer(page, text, "correct horse battery");
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  await expect(newPhoneOffer(page)).toHaveCount(0);
});

test("standalone with Items on does not offer Restore from a backup when the phone has an Item (#491)", async ({ page }) => {
  await page.evaluate(() => {
    const item = { id: "ladder", description: "Ladder", has_warranty: 0, legacy_inventory_ids: "[]", currency: "AUD", created_at: "2099-01-01T00:00:00.000Z", updated_at: "2099-01-01T00:00:00.000Z", deleted_at: null, version: 1 };
    const marker = { key: "items_switched_on", value: "1" };
    window.name = `hearth-test-seed:${JSON.stringify({ rows: { items: [item], schema_metadata: [marker] } })}`;
  });
  await reloadWithTestFlags(page, { "hearth-test-empty-db": "1", "hearth-test-items-canonical": "1" });
  await expect(page.getByRole("heading", { name: "What needs attention" })).toBeVisible();
  await expect(newPhoneOffer(page)).toHaveCount(0);
});

// A new install is asked for its currency before the dashboard (#818).
test("standalone new install picks a currency, then restores from the offer and takes the backup's currency (#491)", async ({ page }) => {
  const url = new URL(page.url());
  url.searchParams.set("hearth-test-new-install", "1");
  await page.goto(url.toString());
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.getByRole("heading", { name: "Your currency" })).toBeVisible();
  await page.locator("#first-currency").selectOption("ZAR");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(newPhoneOffer(page)).toBeVisible();

  const profile = { id: "local", display_name: "Us", default_currency: "NZD", created_at: "2020-01-01T00:00:00.000Z", updated_at: "2020-01-01T00:00:00.000Z", version: 3 };
  const contract = { id: "c1", title: "Power", status: "ACTIVE", currency: "NZD", created_at: "2020-01-01T00:00:00.000Z", updated_at: "2020-01-01T00:00:00.000Z", deleted_at: null, version: 1 };
  const backup = { kind: "hearth-standalone-backup", version: 1, schemaVersion: 7, exportedAt: "2099-01-01T00:00:00.000Z", tables: { profile: [profile], contracts: [contract] } };
  const form = page.locator("form[data-new-phone-restore-form]");
  await form.getByLabel("Backup file").setInputFiles({ name: "hearth-backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) });
  await form.getByRole("button", { name: "Restore backup" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Restored 2 records");
  await expect(newPhoneOffer(page)).toHaveCount(0);
  const { rowsByTable } = await backupHarness(page);
  expect((rowsByTable.local_profile as unknown as { default_currency: string }[]).map((row) => row.default_currency)).toEqual(["NZD"]);
});

type FolderEvent = { op: string; path?: string; paths?: string[]; ifExists?: boolean };
const folderEvents = (page: ShellPage) => page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { folderEvents: FolderEvent[] } }).__hearthStandaloneTest.folderEvents);

test("standalone excludes its document folders from iOS device backups at launch and after a restore (#492)", async ({ page }) => {
  const folders = ["standalone-documents", "standalone-restore-staging", "standalone-restore-previous"];
  const exclusions = () => page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { backupExclusions: string[][] } }).__hearthStandaloneTest.backupExclusions);
  expect(await exclusions()).toContainEqual(folders);
  // Old plaintext backups' folder is excluded only if it is already there:
  // the plugin must not create it (the legacy-backup card looks for it).
  expect(await folderEvents(page)).toContainEqual({ op: "exclude", paths: ["hearth-backups"], ifExists: true });
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  const before = (await exclusions()).length;
  await restoreFile(page, text, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  // The staging and aside folders were removed and recreated: excluded again.
  expect((await exclusions()).length).toBeGreaterThan(before);
  expect((await exclusions()).at(-1)).toEqual(folders);
});

test("standalone logs a backup exclusion iOS refuses, and still opens (#492)", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await reloadWithTestFlags(page, { "hearth-test-backup-exclusion": "error" });
  await expect(page.getByRole("heading", { name: "What needs attention" })).toBeVisible();
  expect(errors).toContain("[backup-exclusion] standalone-documents, standalone-restore-staging, standalone-restore-previous: Operation not permitted");
});

test("standalone excludes document files kept from a cleared restore, at launch and when they are kept (#492)", async ({ page }) => {
  await page.evaluate(() => {
    window.name = `hearth-test-seed:${JSON.stringify({
      preferences: { "hearth.mobile.restoreJournal": "{not json" },
      files: { "DATA:standalone-restore-previous-kept-1700000000000/vehicle/old.pdf": "OLD", "DATA:standalone-restore-previous/vehicle/insurance.pdf": "ORIGINAL" },
    })}`;
  });
  await relaunchStandalone(page);
  // One kept by an earlier version is marked at launch.
  expect(await folderEvents(page)).toContainEqual({ op: "exclude", paths: ["standalone-restore-previous-kept-1700000000000"], ifExists: true });

  await openBackupSettings(page);
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("[data-unreadable-restore-journal]").getByRole("button", { name: "Clear unfinished restore" }).click();
  await expect(page.locator("[data-unreadable-restore-journal]")).toHaveCount(0);
  const last = (await folderEvents(page)).filter((event) => event.op === "exclude").at(-1);
  expect(last?.paths).toHaveLength(2);
  expect(last?.paths).toContain("standalone-restore-previous-kept-1700000000000");
  expect(last?.paths?.some((path) => /^standalone-restore-previous-kept-(?!1700000000000)\d+$/.test(path))).toBe(true);
});

test("standalone excludes the restore staging folder again before staging into it after each removal (#492)", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  await restoreFile(page, text, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  await restoreFile(page, text, { password: "correct horse battery" });
  // Each restore clears the staging folder before and after: wait for both
  // restores' clears, since the status already says "Restored".
  const stagingRemovals = (events: FolderEvent[]) => events.flatMap((event, index) => (event.op === "rmdir" && event.path === "standalone-restore-staging" ? [index] : []));
  await expect.poll(async () => stagingRemovals(await folderEvents(page)).length).toBeGreaterThanOrEqual(4);
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  const events = await folderEvents(page);
  const removals = stagingRemovals(events);
  let checkedWrites = 0;
  for (const [n, removal] of removals.entries()) {
    const nextRemoval = removals[n + 1] ?? events.length;
    const nextWrite = events.findIndex((event, index) => index > removal && index < nextRemoval && event.op === "write");
    if (nextWrite === -1) continue;
    checkedWrites += 1;
    const between = events.slice(removal + 1, nextWrite);
    expect(between.some((event) => event.op === "exclude" && event.paths?.includes("standalone-restore-staging")), `exclude between event ${removal} and ${nextWrite}`).toBe(true);
  }
  // Both restores staged files after clearing the folder.
  expect(checkedWrites).toBe(2);
});

test("standalone Help says the data lives only on this phone and links to the backup steps (#492)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="help"]').click();
  const notice = page.locator("#mobile-view [data-device-only-notice]");
  await expect(notice).toContainText("Standalone mode keeps everything on this phone only. Nothing is sent to Hearth or any cloud.");
  await expect(page.locator("[data-new-phone-steps]")).toContainText("Restore from a backup");
  await notice.getByRole("button", { name: "Back up this phone" }).click();
  await expect(page.locator("#view-title")).toHaveText("Settings");
  await expect(page.getByRole("heading", { name: "Back up this phone" })).toBeVisible();
});

test("standalone backup that can't read a document file is not counted as complete", async ({ page }) => {
  await page.evaluate(() => localStorage.setItem("hearth-test-unreadable-file", "receipt.pdf"));
  await openBackupSettings(page);
  const form = page.locator("form[data-export-standalone-backup-form]");
  await form.getByLabel("Backup password").fill("correct horse battery");
  await form.getByLabel("Confirm password").fill("correct horse battery");
  await form.getByRole("button", { name: "Export and share" }).click();
  await continuePastSavePasswordStep(page, "correct horse battery");
  await expect(page.locator("#standalone-status")).toContainText("not counted as a complete backup");
  await expect(page.locator(".detail-row", { hasText: "Last backup" })).toContainText("Never");
  await page.locator(".bottom-nav").getByRole("button", { name: "Dashboard" }).click();
  await expect(page.locator("[data-backup-nudge]")).toBeVisible();
  await page.evaluate(() => localStorage.removeItem("hearth-test-unreadable-file"));
});

test("standalone restore that fails moving a file puts every file back and writes no rows", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    harness.files.set("DATA:standalone-documents/insurance.pdf", "ORIGINAL");
    localStorage.setItem("hearth-test-rename-error", "standalone-documents/receipt.pdf");
  });
  await restoreFile(page, text, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("Restore failed, and this phone was left as it was");
  const state = await page.evaluate(async () => {
    localStorage.removeItem("hearth-test-rename-error");
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    return {
      documentFiles: [...harness.files.entries()].filter(([key]) => key.startsWith("DATA:standalone-documents/")),
      asideFiles: [...harness.files.keys()].filter((key) => key.startsWith("DATA:standalone-restore-previous/")),
      restoreRuns: harness.sqliteRuns.filter((run) => run.transaction === true && run.statement.startsWith("DELETE FROM")).length,
      journal: (await (window as unknown as { Capacitor: { Plugins: { Preferences: { get(a: { key: string }): Promise<{ value: string | null }> } } } }).Capacitor.Plugins.Preferences.get({ key: "hearth.mobile.restoreJournal" })).value,
    };
  });
  expect(state.documentFiles).toEqual([["DATA:standalone-documents/insurance.pdf", "ORIGINAL"]]);
  expect(state.asideFiles).toEqual([]);
  expect(state.restoreRuns).toBe(0);
  expect(state.journal).toBeNull();
});

test("standalone restore whose settings fail to save after the commit says the records were restored", async ({ page }) => {
  await page.evaluate(async () => {
    const prefs = (window as unknown as { Capacitor: { Plugins: { Preferences: { set(a: { key: string; value: string }): Promise<void> } } } }).Capacitor.Plugins.Preferences;
    await prefs.set({ key: "hearth.mobile.enabledStandaloneModules", value: JSON.stringify(["VEHICLES"]) });
    await prefs.set({ key: "hearth.mobile.localRemindersEnabled", value: "false" });
    await prefs.set({ key: "hearth.mobile.defaultReminderDays", value: "60,7" });
  });
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  await page.evaluate(async () => {
    const prefs = (window as unknown as { Capacitor: { Plugins: { Preferences: { set(a: { key: string; value: string }): Promise<void> } } } }).Capacitor.Plugins.Preferences;
    await prefs.set({ key: "hearth.mobile.enabledStandaloneModules", value: JSON.stringify([]) });
    await prefs.set({ key: "hearth.mobile.defaultReminderDays", value: "30,14,7,1" });
    localStorage.setItem("hearth-test-pref-set-error", "hearth.mobile.localRemindersEnabled");
  });
  await restoreFile(page, text, { password: "correct horse battery" });
  const status = page.locator("#standalone-status");
  await expect(status).toContainText("Restored");
  await expect(status).toContainText("could not be saved: phone reminders on or off");
  await expect(status).toContainText("no need to restore again");
  await expect(status).not.toContainText("left as it was");
  const state = await page.evaluate(async () => {
    localStorage.removeItem("hearth-test-pref-set-error");
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    const prefs = (window as unknown as { Capacitor: { Plugins: { Preferences: { get(a: { key: string }): Promise<{ value: string | null }> } } } }).Capacitor.Plugins.Preferences;
    return {
      committed: harness.sqliteRuns.some((run) => run.statement.includes("last_restore_id")),
      modules: (await prefs.get({ key: "hearth.mobile.enabledStandaloneModules" })).value,
      defaultReminderDays: (await prefs.get({ key: "hearth.mobile.defaultReminderDays" })).value,
      journal: (await prefs.get({ key: "hearth.mobile.restoreJournal" })).value,
    };
  });
  expect(state.committed).toBe(true);
  expect(state.modules).toBe(JSON.stringify(["VEHICLES"]));
  // #536's default thresholds travel with the backup like the other settings.
  expect(state.defaultReminderDays).toBe("60,7");
  expect(state.journal).toBeNull();
});

for (const cancel of ["works", "fails"]) {
  test(`standalone restore of a backup with reminders off clears the ones on the phone, or says so (cancel ${cancel})`, async ({ page }) => {
    const reminders = () =>
      page.evaluate(() => {
        const { scheduledNotifications, preferences } = (window as unknown as { __hearthStandaloneTest: BackupHarness & { scheduledNotifications: unknown[] } }).__hearthStandaloneTest;
        return { set: scheduledNotifications.length, on: preferences.get("hearth.mobile.localRemindersEnabled") };
      });
    await page.evaluate(() => (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest.preferences.set("hearth.mobile.localRemindersEnabled", "false"));
    await openBackupSettings(page);
    const { text } = await exportBackup(page);
    await page.locator("#mobile-view").getByRole("button", { name: "Enable reminders" }).click();
    await expect.poll(async () => (await reminders()).on).toBe("true");
    expect((await reminders()).set).toBeGreaterThan(0);

    if (cancel === "fails") await page.evaluate(() => localStorage.setItem("hearth-test-cancel", "error"));
    await restoreFile(page, text, { password: "correct horse battery" });
    const status = page.locator("#standalone-status");
    await expect(status).toContainText("Restored");
    if (cancel === "fails") {
      await expect(status).toContainText("The reminders already on this phone could not be cleared (Could not cancel). Hearth tries again when it next starts.");
    } else {
      expect(await reminders()).toEqual({ set: 0, on: "false" });
      await expect(status).not.toContainText("could not");
    }
  });
}

test("standalone Replace restore deletes the files of documents the backup doesn't have", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    harness.files.set("DATA:standalone-documents/added-later.pdf", "LATER");
    (harness.rowsByTable.documents as unknown as Record<string, unknown>[]).push({ id: "document-later", owner_type: "contract", owner_id: "contract-1", filename: "added-later.pdf", storage_key: "added-later.pdf", deleted_at: null });
  });
  await restoreFile(page, text, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  const keys = await page.evaluate(() => [...(window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest.files.keys()]);
  expect(keys).not.toContain("DATA:standalone-documents/added-later.pdf");
  expect(keys).toContain("DATA:standalone-documents/receipt.pdf");
  expect(keys.filter((key) => key.startsWith("DATA:standalone-restore-"))).toEqual([]);
});

test("standalone Merge never overwrites a row that has no version", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    const term = (harness.rowsByTable.contract_terms as unknown as Record<string, unknown>[]).find((row) => row.id === "term-1");
    if (term) term.cost = 999;
  });
  await restoreFile(page, text, { password: "correct horse battery", mode: "merge", confirm: false });
  await expect(page.locator("#standalone-status")).toContainText("kept");
  const { sqliteRuns, rowsByTable } = await backupHarness(page);
  expect(sqliteRuns.some((run) => run.statement.startsWith("INSERT OR REPLACE INTO contract_terms") && run.values.includes("term-1"))).toBe(false);
  expect((rowsByTable.contract_terms as unknown as Record<string, unknown>[]).find((row) => row.id === "term-1")?.cost).toBe(999);
});

test("standalone Merge never replaces the file of a document it keeps", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    // document-1 changed on the phone after the backup, keeping its key.
    const document = (harness.rowsByTable.documents as unknown as Record<string, unknown>[]).find((row) => row.id === "document-1");
    if (document) Object.assign(document, { version: 5, sha256: "newer-hash" });
    harness.files.set("DATA:standalone-documents/insurance.pdf", "LOCAL-NEWER");
    // A different local row now owns the inbox file's key.
    const inbox = (harness.rowsByTable.inbox_documents as unknown as Record<string, unknown>[]).find((row) => row.id === "inbox-1");
    if (inbox) inbox.id = "inbox-other";
    harness.files.set("DATA:standalone-documents/receipt.pdf", "LOCAL-OTHER");
  });
  await restoreFile(page, text, { password: "correct horse battery", mode: "merge", confirm: false });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  const state = await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    return {
      insurance: harness.files.get("DATA:standalone-documents/insurance.pdf"),
      receipt: harness.files.get("DATA:standalone-documents/receipt.pdf"),
      document: (harness.rowsByTable.documents as unknown as Record<string, unknown>[]).find((row) => row.id === "document-1"),
      inboxIds: (harness.rowsByTable.inbox_documents as unknown as Record<string, unknown>[]).map((row) => row.id),
    };
  });
  expect(state.insurance).toBe("LOCAL-NEWER");
  expect(state.document?.sha256).toBe("newer-hash");
  expect(state.receipt).toBe("LOCAL-OTHER");
  expect(state.inboxIds).toEqual(["inbox-other"]);
});

type CrashSnapshot = { files: Record<string, string>; preferences: Record<string, string>; rows: Record<string, unknown[]>; renames: number; done: boolean };

// Kills a Replace restore at one point (after its Nth file move, or right
// after its commit), relaunches the app on exactly what was left on "disk",
// and checks every document file is wholly the phone's or wholly the
// backup's, with nothing left aside and the journal gone (#226 review).
// Reloads the shell and gets back into standalone mode. A relaunch seeded
// with the phone's saved preferences goes straight in, as on a real phone.
async function relaunchStandalone(page: ShellPage) {
  await page.reload();
  const useOnDevice = page.getByRole("button", { name: "Use on this device" });
  const screen = page.locator("#standalone-screen");
  await expect.poll(async () => (await useOnDevice.isVisible()) || (await screen.isVisible())).toBe(true);
  if (await useOnDevice.isVisible()) await useOnDevice.click();
  await expect(screen).toBeVisible();
}

async function crashRestoreAt(page: ShellPage, crash: { rename?: number; commit?: boolean }) {
  await relaunchStandalone(page);
  await openBackupSettings(page);
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    for (const key of ["insurance.pdf", "receipt.pdf"]) harness.files.set(`DATA:standalone-documents/${key}`, `BACKUP-${key}`);
  });
  const { text } = await exportBackup(page);
  const target = await page.evaluate((crash) => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness & { renames: number } }).__hearthStandaloneTest;
    for (const key of ["insurance.pdf", "receipt.pdf"]) harness.files.set(`DATA:standalone-documents/${key}`, `LOCAL-${key}`);
    const at = harness.renames + (crash.rename ?? 0);
    if (crash.rename) localStorage.setItem("hearth-test-crash-at-rename", String(at));
    if (crash.commit) localStorage.setItem("hearth-test-crash-at-commit", "1");
    return at;
  }, crash);
  await restoreFile(page, text, { password: "correct horse battery" });
  const snapshot = async () =>
    page.evaluate(() => {
      const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness & { preferences: Map<string, string>; renames: number } }).__hearthStandaloneTest;
      return {
        files: Object.fromEntries(harness.files),
        preferences: Object.fromEntries(harness.preferences),
        rows: { schema_metadata: (harness.rowsByTable.schema_metadata as unknown[]) ?? [] },
        renames: harness.renames,
        done: /Restored/.test(document.querySelector("#standalone-status")?.textContent ?? ""),
      } as CrashSnapshot;
    });
  // Wait for the crash point (or the restore finishing without reaching it).
  let left: CrashSnapshot = await snapshot();
  await expect.poll(async () => {
    left = await snapshot();
    // schema_metadata also holds other keys (the schema version, #491's
    // Start fresh): only the restore's marker means it committed.
    return left.done || (crash.commit ? left.rows.schema_metadata.some((row) => (row as { key?: string }).key === "last_restore_id") : left.renames >= target);
  }).toBe(true);
  if (left.done) return { reached: false };
  const committed = left.rows.schema_metadata.some((row) => (row as { key?: string }).key === "last_restore_id");
  await page.evaluate((left) => {
    localStorage.removeItem("hearth-test-crash-at-rename");
    localStorage.removeItem("hearth-test-crash-at-commit");
    // The phone's documents, staging and aside files; the shared backup
    // copy in the cache is left out (it is large, and not the phone's data).
    const files = Object.fromEntries(Object.entries(left.files).filter(([key]) => key.startsWith("DATA:")));
    window.name = `hearth-test-seed:${JSON.stringify({ files, preferences: left.preferences, rows: left.rows })}`;
  }, left);
  await relaunchStandalone(page);
  await expect(page.locator("#standalone-screen")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string> } }).__hearthStandaloneTest.preferences.has("hearth.mobile.restoreJournal"))).toBe(false);
  const after = await page.evaluate(() => {
    return Object.fromEntries((window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest.files);
  });
  const want = committed ? "BACKUP" : "LOCAL";
  for (const key of ["insurance.pdf", "receipt.pdf"]) expect(after[`DATA:standalone-documents/${key}`], `${key} after a crash ${JSON.stringify(crash)}`).toBe(`${want}-${key}`);
  expect(Object.keys(after).filter((key) => key.startsWith("DATA:standalone-restore-"))).toEqual([]);
  return { reached: true, committed };
}

test("standalone restore recovers from a crash after any file move or the commit", async ({ page }) => {
  test.setTimeout(120_000);
  // Two documents, each moved aside then replaced: four moves.
  const outcomes = [];
  for (let rename = 1; rename <= 4; rename += 1) outcomes.push(await crashRestoreAt(page, { rename }));
  expect(outcomes).toEqual([1, 2, 3, 4].map(() => ({ reached: true, committed: false })));
  expect(await crashRestoreAt(page, { commit: true })).toEqual({ reached: true, committed: true });
});

test("standalone edit made during a restore waits and lands after it", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness & { renames: number } }).__hearthStandaloneTest;
    localStorage.setItem("hearth-test-pause-at-rename", String(harness.renames + 1));
    // document-1 is only in the backup now, so Merge moves its file in (a
    // row on both sides at the same version is kept, and moves nothing).
    harness.rowsByTable.documents = harness.rowsByTable.documents.filter((row) => row.id !== "document-1");
  });
  await restoreFile(page, text, { password: "correct horse battery", mode: "merge", confirm: false });
  // Paused mid-restore: versions are chosen and files are moving.
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __hearthResumeRename?: unknown }).__hearthResumeRename)).toBe("function");
  await page.evaluate(() => {
    // An ordinary edit, through the app's own write path, saving a newer Vehicle.
    const app = window as unknown as { run(statement: string, values: unknown[]): Promise<void>; __editDone?: boolean };
    void app.run("UPDATE vehicles SET label = ?, version = ? WHERE id = ?", ["Edited during restore", 9, "vehicle-1"]).then(() => {
      app.__editDone = true;
    });
  });
  await page.waitForTimeout(200);
  const during = await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    return { done: (window as unknown as { __editDone?: boolean }).__editDone ?? false, runs: harness.sqliteRuns.filter((run) => run.statement.startsWith("UPDATE vehicles SET label")).length };
  });
  expect(during).toEqual({ done: false, runs: 0 });
  await page.evaluate(() => {
    localStorage.removeItem("hearth-test-pause-at-rename");
    (window as unknown as { __hearthResumeRename: () => void }).__hearthResumeRename();
  });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __editDone?: boolean }).__editDone ?? false)).toBe(true);
  const after = await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    const statements = harness.sqliteRuns.map((run) => run.statement);
    return {
      label: (harness.rowsByTable.vehicles as unknown as Record<string, unknown>[]).find((row) => row.id === "vehicle-1")?.label,
      editAfterCommit: statements.findIndex((statement) => statement.startsWith("UPDATE vehicles SET label")) > statements.findIndex((statement) => statement.includes("last_restore_id")),
    };
  });
  expect(after).toEqual({ label: "Edited during restore", editAfterCommit: true });
});

test("standalone document purge and inbox delete made during a restore wait for it", async ({ page }) => {
  await openBackupSettings(page);
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    for (const key of ["insurance.pdf", "receipt.pdf"]) harness.files.set(`DATA:standalone-documents/${key}`, `BACKUP-${key}`);
  });
  const { text } = await exportBackup(page);
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness & { renames: number } }).__hearthStandaloneTest;
    // document-1 was moved to Trash after the backup; the backup has it live.
    const document = (harness.rowsByTable.documents as unknown as Record<string, unknown>[]).find((row) => row.id === "document-1");
    if (document) document.deleted_at = "2099-02-01T00:00:00.000Z";
    // Pause after the last file move (two documents, aside + place each), before the commit.
    localStorage.setItem("hearth-test-pause-at-rename", String(harness.renames + 4));
  });
  await restoreFile(page, text, { password: "correct horse battery" });
  await expect.poll(() => page.evaluate(() => typeof (window as unknown as { __hearthResumeRename?: unknown }).__hearthResumeRename)).toBe("function");
  await page.evaluate(() => {
    // A Trash purge and an Inbox delete, through the app's own functions.
    const app = window as unknown as { purgeDocument(id: string): Promise<unknown>; deleteInboxDocument(id: string, rerender: boolean): Promise<void>; __purgeDone?: boolean; __inboxDone?: boolean };
    void app.purgeDocument("document-1").then(() => {
      app.__purgeDone = true;
    });
    void app.deleteInboxDocument("inbox-1", false).then(() => {
      app.__inboxDone = true;
    });
  });
  await page.waitForTimeout(200);
  const during = await page.evaluate(() => {
    const app = window as unknown as { __purgeDone?: boolean; __inboxDone?: boolean };
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    return {
      purgeDone: app.__purgeDone ?? false,
      inboxDone: app.__inboxDone ?? false,
      insurance: harness.files.get("DATA:standalone-documents/insurance.pdf"),
      receipt: harness.files.get("DATA:standalone-documents/receipt.pdf"),
    };
  });
  expect(during).toEqual({ purgeDone: false, inboxDone: false, insurance: "BACKUP-insurance.pdf", receipt: "BACKUP-receipt.pdf" });
  await page.evaluate(() => {
    localStorage.removeItem("hearth-test-pause-at-rename");
    (window as unknown as { __hearthResumeRename: () => void }).__hearthResumeRename();
  });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  await expect.poll(() => page.evaluate(() => {
    const app = window as unknown as { __purgeDone?: boolean; __inboxDone?: boolean };
    return Boolean(app.__purgeDone && app.__inboxDone);
  })).toBe(true);
  const after = await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    const document = (harness.rowsByTable.documents as unknown as Record<string, unknown>[]).find((row) => row.id === "document-1");
    return { document: document ? { deleted_at: document.deleted_at ?? null } : null, insurance: harness.files.get("DATA:standalone-documents/insurance.pdf") };
  });
  // The restore brought document-1 back live; the purge then found nothing in Trash.
  expect(after).toEqual({ document: { deleted_at: null }, insurance: "BACKUP-insurance.pdf" });
});

test("standalone keeps retrying an old document file a restore could not delete", async ({ page }) => {
  await openBackupSettings(page);
  const { text } = await exportBackup(page);
  await page.evaluate(() => {
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
    harness.files.set("DATA:standalone-documents/added-later.pdf", "STALE");
    (harness.rowsByTable.documents as unknown as Record<string, unknown>[]).push({ id: "document-later", owner_type: "contract", owner_id: "contract-1", filename: "added-later.pdf", storage_key: "added-later.pdf", deleted_at: null });
    localStorage.setItem("hearth-test-delete-file-error", "other");
  });
  await restoreFile(page, text, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("could not be removed yet");
  const left = await page.evaluate(() => {
    localStorage.removeItem("hearth-test-delete-file-error");
    const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness & { preferences: Map<string, string> } }).__hearthStandaloneTest;
    return {
      files: Object.fromEntries([...harness.files].filter(([key]) => key.startsWith("DATA:"))),
      preferences: Object.fromEntries(harness.preferences),
      rows: { schema_metadata: (harness.rowsByTable.schema_metadata as unknown[]) ?? [] },
    };
  });
  // The journal stays while the stale file is still there.
  expect(left.files["DATA:standalone-documents/added-later.pdf"]).toBe("STALE");
  expect(left.preferences["hearth.mobile.restoreJournal"]).toBeTruthy();
  await page.evaluate((left) => {
    window.name = `hearth-test-seed:${JSON.stringify(left)}`;
  }, left);
  await relaunchStandalone(page);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string> } }).__hearthStandaloneTest.preferences.has("hearth.mobile.restoreJournal"))).toBe(false);
  const keys = await page.evaluate(() => [...(window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest.files.keys()]);
  expect(keys).not.toContain("DATA:standalone-documents/added-later.pdf");
  expect(keys.filter((key) => key.startsWith("DATA:standalone-restore-"))).toEqual([]);
});

test("standalone launch keeps a restore journal it can't read, and the files it protects", async ({ page }) => {
  await page.evaluate(() => {
    window.name = `hearth-test-seed:${JSON.stringify({
      preferences: { "hearth.mobile.restoreJournal": "{not json" },
      files: { "DATA:standalone-restore-previous/vehicle/insurance.pdf": "ORIGINAL" },
    })}`;
  });
  await relaunchStandalone(page);
  const harnessState = () =>
    page.evaluate(() => {
      const harness = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
      return {
        journal: harness.preferences.get("hearth.mobile.restoreJournal") ?? null,
        kept: [...harness.files.entries()].filter(([key]) => key.startsWith("DATA:standalone-restore-previous")).map(([key, value]) => [key.replace(/-kept-\d+/, "-kept"), value]),
      };
    });
  expect(await harnessState()).toEqual({ journal: "{not json", kept: [["DATA:standalone-restore-previous/vehicle/insurance.pdf", "ORIGINAL"]] });

  // A restore is refused with a way out, rather than "restart" for good.
  await openBackupSettings(page);
  const card = page.locator("[data-unreadable-restore-journal]");
  await expect(card).toContainText("Unfinished restore");
  const backup = { kind: "hearth-standalone-backup", version: 1, schemaVersion: 7, exportedAt: "2099-01-01T00:00:00.000Z", tables: { contracts: [] } };
  await restoreFile(page, JSON.stringify(backup), { mode: "merge", confirm: false, name: "hearth-backup.json" });
  await expect(page.locator("#standalone-status")).toContainText("Clear it under Unfinished restore in Settings");

  // Clearing keeps the files, moved aside, and restoring works again.
  page.once("dialog", (dialog) => dialog.accept());
  await card.getByRole("button", { name: "Clear unfinished restore" }).click();
  await expect(card).toHaveCount(0);
  expect(await harnessState()).toEqual({ journal: null, kept: [["DATA:standalone-restore-previous-kept/vehicle/insurance.pdf", "ORIGINAL"]] });
  await restoreFile(page, JSON.stringify(backup), { mode: "merge", confirm: false, name: "hearth-backup.json" });
  await expect(page.locator("#standalone-status")).toContainText("unencrypted older backup");
});

test("standalone launch clears a restore journal it can't read when no file is set aside", async ({ page }) => {
  await page.evaluate(() => {
    window.name = `hearth-test-seed:${JSON.stringify({ preferences: { "hearth.mobile.restoreJournal": "{not json" }, files: { "DATA:standalone-documents/insurance.pdf": "LOCAL" } })}`;
  });
  await relaunchStandalone(page);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest.preferences.has("hearth.mobile.restoreJournal")))
    .toBe(false);
});

test("standalone launch retries a restore recovery that failed, instead of reusing the failure", async ({ page }) => {
  const journalKept = () =>
    page.evaluate(() => (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest.preferences.has("hearth.mobile.restoreJournal"));
  await page.evaluate(() => {
    window.name = `hearth-test-seed:${JSON.stringify({ local: { "hearth-test-query-error": "last_restore_id" }, preferences: { "hearth.mobile.restoreJournal": JSON.stringify({ id: "restore-1", files: [], priorKeys: [] }) } })}`;
  });
  await relaunchStandalone(page);
  // The first recovery can't read the marker, so the journal stays.
  expect(await journalKept()).toBe(true);

  // Entering standalone mode again in the same session runs recovery again.
  await page.evaluate(() => localStorage.removeItem("hearth-test-query-error"));
  await switchMode(page);
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#standalone-screen")).toBeVisible();
  await expect.poll(journalKept).toBe(false);
});

test("standalone help and local module settings mirror baseline settings/help surfaces", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="help"]').click();
  await expect(page.locator("#view-title")).toHaveText("Help");
  await expect(page.getByRole("heading", { name: "Using Hearth on mobile" })).toBeVisible();
  await expect(page.getByText("Standalone vs connected")).toBeVisible();
  await page.locator("#back-button").click();

  await page.locator('#mobile-view button[data-nav="settings"]').click();
  await expect(page.getByRole("heading", { name: "Local profile" })).toBeVisible();
  await page.locator('form[data-save-local-profile] input[name="displayName"]').fill("Travel Hearth");
  await page.locator('form[data-save-local-profile] select[name="defaultCurrency"]').selectOption("USD");
  await page.locator("form[data-save-local-profile]").getByRole("button", { name: "Save profile" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Local profile saved");
  await expect(page.locator('form[data-save-local-profile] select[name="defaultCurrency"]')).toHaveValue("USD");
  // #905 — the same list as the web app's selects.
  await expect(page.locator('form[data-save-local-profile] select[name="defaultCurrency"] option')).toHaveCount(154);
  await expect(page.locator('form[data-save-local-profile] select[name="defaultCurrency"] optgroup')).toHaveCount(2);

  await expect(page.getByRole("heading", { name: "Modules on this phone" })).toBeVisible();
  await page.locator(".module-setting-card").filter({ has: page.getByRole("heading", { name: "Wealth" }) }).getByRole("button", { name: "Hide module" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Wealth hidden");

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await expect(page.getByRole("button", { name: /Wealth/ })).toHaveCount(0);
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await expect(page.locator("#mobile-view")).not.toContainText("Wealth");
  await page.locator(".search-row").getByRole("button", { name: "Add" }).click();
  await page.locator('input[name="title"]').fill("USD Contract");
  await page.locator('input[name="provider"]').fill("Provider");
  await page.locator('form[data-save-type="contracts"]').getByRole("button", { name: "Save" }).click();

  const runs = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
  expect(runs.some((run) => run.statement.includes("INSERT OR REPLACE INTO local_profile") && run.values.includes("USD"))).toBe(true);
  expect(runs.some((run) => run.statement.includes("INSERT INTO contracts") && run.values.includes("USD"))).toBe(true);
});

test("standalone wealth portfolio imports generic CSV trades locally", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: /Wealth/ }).click();
  await page.getByRole("button", { name: /Family Portfolio/ }).click();

  await page.locator('form[data-import-trades-portfolio-id="portfolio-1"] input[type="file"]').setInputFiles({
    name: "trades.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Date,Ticker,Type,Units,Price,Fees,Currency\n2099-02-01,BHP.AX,BUY,5,42.50,9.5,AUD\n"),
  });
  await page.locator('form[data-import-trades-portfolio-id="portfolio-1"]').getByRole("button", { name: "Import CSV trades" }).click();

  await expect(page.locator("#standalone-status")).toContainText("Imported 1 trade");
  const runs = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
  expect(runs.some((run) => run.statement.includes("INSERT INTO holdings") && run.values.includes("BHP.AX"))).toBe(true);
  expect(runs.some((run) => run.statement.includes("INSERT INTO trades") && run.values.includes("BHP.AX") && run.values.includes(5) && run.values.includes(42.5))).toBe(true);
});

test("standalone dashboard lists net-worth parts separately and they sum to the total (#440)", async ({ page }) => {
  const cards = page.locator("[data-dashboard-figures] .detail-row");
  // Fixture: property 900,000 + items 1,800 + holdings (10 × 100) = 902,800.
  await expect(cards.filter({ hasText: "Net worth" }).locator(".detail-value")).toHaveText("$902,800.00");
  await expect(cards.filter({ hasText: "Shares, ETFs and crypto" }).locator(".detail-value")).toHaveText("$1,000.00");
  await expect(cards.filter({ hasText: /^Property/ }).locator(".detail-value")).toHaveText("$900,000.00");
  await expect(cards.filter({ hasText: /^Items/ }).locator(".detail-value")).toHaveText("$1,800.00");
  // The old combined tile is gone, and the listed parts add up to the total.
  await expect(cards.filter({ hasText: "Home + inventory" })).toHaveCount(0);
  const parts = await cards.filter({ hasText: /^(Shares, ETFs and crypto|Property|Items)/ }).locator(".detail-value").allTextContents();
  const total = parts.reduce((sum, text) => sum + Number(text.replace(/[^0-9.]/g, "")), 0);
  expect(total).toBe(902800);
});

test("standalone CSV import infers CRYPTO from the Asset Class or Exchange column (#440)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: /Wealth/ }).click();
  await page.getByRole("button", { name: /Family Portfolio/ }).click();

  await page.locator('form[data-import-trades-portfolio-id="portfolio-1"] input[type="file"]').setInputFiles({
    name: "crypto.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Date,Ticker,Type,Units,Price,Fees,Currency,Asset Class,Exchange\n" +
      "2099-02-01,BTC,BUY,0.5,90000,1,AUD,Crypto,\n" +
      "2099-02-02,ETH,BUY,4,5000,1,AUD,,CRYPTO\n" +
      "2099-02-03,XYZ,BUY,10,42.50,1,AUD,,\n",
    ),
  });
  await page.locator('form[data-import-trades-portfolio-id="portfolio-1"]').getByRole("button", { name: "Import CSV trades" }).click();

  await expect(page.locator("#standalone-status")).toContainText("Imported 3 trades");
  const runs = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
  const holdingInsert = (ticker: string) =>
    runs.find((run) => run.statement.includes("INSERT INTO holdings") && run.values.includes(ticker));
  // Asset Class says Crypto → CRYPTO; Exchange says CRYPTO → CRYPTO;
  // neither → SHARE, never guessed from the ticker.
  expect(holdingInsert("BTC")?.values).toContain("CRYPTO");
  expect(holdingInsert("ETH")?.values).toContain("CRYPTO");
  expect(holdingInsert("XYZ")?.values).toContain("SHARE");
});

test("standalone document import accepts content-sniffed files with blank mobile MIME labels", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await page.locator('form[data-import-inbox-form] input[type="file"]').setInputFiles({
    name: "blank-type.pdf",
    mimeType: "",
    buffer: Buffer.from("%PDF-1.7\n% mobile picker omitted MIME\n"),
  });
  await page.locator("form[data-import-inbox-form]").getByRole("button", { name: "Upload document" }).click();

  await expect(page.locator("#standalone-status")).toContainText("Document imported");
  const runs = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
  expect(runs.some((run) => run.statement.includes("INSERT INTO inbox_documents") && run.values.includes("blank-type.pdf") && run.values.includes("application/pdf"))).toBe(true);
});

test("standalone document import accepts content-sniffed files with generic mobile MIME labels", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await page.locator('form[data-import-inbox-form] input[type="file"]').setInputFiles({
    name: "octet-stream.pdf",
    mimeType: "application/octet-stream",
    buffer: Buffer.from("%PDF-1.7\n% mobile picker used a generic MIME label\n"),
  });
  await page.locator("form[data-import-inbox-form]").getByRole("button", { name: "Upload document" }).click();

  await expect(page.locator("#standalone-status")).toContainText("Document imported");
  const runs = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
  expect(runs.some((run) => run.statement.includes("INSERT INTO inbox_documents") && run.values.includes("octet-stream.pdf") && run.values.includes("application/pdf"))).toBe(true);
});

test("standalone records view uses the policies/warranties terminology", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await expect(page.locator("#view-title")).toHaveText("Contracts");
  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await expect(page.locator("#view-title")).toHaveText("Warranties");
});

test("standalone warranty form links a warranty to a property", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await page.getByRole("button", { name: /Laptop/ }).click();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.locator('select[name="propertyId"]')).toBeVisible();
  await page.locator('select[name="propertyId"]').selectOption("property-1");
  await page.locator('form[data-save-type="products"]').getByRole("button", { name: "Save" }).click();

  const runs = await page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
  expect(
    runs.some(
      (run) => run.statement.includes("UPDATE products SET") && run.statement.includes("property_id = ?") && run.values.includes("property-1"),
    ),
  ).toBe(true);
});

test("standalone warranty names its property only while the Home module is shown, and keeps the link (#1035)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest.rowsByTable;
    rows.properties[0].label = "Beach House";
    rows.products[0].property_id = "property-1";
  });
  await reloadStandalone(page);
  const view = page.locator("#mobile-view");
  const openLaptop = async () => {
    await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
    await page.getByRole("button", { name: /Laptop/ }).click();
    await expect(view.getByRole("button", { name: "Edit" })).toBeVisible();
  };
  const setHome = async (action: "Hide module" | "Show module") => {
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await page.locator('#mobile-view button[data-nav="settings"]').click();
    await page.locator(".module-setting-card").filter({ has: page.getByRole("heading", { name: "Properties" }) }).getByRole("button", { name: action }).click();
    await expect(page.locator("#standalone-status")).toContainText(action === "Hide module" ? "hidden" : "shown");
  };
  const picker = page.locator('select[name="propertyId"]');

  await openLaptop();
  await expect(view).toContainText("Beach House");

  await setHome("Hide module");
  await openLaptop();
  await expect(view).not.toContainText("Beach House");
  await view.getByRole("button", { name: "Edit" }).click();
  // The form keeps the link without naming the Property, as the web's does (#413).
  await expect(picker.locator("option")).toHaveText(["Not linked", "Current property"]);
  await expect(picker).toHaveValue("property-1");
  await expect(view).not.toContainText("Beach House");
  await page.locator('form[data-save-type="products"]').getByRole("button", { name: "Save" }).click();
  const updates = () =>
    page.evaluate(() =>
      (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest.sqliteRuns
        .filter((run) => run.statement.includes("UPDATE products SET description"))
        .map((run) => run.values.includes("property-1")),
    );
  await expect.poll(updates).toEqual([true]);

  await setHome("Show module");
  await openLaptop();
  await expect(view).toContainText("Beach House");
});

test("standalone warranty with no property shows no picker while the Home module is hidden (#1035)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="settings"]').click();
  await page.locator(".module-setting-card").filter({ has: page.getByRole("heading", { name: "Properties" }) }).getByRole("button", { name: "Hide module" }).click();
  await expect(page.locator("#standalone-status")).toContainText("hidden");
  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await page.getByRole("button", { name: /Laptop/ }).click();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.locator('form[data-save-type="products"]')).toBeVisible();
  await expect(page.locator('select[name="propertyId"]')).toHaveCount(0);
  await expect(page.locator("#mobile-view")).toContainText("Enable the Home module");
});

test("standalone Upcoming and Trash leave out a hidden module's records (#1035)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest.rowsByTable;
    rows.properties[0].label = "Beach House";
    rows.documents.push({
      id: "trashed-deed", owner_type: "property", owner_id: "property-1", filename: "deed.pdf", storage_key: "deed.pdf", mime_type: "application/pdf",
      size: 1024, important: 0, supersedes_id: null, is_head: 1, uploaded_at: "2099-01-05T00:00:00.000Z", deleted_at: "2099-01-20T00:00:00.000Z",
    });
  });
  await page.clock.setFixedTime(new Date("2099-01-21T12:00:00Z"));
  await reloadStandalone(page);
  const view = page.locator("#mobile-view");
  const goTo = async (screen: string) => {
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await view.locator(`button[data-nav="${screen}"]`).click();
  };
  const setModule = async (title: string, action: "Hide module" | "Show module") => {
    await goTo("settings");
    await page.locator(".module-setting-card").filter({ has: page.getByRole("heading", { name: title }) }).getByRole("button", { name: action }).click();
    await expect(page.locator("#standalone-status")).toContainText(action === "Hide module" ? "hidden" : "shown");
  };
  const openTrash = async () => {
    await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
    await view.getByRole("button", { name: "Recently deleted documents" }).click();
    await expect(page.locator("#view-title")).toHaveText("Recently deleted documents");
  };
  const openUpcoming = async () => {
    await goTo("calendar");
    await expect(view).toContainText("Laptop");
  };

  await openUpcoming();
  await expect(view).toContainText("Flight to Tokyo");
  await openTrash();
  await expect(view).toContainText("Beach House");

  await setModule("Travel", "Hide module");
  await setModule("Properties", "Hide module");
  await openUpcoming();
  await expect(view).not.toContainText("Flight to Tokyo");
  await openTrash();
  await expect(view).not.toContainText("deed.pdf");
  await expect(view).not.toContainText("Beach House");

  await setModule("Travel", "Show module");
  await setModule("Properties", "Show module");
  await openUpcoming();
  await expect(view).toContainText("Flight to Tokyo");
  await openTrash();
  await expect(view).toContainText("Beach House");
});

// #1038: the links the web clears when a record is deleted for good (onDelete: SetNull).
for (const [title, open, unlink] of [
  ["Property", async (page: ShellPage) => { await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click(); await page.getByRole("button", { name: /Properties/ }).click(); await page.getByRole("button", { name: /Home.*1 Hearth Street/ }).click(); }, [["products", "property_id", "property-1"], ["contracts", "property_id", "property-1"]]],
  ["Vehicle", async (page: ShellPage) => { await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click(); await page.locator('#mobile-view button[data-record-type="vehicles"]').click(); await page.getByRole("button", { name: /Family Car/ }).click(); }, [["contracts", "vehicle_id", "vehicle-1"]]],
  ["Warranty", async (page: ShellPage) => { await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click(); await page.getByRole("button", { name: /Laptop/ }).click(); }, [["inventory_items", "warranty_product_id", "product-1"]]],
  ["Contract", async (page: ShellPage) => { await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click(); await page.getByRole("button", { name: /Broadband Plan/ }).click(); }, [["rental_agreements", "contract_id", "contract-1"]]],
] as const) {
  test(`standalone deleting a ${title} clears the links to it (#1038)`, async ({ page }) => {
    page.on("dialog", (dialog) => void dialog.accept());
    await open(page);
    await page.locator("#mobile-view button[data-delete-record]").click();
    await expect(page.locator("#standalone-status")).toContainText("Deleted.");
    const cleared = await page.evaluate(
      (unlink) => {
        const runs = (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest.sqliteRuns;
        return unlink.map(([table, column, id]) => runs.some((run) => run.statement.startsWith(`UPDATE ${table} SET ${column} = NULL`) && run.statement.endsWith(`WHERE ${column} = ?`) && run.values.length === 1 && run.values[0] === id));
      },
      unlink.map((entry) => [...entry]),
    );
    expect(cleared).toEqual(unlink.map(() => true));
  });
}

test("standalone shows no row for a link whose record is gone (#1038)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest.rowsByTable;
    rows.products[0].property_id = "property-gone";
    rows.inventory_items[0].warranty_product_id = "product-gone";
    rows.rental_agreements[0].contract_id = "contract-gone";
  });
  await reloadStandalone(page);
  const view = page.locator("#mobile-view");
  const more = async () => page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();

  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await page.getByRole("button", { name: /Laptop/ }).click();
  await expect(view).toContainText("Tech Store");
  const label = (text: string) => view.locator(".detail-label").filter({ hasText: new RegExp(`^${text}$`) });
  await expect(label("Vendor")).toHaveCount(1);
  await expect(label("Property")).toHaveCount(0);

  await more();
  await page.locator('#mobile-view button[data-record-type="inventoryItems"]').click();
  await page.getByRole("button", { name: /Camera/ }).click();
  await expect(label("Category")).toHaveCount(1);
  await expect(label("Warranty")).toHaveCount(0);

  await more();
  await page.getByRole("button", { name: /Properties/ }).click();
  await page.getByRole("button", { name: /Home.*1 Hearth Street/ }).click();
  await page.getByRole("button", { name: /Tenancy/ }).first().click();
  await expect(label("Weekly rent")).toHaveCount(1);
  await expect(label("Linked contract")).toHaveCount(0);

  // Hidden module: no "Current property" for a Property that is gone.
  await more();
  await page.locator('#mobile-view button[data-nav="settings"]').click();
  await page.locator(".module-setting-card").filter({ has: page.getByRole("heading", { name: "Properties" }) }).getByRole("button", { name: "Hide module" }).click();
  await expect(page.locator("#standalone-status")).toContainText("hidden");
  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await page.getByRole("button", { name: /Laptop/ }).click();
  await page.getByRole("button", { name: "Edit" }).click();
  await expect(page.locator('form[data-save-type="products"]')).toBeVisible();
  await expect(page.locator('select[name="propertyId"]')).toHaveCount(0);
});

test("standalone deleting a trade works out its holding again (#1041)", async ({ page }) => {
  page.on("dialog", (dialog) => void dialog.accept());
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="search"]').click();
  await page.locator("#global-search").fill("trades");
  await page.locator("#search-results").getByRole("button", { name: /BUY VAS/ }).first().click();
  await page.locator("#mobile-view button[data-delete-record]").click();
  await expect(page.locator("#standalone-status")).toHaveText("Deleted.");
  const runs = await page.evaluate(() =>
    (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest.sqliteRuns,
  );
  expect(runs.some((run) => run.statement.startsWith("UPDATE trades SET deleted_at") && run.values.at(-1) === "trade-1")).toBe(true);
  expect(runs.some((run) => run.statement.startsWith("UPDATE holdings SET units") && run.values.at(-1) === "holding-1")).toBe(true);
});

test("standalone deleting a portfolio deletes its holdings and trades with it (#1041)", async ({ page }) => {
  page.on("dialog", (dialog) => void dialog.accept());
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="portfolios"]').click();
  await page.locator("#mobile-view .list button[data-open-record]").first().click();
  await page.locator('#mobile-view button[data-delete-record="portfolios"]').click();
  await expect(page.locator("#standalone-status")).toHaveText("Deleted.");
  const deleted = await page.evaluate(() =>
    (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest.sqliteRuns
      .filter((run) => / SET deleted_at = \?, updated_at/.test(run.statement))
      .map((run) => run.statement.split(" ")[1]),
  );
  // Each once: the Trade goes with its Holding, not a second time with the Portfolio.
  expect(deleted.sort()).toEqual(["holdings", "portfolios", "trades"]);
});

test("standalone inventory item links to a warranty, and the warranty lists it back", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="inventoryItems"]').click();
  await page.getByRole("button", { name: /Camera/ }).click();
  await expect(page.getByText("Warranty registered")).toBeVisible();

  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties" }).click();
  await page.getByRole("button", { name: /Laptop/ }).click();
  await expect(page.getByRole("heading", { name: "Linked inventory" })).toBeVisible();
  await expect(page.locator(".list").getByRole("button", { name: /Camera/ })).toBeVisible();
});

test("standalone Upcoming has no history and colours only Due dates, never a Trip date (#476)", async ({ page }) => {
  // The fixtures are dated 2099: fix the clock at 2099-09-06 and add rows around it.
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const updated_at = "2099-01-01T00:00:00.000Z";
    const contract = { category: "OTHER", status: "ACTIVE", end_date: "2099-09-01", cost: 20, currency: "AUD", billing_frequency: "MONTHLY", reminder_days_before: "30,14,7,1", updated_at };
    rows.contracts.push(
      { ...contract, id: "contract-2", title: "Gym Membership", renewal_type: "MANUAL_RENEWAL" },
      { ...contract, id: "contract-3", title: "Fixed Hire", renewal_type: "FIXED_TERM" },
      // No cost, so it has no Cost review to list either (#243).
      { ...contract, id: "contract-4", title: "Auto Streaming", renewal_type: "AUTO_RENEW", cost: null },
    );
    rows.products.push({ id: "product-2", description: "Old Kettle", warranty_end_date: "2099-09-01", currency: "AUD", reminder_days_before: "30,14,7,1", updated_at });
    rows.vehicles.push({ id: "vehicle-2", label: "Old Ute", rego_expiry: "2099-09-01", reminder_days_before: "30,14,7,1", updated_at });
    rows.trip_segments.push(
      { id: "trip-segment-2", trip_id: "trip-1", type: "ACCOMMODATION", title: "Tokyo Hotel", start_date: "2099-09-05", end_date: "2099-09-13", currency: "AUD", updated_at },
      { id: "trip-segment-3", trip_id: "trip-1", type: "FLIGHT", title: "Flight to Bali", start_date: "2099-09-09", currency: "AUD", updated_at },
      // Began yesterday and ends today: still in progress.
      { id: "trip-segment-4", trip_id: "trip-1", type: "CAR_RENTAL", title: "Kyoto Car", start_date: "2099-09-05", end_date: "2099-09-06", currency: "AUD", updated_at },
      // Began yesterday with no end date: over.
      { id: "trip-segment-5", trip_id: "trip-1", type: "ACTIVITY", title: "Sumo Tickets", start_date: "2099-09-05", currency: "AUD", updated_at },
    );
    // Due-soon parity with the web Due policy (window = largest Reminder threshold).
    const soon = { ...contract, end_date: "2099-09-16", renewal_type: "MANUAL_RENEWAL" };
    rows.contracts.push(
      { ...soon, id: "contract-5", title: "Due Insurance" },
      { ...soon, id: "contract-6", title: "Cancelled Phone", status: "CANCELLED" },
      { ...soon, id: "contract-7", title: "Renewing Music", renewal_type: "AUTO_RENEW" },
      { ...soon, id: "contract-8", title: "Short Window Plan", reminder_days_before: "7,1" },
      { ...soon, id: "contract-9", title: "Unreviewed Scan", extraction_pending: 1 },
    );
  });
  await page.clock.setFixedTime(new Date("2099-09-06T12:00:00"));
  await reloadStandalone(page);

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="calendar"]').click();
  const card = (text: string) => page.locator(".record-card").filter({ hasText: text });

  // Past events are not shown, as on the web: a segment that began 5 days
  // ago, and Contract, Warranty and Vehicle dates already past. The Trip
  // itself is never listed, only its segments.
  for (const gone of ["Flight to Tokyo", "Japan Holiday", "Gym Membership", "Fixed Hire", "Auto Streaming", "Old Kettle", "Old Ute"]) {
    await expect(card(gone)).toHaveCount(0);
  }

  // A stay that began yesterday and ends next week is still ahead: it sorts
  // at today but says In progress and keeps its real start date. Neutral.
  const stay = card("Tokyo Hotel");
  await expect(stay).toContainText("In progress");
  await expect(stay).toContainText("Since 5 Sep 2099");
  await expect(stay).not.toHaveClass(/warning-card|danger-card/);
  await expect(card("Kyoto Car")).toContainText("In progress");
  await expect(card("Sumo Tickets")).toHaveCount(0);

  // In-progress segments come first, in a stable order, before later dates.
  const titles = await page.locator(".record-card h3").allTextContents();
  expect(titles.indexOf("Tokyo Hotel")).toBeLessThan(titles.indexOf("Flight to Bali"));
  expect(titles.indexOf("Kyoto Car")).toBeLessThan(titles.indexOf("Flight to Bali"));

  // Due soon only for an eligible Due entry inside its own Reminder window.
  await expect(card("Due Insurance")).toHaveClass(/warning-card/);
  await expect(card("Cancelled Phone")).toHaveCount(0);
  for (const neutral of ["Renewing Music", "Short Window Plan", "Unreviewed Scan"]) {
    const ends = card(neutral).filter({ hasText: "Contract ends" });
    await expect(ends).toContainText("In 10d");
    await expect(ends).not.toHaveClass(/warning-card|danger-card/);
  }
  // #243 - it auto-renews and has a cost, so its Cost review is listed too, six months on.
  await expect(card("Renewing Music").filter({ hasText: "Cost review" })).toContainText("In 181d");

  // A segment starting in 3 days is a neutral date, not Due soon.
  const soon = card("Flight to Bali");
  await expect(soon).toContainText("In 3d");
  await expect(soon).not.toHaveClass(/warning-card|danger-card/);
  await expect(soon.locator(".badge").first()).not.toHaveClass(/warning|danger/);

  // Overdue stays visible where the shell shows it: Needs attention.
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.getByRole("button", { name: "Needs attention" }).click();
  await expect(card("Gym Membership")).toHaveCount(1);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="vehicles"]').click();
  await page.getByRole("button", { name: "Needs attention" }).click();
  await expect(card("Old Ute")).toHaveCount(1);

  // No Reminder card or count is made for a Trip.
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await expect(card("Japan Holiday")).toHaveCount(0);
});

test.describe("standalone Upcoming across a DST change and a dense itinerary (#476)", () => {
  // Sydney's clocks go forward at 02:00 on Sunday 2099-10-04 (a 23-hour day).
  test.use({ timezoneId: "Australia/Sydney" });

  test("counts whole days across DST and says when the list is capped", async ({ page }) => {
    await page.addInitScript(() => {
      const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
      const updated_at = "2099-01-01T00:00:00.000Z";
      rows.trip_segments.push({ id: "dst-1", trip_id: "trip-1", type: "FLIGHT", title: "Across DST", start_date: "2099-10-05", currency: "AUD", updated_at });
      for (let i = 0; i < 85; i += 1) {
        rows.trip_segments.push({ id: `dense-${String(i).padStart(2, "0")}`, trip_id: "trip-1", type: "ACTIVITY", title: `Dense ${String(i).padStart(2, "0")}`, start_date: "2099-10-10", currency: "AUD", updated_at });
      }
    });
    // Just before midnight, the night before the change.
    await page.clock.setFixedTime(new Date("2099-10-03T23:30:00+10:00"));
    await reloadStandalone(page);
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await page.locator('#mobile-view button[data-nav="calendar"]').click();

    await expect(page.locator(".record-card").filter({ hasText: "Across DST" })).toContainText("In 2d");
    await expect(page.locator(".record-card")).toHaveCount(80);
    await expect(page.locator(".calendar-more")).toContainText(/Showing the next 80 of \d+ dates/);
    // Same-day entries keep a stable order (label, then title).
    const dense = (await page.locator(".record-card h3").allTextContents()).filter((t) => t.startsWith("Dense"));
    expect(dense).toEqual([...dense].sort());
  });
});

test.describe("standalone Upcoming across a DST fall-back (#476)", () => {
  // Los Angeles' clocks go back at 02:00 on Sunday 2099-11-01 (a 25-hour day).
  test.use({ timezoneId: "America/Los_Angeles" });

  test("counts calendar days across a 25-hour day, as the web does", async ({ page }) => {
    await page.addInitScript(() => {
      const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
      const updated_at = "2099-01-01T00:00:00.000Z";
      rows.trip_segments.push({ id: "fallback-1", trip_id: "trip-1", type: "FLIGHT", title: "After fall-back", start_date: "2099-11-09", currency: "AUD", updated_at });
      // Exactly 7 calendar days away, with a 7-day window: Due soon on the web.
      rows.contracts.push({ id: "fallback-contract", title: "Seven Day Plan", category: "OTHER", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", end_date: "2099-11-07", cost: 20, currency: "AUD", billing_frequency: "MONTHLY", reminder_days_before: "7,1", updated_at });
    });
    await page.clock.setFixedTime(new Date("2099-10-31T23:30:00-07:00"));
    await reloadStandalone(page);
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await page.locator('#mobile-view button[data-nav="calendar"]').click();

    await expect(page.locator(".record-card").filter({ hasText: "After fall-back" })).toContainText("In 9d");
    await expect(page.locator(".record-card").filter({ hasText: "Seven Day Plan" })).toHaveClass(/warning-card/);
  });
});

test("standalone vehicle service-due date feeds the detail page, calendar and reminders", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="vehicles"]').click();
  await page.getByRole("button", { name: /Family Car/ }).click();
  await expect(page.getByText("Next service due")).toBeVisible();

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await expect(
    page.locator(".record-card").filter({ hasText: "Family Car" }).filter({ hasText: "Service" }),
  ).toHaveCount(1);
});

// #456 - the Category used to be free text; a saved value that isn't a Category survives an edit.
test("standalone contract form keeps a saved Category that isn't in the list (#456)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  await page.locator('button[data-form-type="contracts"][data-id]').first().click();
  await expect(page.locator('select[name="category"]')).toHaveValue("UTILITIES");
});

// #456 - a Contract that Covers a Vehicle supplies its insurance date, as on the web.
test("standalone Add insurance opens the contract form linked to the vehicle, and a Covering Contract supplies the date (#456)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="vehicles"]').click();
  await page.getByRole("button", { name: /Family Car/ }).click();
  // With no covering Contract the typed-in date stays, with its hint.
  await expect(page.getByText(/Add the policy as a contract to track cost and documents/).first()).toBeVisible();

  await page.getByRole("button", { name: "Add insurance" }).click();
  await expect(page.locator('select[name="category"]')).toHaveValue("CAR_INSURANCE");
  await expect(page.locator('select[name="vehicleId"]')).toHaveValue("vehicle-1");
  await page.locator('input[name="title"]').fill("Allianz policy");
  await page.locator('input[name="provider"]').fill("Allianz");
  await page.locator('input[name="endDate"]').fill("2099-09-09");
  await page.locator('form[data-save-type="contracts"]').getByRole("button", { name: "Save" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Saved");
  const insert = (await sqliteRuns(page)).find((run) => run.statement.startsWith("INSERT INTO contracts"));
  expect(insert?.values).toContain("CAR_INSURANCE");
  expect(insert?.values).toContain("vehicle-1");

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="vehicles"]').click();
  await page.getByRole("button", { name: /Family Car/ }).click();
  await expect(page.getByText(/From Allianz policy/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Add insurance" })).toHaveCount(0);

  // The Vehicle has no Reminder of its own for insurance: the Contract's stands in.
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await expect(
    page.locator(".record-card").filter({ hasText: "Family Car" }).filter({ hasText: "Insurance" }),
  ).toHaveCount(0);
  await expect(
    page.locator(".record-card").filter({ hasText: "Family Car" }).filter({ hasText: "Registration" }),
  ).toHaveCount(1);
});

// #487 review - an ended fixed-term policy is a lapse: the Vehicle is Overdue from its end date.
test("standalone a Vehicle whose fixed-term Covering Contract has ended needs attention (#487)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const updated_at = "2099-01-01T00:00:00.000Z";
    rows.vehicles.push(
      { id: "vehicle-8", label: "Running Ute", reminder_days_before: "30,14,7,1", created_at: updated_at, updated_at },
      { id: "vehicle-9", label: "Lapsed Ute", reminder_days_before: "30,14,7,1", created_at: updated_at, updated_at },
    );
    const policy = { category: "CAR_INSURANCE", provider: "Allianz", status: "ACTIVE", renewal_type: "FIXED_TERM", currency: "AUD", reminder_days_before: "30,14,7,1", created_at: updated_at, updated_at };
    rows.contracts.push(
      { ...policy, id: "contract-running", title: "Running policy", vehicle_id: "vehicle-8", end_date: "2099-12-01" },
      { ...policy, id: "contract-lapsed", title: "Lapsed policy", vehicle_id: "vehicle-9", end_date: "2099-09-01" },
    );
  });
  await page.clock.setFixedTime(new Date("2099-09-06T12:00:00"));
  await reloadStandalone(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="vehicles"]').click();
  await page.getByRole("button", { name: "Needs attention" }).click();
  const card = (text: string) => page.locator(".record-card").filter({ hasText: text });
  await expect(card("Lapsed Ute")).toHaveCount(1);
  await expect(card("Running Ute")).toHaveCount(0);
});

// #476 + #456 - one Reminder stream per date across Upcoming, Needs attention
// and local Reminders: a Covered rego/insurance date is listed once, as the
// Covering Contract's own event; a Contract that doesn't Cover leaves the
// Vehicle's own date in place.
test("standalone Upcoming lists a Covered vehicle date once, as the Contract's (#476, #456)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const updated_at = "2099-01-01T00:00:00.000Z";
    // Own dates inside the Due-soon window, so a leaked Vehicle event would also be coloured.
    const ute = { rego_expiry: "2099-09-12", insurance_expiry: "2099-09-14", reminder_days_before: "30,14,7,1", created_at: updated_at, updated_at };
    rows.vehicles.push(
      { ...ute, id: "vehicle-active", label: "Active Ute" },
      { ...ute, id: "vehicle-cancelled", label: "Cancelled Ute" },
      { ...ute, id: "vehicle-review", label: "Review Ute" },
      { ...ute, id: "vehicle-ended", label: "Ended Ute" },
      { ...ute, id: "vehicle-unlinked", label: "Unlinked Ute" },
    );
    const policy = { category: "CAR_INSURANCE", provider: "Allianz", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", end_date: "2099-09-20", currency: "AUD", reminder_days_before: "30,14,7,1", created_at: updated_at, updated_at };
    rows.contracts.push(
      { ...policy, id: "cover-active", title: "Active policy", vehicle_id: "vehicle-active" },
      { ...policy, id: "cover-cancelled", title: "Cancelled policy", vehicle_id: "vehicle-cancelled", status: "CANCELLED" },
      { ...policy, id: "cover-review", title: "Review policy", vehicle_id: "vehicle-review", extraction_pending: 1 },
      // A fixed-term policy that ended 5 days ago: the Vehicle is uncovered and Overdue from that day (#487).
      { ...policy, id: "cover-ended", title: "Ended policy", vehicle_id: "vehicle-ended", renewal_type: "FIXED_TERM", end_date: "2099-09-01" },
      // Unlinked from its Vehicle: it Covers nothing, so the manual date resumes.
      { ...policy, id: "cover-unlinked", title: "Unlinked policy", vehicle_id: null },
    );
    rows.trip_segments.push({ id: "trip-segment-cover", trip_id: "trip-1", type: "ACCOMMODATION", title: "Covers Hotel", start_date: "2099-09-05", end_date: "2099-09-08", currency: "AUD", updated_at });
  });
  await page.clock.setFixedTime(new Date("2099-09-06T12:00:00"));
  await reloadStandalone(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="calendar"]').click();
  const card = (text: string) => page.locator(".record-card").filter({ hasText: text });
  const vehicleEvent = (label: string, event: string) => card(label).filter({ hasText: event });

  // Active cover: only the Contract's event, Due soon by its own window.
  await expect(card("Active policy")).toHaveCount(1);
  await expect(card("Active policy")).toContainText("Contract ends");
  await expect(card("Active policy")).toHaveClass(/warning-card/);
  await expect(vehicleEvent("Active Ute", "Insurance expires")).toHaveCount(0);
  // Rego has no Covering Contract, so the Vehicle's own date stays.
  await expect(vehicleEvent("Active Ute", "Registration expires")).toHaveCount(1);
  await expect(vehicleEvent("Active Ute", "Registration expires")).toContainText("In 6d");

  // Cancelled, under review or unlinked: no Cover, so the Vehicle's own date is listed.
  for (const label of ["Cancelled Ute", "Review Ute", "Unlinked Ute"]) {
    await expect(vehicleEvent(label, "Insurance expires")).toHaveCount(1);
    await expect(vehicleEvent(label, "Insurance expires")).toHaveClass(/warning-card/);
  }
  await expect(card("Cancelled policy")).toHaveCount(0);
  await expect(card("Review policy")).not.toHaveClass(/warning-card|danger-card/);

  // Ended fixed-term cover: the lapse is Overdue, so it is in Needs attention, not Upcoming.
  await expect(vehicleEvent("Ended Ute", "Insurance expires")).toHaveCount(0);
  await expect(card("Ended policy")).toHaveCount(0);

  // An in-progress Trip segment sits alongside, neutral.
  await expect(card("Covers Hotel")).toContainText("In progress");
  await expect(card("Covers Hotel")).not.toHaveClass(/warning-card|danger-card/);

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="vehicles"]').click();
  await page.getByRole("button", { name: "Needs attention" }).click();
  await expect(card("Ended Ute")).toHaveCount(1);
  // #386 — the badge comes from the Due policy.
  await expect(card("Ended Ute")).toContainText("Overdue");

  // Local Reminders: the Covered Vehicle has none of its own for insurance; the others do.
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await expect(card("Active Ute").filter({ hasText: "Insurance" })).toHaveCount(0);
  await expect(card("Active Ute").filter({ hasText: "Registration" })).toHaveCount(1);
  for (const label of ["Cancelled Ute", "Review Ute", "Unlinked Ute"]) {
    await expect(card(label).filter({ hasText: "Insurance" })).toHaveCount(1);
  }
});

// #386, #676 — the shell's rules run the same case files as the web's
// (tests/unit). The rules are generated (HearthRules, ADR 0010), so this shows
// they are loaded and given the right input. Every
// tests/fixtures/*-cases.json runs here, bar those in RUN_ELSEWHERE: its
// `shell`, on the file or the case, names the function, called with (input, { today, defaultReminderDays, costReview }).
type RuleCases = {
  shell?: string;
  defaults: { now: string; timezone: string; defaultReminderDays: string; costReview?: unknown };
  cases: { name: string; shell?: string; now?: string; timezone?: string; defaultReminderDays?: string; costReview?: unknown; input?: unknown; record?: unknown; expected: unknown }[];
};
const fixturesDir = `${process.cwd()}/tests/fixtures`;
// Run against both copies in tests/unit instead: invoice-scan-cases.test.ts (#788),
// text-heuristics-cost.test.ts (#910), scanned-currency.test.ts (#920), billing-frequency-scan.test.ts (#937)
// and server-address-cases.test.ts (#799).
const RUN_ELSEWHERE = [
  "invoice-scan-cases.json",
  "amount-scan-cases.json",
  "currency-scan-cases.json",
  "billing-frequency-scan-cases.json",
  "server-address-cases.json",
];
// The part of a rule's answer its cases pin, where that isn't all of it.
const PLAIN_RESULTS = new Map<string, (result: never) => unknown>([
  // A Due entry's plain label, not its parts (#422).
  ["dueEntries", (entries: object[]) => entries.map((entry) => ({ ...entry, labelParts: undefined }))],
  ["vehicleCovers", (covers: { field: string; contract: { id: string }; fixedTerm: boolean }[]) =>
    covers.map(({ field, contract, fixedTerm }) => ({ field, contractId: contract.id, fixedTerm }))],
  ["attentionGroups", ({ due, newEndDate, needsReview }: { due: { field: string }[]; newEndDate: { state: string } | null; needsReview: boolean }) => ({
    due: due.map((entry) => entry.field),
    housekeeping: [...(needsReview ? ["needs-review"] : []), ...(newEndDate ? [newEndDate.state] : [])],
  })],
]);
for (const file of readdirSync(fixturesDir).filter(
  (name) => name.endsWith("-cases.json") && !RUN_ELSEWHERE.includes(name),
)) {
  test(`standalone rules match the shared cases: ${file}`, async ({ page }) => {
    const fixture = JSON.parse(readFileSync(`${fixturesDir}/${file}`, "utf8")) as RuleCases;
    expect(fixture.cases.length).toBeGreaterThan(0);
    const results = await page.evaluate((input) => {
      type Rules = Record<string, (...args: unknown[]) => unknown>;
      const page = window as unknown as Rules & { HearthRules: Rules };
      return input.cases.map((c) => {
        const shell = c.shell ?? input.shell ?? "";
        const rule = page[shell] ?? page.HearthRules[shell];
        const { now, timezone, defaultReminderDays, costReview } = { ...input.defaults, ...c };
        const today = page.HearthRules.householdDay(new Date(now), timezone);
        return { name: c.name, result: rule(c.input ?? c.record, { today, defaultReminderDays, costReview }) };
      });
    }, fixture);
    const plain = PLAIN_RESULTS.get(fixture.shell ?? "") ?? ((result: unknown) => result);
    expect(results.map(({ name, result }) => ({ name, result: plain(result as never) }))).toEqual(fixture.cases.map((c) => ({ name: c.name, result: c.expected })));
  });
}

test("standalone Spending names each Category and leaves out those with no cost (#1204)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const contract = { provider: "Acme", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", currency: "AUD", updated_at: "2099-01-01T00:00:00.000Z" };
    rows.contracts = [
      { ...contract, id: "car", title: "Car", category: "CAR_INSURANCE", cost: 1200, billing_frequency: "ANNUALLY" },
      { ...contract, id: "loan", title: "Loan", category: "LOAN", cost: null, billing_frequency: null },
    ];
  });
  await reloadStandalone(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="spend"]').click();
  const view = page.locator("#mobile-view");
  await expect(view.getByRole("heading", { name: "$100.00 / month" })).toBeVisible();
  await expect(view.locator(".detail-row")).toHaveText([/Car insurance\s*\$100\.00/]);
});

// #676 — where the shared cases showed the shell's screens differed from the web.
test("standalone Needs attention and Missing key details follow the shared rules (#676)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const updated_at = "2099-01-01T00:00:00.000Z";
    rows.contracts = [{ id: "held-due", title: "Held Plan", category: "OTHER", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", end_date: "2099-06-05", extraction_pending: 1, updated_at }];
    rows.products = [];
    rows.vehicles = [
      { id: "blank", label: "Blank Ute", vin: "", license_plate: "", updated_at },
      { id: "plated", label: "Plated Ute", vin: "", license_plate: "ABC123", updated_at },
    ];
    rows.inventory_items = [
      { id: "no-serial", label: "Old Bike", serial_number: null, updated_at },
      { id: "serial", label: "New Bike", serial_number: "S1", updated_at },
    ];
  });
  await page.clock.setFixedTime(new Date("2099-06-01T09:00:00"));
  await reloadStandalone(page);

  // A record that Needs review and is Due has a row for each, Due first.
  const rows = page.locator("#mobile-view .record-card").filter({ hasText: "Held Plan" });
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Due soon");
  await expect(rows.nth(1)).toContainText("Needs review");

  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  const results = page.locator("#record-results .record-card");
  // Its own card still has the one badge.
  await expect(results).toContainText(["Needs review"]);
  await expect(results).not.toContainText(["Due soon"]);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="vehicles"]').click();
  await page.locator('button[data-record-filter="missing-info"]').click();
  await expect(results).toHaveText([/Blank Ute/]);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="inventoryItems"]').click();
  await page.locator('button[data-record-filter="missing-info"]').click();
  await expect(results).toHaveText([/Old Bike/]);
});

test("standalone Missing key details reads a stored date that doesn't exist as no date (#1204)", async ({ page }) => {
  const missing = await page.evaluate(() => {
    const parts = (window as unknown as { recordMissingParts: (type: string, row: object) => string[] }).recordMissingParts;
    return [
      parts("contracts", { status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", end_date: "2099-02-30" }),
      parts("products", { warranty_end_date: "2099-02-30", serial_number: "S1" }),
      parts("products", { warranty_end_date: "2099-02-28", serial_number: "", barcode: "" }),
    ];
  });
  expect(missing).toEqual([["No end date"], ["No warranty end date"], ["No serial number or barcode"]]);
});

test("standalone a lease with an unreadable start date doesn't displace the current Tenancy (#1204)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const at = "2099-01-01T00:00:00.000Z";
    rows.properties = [{ id: "flat", label: "Flat", is_rented: 1, created_at: at, updated_at: at }];
    const lease = { property_id: "flat", lease_end: "2099-09-20", currency: "AUD", created_at: at, updated_at: at };
    rows.rental_agreements = [
      { ...lease, id: "running", tenant_name: "Running Tenant", lease_start: "2099-01-01" },
      { ...lease, id: "unreadable", tenant_name: "Unreadable Tenant", lease_start: "soon" },
    ];
  });
  await page.clock.setFixedTime(new Date("2099-09-06T12:00:00"));
  await reloadStandalone(page);
  await expect(page.locator("#mobile-view .record-card").filter({ hasText: "Lease ends 20 Sep" })).toHaveText([/Running Tenant/]);
});

// #380 — the Items a device's Warranties and Inventory items become are
// staged beside them at each launch. No screen reads them yet.
test("standalone stages Items from Warranties and Inventory items, and shows none of it (#380)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const at = (day: string) => `${day}T00:00:00.000Z`;
    rows.products = [
      { id: "fridge", description: "Fridge", manufacturer: "Old brand", vendor: "Shop", barcode: "123", purchase_date: "2098-01-01", price: 800, currency: "AUD", warranty_end_date: "2099-12-01", reminder_days_before: "30,7", snoozed_until: "2099-07-01", snoozed_for: "warranty:2099-12-01", extraction_pending: 1, property_id: "property-1", created_at: at("2098-01-01"), updated_at: at("2098-06-01"), deleted_at: null },
      { id: "kettle", description: "Kettle", purchase_date: "2098-02-01", currency: "NZD", warranty_end_date: null, created_at: at("2098-02-01"), updated_at: at("2098-02-01"), deleted_at: at("2099-01-05") },
    ];
    rows.inventory_items = [
      { id: "later", label: "Fridge (garage)", category: "APPLIANCE", location: "Garage", warranty_product_id: "fridge", warranty_extended: 1, currency: "AUD", created_at: at("2098-04-01"), updated_at: at("2098-04-01"), deleted_at: at("2099-02-01") },
      { id: "first", label: "Kitchen fridge", category: "APPLIANCE", brand: "New brand", serial_number: "S1", purchase_date: "2098-01-01T00:00:00.000Z", purchase_price: 900, location: "Kitchen", warranty_product_id: "fridge", warranty_registered: 1, currency: "AUD", created_at: at("2098-03-01"), updated_at: at("2098-03-01"), deleted_at: null },
      { id: "bike", label: "Bike", category: "OTHER", brand: "Trek", purchase_date: "2098-05-01", purchase_price: 500, currency: "AUD", location: "Shed", notes: "Blue", warranty_product_id: null, warranty_registered: 1, created_at: at("2098-05-01"), updated_at: at("2098-05-02"), deleted_at: null },
      { id: "orphan", label: "Lamp", category: "OTHER", currency: "AUD", warranty_product_id: "gone", created_at: at("2098-05-03"), updated_at: at("2098-05-03"), deleted_at: null },
    ];
    rows.items = [{ id: "stale", description: "Left from an earlier launch" }];
  });
  await reloadStandalone(page);

  const staged = await page.evaluate(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest.rowsByTable;
    return Object.fromEntries(rows.items.map((row) => [row.id, row]));
  });
  expect(Object.keys(staged).sort()).toEqual(["bike", "fridge", "kettle", "orphan"]);
  // A Warranty and its Inventory items are one Item: the Inventory item
  // added first wins, the Warranty fills the gaps, and it keeps the Warranty's id.
  expect(staged.fridge).toMatchObject({
    description: "Kitchen fridge", manufacturer: "New brand", serial_number: "S1", purchase_date: "2098-01-01T00:00:00.000Z", price: 900, vendor: "Shop", barcode: "123",
    category: "APPLIANCE", location: "Kitchen", property_id: "property-1",
    has_warranty: 1, warranty_end_date: "2099-12-01", reminder_days_before: "30,7", warranty_registered: 1, warranty_extended: 1,
    snoozed_until: "2099-07-01", snoozed_for: "warranty:2099-12-01", extraction_pending: 1,
    legacy_product_id: "fridge", legacy_inventory_ids: '["first","later"]', merge_conflict_fields: '["description","manufacturer","price"]',
    created_at: "2098-01-01T00:00:00.000Z", updated_at: "2098-06-01T00:00:00.000Z",
    // In Trash since the first of its records was.
    deleted_at: "2099-02-01T00:00:00.000Z",
  });
  // A purchase date is kept as it was stored, or every launch would write the Item again.
  expect(staged.kettle).toMatchObject({ description: "Kettle", purchase_date: "2098-02-01", currency: "NZD", has_warranty: 1, warranty_end_date: null, legacy_inventory_ids: "[]", merge_conflict_fields: null, deleted_at: "2099-01-05T00:00:00.000Z" });
  // An Inventory item with no Warranty, or whose Warranty is gone, is an
  // Item without one; its warranty switches have nowhere to go.
  expect(staged.bike).toMatchObject({
    description: "Bike", manufacturer: "Trek", purchase_date: "2098-05-01", price: 500, location: "Shed", notes: "Blue", category: "OTHER",
    has_warranty: 0, warranty_registered: 0, warranty_end_date: null, legacy_product_id: null, legacy_inventory_ids: '["bike"]',
    created_at: "2098-05-01T00:00:00.000Z", updated_at: "2098-05-02T00:00:00.000Z", deleted_at: null,
  });
  expect(staged.orphan).toMatchObject({ description: "Lamp", has_warranty: 0, legacy_inventory_ids: '["orphan"]' });

  // Staging again with nothing changed writes nothing; one changed record rewrites only its Item.
  const restaged = await page.evaluate(async () => {
    const test = (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string; values: unknown[] }[]; rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest;
    const stage = (window as unknown as { stageItems: () => Promise<void> }).stageItems;
    const itemWrites = () => test.sqliteRuns.filter((run) => /\bitems\b/.test(run.statement)).length;
    const start = itemWrites();
    await stage();
    const unchanged = itemWrites() - start;
    test.rowsByTable.inventory_items.find((row) => row.id === "bike")!.location = "Garage";
    await stage();
    return { unchanged, changed: test.sqliteRuns.slice(-1)[0].values[0], writes: itemWrites() - start };
  });
  expect(restaged).toEqual({ unchanged: 0, changed: "bike", writes: 1 });

  // The old records are untouched and still the ones on screen.
  const counts = await page.evaluate(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    return [rows.products.length, rows.inventory_items.length];
  });
  expect(counts).toEqual([2, 4]);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await expect(page.locator('#mobile-view button[data-record-type="inventoryItems"]')).toBeVisible();
  await expect(page.locator('#mobile-view button[data-record-type="items"]')).toHaveCount(0);
});

test("standalone still opens, on the old records, when staging Items fails (#380)", async ({ page }) => {
  await reloadStandalone(page, { "hearth-test-query-error": "FROM items" });
  await page.locator(".bottom-nav").getByRole("button", { name: "Warranties", exact: true }).click();
  await expect(page.locator("#record-results")).not.toBeEmpty();
  const staged = await page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable.items ?? []);
  expect(staged).toEqual([]);
});

test("standalone with Items switched on shows one Items list in place of Warranties and Inventory (#380)", async ({ page }) => {
  type Rows = { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } };
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    if ((rows.schema_metadata ?? []).length > 0 || (rows.items ?? []).length > 0) return;
    const at = (day: string) => `${day}T00:00:00.000Z`;
    rows.products = [{ id: "fridge", description: "Fridge", vendor: "Shop", barcode: "123", price: 800, currency: "AUD", warranty_end_date: "2099-12-01", reminder_days_before: "30,7", created_at: at("2098-01-01"), updated_at: at("2098-06-01"), deleted_at: null }];
    rows.inventory_items = [
      // A deleted duplicate doesn't take the Warranty's Item to Trash at the switch-over.
      { id: "dupe", label: "Old fridge entry", category: "APPLIANCE", warranty_product_id: "fridge", currency: "AUD", created_at: at("2098-02-01"), updated_at: at("2098-02-01"), deleted_at: at("2099-02-01") },
      { id: "bike", label: "Bike", category: "OTHER", brand: "Trek", purchase_price: 500, currency: "AUD", location: "Shed", warranty_product_id: null, created_at: at("2098-05-01"), updated_at: at("2098-05-02"), deleted_at: null },
    ];
    // Documents filed on the Inventory items, as they were stored.
    const doc = (id: string, ownerId: string, filename: string) => ({ id, owner_type: "inventory_item", owner_id: ownerId, filename, storage_key: filename, mime_type: "application/pdf", size: 10, kind: "RECEIPT", important: 0, is_head: 1, uploaded_at: at("2098-06-01"), deleted_at: null });
    rows.documents = [doc("bike-receipt", "bike", "bike-receipt.pdf"), doc("dupe-manual", "dupe", "fridge-manual.pdf")];
  });
  await reloadStandalone(page, { "hearth-test-items-canonical": "1" });
  const nav = page.locator(".bottom-nav");
  const view = page.locator("#mobile-view");
  const items = (): Promise<Record<string, Record<string, unknown>>> => page.evaluate(() => Object.fromEntries((window as unknown as Rows).__hearthStandaloneTest.rowsByTable.items.map((row) => [row.id, row])));

  // One Items entry; Inventory is gone from More and from Settings.
  await expect(nav.getByRole("button", { name: "Items", exact: true })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Warranties", exact: true })).toHaveCount(0);
  // The dashboard counts Items, and what they cost counts toward net worth.
  await expect(view).toContainText("2 items");
  await expect(view).not.toContainText("1 warranty");
  await expect(view).toContainText("1 item missing key details");
  // An Item without a Warranty is missing only a way to identify it, as on the web.
  const missing = await page.evaluate(() => {
    const parts = (window as unknown as { recordMissingParts: (type: string, row: object) => string[] }).recordMissingParts;
    return [parts("products", { has_warranty: 0 }), parts("products", { has_warranty: 0, barcode: "123" }), parts("products", { has_warranty: 0, deleted_at: "2099-01-01" })];
  });
  expect(missing).toEqual([["No serial number or barcode"], [], []]);
  await expect(view.locator("[data-dashboard-figures]")).toContainText("Items$1,300.00");
  await expect(view.getByRole("button", { name: "Item", exact: true })).toBeVisible();

  await nav.getByRole("button", { name: "More" }).click();
  await expect(view.locator('button[data-record-type="inventoryItems"]')).toHaveCount(0);
  // Search still finds an Item by what it used to be called: "warranty" only those with one.
  await view.locator('button[data-nav="search"]').click();
  const found = view.locator("#search-results");
  await page.locator("#global-search").fill("inventory");
  await expect(found).toContainText("Old fridge entry");
  await expect(found).toContainText("Bike");
  await page.locator("#global-search").fill("warranty");
  await expect(found).toContainText("Old fridge entry");
  await expect(found).not.toContainText("Bike");
  await nav.getByRole("button", { name: "More" }).click();
  await view.locator('button[data-nav="settings"]').click();
  await expect(view).toContainText("Items");
  await expect(view).not.toContainText("Warranties");

  await nav.getByRole("button", { name: "Items", exact: true }).click();
  await expect(view.getByPlaceholder("Search items…")).toBeVisible();
  await expect(view.locator("#record-results")).toContainText("Old fridge entry");
  await expect(view.locator("#record-results")).toContainText("Warranty 1 Dec 2099");
  await expect(view.locator("#record-results")).toContainText("Bike");
  await expect(view.locator("#record-results")).toContainText("No warranty");
  expect((await items()).fridge).toMatchObject({ has_warranty: 1, deleted_at: null, legacy_inventory_ids: '["dupe"]' });

  // An Item without a Warranty has no Reminder card and no thresholds, and isn't on the Reminders screen.
  await view.getByRole("button", { name: /Bike/ }).click();
  await expect(view).toContainText("Location");
  await expect(view).not.toContainText("Reminds you");
  await expect(view).not.toContainText("Add a target date");
  // A Document filed on the Inventory item is the Item's; one filed on a
  // merged duplicate is on the Item it was merged into.
  await expect(view).toContainText("bike-receipt.pdf");
  await nav.getByRole("button", { name: "Documents", exact: true }).click();
  await expect(view).toContainText("Item · Old fridge entry");
  await expect(view.getByRole("button", { name: "Inventory", exact: true })).toHaveCount(0);
  await expect(view.getByRole("button", { name: "Items", exact: true })).toBeVisible();
  await nav.getByRole("button", { name: "More" }).click();
  await view.getByRole("button", { name: /Reminders/ }).click();
  await expect(view).toContainText("Old fridge entry");
  await expect(view).not.toContainText("Bike");
  await nav.getByRole("button", { name: "Items", exact: true }).click();

  // An Item without a Warranty is saved as one: unticking drops the Warranty's fields.
  await view.getByRole("button", { name: "Add", exact: true }).click();
  await view.getByLabel("Description").fill("Ladder");
  await view.getByLabel("Location").fill("Garage");
  await view.getByLabel("Warranty end").fill("2099-03-01");
  await view.getByLabel("This item has a warranty").uncheck();
  await page.locator('form[data-save-type="products"]').getByRole("button", { name: "Save" }).click();
  const saved = Object.values(await items()).find((row) => row.description === "Ladder");
  expect(saved).toMatchObject({ location: "Garage", has_warranty: 0, warranty_end_date: null, reminder_days_before: null, extraction_pending: 0 });
  await nav.getByRole("button", { name: "Items", exact: true }).click();
  await expect(view.locator("#record-results")).toContainText("Ladder");

  // An end date typed on an Item that had no Warranty gives it one.
  await view.getByRole("button", { name: /Bike/ }).click();
  await view.getByRole("button", { name: "Edit", exact: true }).click();
  await view.getByLabel("Warranty end").fill("2099-09-01");
  await page.locator('form[data-save-type="products"]').getByRole("button", { name: "Save" }).click();
  expect((await items()).bike).toMatchObject({ has_warranty: 1, warranty_end_date: "2099-09-01", location: "Shed" });
  // Snooze reads and writes the Item: this one was never a Warranty.
  await page.evaluate(() => (window as unknown as { writeSnooze: (type: string, id: string, until: string | null) => Promise<boolean> }).writeSnooze("products", "bike", "2099-02-01"));
  expect((await items()).bike).toMatchObject({ snoozed_until: "2099-02-01", snoozed_for: "warranty:2099-09-01" });
  await nav.getByRole("button", { name: "Items", exact: true }).click();

  // The old records are left as they were, and a later launch stages nothing over the Items.
  const old = await page.evaluate(() => {
    const rows = (window as unknown as Rows).__hearthStandaloneTest.rowsByTable;
    rows.products[0].description = "Changed behind the Items";
    return [rows.products.length, rows.inventory_items.length];
  });
  expect(old).toEqual([1, 2]);
  const left = await page.evaluate(() => {
    const rows = (window as unknown as Rows).__hearthStandaloneTest.rowsByTable;
    return { products: rows.products, inventory_items: rows.inventory_items, items: rows.items, schema_metadata: rows.schema_metadata };
  });
  await page.evaluate((rows) => {
    window.name = `hearth-test-seed:${JSON.stringify({ local: { "hearth-test-items-canonical": "1" }, rows })}`;
  }, left);
  await page.reload();
  await page.getByRole("button", { name: "Use on this device" }).click();
  await nav.getByRole("button", { name: "Items", exact: true }).click();
  await expect(view.locator("#record-results")).toContainText("Ladder");
  await expect(view.locator("#record-results")).not.toContainText("Changed behind the Items");
});

test("standalone with Items switched on restores an older backup as Items, and backs the Items up (#380)", async ({ page }) => {
  type Rows = { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } };
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const at = (day: string) => `${day}T00:00:00.000Z`;
    rows.products = [{ id: "fridge", description: "Fridge", currency: "AUD", warranty_end_date: "2099-12-01", snoozed_until: null, snoozed_for: null, created_at: at("2098-01-01"), updated_at: at("2098-06-01"), deleted_at: null, version: 4 }];
    rows.inventory_items = [{ id: "bike", label: "Bike", category: "OTHER", currency: "AUD", location: "Shed", warranty_product_id: null, created_at: at("2098-05-01"), updated_at: at("2098-05-02"), deleted_at: null, version: 1 }];
  });
  const itemIds = () => page.evaluate(() => (window as unknown as Rows).__hearthStandaloneTest.rowsByTable.items.map((row) => `${row.id}:${row.description}:${row.has_warranty}`).sort());

  // A backup made before Items: it holds the Warranty and the Inventory item.
  await reloadStandalone(page);
  await openBackupSettings(page);
  const older = (await exportBackup(page)).text;

  // On a phone with Items on, it is restored as the Items those two make.
  await reloadStandalone(page, { "hearth-test-items-canonical": "1" });
  await page.evaluate(() => {
    const rows = (window as unknown as Rows).__hearthStandaloneTest.rowsByTable;
    rows.items = [{ id: "only-here", description: "Only on this phone", has_warranty: 0, legacy_inventory_ids: "[]", version: 1 }];
  });
  await openBackupSettings(page);
  await restoreFile(page, older, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText(/restored/i);
  expect(await itemIds()).toEqual(["bike:Bike:0", "fridge:Fridge:1"]);
  const { sqliteRuns } = await backupHarness(page);
  expect(sqliteRuns.filter((run) => run.transaction === true && /^DELETE FROM (products|inventory_items)$/.test(run.statement))).toEqual([]);
  await page.locator(".bottom-nav").getByRole("button", { name: "Items", exact: true }).click();
  await expect(page.locator("#record-results")).toContainText("Bike");
  await expect(page.locator("#record-results")).not.toContainText("Only on this phone");

  // A backup made now holds the Items, and brings them back.
  await openBackupSettings(page);
  const newer = (await exportBackup(page)).text;
  await page.evaluate(() => {
    (window as unknown as Rows).__hearthStandaloneTest.rowsByTable.items = [];
  });
  await restoreFile(page, newer, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText(/restored/i);
  expect(await itemIds()).toEqual(["bike:Bike:0", "fridge:Fridge:1"]);

  // Merging a backup of what is already here keeps both, Snooze and all.
  await openBackupSettings(page);
  await restoreFile(page, newer, { password: "correct horse battery", mode: "merge", confirm: false });
  await expect(page.locator("#standalone-status")).toContainText("kept");

  // Merging the older backup: the Warranty's own version decides, and an
  // Inventory item already inside an Item here isn't added a second time. It
  // stays inside that Item, as the switch would have made it (the Inventory
  // item's name leads), though the backup has the two apart.
  await page.evaluate(() => {
    const rows = (window as unknown as Rows).__hearthStandaloneTest.rowsByTable;
    rows.items = [{ id: "fridge", description: "Fridge, edited here", has_warranty: 1, legacy_inventory_ids: '["bike"]', version: 2, updated_at: "2098-01-01T00:00:00.000Z", deleted_at: null }];
  });
  await openBackupSettings(page);
  await restoreFile(page, older, { password: "correct horse battery", mode: "merge", confirm: false });
  await expect.poll(itemIds).toEqual(["fridge:Bike:1"]);

  // Review findings on #1072. An Inventory item that is an Item of its own
  // here is merged like any record (the newer copy wins), and an Item edited
  // since the switch outranks its Warranty in the older backup.
  await page.evaluate(() => {
    const rows = (window as unknown as Rows).__hearthStandaloneTest.rowsByTable;
    rows.items = [
      { id: "bike", description: "Bike, older here", has_warranty: 0, legacy_inventory_ids: '["bike"]', version: 0, updated_at: "2090-01-01T00:00:00.000Z", deleted_at: null },
      { id: "fridge", description: "Fridge, edited here", has_warranty: 1, legacy_inventory_ids: "[]", version: 5, updated_at: "2098-07-01T00:00:00.000Z", deleted_at: null },
    ];
  });
  await openBackupSettings(page);
  await restoreFile(page, older, { password: "correct horse battery", mode: "merge", confirm: false });
  await expect.poll(itemIds).toEqual(["bike:Bike:0", "fridge:Fridge, edited here:1"]);
  // The switch gives each Item its record's version, which is what makes the edit above the newer copy.
  const versions = await page.evaluate(() =>
    (window as unknown as { switchedItemRows: (products: object[], inventory: object[]) => { id: string; version: number }[] })
      .switchedItemRows([{ id: "p", description: "P", currency: "AUD", version: 7 }], [{ id: "i", label: "I", warranty_product_id: null, version: 3 }])
      .map((row) => `${row.id}:${row.version}`),
  );
  expect(versions).toEqual(["p:7", "i:3"]);
  // A backup an iPhone made before #782 starts each table with a row of column names.
  const withHeader = await page.evaluate(() =>
    (window as unknown as { buildRestoreStatements: (tables: object, mode: string) => Promise<unknown> })
      .buildRestoreStatements({ products: [{ ios_columns: ["id"] }, { id: "p", description: "P", currency: "AUD", version: 1 }], inventoryItems: [{ ios_columns: ["id"] }] }, "replace")
      .then(() => "read", (error: Error) => error.message),
  );
  expect(withHeader).toBe("read");

  // The reverse of the case above: the older backup links two records this
  // phone holds as two Items. Each stays one Item, brought up to date; the
  // Inventory item isn't also folded into the Warranty's Item as a duplicate.
  await page.evaluate(() => {
    const rows = (window as unknown as Rows).__hearthStandaloneTest.rowsByTable;
    rows.items = [
      { id: "tv", description: "TV", has_warranty: 1, legacy_inventory_ids: "[]", version: 1, updated_at: "2090-01-01T00:00:00.000Z", deleted_at: null },
      { id: "speaker", description: "Speaker", has_warranty: 0, legacy_inventory_ids: '["speaker"]', version: 1, updated_at: "2090-01-01T00:00:00.000Z", deleted_at: null },
    ];
  });
  const linkedInBackup = await page.evaluate(() =>
    (window as unknown as { buildRestoreStatements: (tables: object, mode: string) => Promise<{ set: { statement: string; values: unknown[] }[] }> })
      .buildRestoreStatements(
        {
          products: [{ id: "tv", description: "TV", currency: "AUD", serial_number: null, version: 9 }],
          inventoryItems: [{ id: "speaker", label: "Speaker, newer", serial_number: "SPK-1", warranty_product_id: "tv", version: 9 }],
        },
        "merge",
      )
      .then(({ set }) => set.filter((run) => /\bitems\b/.test(run.statement)).map((run) => run.values)),
  );
  expect(linkedInBackup.map((values) => values[0]).sort()).toEqual(["speaker", "tv"]);
  expect(linkedInBackup.find((values) => values[0] === "tv")).not.toContain("SPK-1");
  expect(linkedInBackup.find((values) => values[0] === "tv")).not.toContain('["speaker"]');
  expect(linkedInBackup.find((values) => values[0] === "speaker")).toContain("Speaker, newer");

  // Which Inventory item is inside which Item is this phone's to say. The
  // bike is inside the fridge here: a backup that has it on its own, or
  // linked to another Warranty, still brings its details into the fridge, and
  // into nothing else.
  const itemWrites = (tables: object) =>
    page.evaluate(
      (tables) =>
        (window as unknown as { buildRestoreStatements: (tables: object, mode: string) => Promise<{ set: { statement: string; values: unknown[] }[] }> })
          .buildRestoreStatements(tables, "merge")
          .then(({ set }) => set.filter((run) => /\bitems\b/.test(run.statement)).map((run) => run.values)),
      tables,
    );
  await page.evaluate(() => {
    const rows = (window as unknown as Rows).__hearthStandaloneTest.rowsByTable;
    rows.items = [{ id: "fridge", description: "Fridge", has_warranty: 1, legacy_inventory_ids: '["bike"]', version: 1, updated_at: "2090-01-01T00:00:00.000Z", deleted_at: null }];
  });
  const fridge = { id: "fridge", description: "Fridge", currency: "AUD", serial_number: null, version: 9 };
  const shed = { id: "shed", description: "Shed", currency: "AUD", serial_number: null, version: 9 };
  for (const link of [null, "shed"]) {
    const writes = await itemWrites({ products: [fridge, shed], inventoryItems: [{ id: "bike", label: "Bike", serial_number: "BK-7", warranty_product_id: link, version: 9 }] });
    expect(writes.map((values) => values[0]).sort()).toEqual(["fridge", "shed"]);
    expect(writes.find((values) => values[0] === "fridge")).toEqual(expect.arrayContaining(["BK-7", '["bike"]']));
    expect(writes.find((values) => values[0] === "shed")).not.toContain("BK-7");
  }
  // A phone that already holds it both ways keeps its own Item up to date.
  await page.evaluate(() => {
    const rows = (window as unknown as Rows).__hearthStandaloneTest.rowsByTable;
    rows.items.push({ id: "bike", description: "Bike", has_warranty: 0, legacy_inventory_ids: '["bike"]', version: 1, updated_at: "2090-01-01T00:00:00.000Z", deleted_at: null });
  });
  const both = await itemWrites({ products: [], inventoryItems: [{ id: "bike", label: "Bike, newer", warranty_product_id: "fridge", version: 9 }] });
  expect(both.map((values) => values[0])).toEqual(["bike"]);
  expect(both[0]).toContain("Bike, newer");

  // A damaged list of Warranties is refused, not read as none.
  const damaged = await page.evaluate(() =>
    (window as unknown as { buildRestoreStatements: (tables: object, mode: string) => Promise<unknown> }).buildRestoreStatements({ products: {} }, "replace").then(
      () => "restored",
      (error: Error) => error.message,
    ),
  );
  expect(damaged).toBe("The backup contains a record Hearth cannot read.");

  // A phone still on the old records refuses a backup that holds Items, and deletes nothing.
  await reloadStandalone(page, { "hearth-test-items-canonical": "0" });
  await openBackupSettings(page);
  await restoreFile(page, newer, { password: "correct horse battery" });
  await expect(page.locator("#standalone-status")).toContainText("made by a newer version of Hearth");
  const after = await backupHarness(page);
  expect(after.sqliteRuns.filter((run) => /^DELETE FROM/.test(run.statement))).toEqual([]);
  expect(after.rowsByTable.products.map((row) => row.id)).toEqual(["fridge"]);
});

test.describe("east of UTC+12", () => {
  test.use({ timezoneId: "Pacific/Auckland" });
  test("standalone Reminders go out on the threshold's own day (#676)", async ({ page }) => {
    await page.addInitScript(() => {
      const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
      rows.contracts = [{ id: "nz", title: "NZ Plan", category: "OTHER", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", end_date: "2099-01-20", reminder_days_before: "7", updated_at: "2099-01-01T00:00:00.000Z" }];
    });
    await page.clock.setFixedTime(new Date("2099-01-01T00:00:00.000Z"));
    await reloadStandalone(page);
    const days = await page.evaluate(() => {
      const shell = window as unknown as { soonestReminderNotifications: () => { extra: { recordId: string }; schedule: { at: Date } }[] };
      return shell.soonestReminderNotifications().filter((n) => n.extra.recordId === "nz").map((n) => n.schedule.at.getDate());
    });
    expect(days).toEqual([13]);
  });
});

// #793 — the same words as the web's describeThresholds (reminder-presets.test.ts).
test("a record's reminder days are in words, and marked when they're the default (#793)", async ({ page }) => {
  const cases: [string | null, string][] = [
    ["1", "1 day before"],
    ["7", "7 days before"],
    ["1,60,30", "60, 30 and 1 days before"],
    [null, "30, 14, 7 and 1 days before (default)"],
    // Nothing usable in it, so the default applies.
    ["soon", "30, 14, 7 and 1 days before (default)"],
  ];
  await page.addInitScript((days) => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    days.forEach((reminder_days_before, i) =>
      rows.contracts.push({ id: `days-${i}`, title: `Days Plan ${i}`, category: "OTHER", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", end_date: "2099-12-01", reminder_days_before, updated_at: "2099-01-01T00:00:00.000Z" }),
    );
  }, cases.map(([days]) => days));
  await page.clock.setFixedTime(new Date("2099-06-01T09:00:00"));
  await reloadStandalone(page);
  const view = page.locator("#mobile-view");
  for (const [i, [, words]] of cases.entries()) {
    await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
    await view.getByRole("button", { name: new RegExp(`Days Plan ${i}`) }).click();
    await expect(view.getByText(words, { exact: true })).toBeVisible();
  }
});

// #536 — the household default Reminder thresholds are a device setting:
// records with none of their own follow it for Due soon and device reminders,
// and saving it reschedules them.
test("standalone default Reminder thresholds drive Due soon and reschedule reminders (#536)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const updated_at = "2099-01-01T00:00:00.000Z";
    const plan = { category: "OTHER", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", cost: 20, currency: "AUD", billing_frequency: "MONTHLY", reminder_days_before: null, updated_at };
    rows.contracts.push({ ...plan, id: "default-ten", title: "Ten Day Plan", end_date: "2099-06-11" });
    rows.contracts.push({ ...plan, id: "default-twenty", title: "Twenty Day Plan", end_date: "2099-06-21" });
    rows.contracts.push({ ...plan, id: "own-thirty", title: "Own Window Plan", end_date: "2099-06-11", reminder_days_before: "30" });
  });
  await page.clock.setFixedTime(new Date("2099-06-01T09:00:00"));
  await reloadStandalone(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();

  const card = (title: string) => page.locator(".record-card").filter({ hasText: title });
  const scheduled = () =>
    page.evaluate(() =>
      ((window as unknown as { __hearthStandaloneTest: { scheduledNotifications: { extra?: { recordId?: string; threshold?: number } }[] } }).__hearthStandaloneTest.scheduledNotifications)
        .filter((n) => ["default-ten", "default-twenty", "own-thirty"].includes(n.extra?.recordId ?? ""))
        .map((n) => `${n.extra?.recordId}:${n.extra?.threshold}`)
        .sort(),
    );

  // The built-in default, 30,14,7,1: 10 days out is Due soon.
  await expect(page.locator(".mini-card").filter({ hasText: "Default thresholds" }).locator("strong")).toHaveText("30, 14, 7 and 1 days before");
  await expect(card("Ten Day Plan")).toHaveClass(/warning-card/);
  await page.getByRole("button", { name: "Enable reminders" }).click();
  await expect.poll(scheduled).toEqual(["default-ten:1", "default-ten:7", "default-twenty:1", "default-twenty:14", "default-twenty:7"]);

  // Rejected with the web setting's message, and nothing changes.
  const input = page.locator('input[name="defaultReminderDays"]');
  await input.fill("soon");
  await page.getByRole("button", { name: "Save default" }).click();
  await expect(page.getByText("Default reminder thresholds must be whole numbers of days, comma-separated.")).toBeVisible();
  await expect(card("Ten Day Plan")).toHaveClass(/warning-card/);
  // Too long to be a safe whole number (it would become Infinity).
  await page.locator('input[name="defaultReminderDays"]').fill("7,".concat("9".repeat(400)));
  await page.getByRole("button", { name: "Save default" }).click();
  await expect(page.getByText("Default reminder thresholds must be whole numbers of days, comma-separated.")).toBeVisible();
  await expect(page.locator(".mini-card").filter({ hasText: "Default thresholds" }).locator("strong")).toHaveText("30, 14, 7 and 1 days before");

  // 7,1 (typed out of order, with a repeat): 10 days out is no longer Due
  // soon, and the device reminders are rescheduled to match.
  await page.locator('input[name="defaultReminderDays"]').fill("1, 7, 7");
  await page.getByRole("button", { name: "Save default" }).click();
  await expect(page.getByText("Default reminder thresholds saved.")).toBeVisible();
  await expect(page.locator(".mini-card").filter({ hasText: "Default thresholds" }).locator("strong")).toHaveText("7 and 1 days before");
  await expect(card("Ten Day Plan")).not.toHaveClass(/warning-card|danger-card/);
  await expect(card("Ten Day Plan")).toContainText("Planned");
  // A record with its own thresholds keeps them.
  await expect(card("Own Window Plan")).toHaveClass(/warning-card/);
  await expect.poll(scheduled).toEqual(["default-ten:1", "default-ten:7", "default-twenty:1", "default-twenty:7"]);

  // Upcoming follows the same window.
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="calendar"]').click();
  await expect(card("Ten Day Plan")).toContainText("In 10d");
  await expect(card("Ten Day Plan")).not.toHaveClass(/warning-card|danger-card/);
  await expect(card("Own Window Plan")).toHaveClass(/warning-card/);

  // A new Contract left blank stores no thresholds of its own, so it follows the default.
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.locator(".search-row").getByRole("button", { name: "Add" }).click();
  const thresholds = page.locator('input[name="reminderDaysBefore"]');
  await expect(thresholds).toHaveValue("");
  await expect(thresholds).toHaveAttribute("placeholder", "7,1 (default)");
  await page.locator('input[name="title"]').fill("Blank Threshold Plan");
  await page.locator('input[name="provider"]').fill("Provider");
  await page.locator('form[data-save-type="contracts"]').getByRole("button", { name: "Save" }).click();
  const runs = await page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest.sqliteRuns);
  const insert = runs.find((run) => run.statement.startsWith("INSERT INTO contracts") && run.values.includes("Blank Threshold Plan"));
  expect(insert).toBeDefined();
  const columns = insert!.statement.slice(insert!.statement.indexOf("(") + 1, insert!.statement.indexOf(")")).split(",").map((column) => column.trim());
  expect(insert!.values[columns.indexOf("reminder_days_before")]).toBeNull();
});

// #457 — a Tenancy whose linked Contract Covers it (same end date) has one
// Due row and one Reminder stream: the Contract's.
test("standalone a Contract that Covers a Tenancy replaces its lease-end row and Reminders (#457)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const updated_at = "2099-01-01T00:00:00.000Z";
    rows.contracts.push({
      id: "contract-lease",
      title: "Home lease",
      category: "OTHER",
      provider: "Agent",
      status: "ACTIVE",
      renewal_type: "MANUAL_RENEWAL",
      end_date: "2099-09-20",
      currency: "AUD",
      reminder_days_before: "30,14,7,1",
      created_at: updated_at,
      updated_at,
    });
    const lease = rows.rental_agreements[0] as Record<string, unknown>;
    lease.lease_end = "2099-09-20";
    lease.contract_id = "contract-lease";
  });
  await page.clock.setFixedTime(new Date("2099-09-06T12:00:00"));
  await reloadStandalone(page);

  const card = (text: string) => page.locator(".record-card").filter({ hasText: text });
  // Needs attention: the Contract is Due soon, and the lease has no row of its own.
  await expect(card("Home lease")).toHaveCount(1);
  await expect(card("Home lease")).toContainText("Expires 20 Sep");
  await expect(card("Alex Tenant")).toHaveCount(0);

  // Upcoming lists the date once, as the Contract's.
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="calendar"]').click();
  await expect(card("Home lease")).toHaveCount(1);
  await expect(card("Lease end")).toHaveCount(0);

  // Reminders: no lease-end stream next to the Contract's.
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await expect(card("Home lease")).toHaveCount(1);
  await expect(card("Lease").filter({ hasText: "Home" }).filter({ hasNotText: "Home lease" })).toHaveCount(0);
});

// #457 — when the Contract stops Covering (Cancelled, awaiting review,
// another end date, unlinked) the lease end is Due again through the row
// adapter; once a fixed-term Covering Contract has ended, the lease needs its
// new end date.
test("standalone a Tenancy's lease end comes back when its Contract stops Covering it (#457)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const updated_at = "2099-01-01T00:00:00.000Z";
    const lease = { category: "OTHER", provider: "Agent", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", end_date: "2099-09-20", currency: "AUD", created_at: updated_at, updated_at };
    rows.contracts.push(
      { ...lease, id: "lease-active", title: "Active lease" },
      { ...lease, id: "lease-cancelled", title: "Cancelled lease", status: "CANCELLED" },
      { ...lease, id: "lease-review", title: "Review lease", extraction_pending: 1 },
      { ...lease, id: "lease-other-day", title: "Other-day lease", end_date: "2099-09-25" },
      { ...lease, id: "lease-fixed", title: "Fixed lease", renewal_type: "FIXED_TERM", end_date: "2099-09-01" },
    );
  });
  await page.clock.setFixedTime(new Date("2099-09-06T12:00:00"));
  await reloadStandalone(page);
  const states = await page.evaluate(() => {
    const shell = window as unknown as { dueEntriesFor: (type: string, row: unknown) => { state: string; label: string }[] };
    const lease = (contractId: string | null, leaseEnd = "2099-09-20") => ({ id: "t", property_id: "property-1", contract_id: contractId, lease_end: leaseEnd });
    const read = (row: unknown) => shell.dueEntriesFor("rentalAgreements", row).map((e) => `${e.state}: ${e.label}`);
    return {
      covered: read(lease("lease-active")),
      cancelled: read(lease("lease-cancelled")),
      review: read(lease("lease-review")),
      otherDay: read(lease("lease-other-day")),
      unlinked: read(lease(null)),
      fixedEnded: read(lease("lease-fixed", "2099-09-01")),
    };
  });
  expect(states).toEqual({
    covered: [],
    cancelled: ["due-soon: Lease ends 20 Sep"],
    review: ["due-soon: Lease ends 20 Sep"],
    otherDay: ["due-soon: Lease ends 20 Sep"],
    unlinked: ["due-soon: Lease ends 20 Sep"],
    fixedEnded: ["needs-new-end-date: Lease ended: set the new lease end"],
  });
});

// #386 — a Contract's notice deadline, as on the web: Upcoming lists it while
// it's ahead, and an auto-renewing Contract gets local Reminders for it but
// never for its end date.
test("standalone notice deadlines feed Upcoming and Reminders; an auto-renew end date never reminds (#386)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const updated_at = "2099-01-01T00:00:00.000Z";
    const contract = { category: "UTILITIES", provider: "Power Co", status: "ACTIVE", currency: "AUD", reminder_days_before: "30,14,7,1", created_at: updated_at, updated_at };
    rows.contracts.push(
      { ...contract, id: "contract-notice", title: "Power plan", renewal_type: "AUTO_RENEW", notice_period_days: 30, end_date: "2099-10-16" },
      { ...contract, id: "contract-renews", title: "Streaming plan", renewal_type: "AUTO_RENEW", end_date: "2099-09-20" },
    );
  });
  await page.clock.setFixedTime(new Date("2099-09-06T12:00:00"));
  await reloadStandalone(page);
  const card = (text: string) => page.locator(".record-card").filter({ hasText: text });

  // Dashboard: the notice deadline is Due soon; an auto-renew end date is never Due.
  await expect(card("Power plan")).toContainText("Cancel by 16 Sep");
  await expect(card("Streaming plan")).toHaveCount(0);

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="calendar"]').click();
  await expect(card("Power plan")).toContainText("Notice deadline");
  await expect(card("Power plan")).toHaveClass(/warning-card/);
  await expect(card("Streaming plan")).toContainText("Contract ends");
  await expect(card("Streaming plan")).not.toHaveClass(/warning-card|danger-card/);

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await expect(card("Streaming plan")).toContainText("Renews");
  await page.getByRole("button", { name: "Enable reminders" }).click();
  const scheduled = await page.evaluate(() => {
    return (window as Window & {
      __hearthStandaloneTest?: { scheduledNotifications: { body?: string; extra?: { recordId?: string; threshold?: number } }[] };
    }).__hearthStandaloneTest?.scheduledNotifications ?? [];
  });
  const power = scheduled.filter((n) => n.extra?.recordId === "contract-notice");
  // 2099-09-16 is 10 days out: the 7- and 1-day Reminders are still ahead.
  expect(power.map((n) => n.extra?.threshold).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([1, 7]);
  expect(power.every((n) => n.body?.includes("Cancel by 16 Sep 2099"))).toBe(true);
  expect(scheduled.filter((n) => n.extra?.recordId === "contract-renews")).toEqual([]);
});

// #933 — nothing on the phone schedules more once the notice deadline has
// passed, so the end date's Reminders after it are scheduled with it.
test("standalone schedules a Contract's end date Reminders along with its notice deadline's (#933)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    const updated_at = "2099-01-01T00:00:00.000Z";
    const contract = { category: "OTHER", provider: "Gym", status: "ACTIVE", currency: "AUD", notice_period_days: 30, end_date: "2100-01-10", reminder_days_before: "30,14,7,1", created_at: updated_at, updated_at };
    const snoozed = { snoozed_for: "contract:2100-01-10:30" };
    rows.contracts.push(
      { ...contract, id: "manual", title: "Manual gym", renewal_type: "MANUAL_RENEWAL" },
      { ...contract, id: "auto", title: "Auto gym", renewal_type: "AUTO_RENEW" },
      { ...contract, ...snoozed, id: "snoozed", title: "Snoozed gym", renewal_type: "MANUAL_RENEWAL", snoozed_until: "2100-01-01" },
    );
  });
  await page.clock.setFixedTime(new Date("2099-11-20T12:00:00"));
  await reloadStandalone(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await page.getByRole("button", { name: "Enable reminders" }).click();
  await expect(page.locator("#standalone-status")).toContainText("scheduled");
  const bodies = (id: string) =>
    page.evaluate((recordId) => {
      const { scheduledNotifications } = (window as unknown as { __hearthStandaloneTest: { scheduledNotifications: { body: string; extra: { recordId: string } }[] } }).__hearthStandaloneTest;
      return scheduledNotifications.filter((n) => n.extra.recordId === recordId).map((n) => n.body);
    }, id);
  // As they are set: the soonest first.
  const cancelBy = [14, 7, 1].map((days) => `Cancel by 11 Dec 2099 or it renews (${days} days to go).`);
  const ends = [14, 7, 1].map((days) => `Contract is due 10 Jan 2100 (${days} days to go).`);
  expect(await bodies("manual")).toEqual([...cancelBy, ...ends]);
  expect(await bodies("auto")).toEqual(cancelBy);
  // Back on 1 January: only the end date's last two are still ahead.
  expect(await bodies("snoozed")).toEqual(ends.slice(1));
});

test("standalone schedules no Vehicle Reminders while the Vehicles module is hidden (#674)", async ({ page }) => {
  const vehicleReminders = () =>
    page.evaluate(() => {
      const scheduled = (window as Window & {
        __hearthStandaloneTest?: { scheduledNotifications: { extra?: { ownerType?: string } }[] };
      }).__hearthStandaloneTest?.scheduledNotifications ?? [];
      return scheduled.filter((n) => n.extra?.ownerType === "VEHICLE").length;
    });

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await page.getByRole("button", { name: "Enable reminders" }).click();
  await expect.poll(vehicleReminders).toBeGreaterThan(0);

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="settings"]').click();
  await page.locator(".module-setting-card").filter({ has: page.getByRole("heading", { name: "Vehicles" }) }).getByRole("button", { name: "Hide module" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Vehicles hidden");
  await expect.poll(vehicleReminders).toBe(0);
});

test("standalone property page names the current tenancy, not the lease that ended first (#880)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, unknown[]> } }).__hearthStandaloneTest.rowsByTable;
    rows.rental_agreements.unshift({
      ...(rows.rental_agreements[0] as Record<string, unknown>),
      id: "rental-agreement-past",
      tenant_name: "Past Tenant",
      weekly_rent: 400,
      lease_start: "2097-01-01",
      lease_end: "2098-12-31",
    });
    if (localStorage.getItem("hearth-test-not-rented")) (rows.properties[0] as Record<string, unknown>).is_rented = 0;
    if (localStorage.getItem("hearth-test-archived")) Object.assign(rows.properties[0] as Record<string, unknown>, { is_rented: 1, archived_at: "2100-01-01T00:00:00.000Z" });
  });
  const openHome = async (archived = false) => {
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await page.getByRole("button", { name: /Properties/ }).click();
    if (archived) await page.locator('[data-record-filter="archived"]').click();
    await page.getByRole("button", { name: /Home.*1 Hearth Street/ }).click();
  };
  const summary = page.locator("section.form-card").filter({ has: page.getByRole("heading", { name: "Tenancy", exact: true }) });
  // While Alex's lease runs and Past Tenant's has ended, then once both have:
  // the latest lease stays the current one until it's replaced, as on the web.
  for (const now of ["2099-06-01T12:00:00", "2100-03-01T12:00:00"]) {
    await page.clock.setFixedTime(new Date(now));
    await reloadStandalone(page);
    await openHome();
    await expect(summary).toContainText("Alex Tenant");
    await expect(summary).not.toContainText("Past Tenant");
  }

  await reloadStandalone(page, { "hearth-test-not-rented": "1" });
  await openHome();
  await expect(summary).toContainText("No current lease");

  await reloadStandalone(page, { "hearth-test-archived": "1" });
  await openHome(true);
  await expect(summary).toContainText("No current lease");
});

test("standalone schedules a local Reminder for a tenancy's lease end (#388)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  const card = page.locator(".record-card").filter({ hasText: "Lease" }).filter({ hasText: "Home" });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("31 Dec 2099");

  await page.getByRole("button", { name: "Enable reminders" }).click();
  const scheduled = await page.evaluate(() => {
    return (window as Window & {
      __hearthStandaloneTest?: {
        scheduledNotifications: { body?: string; extra?: { recordId?: string; ownerType?: string; field?: string; threshold?: number } }[];
      };
    }).__hearthStandaloneTest?.scheduledNotifications ?? [];
  });
  const lease = scheduled.filter((notification) => notification.extra?.recordId === "rental-agreement-1");
  expect(lease.map((notification) => notification.extra?.threshold).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([1, 7, 14, 30]);
  expect(lease.every((notification) => notification.extra?.ownerType === "TENANCY" && notification.extra?.field === "leaseEnd")).toBe(true);
  expect(lease[0].body).toContain("Lease for Home ends 31 Dec 2099");

  // A Tenancy has no page of its own: the card opens its Property.
  await card.click();
  await expect(page.getByRole("heading", { name: "Tenancies" })).toBeVisible();

  const leaseBodies = () =>
    page.evaluate(() => {
      const scheduled = (window as Window & {
        __hearthStandaloneTest?: { scheduledNotifications: { body?: string; extra?: { recordId?: string } }[] };
      }).__hearthStandaloneTest?.scheduledNotifications ?? [];
      return scheduled.filter((n) => n.extra?.recordId === "rental-agreement-1").map((n) => n.body ?? "");
    });

  // Moving the lease end reschedules its Reminders.
  await page.getByRole("button", { name: /Tenancy · Alex Tenant/ }).click();
  await page.locator('button[data-form-type="rentalAgreements"][data-id="rental-agreement-1"]').click();
  await page.locator('input[name="reminderDaysBefore"]').fill("soon");
  await page.locator('form[data-save-type="rentalAgreements"]').getByRole("button", { name: "Save" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Reminder thresholds must be whole days");
  await page.locator('input[name="reminderDaysBefore"]').fill("");
  await page.locator('input[name="leaseEnd"]').fill("2099-11-30");
  await page.locator('form[data-save-type="rentalAgreements"]').getByRole("button", { name: "Save" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Saved");
  await expect.poll(leaseBodies).toHaveLength(4);
  expect((await leaseBodies()).every((body) => body.includes("ends 30 Nov 2099"))).toBe(true);

  // Deleting the Tenancy cancels them.
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: /Tenancy · Alex Tenant/ }).click();
  await page.locator('button[data-delete-record="rentalAgreements"][data-id="rental-agreement-1"]').click();
  await expect.poll(leaseBodies).toEqual([]);
});

test("standalone Archive takes a Vehicle out of Upcoming and Reminders, and Restore brings it back (#355)", async ({ page }) => {
  const reminderCards = () =>
    page.locator(".record-card").filter({ hasText: "Family Car" }).filter({ hasText: /Registration|Insurance|Service/ });
  const open = async (nav: string) => {
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await page.locator(`#mobile-view button[data-nav="${nav}"]`).click();
  };

  await open("reminders");
  await expect(reminderCards()).toHaveCount(3);
  // #796 — the glossary's words, as on the web.
  await expect(page.getByRole("heading", { name: "Phone reminders", exact: true })).toBeVisible();
  await expect(page.locator("#mobile-view")).not.toContainText(/device reminder|reminder health/i);

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="vehicles"]').click();
  await page.getByRole("button", { name: /Family Car/ }).click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.locator("#standalone-status")).toContainText("Archived");
  await expect(page.getByText(/Archived on/)).toBeVisible();
  await expect(page.locator("#mobile-view").getByRole("heading", { name: "Reminders", exact: true })).toHaveCount(0);

  await open("reminders");
  await expect(reminderCards()).toHaveCount(0);
  await open("calendar");
  await expect(page.locator(".record-card").filter({ hasText: "Family Car" })).toHaveCount(0);

  // Still listed, with its history, under the Archived filter only.
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="vehicles"]').click();
  await expect(page.getByRole("button", { name: /Family Car/ })).toHaveCount(0);
  await page.locator('.chip[data-record-filter="archived"]').click();
  await expect(page.getByRole("button", { name: /Family Car/ })).toContainText("Archived");
  await page.getByRole("button", { name: /Family Car/ }).click();
  await expect(page.getByRole("button", { name: /Annual service/ })).toBeVisible();

  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  await open("reminders");
  await expect(reminderCards()).toHaveCount(3);
});

test("standalone Archiving a Property stops its lease-end Reminder (#355)", async ({ page }) => {
  const leaseCard = () => page.locator(".record-card").filter({ hasText: "Lease" }).filter({ hasText: "Home" });
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await expect(leaseCard()).toHaveCount(1);

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-record-type="properties"]').click();
  await page.getByRole("button", { name: /Home/ }).first().click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.locator("#standalone-status")).toContainText("Archived");

  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="reminders"]').click();
  await expect(leaseCard()).toHaveCount(0);
});

test("standalone Archive takes an Item out of the counts and Upcoming, and Restore brings it back (#355)", async ({ page }) => {
  const nav = page.locator(".bottom-nav");
  const view = page.locator("#mobile-view");
  const open = async (target: string) => {
    await nav.getByRole("button", { name: "More" }).click();
    await view.locator(`button[data-nav="${target}"]`).click();
  };
  // Once Items are on, the Laptop's Warranty and its linked Camera entry are one Item.
  const camera = () => page.locator(".record-card").filter({ hasText: "Camera" });

  // Before Items are on, a Warranty has no Archive.
  await nav.getByRole("button", { name: "Warranties", exact: true }).click();
  await page.getByRole("button", { name: /Laptop/ }).click();
  await expect(page.getByRole("button", { name: "Archive", exact: true })).toHaveCount(0);

  // Scanned details still waiting for a check, to show an Archived Item stops asking for it.
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest.rowsByTable;
    Object.assign(rows.products.find((row) => row.id === "product-1") ?? {}, { extraction_pending: 1 });
  });
  await reloadStandalone(page, { "hearth-test-items-canonical": "1" });
  await expect(view).toContainText("1 item");
  const figures = view.locator("[data-dashboard-figures]");
  const worthBefore = await figures.innerText();
  await open("calendar");
  await expect(camera()).toHaveCount(1);

  await nav.getByRole("button", { name: "Items", exact: true }).click();
  await page.getByRole("button", { name: /Camera/ }).click();
  await expect(view).toContainText("Reminders held");
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  await expect(page.locator("#standalone-status")).toContainText("Archived");
  await expect(page.getByText(/Archived on/)).toBeVisible();
  const stored = () => page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest.rowsByTable.items.find((row) => row.id === "product-1")?.archived_at ?? null);
  expect(await stored()).not.toBeNull();

  // Gone from the dashboard's count and its net worth, and from Upcoming.
  await nav.getByRole("button", { name: "Dashboard", exact: true }).click();
  await expect(view).toContainText("0 items");
  expect(await figures.innerText()).not.toBe(worthBefore);
  await open("calendar");
  await expect(camera()).toHaveCount(0);

  // Still listed, under the Archived filter only.
  await nav.getByRole("button", { name: "Items", exact: true }).click();
  await expect(page.getByRole("button", { name: /Camera/ })).toHaveCount(0);
  await page.locator('.chip[data-record-filter="archived"]').click();
  await expect(page.getByRole("button", { name: /Camera/ })).toContainText("Archived");
  await expect(page.getByRole("button", { name: /Camera/ })).not.toContainText("Needs review");
  // Search still finds it.
  await open("search");
  await page.locator("#global-search").fill("camera");
  await expect(view.locator("#search-results")).toContainText("Camera");
  await nav.getByRole("button", { name: "Items", exact: true }).click();
  await page.locator('.chip[data-record-filter="archived"]').click();
  await page.getByRole("button", { name: /Camera/ }).click();
  await expect(view).not.toContainText("Reminders held");
  await expect(view).not.toContainText("Reminds you");

  await page.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  expect(await stored()).toBeNull();
  await open("calendar");
  await expect(camera()).toHaveCount(1);
});

test("standalone moves a Warranty-category contract to an Item with its documents, or keeps it (#458)", async ({ page }) => {
  type Rows = { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } };
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest.rowsByTable;
    if (rows.contracts.some((row) => row.id === "fridge-cover")) return;
    const base = { category: "WARRANTY", status: "ACTIVE", currency: "AUD", renewal_type: "MANUAL_RENEWAL", reminder_days_before: "30,7", extraction_pending: 0, is_tax_deductible: 0, created_at: "2098-01-01T00:00:00.000Z", updated_at: "2099-01-01T00:00:00.000Z", deleted_at: null, version: 1 };
    rows.contracts.push(
      { ...base, id: "fridge-cover", title: "Fridge warranty", provider: "Cool Co", contract_number: "FW-9", start_date: "2098-01-01", end_date: "2099-08-01", cost: 120, billing_frequency: "ONE_OFF", notes: "Covers the compressor", contact_phone: "0400 000 000", is_tax_deductible: 1, snoozed_until: "2099-07-01", snoozed_for: "contract:2099-08-01:" },
      { ...base, id: "care-plan", title: "Care plan", provider: "Plan Co", end_date: "2099-09-01", cost: 15, billing_frequency: "MONTHLY" },
      { ...base, id: "old-cover", title: "Old cover", provider: "Gone Co", end_date: "2099-09-01", status: "CANCELLED" },
      { ...base, id: "scanned-cover", title: "Scanned cover", provider: "Scan Co", end_date: "2099-09-01", extraction_pending: 1 },
    );
    const doc = (id: string, deletedAt: string | null) => ({ id, owner_type: "contract", owner_id: "fridge-cover", filename: `${id}.pdf`, storage_key: `${id}.pdf`, mime_type: "application/pdf", size: 10, kind: "POLICY", important: 0, is_head: 1, uploaded_at: "2098-06-01T00:00:00.000Z", deleted_at: deletedAt });
    rows.documents.push(doc("fridge-policy", null), doc("fridge-old", "2099-01-05T00:00:00.000Z"));
    const log = (id: string, field: string) => ({ id, owner_type: "CONTRACT", owner_id: "fridge-cover", field, channel: "local", threshold_days: 30, status: "SCHEDULED", sent_at: "2099-07-02T00:00:00.000Z" });
    rows.reminder_delivery_logs.push(log("fridge-log-end", ""), log("fridge-log-review", "costReview"));
    rows.contract_terms.push({ id: "fridge-term", contract_id: "fridge-cover", start_date: "2097-01-01", end_date: "2097-12-31", cost: 100, currency: "AUD", billing_frequency: "MONTHLY", created_at: "2097-12-31T00:00:00.000Z" });
  });
  const nav = page.locator(".bottom-nav");
  const view = page.locator("#mobile-view");
  const notice = view.locator("[data-warranty-contract-notice]");
  const stored = (table: string, id: string) => page.evaluate(([table, id]) => (window as unknown as Rows).__hearthStandaloneTest.rowsByTable[table].find((row) => row.id === id) ?? null, [table, id]);

  // Before Items are on there is nowhere to move it to: no row, no notice.
  await reloadStandalone(page);
  await expect(view).not.toContainText("in the old warranty category");
  await nav.getByRole("button", { name: "Contracts", exact: true }).click();
  await page.getByRole("button", { name: /Fridge warranty/ }).click();
  await expect(notice).toHaveCount(0);

  await reloadStandalone(page, { "hearth-test-items-canonical": "1" });
  await view.getByRole("button", { name: /4 contracts in the old warranty category/ }).click();
  await expect(page.getByRole("button", { name: /Broadband Plan/ })).toHaveCount(0);

  // Cover that is billed regularly can only be kept.
  await page.getByRole("button", { name: /Care plan/ }).click();
  await expect(notice).toContainText("billed regularly stays a contract");
  await expect(notice.getByRole("button", { name: "Move to items" })).toHaveCount(0);
  await notice.getByRole("button", { name: "Keep as a contract" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Kept as a contract");
  await expect(notice).toHaveCount(0);
  expect((await stored("contracts", "care-plan"))?.category).toBe("OTHER");

  // A cancelled one can only be kept too, and scanned details are checked before a move.
  await nav.getByRole("button", { name: "Contracts", exact: true }).click();
  await page.getByRole("button", { name: /Old cover/ }).click();
  await expect(notice).toContainText("A cancelled contract stays a contract");
  await expect(notice.getByRole("button", { name: "Move to items" })).toHaveCount(0);
  await nav.getByRole("button", { name: "Contracts", exact: true }).click();
  await page.getByRole("button", { name: /Scanned cover/ }).click();
  await notice.getByRole("button", { name: "Move to items" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Check this contract's scanned details first");
  expect((await stored("contracts", "scanned-cover"))?.category).toBe("WARRANTY");

  // Saying no to the question leaves everything as it was.
  await nav.getByRole("button", { name: "Contracts", exact: true }).click();
  await page.getByRole("button", { name: /Fridge warranty/ }).click();
  page.once("dialog", (dialog) => dialog.dismiss());
  await notice.getByRole("button", { name: "Move to items" }).click();
  await expect(notice).toBeVisible();
  expect((await stored("contracts", "fridge-cover"))?.deleted_at ?? null).toBeNull();

  let question = "";
  page.once("dialog", (dialog) => {
    question = dialog.message();
    return dialog.accept();
  });
  // A second tap before the first has finished does nothing: one Item, not two.
  await notice.getByRole("button", { name: "Move to items" }).evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(page.locator("#standalone-status")).toContainText("Moved to items");
  expect(question).toContain("can't bring it back");
  expect(await page.evaluate(() => (window as unknown as Rows).__hearthStandaloneTest.rowsByTable.items.filter((row) => row.description === "Fridge warranty").length)).toBe(1);
  // It lands on the new Item, which has the Warranty, the notes and the Document.
  await expect(view.locator(".hero-card")).toContainText("Fridge warranty");
  await expect(view).toContainText("fridge-policy.pdf");
  const item = await page.evaluate(() => (window as unknown as Rows).__hearthStandaloneTest.rowsByTable.items.find((row) => row.description === "Fridge warranty") ?? null);
  expect(item).toMatchObject({ vendor: "Cool Co", has_warranty: 1, warranty_end_date: "2099-08-01", price: 120, purchase_date: "2098-01-01", reminder_days_before: "30,7" });
  // Its running Snooze carries on, against the Warranty's end date.
  expect(item).toMatchObject({ snoozed_until: "2099-07-01", snoozed_for: "warranty:2099-08-01" });
  expect(item?.notes).toBe("Covers the compressor\nContract number: FW-9\nContact: 0400 000 000\nTax deductible\nPrevious term: 2097-01-01 to 2097-12-31, $100.00 a month");
  // Both Documents, the one in Trash included, now belong to the Item.
  for (const id of ["fridge-policy", "fridge-old"]) expect(await stored("documents", id)).toMatchObject({ owner_type: "product", owner_id: item?.id });
  // The Contract is deleted, and out of the retired Category.
  const deleted = await page.evaluate(() =>
    (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string; values: unknown[]; transaction?: boolean }[] } }).__hearthStandaloneTest.sqliteRuns.find(
      (run) => run.statement.startsWith("UPDATE contracts SET deleted_at = ?, category = ?") && run.values.at(-1) === "fridge-cover",
    ),
  );
  expect(deleted?.values[1]).toBe("OTHER");
  // The Item, its Documents and the Contract's delete went in as one transaction.
  expect(deleted?.transaction).toBe(true);
  expect(await stored("contracts", "fridge-cover")).toBeNull();
  // Reminder attempts logged for its end date (no field, as a Warranty's) follow it to the Item.
  const relogged = await page.evaluate(() =>
    (window as unknown as { __hearthStandaloneTest: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest.sqliteRuns.find((run) => run.statement.startsWith("UPDATE reminder_delivery_logs SET owner_type = ?, owner_id = ? WHERE")),
  );
  expect(relogged?.values).toEqual(["PRODUCT", item?.id, "CONTRACT", "fridge-cover", ""]);
  expect(await stored("reminder_delivery_logs", "fridge-log-end")).toMatchObject({ owner_type: "PRODUCT", owner_id: item?.id });
  expect(await stored("reminder_delivery_logs", "fridge-log-review")).toMatchObject({ owner_type: "CONTRACT", owner_id: "fridge-cover" });
  // Back from the new Item lists the Items, not an empty filtered list.
  await page.locator("#back-button").click();
  await expect(page.getByRole("button", { name: /Fridge warranty/ })).toBeVisible();
  await nav.getByRole("button", { name: "Contracts", exact: true }).click();
  await expect(page.getByRole("button", { name: /Fridge warranty/ })).toHaveCount(0);
  // Search still finds it, by what only the Contract had a field for.
  await nav.getByRole("button", { name: "More" }).click();
  await view.locator('button[data-nav="search"]').click();
  await page.locator("#global-search").fill("FW-9");
  await expect(view.locator("#search-results")).toContainText("Fridge warranty");
  // The two that were neither moved nor kept are still flagged.
  await nav.getByRole("button", { name: "Dashboard", exact: true }).click();
  await expect(view).toContainText("2 contracts in the old warranty category");
});

test("standalone says so when a moved contract's reminders can't be rescheduled, and still moves it (#458)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest.rowsByTable;
    if (rows.contracts.some((row) => row.id === "kettle-cover")) return;
    rows.contracts.push({ id: "kettle-cover", title: "Kettle warranty", provider: "Boil Co", category: "WARRANTY", status: "ACTIVE", currency: "AUD", renewal_type: "MANUAL_RENEWAL", end_date: "2099-08-01", extraction_pending: 0, is_tax_deductible: 0, created_at: "2098-01-01T00:00:00.000Z", updated_at: "2099-01-01T00:00:00.000Z", deleted_at: null, version: 1 });
  });
  await reloadStandalone(page, { "hearth-test-items-canonical": "1" });
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts", exact: true }).click();
  await page.getByRole("button", { name: /Kettle warranty/ }).click();
  await page.evaluate(`state.localRemindersEnabled = true; window.syncLocalReminders = async () => { throw new Error("no permission"); };`);
  page.once("dialog", (dialog) => dialog.accept());
  await page.locator("[data-warranty-contract-notice]").getByRole("button", { name: "Move to items" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Moved to items, but reminders could not be rescheduled.");
  await expect(page.locator("#mobile-view").getByRole("heading", { name: "Kettle warranty" })).toBeVisible();
  const items = await page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest.rowsByTable.items.filter((row) => row.description === "Kettle warranty").length);
  expect(items).toBe(1);
});

test("standalone dashboard's missing-details row deep-links into a pre-filtered warranty list", async ({ page }) => {
  await expect(page.getByRole("button", { name: /warrant(y|ies) missing key details/ })).toContainText("No end date, or no serial number or barcode");
  await page.getByRole("button", { name: /warrant(y|ies) missing key details/ }).click();
  await expect(page.locator("#view-title")).toHaveText("Warranties");
  await expect(page.locator(".bottom-nav").getByRole("button", { name: "Warranties" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator('.chip[aria-pressed="true"]')).toHaveAccessibleName("Missing key details");
  await expect(page.locator(".list").getByRole("button", { name: /Laptop/ })).toBeVisible();
});

// #949
test("standalone dashboard leads with what is due, with the counts on one line", { tag: "@android" }, async ({ page }) => {
  const view = page.locator("#mobile-view");
  // The Due list is the first thing on the screen, inside the first screenful.
  const first = view.locator(":scope > *").first();
  await expect(first.getByRole("heading", { name: "What needs attention" })).toBeVisible();
  const firstDue = first.locator(".list [data-open-record]").first();
  await expect(firstDue).toBeVisible();
  const box = (await firstDue.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
  // No grid of count tiles: one line of counts, below the Due list.
  await expect(view.locator(".stat-card, .mini-card")).toHaveCount(0);
  const counts = view.locator("[data-dashboard-counts]");
  await expect(counts).toHaveCount(1);
  await expect(counts).toContainText(/\d+ active contracts? · \d+ warrant(y|ies)/);
  await expect(counts).toContainText(/\d+ documents?$/);
  expect((await counts.boundingBox())!.y).toBeGreaterThan(box.y);
  expect(await tooSmallHitAreas(page)).toEqual([]);
});

test("standalone lists are rows with dividers, with one row of filter chips (#949)", { tag: "@android" }, async ({ page }) => {
  const nav = page.locator(".bottom-nav");
  await nav.getByRole("button", { name: "Contracts" }).click();
  const view = page.locator("#mobile-view");
  // One row of chips, the filters: no record-type tabs repeating the tab bar.
  await expect(view.locator(".tabs, .tab")).toHaveCount(0);
  await expect(view.locator(".chips")).toHaveCount(1);
  // A filter chip is a pill with no fill, unlike the bottom bar's entries.
  const chipLook = await view.locator('.chip[aria-pressed="false"]').first().evaluate((el) => {
    const style = getComputedStyle(el);
    return { radius: style.borderTopLeftRadius, background: style.backgroundColor };
  });
  expect(chipLook).toEqual({ radius: "999px", background: "rgba(0, 0, 0, 0)" });
  // A row that isn't Due has a divider under it and no card around it.
  const row = view.locator("#record-results .record-card:not(.warning-card):not(.danger-card)").first();
  const rowLook = await row.evaluate((el) => {
    const style = getComputedStyle(el);
    return { top: style.borderTopWidth, bottom: style.borderBottomWidth, left: style.borderLeftWidth, radius: style.borderTopLeftRadius, background: style.backgroundColor };
  });
  expect(rowLook).toEqual({ top: "0px", bottom: "1px", left: "0px", radius: "0px", background: "rgba(0, 0, 0, 0)" });
  expect(await tooSmallHitAreas(page)).toEqual([]);

  // A module's list is reached from More, which stays marked as where you are.
  await nav.getByRole("button", { name: "More" }).click();
  await view.locator('button[data-record-type="vehicles"]').click();
  await expect(page.locator("#view-title")).toHaveText("Vehicles");
  await expect(nav.getByRole("button", { name: "More" })).toHaveAttribute("aria-current", "true");
  await expect(nav.locator("[aria-current]")).toHaveCount(1);
  await expect(view.locator(".chips")).toHaveCount(1);
  // A record sits under its own type's entry, not the list last visited: a
  // vehicle under More, then a contract opened from the dashboard under Contracts.
  await view.locator("#record-results [data-open-record]").first().click();
  await expect(page.locator("#view-title")).toHaveText("Details");
  await expect(nav.getByRole("button", { name: "More" })).toHaveAttribute("aria-current", "true");
  await nav.getByRole("button", { name: "Dashboard" }).click();
  await view.locator('[data-open-record="contracts"]').first().click();
  await expect(nav.getByRole("button", { name: "Contracts" })).toHaveAttribute("aria-current", "true");
  await expect(nav.locator("[aria-current]")).toHaveCount(1);
});

test("standalone list keeps the card for a row that is due (#949)", async ({ page }) => {
  await page.addInitScript(() => {
    const rows = (window as unknown as { __hearthStandaloneTest: { rowsByTable: Record<string, Record<string, unknown>[]> } }).__hearthStandaloneTest.rowsByTable;
    rows.contracts = [
      { id: "late", title: "Late Plan", category: "TELECOM", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", notice_period_days: null, end_date: "2099-01-01", reminder_days_before: "7,1", extraction_pending: 0, updated_at: "2099-01-01T00:00:00.000Z", version: 1 },
      { id: "far", title: "Far Plan", category: "TELECOM", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", notice_period_days: null, end_date: "2100-06-01", reminder_days_before: "7,1", extraction_pending: 0, updated_at: "2099-01-01T00:00:00.000Z", version: 1 },
    ];
  });
  await page.clock.setFixedTime(new Date("2099-02-01T12:00:00"));
  await reloadStandalone(page);
  // Every contract has its key details, so the dashboard has no row for them.
  await expect(page.locator('#mobile-view [data-record-filter="missing-info"][data-record-type="contracts"]')).toHaveCount(0);
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  const look = (title: string) =>
    page.locator("#record-results .record-card").filter({ hasText: title }).evaluate((el) => {
      const style = getComputedStyle(el);
      return { danger: el.classList.contains("danger-card"), top: style.borderTopWidth, left: style.borderLeftWidth, filled: style.backgroundColor !== "rgba(0, 0, 0, 0)" };
    });
  expect(await look("Late Plan")).toEqual({ danger: true, top: "1px", left: "1px", filled: true });
  expect(await look("Far Plan")).toEqual({ danger: false, top: "0px", left: "0px", filled: false });
});

type SqliteRun = { statement: string; values: unknown[]; transaction?: boolean };

async function sqliteRuns(page: import("@playwright/test").Page): Promise<SqliteRun[]> {
  return page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: SqliteRun[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
}

// Reloads the shell with Broadband Plan's documents seeded (see the mock).
async function withContractDocuments(page: import("@playwright/test").Page) {
  await reloadWithTestFlags(page, { "hearth-test-contract-documents": "1" });
}

async function reloadWithTestFlags(page: import("@playwright/test").Page, flags: Record<string, string>) {
  const url = new URL(page.url());
  for (const [key, value] of Object.entries(flags)) url.searchParams.set(key, value);
  await page.goto(url.toString());
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#standalone-screen")).toBeVisible();
}

async function openBroadbandRenewal(page: import("@playwright/test").Page) {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  await page.getByRole("button", { name: "Renew" }).click();
  await expect(page.locator("#view-title")).toHaveText("Renew contract");
}

// #948 — cards and record screens write dates, money and status as the web does, not as stored.
test("standalone cards and records show readable dates, money and status (#948)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  const card = page.getByRole("button", { name: /Broadband Plan/ });
  await expect(card.locator(".card-meta")).toHaveText("Fibre Co · Ends 30 Jun 2099 · $89.00 a month · Active");
  await card.click();
  const detail = (label: string) =>
    page.locator(".detail-row").filter({ has: page.locator(".detail-label", { hasText: new RegExp(`^${label}$`) }) }).locator(".detail-value");
  await expect(detail("Status")).toHaveText("Active");
  await expect(detail("Billing")).toHaveText("Monthly");
  await expect(detail("End")).toHaveText("30 Jun 2099");
  await expect(detail("Cost")).toContainText("$89.00 a month · +11% vs prior term");
  await expect(page.getByText("$80.00 a month", { exact: true })).toBeVisible();
  await expect(page.locator("#mobile-view")).not.toContainText(/\b(ACTIVE|MONTHLY|AUD \d|\d{4}-\d{2}-\d{2})\b/);
});

test("standalone Renew keeps the current Term as history and pre-fills the next one (#353)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  await expect(page.getByRole("heading", { name: "Previous terms" })).toBeVisible();
  await expect(page.getByText("1 Jul 2097 – 30 Jun 2098")).toBeVisible();
  // $89 a month now against $80 the Term before.
  await expect(page.getByText(/\$89\.00 a month · \+11% vs prior term/)).toBeVisible();

  await page.getByRole("button", { name: "Renew" }).click();
  await expect(page.locator("#view-title")).toHaveText("Renew contract");
  // No start date to measure from, so a year from the day after the end date.
  await expect(page.locator('input[name="startDate"]')).toHaveValue("2099-07-01");
  await expect(page.locator('input[name="endDate"]')).toHaveValue("2100-06-30");
  await expect(page.locator('input[name="cost"]')).toHaveValue("89.00");
  await page.locator('input[name="cost"]').fill("95");
  await page.locator('form[data-save-type="contractRenewal"]').getByRole("button", { name: "Renew" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Saved");

  const runs = await sqliteRuns(page);
  const term = runs.find((run) => run.statement.includes("INSERT INTO contract_terms"));
  expect(term?.values.slice(1, 7)).toEqual(["contract-1", null, "2099-06-30", 89, "AUD", "MONTHLY"]);
  const update = runs.find((run) => run.statement.startsWith("UPDATE contracts SET start_date = ?, end_date = ?, cost = ?"));
  expect(update?.values.slice(0, 3)).toEqual(["2099-07-01", "2100-06-30", 95]);
  expect(update?.values.at(-1)).toBe("contract-1");
  // Both statements went in as one transaction.
  expect(term?.transaction).toBe(true);
  expect(update?.transaction).toBe(true);
});

test("standalone Renew refuses a new end date that isn't after the current one (#353)", async ({ page }) => {
  await openBroadbandRenewal(page);
  await page.locator('input[name="startDate"]').fill("");
  await page.locator('input[name="endDate"]').fill("2099-06-30");
  await page.locator('form[data-save-type="contractRenewal"]').getByRole("button", { name: "Renew" }).click();
  await expect(page.locator("#standalone-status")).toContainText("The new end date must be after the current one.");
  const runs = await sqliteRuns(page);
  expect(runs.some((run) => run.statement.includes("INSERT INTO contract_terms"))).toBe(false);
});

test("standalone Renew asks which paperwork goes with the Term being kept, preferring the policy (#353)", async ({ page }) => {
  await withContractDocuments(page);
  await openBroadbandRenewal(page);
  // The 2097 policy is already the prior Term's, so the choice is between
  // the current policy and a newer receipt; the policy is picked.
  const paperwork = page.locator('select[name="termDocumentId"]');
  await expect(paperwork.locator("option")).toHaveText(["broadband-receipt.pdf", "broadband-2098.pdf", "None"]);
  await expect(paperwork).toHaveValue("document-contract-2098");
  await page.locator('form[data-save-type="contractRenewal"]').getByRole("button", { name: "Renew" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Saved");
  const term = (await sqliteRuns(page)).find((run) => run.statement.includes("INSERT INTO contract_terms"));
  expect(term?.values[7]).toBe("document-contract-2098");
});

test("standalone Renew warns about an end date that has already passed (#353)", async ({ page }) => {
  await openBroadbandRenewal(page);
  const warning = page.getByText("This date has already passed");
  await expect(warning).toBeHidden();
  await page.locator('input[name="endDate"]').fill("2001-01-01");
  await expect(warning).toBeVisible();
  await page.locator('input[name="endDate"]').fill("2100-06-30");
  await expect(warning).toBeHidden();
});

test("standalone Renew adds one Term however many times it's tapped (#353)", async ({ page }) => {
  await openBroadbandRenewal(page);
  const submit = page.locator('form[data-save-type="contractRenewal"]').getByRole("button", { name: "Renew" });
  await page.evaluate(() => {
    const button = document.querySelector<HTMLButtonElement>('form[data-save-type="contractRenewal"] button[type="submit"]');
    button?.click();
    button?.click();
  });
  await expect(page.locator("#standalone-status")).toContainText("Saved");
  await expect(submit).toHaveCount(0);
  const inserts = (await sqliteRuns(page)).filter((run) => run.statement.includes("INSERT INTO contract_terms"));
  expect(inserts).toHaveLength(1);
});

test("standalone Previous terms opens the prior Term's document (#353)", async ({ page }) => {
  await withContractDocuments(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open broadband-2097.pdf" }).click();
  await popup;
});

// #455 — Document delete moves to Trash with an Undo, the file goes only when
// the Trash entry is purged, and the chain survives a trashed version.
type ShellPage = import("@playwright/test").Page;

// A reload for tests that change seeded rows or the clock, or that start the
// app on an interrupted restore. `local` is test localStorage (hearth-test-* flags) to have in place when
// the reloaded page starts. It travels in the seed (window.name): file:// localStorage set just
// before a reload is not always there after it, which made the tests that
// set a flag and reloaded fail now and then.
async function reloadStandalone(page: ShellPage, local: Record<string, string> = {}) {
  await page.evaluate((local) => {
    // Flags set earlier in the test are carried forward too.
    const current = Object.fromEntries(Object.keys(localStorage).filter((key) => key.startsWith("hearth-test-")).map((key) => [key, localStorage.getItem(key) ?? ""]));
    window.name = `hearth-test-seed:${JSON.stringify({ local: { ...current, ...local } })}`;
  }, local);
  await page.reload();
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#standalone-screen")).toBeVisible();
}

// `now` fixes the device clock before the reload, for the purge tests (the
// fixtures are dated 2099, so with the real clock nothing is ever purged).
async function withDocumentVersions(page: ShellPage, mode: string, options: { now?: string; deleteFileError?: string; deleteFileDelay?: string } = {}) {
  if (options.now) await page.clock.setFixedTime(new Date(options.now));
  await reloadWithTestFlags(page, {
    "hearth-test-doc-versions": mode,
    ...(options.deleteFileError ? { "hearth-test-delete-file-error": options.deleteFileError } : {}),
    ...(options.deleteFileDelay ? { "hearth-test-delete-file-delay": options.deleteFileDelay } : {}),
  });
}

async function openBroadbandPlan(page: ShellPage) {
  await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
  await page.getByRole("button", { name: /Broadband Plan/ }).click();
}

function documentCard(page: ShellPage, filename: string) {
  return page.locator(".record-card").filter({ has: page.getByRole("heading", { name: filename }) });
}

async function shellTestState(page: ShellPage) {
  return page.evaluate(() => {
    const hook = (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[]; fileDeletes: { path?: string }[] } }).__hearthStandaloneTest;
    return { runs: hook?.sqliteRuns ?? [], fileDeletes: hook?.fileDeletes ?? [] };
  });
}

type Run = { statement: string; values: unknown[] };
const deletedDocuments = (runs: Run[]) => runs.filter((run) => run.statement === "DELETE FROM documents WHERE id = ? AND deleted_at IS NOT NULL").map((run) => String(run.values[0]));

// The saved Document rows, as the mock holds them after the statements.
async function savedDocuments(page: ShellPage) {
  return page.evaluate(async () => {
    const sqlite = (window as unknown as { Capacitor: { Plugins: { CapacitorSQLite: { query: (args: { statement: string }) => Promise<{ values: Record<string, unknown>[] }> } } } }).Capacitor.Plugins.CapacitorSQLite;
    return (await sqlite.query({ statement: "SELECT * FROM documents" })).values.filter((row) => !("ios_columns" in row));
  });
}

test("standalone Delete moves a Document to Trash with an Undo and keeps its file (#455)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  const card = page.locator(".record-card").filter({ hasText: "insurance.pdf" });
  await expect(card).toBeVisible();
  await card.getByRole("button", { name: "Delete" }).click();

  const status = page.locator("#standalone-status");
  await expect(status).toHaveAttribute("role", "status");
  await expect(status).toHaveAttribute("aria-live", "polite");
  await expect(status).toContainText('"insurance.pdf" deleted.');
  await expect(card).toHaveCount(0);
  let state = await shellTestState(page);
  expect(state.runs.some((run) => run.statement.startsWith("UPDATE documents SET deleted_at = ?") && run.values.includes("document-1"))).toBe(true);
  expect(state.fileDeletes).toEqual([]);

  await status.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".record-card").filter({ hasText: "insurance.pdf" })).toBeVisible();
  state = await shellTestState(page);
  expect(state.runs.some((run) => run.statement.includes("deleted_at = NULL") && run.values.includes("document-1"))).toBe(true);
  expect(state.fileDeletes).toEqual([]);
});

test("standalone deleting the latest version makes the previous one the latest again (#455)", async ({ page }) => {
  await withDocumentVersions(page, "1");
  await openBroadbandPlan(page);
  await expect(documentCard(page, "lease-v3.pdf").getByText("3 versions")).toBeVisible();
  await documentCard(page, "lease-v3.pdf").getByRole("button", { name: "Delete" }).click();

  // v2 is the latest now, with v1 under it; the Document isn't hidden.
  await expect(documentCard(page, "lease-v2.pdf").getByText("2 versions")).toBeVisible();
  await expect(page.getByRole("heading", { name: "lease-v3.pdf" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "lease-v1.pdf" })).toHaveCount(0);
  let state = await shellTestState(page);
  expect(state.fileDeletes).toEqual([]);
  // is_head follows for older builds: v2 is the head now.
  expect(state.runs.some((run) => run.statement === "UPDATE documents SET is_head = ? WHERE id = ?" && run.values[0] === 1 && run.values[1] === "version-2")).toBe(true);

  await page.locator("#standalone-status").getByRole("button", { name: "Undo" }).click();
  await expect(documentCard(page, "lease-v3.pdf").getByText("3 versions")).toBeVisible();
  await expect(page.getByRole("heading", { name: "lease-v2.pdf" })).toHaveCount(0);
  state = await shellTestState(page);
  expect(state.runs.some((run) => run.statement === "UPDATE documents SET is_head = ? WHERE id = ?" && run.values[0] === 0 && run.values[1] === "version-2")).toBe(true);
});

test("standalone a second delete keeps the first Undo; Undo steps back through them (#455)", async ({ page }) => {
  await withDocumentVersions(page, "1");
  await openBroadbandPlan(page);
  const status = page.locator("#standalone-status");
  await documentCard(page, "lease-v3.pdf").getByRole("button", { name: "Delete" }).click();
  await expect(status.getByRole("button", { name: "Undo", exact: true })).toBeVisible();
  await documentCard(page, "lease-v2.pdf").getByRole("button", { name: "Delete" }).click();
  await expect(documentCard(page, "lease-v1.pdf")).toBeVisible();
  await expect(status.getByRole("button", { name: "Undo (2)" })).toBeVisible();

  // The latest delete is undone first, and the earlier Undo is still there.
  await status.getByRole("button", { name: "Undo (2)" }).click();
  await expect(documentCard(page, "lease-v2.pdf").getByText("2 versions")).toBeVisible();
  await expect(status).toContainText("Document restored.");
  await status.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(documentCard(page, "lease-v3.pdf").getByText("3 versions")).toBeVisible();
  await expect(status.getByRole("button")).toHaveCount(0);
});

test("standalone another status message doesn't drop a pending Undo (#455)", async ({ page }) => {
  await withDocumentVersions(page, "1");
  await openBroadbandPlan(page);
  await documentCard(page, "lease-v3.pdf").getByRole("button", { name: "Delete" }).click();
  await expect(page.locator("#standalone-status").getByRole("button", { name: "Undo" })).toBeVisible();
  await documentCard(page, "lease-v2.pdf").getByRole("button", { name: "Mark important" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Marked important.");
  await expect(page.locator("#standalone-status").getByRole("button", { name: "Undo" })).toBeVisible();
});

test("standalone trashed middle version doesn't split the Document (#455)", async ({ page }) => {
  await withDocumentVersions(page, "middle");
  await openBroadbandPlan(page);
  // v1 <- v2 (Trash) <- v3: one Document, v3 latest with v1 under it.
  await expect(documentCard(page, "lease-v3.pdf").getByText("2 versions")).toBeVisible();
  await expect(page.getByRole("heading", { name: "lease-v1.pdf" })).toHaveCount(0);

  // Deleting v3 leaves v1 the latest (v2 stays in Trash), not hidden.
  await documentCard(page, "lease-v3.pdf").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("heading", { name: "lease-v1.pdf" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "lease-v3.pdf" })).toHaveCount(0);
});

test("standalone a cycle of live versions never hides a Document (#455)", async ({ page }) => {
  await withDocumentVersions(page, "cycle");
  await openBroadbandPlan(page);
  await expect(page.getByRole("heading", { name: "lease-v1.pdf" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "lease-v2.pdf" })).toBeVisible();
});

test("standalone deleting a record puts its Documents in Trash and says so (#455)", async ({ page }) => {
  await withDocumentVersions(page, "1");
  await openBroadbandPlan(page);
  let message = "";
  page.once("dialog", (dialog) => {
    message = dialog.message();
    void dialog.accept();
  });
  await page.locator('button[data-delete-record="contracts"][data-id="contract-1"]').click();
  await expect(page.locator("#standalone-status")).toContainText("Deleted.");
  expect(message).toContain("kept for 30 days");
  const state = await shellTestState(page);
  const trashed = state.runs.filter((run) => run.statement.startsWith("UPDATE documents SET deleted_at = ?")).map((run) => run.values[1]);
  expect(trashed.sort()).toEqual(["version-1", "version-2", "version-3"]);
  expect(state.fileDeletes).toEqual([]);
});

test("standalone Undo refuses to restore a Document under a deleted record (#455)", async ({ page }) => {
  await withDocumentVersions(page, "1");
  await openBroadbandPlan(page);
  await documentCard(page, "lease-v3.pdf").getByRole("button", { name: "Delete" }).click();
  await expect(page.locator("#standalone-status")).toContainText("deleted.");
  page.once("dialog", (dialog) => void dialog.accept());
  await page.locator('button[data-delete-record="contracts"][data-id="contract-1"]').click();
  await expect(page.locator("#standalone-status")).toContainText("Deleted.");

  await page.locator("#standalone-status").getByRole("button", { name: /Undo/ }).click();
  await expect(page.locator("#standalone-status")).toContainText("the record it belonged to was deleted");
  const state = await shellTestState(page);
  expect(state.runs.some((run) => run.statement.includes("deleted_at = NULL"))).toBe(false);
});

test("standalone filing a new version goes on top of a trashed one (#455)", async ({ page }) => {
  await withDocumentVersions(page, "tip");
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await page.locator('form[data-file-inbox-id="inbox-1"] select[name="target"]').selectOption("vehicle|vehicle-1");
  await page.locator('form[data-file-inbox-id="inbox-1"]').getByRole("button", { name: "File document" }).click();
  // document-1's newer version is in Trash; the new one goes on top of that,
  // so it never shares a place with it.
  await expect.poll(async () => (await savedDocuments(page)).find((row) => row.filename === "receipt.pdf")?.supersedes_id).toBe("document-1b");
});

test("standalone imports an older backup whose latest version was deleted (#455)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.locator('#mobile-view button[data-nav="settings"]').click();
  const row = (id: string, supersedesId: string | null, extra: Record<string, unknown>) => ({
    id,
    owner_type: "contract",
    owner_id: "contract-1",
    filename: `${id}.pdf`,
    storage_key: `${id}.pdf`,
    mime_type: "application/pdf",
    size: 1,
    important: 0,
    supersedes_id: supersedesId,
    uploaded_at: "2099-01-01T00:00:00.000Z",
    version: 1,
    ...extra,
  });
  // As the old build left it: every older version is_head = 0, the latest deleted.
  const backup = {
    kind: "hearth-standalone-backup",
    version: 1,
    schemaVersion: 9,
    exportedAt: "2099-01-01T00:00:00.000Z",
    tables: { documents: [row("old-1", null, { is_head: 0 }), row("old-2", "old-1", { is_head: 0, deleted_at: "2099-01-02T00:00:00.000Z" })] },
  };
  await restoreFile(page, JSON.stringify(backup), { mode: "merge", confirm: false, name: "hearth-backup.json" });
  await expect(page.locator("#standalone-status")).toContainText("Restored");
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await expect(page.getByRole("heading", { name: "old-1.pdf" })).toBeVisible();
  expect((await shellTestState(page)).fileDeletes).toEqual([]);
});

test("standalone purge deletes expired Trash entries newest-first and relinks the chain (#455)", async ({ page }) => {
  // v1 <- v2 (Trash, expired) <- v3 (Trash, expired) <- v4 live.
  await withDocumentVersions(page, "expired", { now: "2099-03-01T00:00:00.000Z" });
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await expect(page.getByRole("heading", { name: "lease-v4.pdf" })).toBeVisible();
  const state = await shellTestState(page);
  expect(deletedDocuments(state.runs)).toEqual(["version-3", "version-2"]);
  expect(state.fileDeletes.map((call) => call.path?.split("/").pop())).toEqual(["lease-v3.pdf", "lease-v2.pdf"]);
  // v4 follows v1 directly, not a deleted row, and the fresh entry stays.
  const saved = await savedDocuments(page);
  expect(saved.find((row) => row.id === "version-4")?.supersedes_id).toBe("version-1");
  expect(saved.map((row) => row.id)).toContain("fresh-trash");
  await expect(documentCard(page, "lease-v4.pdf").getByText("2 versions")).toBeVisible();
});

test("standalone purge does not trust a clock jumped far ahead (#455)", async ({ page }) => {
  await withDocumentVersions(page, "expired", { now: "2199-01-01T00:00:00.000Z" });
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await expect(page.getByRole("heading", { name: "lease-v4.pdf" })).toBeVisible();
  const saved = await savedDocuments(page);
  // Past the newest timestamp in the database nothing counts as expired: the
  // entry trashed then stays, though the clock says 100 years have passed.
  expect(saved.map((row) => row.id)).toContain("fresh-trash");
  expect(deletedDocuments((await shellTestState(page)).runs)).not.toContain("fresh-trash");
});

test("standalone purge does nothing when the clock is behind the saved data (#455)", async ({ page }) => {
  await withDocumentVersions(page, "expired", { now: "2098-01-01T00:00:00.000Z" });
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await expect(page.getByRole("heading", { name: "lease-v4.pdf" })).toBeVisible();
  const state = await shellTestState(page);
  expect(deletedDocuments(state.runs)).toEqual([]);
  expect(state.fileDeletes).toEqual([]);
});

test("standalone purge deletes at most 20 entries a launch (#455)", async ({ page }) => {
  await withDocumentVersions(page, "many", { now: "2099-06-01T00:00:00.000Z" });
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await expect(page.getByRole("heading", { name: "lease-vlive.pdf" })).toBeVisible();
  expect(deletedDocuments((await shellTestState(page)).runs)).toHaveLength(20);
});

test("standalone purge keeps the row when the file can't be deleted, and retries (#455)", async ({ page }) => {
  await withDocumentVersions(page, "expired", { now: "2099-03-01T00:00:00.000Z", deleteFileError: "other" });
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await expect(page.getByRole("heading", { name: "lease-v4.pdf" })).toBeVisible();
  expect(deletedDocuments((await shellTestState(page)).runs)).toEqual([]);
  expect((await savedDocuments(page)).map((row) => row.id)).toEqual(expect.arrayContaining(["version-2", "version-3"]));

  // A file that is already gone is fine: the rows go.
  await reloadWithTestFlags(page, { "hearth-test-delete-file-error": "missing" });
  await expect.poll(async () => deletedDocuments((await shellTestState(page)).runs)).toEqual(["version-3", "version-2"]);
});

async function withHearthScan(page: import("@playwright/test").Page, mode: "1" | "no-scanner" | "slow-ocr" | "euros" | "lease" | "receipt" = "1") {
  await reloadWithTestFlags(page, { "hearth-test-hearth-scan": mode });
}

function standaloneRuns(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    return (window as Window & { __hearthStandaloneTest?: { sqliteRuns: { statement: string; values: unknown[] }[] } }).__hearthStandaloneTest?.sqliteRuns ?? [];
  });
}

test("standalone hides on-device scanning when the native plugin is absent", async ({ page }) => {
  await page.getByRole("button", { name: "Contract", exact: true }).click();
  await expect(page.locator("form[data-save-type='contracts'] input[name='file']")).toBeVisible();
  await expect(page.getByRole("button", { name: "Scan with camera" })).toHaveCount(0);
});

test("standalone hides the Scan button on a device that can't scan", async ({ page }) => {
  await withHearthScan(page, "no-scanner");
  await page.getByRole("button", { name: "Contract", exact: true }).click();
  await expect(page.locator("form[data-save-type='contracts'] input[name='file']")).toBeVisible();
  await expect(page.getByRole("button", { name: "Scan with camera" })).toHaveCount(0);
});

test("standalone scan fills an empty contract form, holds it for review, and stores the text", async ({ page }) => {
  await withHearthScan(page);
  await page.getByRole("button", { name: "Contract", exact: true }).click();
  const form = page.locator("form[data-save-type='contracts']");
  await form.getByRole("button", { name: "Scan with camera" }).click();

  await expect(page.locator("#standalone-status")).toContainText("Filled 7 fields from the scan");
  await expect(form.locator("[data-scan-summary]")).toHaveText("Scanned 2 pages. It's attached when you save.");
  await expect(form.locator("input[name='provider']")).toHaveValue("Acme Insurance Ltd");
  await expect(form.locator("input[name='contractNumber']")).toHaveValue("POL-12345");
  await expect(form.locator("input[name='startDate']")).toHaveValue("2099-07-01");
  await expect(form.locator("input[name='endDate']")).toHaveValue("2100-06-30");
  await expect(form.locator("input[name='cost']")).toHaveValue("1234.50");
  await expect(form.locator("select[name='billingFrequency']")).toHaveValue("ANNUALLY");
  await expect(form.locator("input[name='contactEmail']")).toHaveValue("claims@acme.example");
  await expect(form.locator("input[name='needsReview']")).toBeChecked();

  await form.locator("input[name='title']").fill("Home insurance");
  await form.getByRole("button", { name: "Save" }).click();

  await expect.poll(async () => (await standaloneRuns(page)).some((run) =>
    run.statement.startsWith("INSERT INTO documents") &&
    run.values.includes("application/pdf") &&
    run.values.some((value) => typeof value === "string" && value.startsWith("Scan ") && value.endsWith(".pdf")) &&
    run.values.some((value) => typeof value === "string" && value.includes("Policy number: POL-12345")),
  )).toBe(true);
});

// #920 — these forms save in the default currency, so a different one is named.
for (const { type, button, field } of [
  { type: "contracts", button: "Contract", field: "cost" },
  { type: "products", button: "Warranty", field: "price" },
]) {
  test(`standalone scan says when the document's ${field} is in another currency`, async ({ page }) => {
    await withHearthScan(page, "euros");
    await page.getByRole("button", { name: button, exact: true }).click();
    const form = page.locator(`form[data-save-type='${type}']`);
    await form.getByRole("button", { name: "Scan with camera" }).click();

    await expect(form.locator(`input[name='${field}']`)).toHaveValue("1234.50");
    await expect(form.locator("[data-scan-summary]")).toContainText(`The document's ${field} is in EUR, but Hearth will save it in AUD.`);
  });
}

test("standalone scan doesn't mention the currency of an amount it didn't fill in", async ({ page }) => {
  await withHearthScan(page, "euros");
  await page.getByRole("button", { name: "Contract", exact: true }).click();
  const form = page.locator("form[data-save-type='contracts']");
  await form.locator("input[name='cost']").fill("99");
  await form.getByRole("button", { name: "Scan with camera" }).click();

  await expect(form.locator("input[name='provider']")).toHaveValue("Acme Insurance Ltd");
  await expect(form.locator("input[name='cost']")).toHaveValue("99");
  await expect(form.locator("[data-scan-summary]")).not.toContainText("EUR");
});

test("standalone scan never overwrites what the person already typed", async ({ page }) => {
  await withHearthScan(page);
  await page.getByRole("button", { name: "Contract", exact: true }).click();
  const form = page.locator("form[data-save-type='contracts']");
  await form.locator("input[name='provider']").fill("My Insurer");
  await form.getByRole("button", { name: "Scan with camera" }).click();

  await expect(page.locator("#standalone-status")).toContainText("Filled 6 fields from the scan");
  await expect(form.locator("input[name='provider']")).toHaveValue("My Insurer");
});

// #1204 — the same reading as on a server.
test("standalone scan of a lease fills its dates, weekly rent and category", async ({ page }) => {
  await withHearthScan(page, "lease");
  await page.getByRole("button", { name: "Contract", exact: true }).click();
  const form = page.locator("form[data-save-type='contracts']");
  await form.getByRole("button", { name: "Scan with camera" }).click();

  await expect(page.locator("#standalone-status")).toContainText("Filled 6 fields from the scan");
  await expect(form.locator("input[name='provider']")).toHaveValue("Residential Tenancy Agreement");
  await expect(form.locator("input[name='startDate']")).toHaveValue("2098-11-14");
  await expect(form.locator("input[name='endDate']")).toHaveValue("2099-11-13");
  await expect(form.locator("input[name='cost']")).toHaveValue("650.00");
  await expect(form.locator("select[name='billingFrequency']")).toHaveValue("WEEKLY");
  await expect(form.locator("select[name='category']")).toHaveValue("RENTAL");
});

test("standalone scan keeps the category the person chose", async ({ page }) => {
  await withHearthScan(page, "lease");
  await page.getByRole("button", { name: "Contract", exact: true }).click();
  const form = page.locator("form[data-save-type='contracts']");
  await form.locator("select[name='category']").selectOption("LOAN");
  await form.locator("select[name='category']").selectOption("OTHER");
  await form.getByRole("button", { name: "Scan with camera" }).click();

  await expect(form.locator("input[name='startDate']")).toHaveValue("2098-11-14");
  await expect(form.locator("select[name='category']")).toHaveValue("OTHER");
});

test("standalone scan of a receipt offers the end date its warranty length gives", async ({ page }) => {
  await withHearthScan(page, "receipt");
  await page.getByRole("button", { name: "Warranty", exact: true }).click();
  const form = page.locator("form[data-save-type='products']");
  await form.getByRole("button", { name: "Scan with camera" }).click();

  // The length fills no field of the record, so it isn't counted or saved.
  await expect(page.locator("#standalone-status")).toContainText("Filled 3 fields from the scan");
  await expect(form.getByLabel("Warranty length (months)")).toHaveValue("24");
  await expect(form.locator("input[name='warrantyEndDate']")).toHaveValue("");
  await form.getByRole("button", { name: /24 months from purchase/ }).click();
  await expect(form.locator("input[name='warrantyEndDate']")).toHaveValue("2100-11-14");
});

test("standalone scan never replaces a warranty length the person typed", async ({ page }) => {
  await withHearthScan(page, "receipt");
  await page.getByRole("button", { name: "Warranty", exact: true }).click();
  const form = page.locator("form[data-save-type='products']");
  await form.getByLabel("Warranty length (months)").fill("36");
  await form.getByRole("button", { name: "Scan with camera" }).click();

  await expect(form.locator("input[name='vendor']")).toHaveValue("Harbour Appliances");
  await expect(form.getByLabel("Warranty length (months)")).toHaveValue("36");
});

test("standalone inbox import reads a document's text on the device", async ({ page }) => {
  await withHearthScan(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await page.locator('form[data-import-inbox-form] input[type="file"]').setInputFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
  });
  await page.locator("form[data-import-inbox-form]").getByRole("button", { name: "Upload document" }).click();

  await expect(page.locator("#standalone-status")).toContainText("Document imported");
  const runs = await standaloneRuns(page);
  expect(runs.some((run) => run.statement.startsWith("INSERT INTO inbox_documents") && run.values.includes("photo.png") && run.values.includes("Recognised image/png text"))).toBe(true);
});

test("standalone says it's reading text and ignores a second tap until the import is saved", async ({ page }) => {
  await withHearthScan(page, "slow-ocr");
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  const form = page.locator("form[data-import-inbox-form]");
  await form.locator('input[type="file"]').setInputFiles({
    name: "slow.png",
    mimeType: "image/png",
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
  });
  const upload = form.getByRole("button", { name: "Upload document" });
  await upload.click();

  await expect(page.locator("#standalone-status")).toContainText("Reading text…");
  await expect(upload).toBeDisabled();
  await form.evaluate((element) => (element as HTMLFormElement).requestSubmit());
  await page.waitForFunction(() => typeof (window as Window & { __hearthReleaseOcr?: () => void }).__hearthReleaseOcr === "function");
  await page.evaluate(() => (window as Window & { __hearthReleaseOcr?: () => void }).__hearthReleaseOcr?.());

  await expect(page.locator("#standalone-status")).toContainText("Document imported");
  const inserts = (await standaloneRuns(page)).filter((run) => run.statement.startsWith("INSERT INTO inbox_documents") && run.values.includes("slow.png"));
  expect(inserts).toHaveLength(1);
});

test("standalone Read text backfills a stored document so search can find it", async ({ page }) => {
  await withHearthScan(page);
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  const card = page.locator(".record-card", { hasText: "insurance.pdf" });
  await card.getByRole("button", { name: "Read text" }).click();

  await expect(page.locator("#standalone-status")).toContainText("Text read");
  const runs = await standaloneRuns(page);
  expect(runs.some((run) => run.statement.startsWith("UPDATE documents SET extracted_text = ?") && run.values[0] === "Recognised application/pdf text" && run.values[1] === "document-1")).toBe(true);
  await expect(page.locator(".record-card", { hasText: "insurance.pdf" }).getByRole("button", { name: "Read text" })).toHaveCount(0);
});

// #488 — Recently deleted: a list of Documents in Trash with Restore and
// Delete permanently.
async function openRecentlyDeleted(page: ShellPage) {
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await page.getByRole("button", { name: "Recently deleted documents" }).click();
  await expect(page.locator("#view-title")).toHaveText("Recently deleted documents");
}

function trashRows(page: ShellPage) {
  return page.locator("section[aria-label='Recently deleted documents'] .record-card");
}

test("standalone Recently deleted is empty when Trash has nothing (#488)", async ({ page }) => {
  await openRecentlyDeleted(page);
  await expect(page.getByRole("heading", { name: "Nothing recently deleted" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Restore/ })).toHaveCount(0);
});

test("standalone Recently deleted lists Trash and restores a Document (#488)", async ({ page }) => {
  await withDocumentVersions(page, "1");
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  await page.locator(".record-card").filter({ hasText: "insurance.pdf" }).getByRole("button", { name: "Delete" }).click();
  await openBroadbandPlan(page);
  await documentCard(page, "lease-v3.pdf").getByRole("button", { name: "Delete" }).click();

  // The list is the way back, with no Undo toast needed.
  await openRecentlyDeleted(page);
  const rows = trashRows(page);
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("30 days left");
  await expect(rows.first()).toContainText(/Deleted \d{1,2} [A-Z][a-z]{2} \d{4}/);
  expect((await rows.getByRole("heading").allTextContents()).sort()).toEqual(["insurance.pdf", "lease-v3.pdf"]);
  await expect(rows.filter({ hasText: "lease-v3.pdf" })).toContainText("Contract · Broadband Plan");
  await expect(page.getByRole("button", { name: "Delete permanently, lease-v3.pdf" })).toBeVisible();

  await page.getByRole("button", { name: "Restore insurance.pdf" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Document restored.");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("lease-v3.pdf");
  const state = await shellTestState(page);
  expect(state.runs.some((run) => run.statement.includes("deleted_at = NULL") && run.values.includes("document-1"))).toBe(true);
  expect(state.fileDeletes).toEqual([]);
});

test("standalone Recently deleted orders newest first and counts days left (#488)", async ({ page }) => {
  // trash-0 .. trash-24 were deleted 2099-01-01 .. 2099-01-25. At 2099-01-30
  // none has expired yet.
  await withDocumentVersions(page, "many", { now: "2099-01-30T00:00:00.000Z" });
  await openRecentlyDeleted(page);
  const rows = trashRows(page);
  await expect(rows).toHaveCount(25);
  await expect(rows.first().getByRole("heading")).toHaveText("trash-24.pdf");
  await expect(rows.first()).toContainText("Deleted 25 Jan 2099");
  await expect(rows.first()).toContainText("26 days left");
  await expect(rows.last().getByRole("heading")).toHaveText("trash-0.pdf");
  await expect(rows.last()).toContainText("2 days left");
});

test("standalone Recently deleted offers only Delete permanently under a deleted record (#488)", async ({ page }) => {
  await withDocumentVersions(page, "1");
  await openBroadbandPlan(page);
  await documentCard(page, "lease-v3.pdf").getByRole("button", { name: "Delete" }).click();
  page.once("dialog", (dialog) => void dialog.accept());
  await page.locator('button[data-delete-record="contracts"][data-id="contract-1"]').click();
  await expect(page.locator("#standalone-status")).toContainText("Deleted.");

  await openRecentlyDeleted(page);
  // Kept 30 days with the record, and listed as such.
  await expect(trashRows(page).filter({ hasText: "lease-v3.pdf" })).toContainText("Its record was deleted");
  // The shell can't bring the record back, so there is no Restore to tap.
  await expect(page.getByRole("button", { name: "Restore lease-v3.pdf" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Delete permanently, lease-v3.pdf" })).toBeVisible();
  const state = await shellTestState(page);
  expect(state.runs.some((run) => run.statement.includes("deleted_at = NULL"))).toBe(false);
});

test("standalone Recently deleted: Delete permanently removes the row and file after a confirm (#488)", async ({ page }) => {
  await withDocumentVersions(page, "middle");
  await openRecentlyDeleted(page);
  const row = trashRows(page).filter({ hasText: "lease-v2.pdf" });

  // Cancel changes nothing.
  page.once("dialog", (dialog) => void dialog.dismiss());
  await row.getByRole("button", { name: "Delete permanently, lease-v2.pdf" }).click();
  await expect(row).toBeVisible();
  expect(deletedDocuments((await shellTestState(page)).runs)).toEqual([]);

  let message = "";
  page.once("dialog", (dialog) => {
    message = dialog.message();
    void dialog.accept();
  });
  await row.getByRole("button", { name: "Delete permanently, lease-v2.pdf" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Deleted permanently.");
  expect(message).toContain("lease-v2.pdf");
  await expect(page.getByRole("heading", { name: "Nothing recently deleted" })).toBeVisible();
  const state = await shellTestState(page);
  expect(deletedDocuments(state.runs)).toEqual(["version-2"]);
  expect(state.fileDeletes.map((call) => call.path?.split("/").pop())).toEqual(["lease-v2.pdf"]);
  // v3 follows v1 directly now, so the Document isn't split.
  const saved = await savedDocuments(page);
  expect(saved.find((doc) => doc.id === "version-3")?.supersedes_id).toBe("version-1");
});

test("standalone Recently deleted keeps the row when the file can't be deleted (#488)", async ({ page }) => {
  await withDocumentVersions(page, "middle", { deleteFileError: "other" });
  await openRecentlyDeleted(page);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete permanently, lease-v2.pdf" }).click();
  await expect(page.locator("#standalone-status")).not.toContainText("Deleted permanently.");
  await expect(page.locator("#standalone-status")).not.toBeHidden();
  await expect(page.getByRole("heading", { name: "lease-v2.pdf" })).toBeVisible();
  expect(deletedDocuments((await shellTestState(page)).runs)).toEqual([]);
});

test("standalone Recently deleted restores a middle version without splitting the Document (#488)", async ({ page }) => {
  await withDocumentVersions(page, "middle");
  await openBroadbandPlan(page);
  await expect(documentCard(page, "lease-v3.pdf").getByText("2 versions")).toBeVisible();

  await openRecentlyDeleted(page);
  await page.getByRole("button", { name: "Restore lease-v2.pdf" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Document restored.");
  await expect(page.getByRole("heading", { name: "Nothing recently deleted" })).toBeVisible();

  // One Document of three versions, v3 on top: nothing duplicated or split.
  await page.getByRole("button", { name: "Back" }).click();
  await expect(page.locator("#view-title")).toHaveText("Documents");
  await expect(documentCard(page, "lease-v3.pdf").getByText("3 versions")).toBeVisible();
  await expect(page.getByRole("heading", { name: "lease-v2.pdf" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "lease-v1.pdf" })).toHaveCount(0);
  const state = await shellTestState(page);
  expect(state.runs.some((run) => run.statement.includes("deleted_at = NULL") && run.values.includes("version-2"))).toBe(true);
  expect(state.runs.some((run) => /INTO documents/i.test(run.statement))).toBe(false);
});

// #496 review: a stat error that isn't a definite "not found" can't prove the
// file is there, so Restore is refused (and can be retried), never guessed.
test("standalone Restore refuses when the file check fails for another reason (#488)", async ({ page }) => {
  await withDocumentVersions(page, "middle");
  await reloadWithTestFlags(page, { "hearth-test-stat-error": "1" });
  await openRecentlyDeleted(page);
  await page.getByRole("button", { name: "Restore lease-v2.pdf" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Couldn't check that its file is still on this phone. Try again.");
  await expect(page.locator("#standalone-status")).not.toContainText("Document restored.");
  expect((await savedDocuments(page)).find((row) => row.id === "version-2")?.deleted_at).toBeTruthy();
  await expect(trashRows(page).filter({ hasText: "lease-v2.pdf" })).toHaveCount(1);
});

test("standalone Restore refuses a Document whose file is gone, so no live row points at missing bytes (#488)", async ({ page }) => {
  await withDocumentVersions(page, "middle");
  await reloadWithTestFlags(page, { "hearth-test-missing-files": "lease-v2.pdf" });
  await openRecentlyDeleted(page);
  await page.getByRole("button", { name: "Restore lease-v2.pdf" }).click();
  await expect(page.locator("#standalone-status")).toContainText("its file is no longer on this phone");
  expect((await savedDocuments(page)).find((row) => row.id === "version-2")?.deleted_at).toBeTruthy();
  await expect(trashRows(page).filter({ hasText: "lease-v2.pdf" })).toHaveCount(1);
  // It can still be deleted for good; the missing file is fine.
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete permanently, lease-v2.pdf" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Deleted permanently.");
  expect((await savedDocuments(page)).some((row) => row.id === "version-2")).toBe(false);
});

test("standalone Delete permanently keeps a file another Document still uses (#488)", async ({ page }) => {
  await withDocumentVersions(page, "shared");
  await openRecentlyDeleted(page);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete permanently, lease-v2.pdf" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Deleted permanently.");
  const saved = await savedDocuments(page);
  expect(saved.some((row) => row.id === "version-2")).toBe(false);
  expect(saved.find((row) => row.id === "copy-of-2")?.deleted_at ?? null).toBeNull();
  expect((await shellTestState(page)).fileDeletes).toEqual([]);
});

test("standalone Recently deleted says a Document under a deleted record can't be restored (#488)", async ({ page }) => {
  await openRecentlyDeleted(page);
  await expect(page.locator("#mobile-view")).toContainText("can't be restored here, only deleted");
});

test("standalone Recently deleted is reachable from More and Settings (#488)", async ({ page }) => {
  await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: /Recently deleted documents/ }).click();
  await expect(page.getByRole("heading", { name: "Nothing recently deleted" })).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: /^Settings/ }).click();
  await page.getByRole("button", { name: "Open recently deleted documents" }).click();
  await expect(page.getByRole("heading", { name: "Nothing recently deleted" })).toBeVisible();
});

const statusActions = (page: ShellPage) => page.locator("#standalone-status .status-action");

test("standalone Recently deleted never carries a stale Undo on its messages (#488)", async ({ page }) => {
  await withDocumentVersions(page, "1");
  await openBroadbandPlan(page);
  await documentCard(page, "lease-v3.pdf").getByRole("button", { name: "Delete" }).click();
  await documentCard(page, "lease-v2.pdf").getByRole("button", { name: "Delete" }).click();
  await expect(statusActions(page)).toHaveText("Undo (2)");

  // Entering the screen drops the toast and its Undos.
  await openRecentlyDeleted(page);
  await expect(page.locator("#standalone-status")).toBeHidden();

  await page.getByRole("button", { name: "Restore lease-v2.pdf" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Document restored.");
  await expect(statusActions(page)).toHaveCount(0);

  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete permanently, lease-v3.pdf" }).click();
  await expect(page.locator("#standalone-status")).toHaveText("Deleted permanently.");
  await expect(statusActions(page)).toHaveCount(0);
});

test("standalone Recently deleted ignores a double tap on Restore and on Delete permanently (#488)", async ({ page }) => {
  await withDocumentVersions(page, "many", { now: "2099-01-30T00:00:00.000Z" });
  await openRecentlyDeleted(page);
  await page.getByRole("button", { name: "Restore trash-24.pdf" }).evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(page.locator("#standalone-status")).toContainText("Document restored.");
  let state = await shellTestState(page);
  expect(state.runs.filter((run) => run.statement.includes("deleted_at = NULL") && run.values.includes("trash-24"))).toHaveLength(1);

  let dialogs = 0;
  page.on("dialog", (dialog) => {
    dialogs += 1;
    void dialog.accept();
  });
  await page.getByRole("button", { name: "Delete permanently, trash-23.pdf" }).evaluate((button: HTMLElement) => {
    button.click();
    button.click();
  });
  await expect(page.locator("#standalone-status")).toHaveText("Deleted permanently.");
  state = await shellTestState(page);
  expect(dialogs).toBe(1);
  expect(deletedDocuments(state.runs)).toEqual(["trash-23"]);
});

test("standalone a Restore during a permanent delete never deletes a live row (#488)", async ({ page }) => {
  await withDocumentVersions(page, "middle", { deleteFileDelay: "800" });
  await openRecentlyDeleted(page);
  page.once("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: "Delete permanently, lease-v2.pdf" }).click();
  // The file is still being deleted: the buttons are off, and a Restore that
  // gets through anyway (the Undo toast calls the same function) does nothing.
  await expect(page.getByRole("button", { name: "Delete permanently, lease-v2.pdf" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Restore lease-v2.pdf" })).toBeDisabled();
  await page.evaluate(() => (window as unknown as { restoreDocument: (id: string, fromList: boolean) => Promise<void> }).restoreDocument("version-2", true));
  await expect(page.locator("#standalone-status")).toHaveText("Deleted permanently.");
  const state = await shellTestState(page);
  expect(state.runs.some((run) => run.statement.includes("deleted_at = NULL"))).toBe(false);
  expect(deletedDocuments(state.runs)).toEqual(["version-2"]);
  const saved = await savedDocuments(page);
  expect(saved.map((row) => row.id).sort()).toEqual(["document-1", "version-1", "version-3"]);
  expect(saved.find((row) => row.id === "version-3")?.supersedes_id).toBe("version-1");
});

test("standalone the purge statements leave a row that is no longer in Trash alone (#488)", async ({ page }) => {
  await withDocumentVersions(page, "middle");
  // A Restore that landed after the purge read the row: the purge's two
  // statements must leave the live row and its chain alone.
  const result = await page.evaluate(async () => {
    type Sqlite = {
      run: (a: { statement: string; values: unknown[] }) => Promise<unknown>;
      executeSet: (a: { database: string; transaction: boolean; set: { statement: string; values: unknown[] }[] }) => Promise<unknown>;
      query: (a: { statement: string }) => Promise<{ values: Record<string, unknown>[] }>;
    };
    const sqlite = (window as unknown as { Capacitor: { Plugins: { CapacitorSQLite: Sqlite } } }).Capacitor.Plugins.CapacitorSQLite;
    await sqlite.run({ statement: "UPDATE documents SET deleted_at = NULL, version = version + 1 WHERE id = ?", values: ["version-2"] });
    await (window as unknown as { purgeDocument: (id: string) => Promise<unknown> }).purgeDocument("version-2");
    return (await sqlite.query({ statement: "SELECT * FROM documents" })).values.filter((row) => !("ios_columns" in row)).map((row) => [row.id, row.supersedes_id]);
  });
  // purgeDocument re-reads the row, finds it live and does nothing.
  expect(result).toContainEqual(["version-2", "version-1"]);
  expect(result).toContainEqual(["version-3", "version-2"]);
});

test("standalone Recently deleted says so when a row is already gone (#488)", async ({ page }) => {
  await withDocumentVersions(page, "middle");
  await openRecentlyDeleted(page);
  await page.evaluate(async () => {
    const sqlite = (window as unknown as { Capacitor: { Plugins: { CapacitorSQLite: { run: (a: { statement: string; values: unknown[] }) => Promise<unknown> } } } }).Capacitor.Plugins.CapacitorSQLite;
    await sqlite.run({ statement: "DELETE FROM documents WHERE id = ?", values: ["version-2"] });
  });
  await page.getByRole("button", { name: "Restore lease-v2.pdf" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Already restored or removed");
  await expect(page.getByRole("heading", { name: "Nothing recently deleted" })).toBeVisible();
});

test("standalone Recently deleted says so when Delete permanently finds the row gone (#488)", async ({ page }) => {
  await withDocumentVersions(page, "middle");
  await openRecentlyDeleted(page);
  await page.evaluate(async () => {
    const sqlite = (window as unknown as { Capacitor: { Plugins: { CapacitorSQLite: { run: (a: { statement: string; values: unknown[] }) => Promise<unknown> } } } }).Capacitor.Plugins.CapacitorSQLite;
    await sqlite.run({ statement: "DELETE FROM documents WHERE id = ?", values: ["version-2"] });
  });
  await page.getByRole("button", { name: "Delete permanently, lease-v2.pdf" }).click();
  await expect(page.locator("#standalone-status")).toContainText("Already restored or removed");
  await expect(page.getByRole("heading", { name: "Nothing recently deleted" })).toBeVisible();
});

test("standalone Recently deleted shows 30 days left when the clock is behind the data (#488)", async ({ page }) => {
  await withDocumentVersions(page, "many", { now: "2098-01-01T00:00:00.000Z" });
  await openRecentlyDeleted(page);
  await expect(trashRows(page)).toHaveCount(25);
  await expect(trashRows(page).first()).toContainText("30 days left");
});

test("standalone Recently deleted says Will be deleted soon at zero days left (#488)", async ({ page }) => {
  // fresh-trash is the newest entry, so a launch purge keeps it, but at this
  // clock its 30 days are up.
  await withDocumentVersions(page, "expired", { now: "2099-03-01T00:00:00.000Z" });
  await openRecentlyDeleted(page);
  const row = trashRows(page).filter({ hasText: "fresh-trash.pdf" });
  await expect(row).toContainText("Will be deleted soon");
  await expect(row).not.toContainText("Expires today");
});

test("standalone Recently deleted buttons are 44px targets, 48px on Android (#488, #951)", { tag: "@android" }, async ({ page }) => {
  await withDocumentVersions(page, "middle");
  await page.locator(".bottom-nav").getByRole("button", { name: "Documents" }).click();
  const entry = page.getByRole("button", { name: "Recently deleted documents" });
  const least = (await page.locator("html").getAttribute("data-platform")) === "android" ? 48 : 44;
  expect((await entry.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(least);
  await entry.click();
  for (const name of ["Restore lease-v2.pdf", "Delete permanently, lease-v2.pdf"]) {
    expect((await page.getByRole("button", { name }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(least);
  }
});

// #818: a new install asks for the currency. One that already has a profile
// never does.
async function openNewInstall(page: ShellPage) {
  await reloadToCurrencyQuestion(page, { "hearth-test-new-install": "1" });
}

async function reloadToCurrencyQuestion(page: ShellPage, flags: Record<string, string>) {
  const url = new URL(page.url());
  for (const [key, value] of Object.entries(flags)) url.searchParams.set(key, value);
  await page.goto(url.toString());
  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.getByRole("heading", { name: "Your currency" })).toBeVisible();
  await expect(page.locator("#standalone-screen")).toBeHidden();
}

const savedCurrency = async (page: ShellPage) => {
  const { rowsByTable } = await backupHarness(page);
  return (rowsByTable.local_profile as unknown as { default_currency: string }[]).map((row) => row.default_currency);
};

test.describe("standalone first launch on a South African phone (#818)", () => {
  test.use({ locale: "en-ZA" });

  test("suggests the region's currency, and saves nothing until it is confirmed", async ({ page }) => {
    await openNewInstall(page);
    await expect(page.getByLabel("Currency")).toHaveValue("ZAR");
    expect(await savedCurrency(page)).toEqual([]);
    // Closing the app without answering asks again.
    await openNewInstall(page);

    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator("#standalone-screen")).toBeVisible();
    expect(await savedCurrency(page)).toEqual(["ZAR"]);
    await expect(page.locator("#mobile-view")).toContainText("R 0,00");
    await expect(page.locator("#mobile-view")).not.toContainText("AUD");
  });

  test("an existing install isn't asked and keeps its currency, even one that isn't listed", async ({ page }) => {
    await page.evaluate(() => {
      window.name = `hearth-test-seed:${JSON.stringify({ local: { "hearth-test-new-install": "1" }, rows: { local_profile: [{ id: "local", display_name: "Us", default_currency: "PLN", version: 1 }] } })}`;
    });
    await page.reload();
    await page.getByRole("button", { name: "Use on this device" }).click();
    await expect(page.locator("#standalone-screen")).toBeVisible();
    await openBackupSettings(page);
    const select = page.locator('form[data-save-local-profile] select[name="defaultCurrency"]');
    await expect(select).toHaveValue("PLN");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.locator("#standalone-status")).toContainText("Local profile saved");
    expect(await savedCurrency(page)).toEqual(["PLN"]);
  });

  for (const mode of ["replace", "merge"] as const) {
    test(`a backup restored on a new phone by ${mode} brings its own currency`, async ({ page }) => {
      await openNewInstall(page);
      await page.getByRole("button", { name: "Continue" }).click();
      await openBackupSettings(page);
      const profile = { id: "local", display_name: "Us", default_currency: "NZD", created_at: "2020-01-01T00:00:00.000Z", updated_at: "2020-01-01T00:00:00.000Z", version: 1 };
      await restoreFile(page, JSON.stringify({ kind: "hearth-standalone-backup", version: 1, schemaVersion: 7, tables: { profile: [profile] } }), { mode, name: "hearth-backup.json" });
      await expect(page.locator("#standalone-status")).toContainText("Restored 1 record");
      expect(await savedCurrency(page)).toEqual(["NZD"]);
    });
  }

  // Merge takes the backup's profile only on a phone that has never been used.
  const oldProfile = { id: "local", display_name: "Us", default_currency: "NZD", created_at: "2020-01-01T00:00:00.000Z", updated_at: "2020-01-01T00:00:00.000Z", version: 1 };
  const mergeOldProfile = (page: ShellPage) => restoreFile(page, JSON.stringify({ kind: "hearth-standalone-backup", version: 1, schemaVersion: 7, tables: { profile: [oldProfile] } }), { mode: "merge", name: "hearth-backup.json" });

  test("Merge keeps the currency of a phone whose only record is in Recently deleted", async ({ page }) => {
    await openNewInstall(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await page.evaluate(() => {
      const { rowsByTable } = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
      (rowsByTable.documents as unknown[]).push({ id: "deleted-1", filename: "old.pdf", uploaded_at: "2099-01-01T00:00:00.000Z", deleted_at: "2099-01-02T00:00:00.000Z", version: 1 });
    });
    await openBackupSettings(page);
    await mergeOldProfile(page);
    await expect(page.locator("#standalone-status")).toContainText("kept");
    expect(await savedCurrency(page)).toEqual(["ZAR"]);
  });

  test("Merge keeps a currency saved in Settings, even before the first record", async ({ page }) => {
    await openNewInstall(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await openBackupSettings(page);
    await page.locator('form[data-save-local-profile] select[name="defaultCurrency"]').selectOption("USD");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.locator("#standalone-status")).toContainText("Local profile saved");
    await mergeOldProfile(page);
    await expect(page.locator("#standalone-status")).toContainText("kept");
    expect(await savedCurrency(page)).toEqual(["USD"]);
  });

  test("Merge reads whether the profile was saved from the database, not from what is on screen", async ({ page }) => {
    await openNewInstall(page);
    await page.getByRole("button", { name: "Continue" }).click();
    await openBackupSettings(page);
    // As when a save in Settings has landed and the screen hasn't caught up.
    await page.evaluate(() => {
      const { rowsByTable } = (window as unknown as { __hearthStandaloneTest: BackupHarness }).__hearthStandaloneTest;
      rowsByTable.local_profile = [{ ...rowsByTable.local_profile[0], default_currency: "USD", version: 2 } as { id?: string }];
    });
    await mergeOldProfile(page);
    await expect(page.locator("#standalone-status")).toContainText("kept");
    expect(await savedCurrency(page)).toEqual(["USD"]);
  });

  for (const mode of ["replace", "merge"] as const) {
    for (const [without, tables] of [
      ["no profile table", { contracts: [] }],
      ["an empty profile table", { profile: [] }],
      ["only an iPhone's column-name row", { profile: [{ ios_columns: ["id", "display_name"] }] }],
    ] as const) {
      test(`${mode} from a backup with ${without} leaves the saved profile exactly as it was`, async ({ page }) => {
        await openNewInstall(page);
        await page.getByRole("button", { name: "Continue" }).click();
        await openBackupSettings(page);
        await page.locator('form[data-save-local-profile] input[name="displayName"]').fill("The Beach House");
        await page.getByRole("button", { name: "Save profile" }).click();
        await expect(page.locator("#standalone-status")).toContainText("Local profile saved");
        const before = (await backupHarness(page)).rowsByTable.local_profile;
        expect(before).toMatchObject([{ display_name: "The Beach House", default_currency: "ZAR", version: 2 }]);

        await restoreFile(page, JSON.stringify({ kind: "hearth-standalone-backup", version: 1, schemaVersion: 7, tables }), { mode, name: "hearth-backup.json" });
        await expect(page.locator("#standalone-status")).toContainText("Restored 0 records");
        expect((await backupHarness(page)).rowsByTable.local_profile).toEqual(before);

        // So a later Merge still knows the profile was saved here.
        await mergeOldProfile(page);
        await expect(page.locator("#standalone-status")).toContainText("kept");
        expect((await backupHarness(page)).rowsByTable.local_profile).toEqual(before);
      });
    }
  }
});

test("standalone Merge on a phone with records keeps the currency saved there (#818)", async ({ page }) => {
  await openBackupSettings(page);
  const [before] = await savedCurrency(page);
  const profile = { id: "local", display_name: "Us", default_currency: "NZD", created_at: "2020-01-01T00:00:00.000Z", updated_at: "2020-01-01T00:00:00.000Z", version: 1 };
  await restoreFile(page, JSON.stringify({ kind: "hearth-standalone-backup", version: 1, schemaVersion: 7, tables: { profile: [profile] } }), { mode: "merge", name: "hearth-backup.json" });
  await expect(page.locator("#standalone-status")).toContainText("kept");
  expect(await savedCurrency(page)).toEqual([before]);
});

test.describe("standalone first launch in a region with no suggested currency (#818)", () => {
  test.use({ locale: "pl-PL" });

  test("asks for a choice and won't continue without one", async ({ page }) => {
    await openNewInstall(page);
    const select = page.getByLabel("Currency");
    await expect(select).toHaveValue("");
    await expect(select.locator("option:checked")).toHaveText("Choose a currency");
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { name: "Your currency" })).toBeVisible();
    expect(await savedCurrency(page)).toEqual([]);

    await select.selectOption("EUR");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.locator("#standalone-screen")).toBeVisible();
    expect(await savedCurrency(page)).toEqual(["EUR"]);
  });
});

// #914 — Snooze, as on the web (src/lib/snooze.ts, src/components/SnoozeButton.tsx).
test.describe("standalone Snooze (#914)", () => {
  // Ahead of UTC, so the phone's day and UTC's differ until 10:00.
  test.use({ timezoneId: "Australia/Brisbane" });

  type Row = Record<string, unknown>;
  type SnoozeHarness = { rowsByTable: Record<string, Row[]>; scheduledNotifications: { extra: { recordId: string; threshold: number }; schedule: { at: string } }[] };
  const updated_at = "2099-01-01T00:00:00.000Z";
  const plan = { id: "plan", title: "Phone Plan", category: "TELECOM", status: "ACTIVE", renewal_type: "MANUAL_RENEWAL", notice_period_days: null, end_date: "2099-06-20", reminder_days_before: "14,7,1", extraction_pending: 0, updated_at, version: 3 };
  const kettle = { id: "kettle", description: "Kettle", warranty_end_date: "2099-06-15", reminder_days_before: "7,1", updated_at };
  const ute = { id: "ute", label: "Work Ute", rego_expiry: "2099-06-10", insurance_expiry: null, next_service_due: null, reminder_days_before: "7,1", updated_at };

  // Opens the app at `now` (the phone's clock) with only these records.
  async function open(page: ShellPage, now: string, rows: Record<string, Row[]>) {
    await page.addInitScript((rows) => {
      Object.assign((window as unknown as { __hearthStandaloneTest: SnoozeHarness }).__hearthStandaloneTest.rowsByTable, { contracts: [], products: [], vehicles: [], contract_terms: [], properties: [], rental_agreements: [], ...rows });
    }, rows);
    await page.clock.setFixedTime(new Date(now));
    await reloadStandalone(page);
  }
  const snoozeButton = (page: ShellPage, title: string) => page.getByRole("button", { name: `Snooze ${title}`, exact: true });
  const view = (page: ShellPage) => page.locator("#mobile-view");
  const status = (page: ShellPage) => page.locator("#standalone-status");
  const stored = (page: ShellPage, table: string, id: string) =>
    page.evaluate(([table, id]) => (window as unknown as { __hearthStandaloneTest: SnoozeHarness }).__hearthStandaloneTest.rowsByTable[table].find((row) => row.id === id), [table, id]);
  const reminderDays = (page: ShellPage, id: string) =>
    page.evaluate((id) => {
      const local = (at: string) => new Date(at).toLocaleDateString("en-CA");
      return (window as unknown as { __hearthStandaloneTest: SnoozeHarness }).__hearthStandaloneTest.scheduledNotifications.filter((n) => n.extra.recordId === id).map((n) => local(n.schedule.at)).sort();
    }, id);
  const goTo = async (page: ShellPage, screen: string) => {
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await view(page).locator(`button[data-nav="${screen}"]`).click();
  };

  // #943 — as the web dashboard: an empty Needs attention names what comes next.
  test("an empty Needs attention names the next dated entry, across the new year (#943)", async ({ page }) => {
    // 08:00 on 31 December in Brisbane is still 30 December in UTC.
    // The Ute is nearer, but Snoozed: Snoozing is asking not to hear about it yet.
    const snoozedUte = { ...ute, rego_expiry: "2099-01-20", snoozed_until: "2099-01-15", snoozed_for: "vehicle:2099-01-20::" };
    await open(page, "2098-12-31T08:00:00+10:00", { contracts: [{ ...plan, end_date: "2099-03-01" }], products: [{ ...kettle, warranty_end_date: "2099-02-01" }], vehicles: [snoozedUte] });
    await expect(view(page)).toContainText("Nothing due");
    await expect(view(page)).toContainText("Next is Kettle on 1 Feb 2099.");
    await expect(view(page)).not.toContainText("coming due will appear here");
    expect(await axeViolations(page)).toEqual([]);
  });

  test("with only Housekeeping in Needs attention, it still names what comes next (#943)", async ({ page }) => {
    // Needs review is Housekeeping, not Due.
    await open(page, "2098-12-31T08:00:00+10:00", { contracts: [{ ...plan, end_date: "2099-03-01", extraction_pending: 1 }], products: [{ ...kettle, warranty_end_date: "2099-02-01" }] });
    await expect(view(page)).toContainText("Needs review");
    await expect(view(page)).toContainText("Nothing due. Next is Kettle on 1 Feb 2099.");
    expect(await axeViolations(page)).toEqual([]);
  });

  test("a turned-off module's record is not what comes next, on the dashboard or in Upcoming (#943)", async ({ page }) => {
    await page.addInitScript(() => {
      const prefs = (window as unknown as { Capacitor: { Plugins: { Preferences: { set(a: { key: string; value: string }): Promise<void> } } } }).Capacitor.Plugins.Preferences;
      void prefs.set({ key: "hearth.mobile.enabledStandaloneModules", value: JSON.stringify([]) });
    });
    // The Ute is nearer than the Kettle, but Vehicles is off.
    await open(page, "2098-12-31T08:00:00+10:00", { products: [{ ...kettle, warranty_end_date: "2099-02-01" }], vehicles: [{ ...ute, rego_expiry: "2099-01-20" }] });
    await expect(view(page)).toContainText("Next is Kettle on 1 Feb 2099.");
    await goTo(page, "calendar");
    await expect(view(page)).toContainText("Kettle");
    await expect(view(page)).not.toContainText("Work Ute");
  });

  test("a Vehicle or a Property that comes next says which date it is (#943)", async ({ page }) => {
    // Their titles are only a label; the web's say "Work Ute · Registration" and "Home · Lease end".
    const rows = { products: [{ ...kettle, warranty_end_date: "2099-03-01" }] };
    await open(page, "2098-12-31T08:00:00+10:00", { ...rows, vehicles: [{ ...ute, rego_expiry: "2099-01-20" }] });
    await expect(view(page)).toContainText("Next is Work Ute · Registration expires on 20 Jan 2099.");

    // With Housekeeping listed, the line above the rows says it too.
    await open(page, "2098-12-31T08:00:00+10:00", { products: [{ ...kettle, warranty_end_date: "2099-03-01", extraction_pending: 1 }], vehicles: [{ ...ute, rego_expiry: null, next_service_due: "2099-01-25" }] });
    await expect(view(page)).toContainText("Nothing due. Next is Work Ute · Service due on 25 Jan 2099.");

    const property = { id: "home", label: "Home", is_rented: 1, updated_at };
    const lease = { id: "lease", property_id: "home", tenant_name: "Alex Tenant", lease_start: "2098-02-10", lease_end: "2099-02-10", reminder_days_before: "7,1", updated_at };
    await open(page, "2098-12-31T08:00:00+10:00", { ...rows, properties: [property], rental_agreements: [lease] });
    await expect(view(page)).toContainText("Next is Home · Lease end on 10 Feb 2099.");
  });

  test("an empty Needs attention with no dated records stays as it was (#943)", async ({ page }) => {
    // The harness has a Trip ahead, but a Trip is never Due.
    await open(page, "2098-12-31T08:00:00+10:00", {});
    await expect(view(page)).toContainText("Nothing due");
    await expect(view(page)).toContainText("Contracts, warranties, registration and insurance coming due will appear here.");
    await expect(view(page)).not.toContainText("Next is");
  });

  test("the presets take a record out of Needs attention until their day", { tag: "@android" }, async ({ page }) => {
    // 08:00 on 10 June in Brisbane is still 9 June in UTC.
    await open(page, "2099-06-10T08:00:00+10:00", { contracts: [plan], products: [kettle], vehicles: [ute] });
    await snoozeButton(page, "Phone Plan").click();
    await expect(page.getByRole("heading", { name: "Snooze Phone Plan" })).toBeVisible();
    await expect(view(page)).toContainText("It leaves Needs attention and its reminders pause until then. Renewing it or changing its dates ends the snooze.");
    expect(await tooSmallHitAreas(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
    expect(await filledPrimaryButtons(page)).toEqual(["Snooze until date"]);
    await page.getByRole("button", { name: "1 week", exact: true }).click();
    await expect(status(page)).toHaveText("Snoozed until 17 Jun 2099.");
    await expect(view(page)).not.toContainText("Phone Plan");
    // Not an edit: only the Snooze is written.
    expect(await stored(page, "contracts", "plan")).toEqual({ ...plan, snoozed_until: "2099-06-17", snoozed_for: "contract:2099-06-20:" });

    for (const [title, table, id, key] of [
      ["Kettle", "products", "kettle", "warranty:2099-06-15"],
      ["Work Ute", "vehicles", "ute", "vehicle:2099-06-10::"],
    ]) {
      await snoozeButton(page, title).click();
      await page.getByRole("button", { name: "30 days", exact: true }).click();
      await expect(snoozeButton(page, title)).toHaveCount(0);
      expect(await stored(page, table, id)).toMatchObject({ snoozed_until: "2099-07-10", snoozed_for: key });
    }
  });

  test("a chosen date has to be after today and within a year", async ({ page }) => {
    await open(page, "2099-06-10T08:00:00+10:00", { contracts: [plan] });
    await snoozeButton(page, "Phone Plan").click();
    const submit = page.getByRole("button", { name: "Snooze until date" });
    for (const [date, message] of [
      ["", "Choose a date."],
      ["2099-06-10", "Choose a day after today."],
      ["2099-06-09", "Choose a day after today."],
      ["2100-06-12", "A snooze can run for a year at most (until 11 Jun 2100)."],
    ]) {
      await page.getByLabel("Or until a date").fill(date);
      await submit.click();
      await expect(status(page)).toHaveText(message);
    }
    expect(await stored(page, "contracts", "plan")).toEqual(plan);
    await page.getByLabel("Or until a date").fill("2100-06-11");
    await submit.click();
    await expect(status(page)).toHaveText("Snoozed until 11 Jun 2100.");
  });

  test("a write that fails says so and leaves the record where it was", async ({ page }) => {
    await open(page, "2099-06-10T08:00:00+10:00", { contracts: [plan] });
    await snoozeButton(page, "Phone Plan").click();
    await page.evaluate(() => {
      (window as unknown as { run: unknown }).run = async () => {
        throw new Error("disk full");
      };
    });
    await page.getByRole("button", { name: "1 week", exact: true }).click();
    await expect(status(page)).toHaveText("disk full");
    await expect(page.getByRole("heading", { name: "Snooze Phone Plan" })).toBeVisible();
    expect(await stored(page, "contracts", "plan")).toEqual(plan);
  });

  const snoozedPlan = { ...plan, snoozed_until: "2099-06-17", snoozed_for: "contract:2099-06-20:" };
  for (const [name, now, record, back] of [
    ["the minute before its day", "2099-06-16T23:59:00+10:00", snoozedPlan, false],
    ["midnight on its day", "2099-06-17T00:00:00+10:00", snoozedPlan, true],
    ["a moved end date", "2099-06-12T09:00:00+10:00", { ...snoozedPlan, end_date: "2099-06-21" }, true],
    ["a changed notice period", "2099-06-12T09:00:00+10:00", { ...snoozedPlan, notice_period_days: 5 }, true],
    ["an edit that keeps the dates", "2099-06-12T09:00:00+10:00", { ...snoozedPlan, title: "Phone Plan 2", cost: 5 }, false],
  ] as const) {
    test(`a Snoozed record is ${back ? "back" : "still away"} at ${name}`, async ({ page }) => {
      await open(page, now, { contracts: [record] });
      await expect(snoozeButton(page, record.title)).toHaveCount(back ? 1 : 0);
    });
  }

  test("Needs review stays while Snoozed, and a passed end date doesn't", async ({ page }) => {
    const passed = { ...snoozedPlan, id: "passed", title: "Old Plan", end_date: "2099-06-01", snoozed_for: "contract:2099-06-01:" };
    await open(page, "2099-06-12T09:00:00+10:00", { contracts: [{ ...snoozedPlan, extraction_pending: 1 }, passed] });
    const cards = view(page).locator(".record-card").filter({ hasText: /Phone Plan|Old Plan/ });
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText("Needs review");
  });

  test("a Contract that starts Covering a Vehicle doesn't end its Snooze", async ({ page }) => {
    const vehicle = { ...ute, next_service_due: "2099-06-14", snoozed_until: "2099-06-17", snoozed_for: "vehicle:2099-06-10::2099-06-14" };
    const rego = { ...plan, id: "rego", title: "Rego", category: "REGISTRATION", vehicle_id: "ute", end_date: "2100-06-10" };
    await open(page, "2099-06-12T09:00:00+10:00", { contracts: [rego], vehicles: [vehicle] });
    await expect(view(page)).not.toContainText("Work Ute");
  });

  test("the record says it's Snoozed, stays on Upcoming, and can be Unsnoozed", async ({ page }) => {
    await open(page, "2099-06-12T09:00:00+10:00", { contracts: [snoozedPlan] });
    // Siri's ready-made answer for each day (#542) leaves it out until its day.
    const siri = (day: string) => page.evaluate(`dueSummaryText("${day}", "2099-06-12")`);
    expect(await siri("2099-06-16")).toContain("Nothing is due");
    expect(await siri("2099-06-17")).toContain("Phone Plan");
    await goTo(page, "calendar");
    await expect(view(page).locator(".record-card, .timeline-item").filter({ hasText: "Phone Plan" }).first()).toContainText("Snoozed until 17 Jun 2099");
    await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
    await page.getByRole("button", { name: /Phone Plan/ }).click();
    await expect(view(page)).toContainText("Snoozed until 17 Jun 2099. Its reminders resume then.");
    await expect(snoozeButton(page, "Phone Plan")).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
    await page.getByRole("button", { name: "Unsnooze" }).click();
    await expect(status(page)).toHaveText("Snooze ended.");
    await expect(snoozeButton(page, "Phone Plan")).toBeVisible();
    expect(await stored(page, "contracts", "plan")).toMatchObject({ snoozed_until: null, snoozed_for: null });
  });

  test("reminders before the Snooze's day are dropped, and come back on Unsnooze", async ({ page }) => {
    await open(page, "2099-06-06T08:00:00+10:00", { contracts: [plan] });
    await goTo(page, "reminders");
    await page.getByRole("button", { name: "Enable reminders" }).click();
    await expect.poll(() => reminderDays(page, "plan")).toEqual(["2099-06-06", "2099-06-13", "2099-06-19"]);

    await page.locator(".bottom-nav").getByRole("button", { name: "Dashboard" }).click();
    await snoozeButton(page, "Phone Plan").click();
    await page.getByLabel("Or until a date").fill("2099-06-13");
    await page.getByRole("button", { name: "Snooze until date" }).click();
    await expect(status(page)).toHaveText("Snoozed until 13 Jun 2099.");
    // The one on the day it ends is kept.
    expect(await reminderDays(page, "plan")).toEqual(["2099-06-13", "2099-06-19"]);

    await goTo(page, "reminders");
    await expect(view(page)).toContainText("Snoozed: reminders resume on 13 Jun 2099.");
    await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
    await page.getByRole("button", { name: /Phone Plan/ }).click();
    await page.getByRole("button", { name: "Unsnooze" }).click();
    await expect.poll(() => reminderDays(page, "plan")).toEqual(["2099-06-06", "2099-06-13", "2099-06-19"]);
  });

  test("a backup brings Snoozes back, and one from before Snooze still restores", async ({ page }) => {
    await open(page, "2099-06-12T09:00:00+10:00", { contracts: [snoozedPlan], products: [kettle] });
    await openBackupSettings(page);
    const { text } = await exportBackup(page);
    await page.evaluate(() => {
      const rows = (window as unknown as { __hearthStandaloneTest: SnoozeHarness }).__hearthStandaloneTest.rowsByTable;
      rows.contracts = [];
      rows.products = [];
    });
    await restoreFile(page, text, { password: "correct horse battery" });
    await expect.poll(() => stored(page, "contracts", "plan")).toMatchObject({ snoozed_until: "2099-06-17", snoozed_for: "contract:2099-06-20:" });
    // Its row had no such columns, as in a backup made before Snooze.
    const older = await stored(page, "products", "kettle");
    expect(older).toMatchObject({ description: "Kettle" });
    expect(older?.snoozed_until ?? null).toBeNull();
  });

  // Snoozing changes neither version nor updated_at, so Merge keeps the phone's
  // row on a tie: the backup's Snooze has to be carried over on its own.
  test("a Merge restore brings back a Snooze the phone's own record lost", async ({ page }) => {
    const now = "2099-06-12T09:00:00+10:00";
    const until = "2099-06-17";
    const snoozed = (id: string, extra: Row = {}): Row => ({ ...snoozedPlan, id, title: id, ...extra });
    await open(page, now, {
      contracts: [
        snoozed("lost"), snoozed("phone-has-one"), snoozed("ended", { snoozed_until: "2099-06-12" }), snoozed("dates-moved"),
        snoozed("edited-since"), snoozed("deleted-since"), { ...plan, id: "backup-newer", title: "backup-newer", version: 9 },
      ],
      products: [{ ...kettle, version: 1, snoozed_until: until, snoozed_for: "warranty:2099-06-15" }],
      vehicles: [{ ...ute, version: 1, snoozed_until: until, snoozed_for: "vehicle:2099-06-10::" }],
    });
    await openBackupSettings(page);
    const { text } = await exportBackup(page);
    await page.evaluate(() => {
      const rows = (window as unknown as { __hearthStandaloneTest: SnoozeHarness }).__hearthStandaloneTest.rowsByTable;
      const all = [...rows.contracts, ...rows.products, ...rows.vehicles];
      for (const row of all) Object.assign(row, { snoozed_until: null, snoozed_for: null });
      const row = (id: string) => all.find((candidate) => candidate.id === id)!;
      Object.assign(row("phone-has-one"), { snoozed_until: "2099-06-14", snoozed_for: "contract:2099-06-20:" });
      Object.assign(row("dates-moved"), { end_date: "2099-06-21" });
      Object.assign(row("edited-since"), { version: 4 });
      Object.assign(row("deleted-since"), { deleted_at: "2099-06-11T00:00:00.000Z" });
      Object.assign(row("backup-newer"), { version: 2, snoozed_until: "2099-06-15", snoozed_for: "contract:2099-06-20:" });
    });
    await restoreFile(page, text, { password: "correct horse battery", mode: "merge", confirm: false });
    await expect(status(page)).toContainText("Restored");
    const { contracts, products, vehicles } = await page.evaluate(() => (window as unknown as { __hearthStandaloneTest: SnoozeHarness }).__hearthStandaloneTest.rowsByTable);
    expect(Object.fromEntries([...contracts, ...products, ...vehicles].map((row) => [row.id, row.snoozed_until ?? null]))).toEqual({
      lost: until,
      kettle: until,
      ute: until,
      "phone-has-one": "2099-06-14",
      ended: null,
      "dates-moved": null,
      "edited-since": null,
      "deleted-since": null,
      "backup-newer": "2099-06-15",
    });
    // Still the phone's own row, not an edit.
    expect(contracts.find((row) => row.id === "lost")).toEqual(snoozed("lost"));
  });

  // The real SQL on a real database: this suite's SQLite is a stand-in.
  test("updating an existing install adds the columns, once, and keeps its records", async ({ page }) => {
    const db = createClient({ url: ":memory:" });
    const schema = await page.evaluate("schema") as string;
    const before = schema.replace(/^ {2}(snoozed_(until|for)|last_cost_review_(at|by)) TEXT,\n/gm, "");
    expect(before.length).toBeLessThan(schema.length);
    await db.executeMultiple(before);
    await db.execute("INSERT INTO contracts (id, title, category, provider, end_date, created_at, updated_at) VALUES ('old', 'Old Plan', 'OTHER', 'Telco', '2099-06-20', 'x', 'x')");

    const statements: string[] = [];
    await page.exposeFunction("realSql", async (sql: string, values: string[]) => {
      statements.push(sql);
      return (await db.execute({ sql, args: values })).rows.map((row) => ({ ...row }));
    });
    const upgrade = async () => {
      statements.length = 0;
      await db.executeMultiple(schema);
      await page.evaluate(`(async () => {
        const original = { query, run };
        query = run = (sql, values = []) => realSql(sql, values);
        try { await ensureStandaloneSchema(); } finally { ({ query, run } = original); }
      })()`);
      return statements.filter((sql) => sql.startsWith("ALTER TABLE"));
    };
    expect(await upgrade()).toEqual([
      ...["contracts", "products", "vehicles"].flatMap((table) => [`ALTER TABLE ${table} ADD COLUMN snoozed_until TEXT`, `ALTER TABLE ${table} ADD COLUMN snoozed_for TEXT`]),
      // #243
      "ALTER TABLE contracts ADD COLUMN last_cost_review_at TEXT",
      "ALTER TABLE contracts ADD COLUMN last_cost_review_by TEXT",
    ]);
    expect(await upgrade()).toEqual([]);
    expect({ ...(await db.execute("SELECT title, end_date, snoozed_until, snoozed_for, last_cost_review_at FROM contracts")).rows[0] }).toEqual({ title: "Old Plan", end_date: "2099-06-20", snoozed_until: null, snoozed_for: null, last_cost_review_at: null });
    db.close();
  });

  // #243 - Cost review (ADR 0005), as on the web. Here because it shares the helpers above.
  test.describe("Cost review (#243)", () => {
    const stream = { id: "stream", title: "Streaming", category: "OTHER", provider: "Flix", status: "ACTIVE", renewal_type: "AUTO_RENEW", notice_period_days: null, end_date: null, start_date: "2098-01-01", cost: 20, currency: "AUD", billing_frequency: "MONTHLY", reminder_days_before: "14,7,1", extraction_pending: 0, last_cost_review_at: "2098-11-10", last_cost_review_by: "Alex", created_at: updated_at, updated_at, version: 3 };
    const stillNeeded = (page: ShellPage, title = "Streaming") => page.getByRole("button", { name: `Still needed: ${title}`, exact: true });
    const preference = (page: ShellPage, key: string) =>
      page.evaluate((key) => (window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string> } }).__hearthStandaloneTest.preferences.get(key) ?? null, key);

    test("Still needed answers it from the phone's own day, and Undo puts it back", { tag: "@android" }, async ({ page }) => {
      // 08:00 on 10 June in Brisbane is still 9 June in UTC. Never reviewed and
      // years old, Cloud Storage counts from today, the day Cost reviews came on.
      const cloud = { ...stream, id: "cloud", title: "Cloud Storage", start_date: "2090-01-01", last_cost_review_at: null };
      const local_profile = [{ id: "local", display_name: "Sam", default_currency: "AUD", version: 1 }];
      await open(page, "2099-06-10T08:00:00+10:00", { contracts: [stream, cloud], local_profile });
      await expect(view(page)).toContainText("Cost review overdue by 31 days · $240.00 a year");
      await expect(view(page)).not.toContainText("Cloud Storage");
      expect(await preference(page, "hearth.mobile.costReviewSince")).toBe("2099-06-10");
      expect(await tooSmallHitAreas(page)).toEqual([]);
      expect(await axeViolations(page)).toEqual([]);

      await stillNeeded(page).click();
      await expect(status(page)).toContainText("Marked as still needed.");
      await expect(stillNeeded(page)).toHaveCount(0);
      expect(await stored(page, "contracts", "stream")).toEqual({ ...stream, last_cost_review_at: "2099-06-10", last_cost_review_by: "Sam", updated_at: "2099-06-09T22:00:00.000Z", version: 4 });

      await status(page).getByRole("button", { name: "Undo" }).click();
      await expect(status(page)).toHaveText("Cost review is due again.");
      await expect(stillNeeded(page)).toBeVisible();
      // Exactly as it was, so a slip and its Undo are not two edits.
      expect(await stored(page, "contracts", "stream")).toEqual(stream);
    });

    test("Undo is refused once the Contract has changed, and a failed write says so", async ({ page }) => {
      await open(page, "2099-06-10T08:00:00+10:00", { contracts: [stream] });
      await stillNeeded(page).click();
      await expect(status(page)).toContainText("Marked as still needed.");
      await page.evaluate(() => {
        const row = (window as unknown as { __hearthStandaloneTest: SnoozeHarness }).__hearthStandaloneTest.rowsByTable.contracts[0];
        row.version = Number(row.version) + 1;
      });
      await status(page).getByRole("button", { name: "Undo" }).click();
      await expect(status(page)).toHaveText("That review can't be undone any more.");
      expect(await stored(page, "contracts", "stream")).toMatchObject({ last_cost_review_at: "2099-06-10", last_cost_review_by: null, version: 5 });

      await open(page, "2099-06-10T08:00:00+10:00", { contracts: [stream] });
      await page.evaluate(() => {
        (window as unknown as { run: unknown }).run = async () => {
          throw new Error("disk full");
        };
      });
      await stillNeeded(page).click();
      await expect(status(page)).toHaveText("disk full");
      await expect(stillNeeded(page)).toBeVisible();
      expect(await stored(page, "contracts", "stream")).toEqual(stream);
    });

    test("Still needed is refused once the Contract has no Cost review (#1204)", async ({ page }) => {
      await open(page, "2099-06-10T08:00:00+10:00", { contracts: [stream] });
      await expect(stillNeeded(page)).toBeVisible();
      // Changed since the screen was drawn.
      await page.evaluate(() => {
        const row = (window as unknown as { __hearthStandaloneTest: SnoozeHarness }).__hearthStandaloneTest.rowsByTable.contracts[0];
        row.status = "CANCELLED";
      });
      await stillNeeded(page).click();
      await expect(status(page)).toHaveText("This contract has no cost review.");
      expect(await stored(page, "contracts", "stream")).toEqual({ ...stream, status: "CANCELLED" });
    });

    test("the Contract offers both answers, and Mark as cancelled ends its Cost reviews", async ({ page }) => {
      await open(page, "2099-06-10T08:00:00+10:00", { contracts: [stream] });
      await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
      await page.getByRole("button", { name: /Streaming/ }).first().click();
      await expect(view(page)).toContainText("Last reviewed 10 Nov 2098 by Alex");
      await expect(stillNeeded(page)).toBeVisible();
      page.once("dialog", (dialog) => dialog.accept());
      await page.getByRole("button", { name: "Mark as cancelled" }).click();
      await expect(status(page)).toHaveText("Marked as cancelled.");
      await expect(stillNeeded(page)).toHaveCount(0);
      expect(await stored(page, "contracts", "stream")).toMatchObject({ status: "CANCELLED", last_cost_review_at: "2098-11-10" });
    });

    test("the setting switches Cost reviews off and on, and a shorter interval starts from today", async ({ page }) => {
      const fresh = { ...stream, id: "fresh", title: "Music", start_date: "2099-01-01", last_cost_review_at: null };
      await open(page, "2099-06-10T08:00:00+10:00", { contracts: [stream, fresh] });
      await goTo(page, "reminders");
      const every = page.getByLabel("Review recurring costs every");
      await expect(every).toHaveValue("6");
      await every.selectOption("off");
      await page.getByRole("button", { name: "Save cost reviews" }).click();
      await expect(status(page)).toHaveText("Cost reviews switched off.");
      await expect(view(page)).not.toContainText("Cost review overdue");

      // On again, three days later: never-reviewed Music counts from that day.
      await page.clock.setFixedTime(new Date("2099-06-13T08:00:00+10:00"));
      await page.getByLabel("Review recurring costs every").selectOption("3");
      await page.getByRole("button", { name: "Save cost reviews" }).click();
      await expect(status(page)).toHaveText("Cost reviews saved.");
      expect(await preference(page, "hearth.mobile.costReviewSince")).toBe("2099-06-13");
      expect(await preference(page, "hearth.mobile.costReviewMonths")).toBe("3");
      // Reviewed in November, Streaming is Overdue at three months; Music is asked in September.
      await expect(view(page)).toContainText("Due 10 Feb 2099. This date has passed.");
      await expect(view(page)).toContainText("Due 13 Sep 2099");
    });

    test("it reminds on the phone, and Still needed moves the reminders on", async ({ page }) => {
      await open(page, "2099-06-06T08:00:00+10:00", { contracts: [{ ...stream, last_cost_review_at: "2098-12-20" }] });
      await goTo(page, "reminders");
      await page.getByRole("button", { name: "Enable reminders" }).click();
      await expect.poll(() => reminderDays(page, "stream")).toEqual(["2099-06-06", "2099-06-13", "2099-06-19"]);
      const bodies = await page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { scheduledNotifications: { body: string }[] } }).__hearthStandaloneTest.scheduledNotifications.map((n) => n.body));
      expect(bodies).toContain("Up for a cost review on 20 Jun 2099 (14 days to go). It renews automatically, so check that it's still needed.");

      await page.locator(".bottom-nav").getByRole("button", { name: "Dashboard" }).click();
      await stillNeeded(page).click();
      await expect(status(page)).toContainText("Marked as still needed.");
      await expect.poll(() => reminderDays(page, "stream")).toEqual(["2099-11-22", "2099-11-29", "2099-12-05"]);
    });

    test("an answer whose reminders can't be rescheduled says so, and is still saved", async ({ page }) => {
      await open(page, "2099-06-10T08:00:00+10:00", { contracts: [stream] });
      await goTo(page, "reminders");
      await page.getByRole("button", { name: "Enable reminders" }).click();
      await expect.poll(() => reminderDays(page, "stream")).not.toBeNull();
      await page.evaluate(() => {
        (window as unknown as { syncLocalReminders: unknown }).syncLocalReminders = async () => {
          throw new Error("no permission");
        };
      });
      await page.locator(".bottom-nav").getByRole("button", { name: "Dashboard" }).click();
      await stillNeeded(page).click();
      await expect(status(page)).toContainText("Marked as still needed, but reminders could not be rescheduled.");
      expect(await stored(page, "contracts", "stream")).toMatchObject({ last_cost_review_at: "2099-06-10" });
    });

    test("a stored setting that can't be read falls back to six months from today", async ({ page }) => {
      await open(page, "2099-06-10T08:00:00+10:00", { contracts: [stream] });
      const read = (months: string, since: string) =>
        page.evaluate(async ([months, since]) => {
          const { preferences } = (window as unknown as { __hearthStandaloneTest: { preferences: Map<string, string> } }).__hearthStandaloneTest;
          preferences.set("hearth.mobile.costReviewMonths", months);
          preferences.set("hearth.mobile.costReviewSince", since);
          return (window as unknown as { loadCostReviewSetting: () => Promise<{ intervalMonths: number; since: string } | null> }).loadCostReviewSetting();
        }, [months, since]);
      for (const months of ["abc", "0", "121", "1.5"]) expect(await read(months, "2099-01-01")).toMatchObject({ intervalMonths: 6, since: "2099-01-01" });
      expect(await read("12", "2099-02-31")).toMatchObject({ intervalMonths: 12, since: "2099-06-10" });
      expect(await read("off", "2099-01-01")).toBeNull();
    });

    test("a backup brings the last Cost review and the setting back", async ({ page }) => {
      await open(page, "2099-06-10T09:00:00+10:00", { contracts: [stream] });
      await goTo(page, "reminders");
      await page.getByLabel("Review recurring costs every").selectOption("off");
      await page.getByRole("button", { name: "Save cost reviews" }).click();
      await expect(status(page)).toHaveText("Cost reviews switched off.");
      await openBackupSettings(page);
      const { text } = await exportBackup(page);
      await page.evaluate(() => {
        const harness = (window as unknown as { __hearthStandaloneTest: SnoozeHarness & { preferences: Map<string, string> } }).__hearthStandaloneTest;
        harness.rowsByTable.contracts = [];
        harness.preferences.delete("hearth.mobile.costReviewMonths");
      });
      await restoreFile(page, text, { password: "correct horse battery" });
      await expect.poll(() => stored(page, "contracts", "stream")).toMatchObject({ last_cost_review_at: "2098-11-10" });
      // Still off, not back on at the default.
      expect(await preference(page, "hearth.mobile.costReviewMonths")).toBe("off");
      await page.locator(".bottom-nav").getByRole("button", { name: "Dashboard" }).click();
      await expect(stillNeeded(page)).toHaveCount(0);
    });
  });
});

test.describe("standalone native controls (#950)", () => {
  const nativeCalls = (page: ShellPage) =>
    page.evaluate(() => (window as unknown as { __hearthStandaloneTest: { nativeCalls: { plugin: string; options: unknown }[] } }).__hearthStandaloneTest.nativeCalls);
  const deleteBroadbandPlan = async (page: ShellPage) => {
    await openBroadbandPlan(page);
    await page.locator('button[data-delete-record="contracts"][data-id="contract-1"]').click();
  };
  const question = { title: 'Delete "Broadband Plan"?', message: "Its documents are kept for 30 days, then their files are deleted." };

  test("an iPhone confirms a delete on an action sheet with the destructive choice marked", async ({ page }) => {
    let browserDialogs = 0;
    page.on("dialog", (dialog) => {
      browserDialogs += 1;
      void dialog.dismiss();
    });
    await reloadWithTestFlags(page, { "hearth-test-native-confirm": "cancel" });
    await deleteBroadbandPlan(page);
    await expect.poll(() => nativeCalls(page)).toEqual([
      {
        plugin: "ActionSheet",
        options: {
          ...question,
          options: [
            { title: "Delete", style: "DESTRUCTIVE" },
            { title: "Cancel", style: "CANCEL" },
          ],
        },
      },
    ]);
    // Cancel keeps the record, and nothing is felt.
    await expect(page.locator('button[data-delete-record="contracts"]')).toBeVisible();
    await expect(page.locator("#standalone-status")).toBeHidden();

    await reloadWithTestFlags(page, { "hearth-test-native-confirm": "accept" });
    await deleteBroadbandPlan(page);
    await expect(page.locator("#standalone-status")).toContainText("Deleted.");
    expect((await nativeCalls(page)).at(-1)).toEqual({ plugin: "Haptics", options: { type: "SUCCESS" } });
    expect(browserDialogs).toBe(0);
  });

  test("an Android phone confirms a delete in a dialog, and a refusal deletes nothing", async ({ page }) => {
    await reloadWithTestFlags(page, { "hearth-test-native-confirm": "cancel", "hearth-test-platform": "android" });
    await deleteBroadbandPlan(page);
    await expect.poll(() => nativeCalls(page)).toEqual([{ plugin: "Dialog", options: { ...question, okButtonTitle: "Delete", cancelButtonTitle: "Cancel" } }]);
    await expect(page.locator('button[data-delete-record="contracts"]')).toBeVisible();
    expect((await shellTestState(page)).runs.filter((run) => run.statement.includes("deleted_at = ?"))).toEqual([]);
  });

  test("a save is felt, and a phone that can't play it still saves", async ({ page }) => {
    const saveProfile = async () => {
      await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
      await page.locator('#mobile-view button[data-nav="settings"]').click();
      await page.locator("form[data-save-local-profile]").getByRole("button", { name: "Save profile" }).click();
      await expect(page.locator("#standalone-status")).toContainText("Local profile saved");
    };
    await saveProfile();
    expect(await nativeCalls(page)).toEqual([{ plugin: "Haptics", options: { type: "SUCCESS" } }]);

    await reloadWithTestFlags(page, { "hearth-test-haptics": "error" });
    await saveProfile();
    expect(await nativeCalls(page)).toHaveLength(1);
  });

  test("no button is labelled with a typed glyph, and Back is drawn as the platform draws it", async ({ page }) => {
    const glyphLabels = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("button")]
          .filter((button) => button.getClientRects().length > 0)
          .map((button) => (button.textContent ?? "").trim())
          .filter((label) => !/[\p{L}\p{N}]/u.test(label)),
      );
    const back = page.locator("#back-button");
    expect(await glyphLabels()).toEqual([]);
    await openBroadbandPlan(page);
    expect(await glyphLabels()).toEqual([]);
    await expect(back).toHaveText("Back");
    await expect(back.locator(".back-chevron")).toBeVisible();
    await expect(back.locator(".back-arrow")).toBeHidden();
    expect(await tooSmallHitAreas(page)).toEqual([]);

    await reloadWithTestFlags(page, { "hearth-test-platform": "android" });
    await openBroadbandPlan(page);
    await expect(back).toHaveAccessibleName("Back");
    await expect(back.locator(".back-arrow")).toBeVisible();
    await expect(back.locator(".back-chevron")).toBeHidden();
    await expect(back.locator("span")).toBeHidden();
    expect(await tooSmallHitAreas(page)).toEqual([]);
    await back.click();
    await expect(page.locator("#view-title")).toHaveText("Contracts");
  });

  test("a file is chosen with a styled button that names the chosen file", { tag: "@android" }, async ({ page }) => {
    await openBackupSettings(page);
    const field = page.locator("form[data-import-standalone-backup-form] .file-field");
    const input = field.locator('input[type="file"]');
    await expect(field.locator(".file-picker-button")).toHaveText("Choose file");
    await expect(field.locator("[data-file-name]")).toHaveText("No file chosen");
    // The browser's own control is still the field, but isn't what is seen.
    await expect(input).toHaveCSS("opacity", "0");
    await expect(input).toHaveAccessibleName("Backup file");
    // A long name is cut short, not pushed off the side of the screen.
    const name = `family-backup-${"long-".repeat(12)}name.hearthbackup`;
    await input.setInputFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from("x") });
    await expect(field.locator("[data-file-name]")).toHaveText(name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await input.setInputFiles([]);
    await expect(field.locator("[data-file-name]")).toHaveText("No file chosen");
    expect(await tooSmallHitAreas(page)).toEqual([]);
  });

  test("a second tap while the sheet is open asks nothing more, and deletes once", async ({ page }) => {
    await reloadWithTestFlags(page, { "hearth-test-native-confirm": "hold" });
    await openBroadbandPlan(page);
    const button = page.locator('button[data-delete-record="contracts"][data-id="contract-1"]');
    await button.click();
    await button.click();
    await expect.poll(async () => (await nativeCalls(page)).length).toBe(1);
    await page.evaluate(() => (window as unknown as { __hearthAnswerConfirm: (index: number) => void }).__hearthAnswerConfirm(0));
    await expect(page.locator("#standalone-status")).toContainText("Deleted.");
    expect((await nativeCalls(page)).map((call) => call.plugin)).toEqual(["ActionSheet", "Haptics"]);
  });

  test("a sheet that can't open says so, and deletes nothing", async ({ page }) => {
    await reloadWithTestFlags(page, { "hearth-test-native-confirm": "error" });
    await deleteBroadbandPlan(page);
    await expect(page.locator("#standalone-status")).toContainText("The sheet could not open");
    await expect(page.locator('button[data-delete-record="contracts"]')).toBeVisible();
  });

  test("a phone that can't open its data still offers Switch mode", async ({ page }) => {
    const url = new URL(page.url());
    url.searchParams.set("hearth-test-query-error", "SELECT");
    await page.goto(url.toString());
    await page.getByRole("button", { name: "Use on this device" }).click();
    await expect(page.locator("#standalone-status")).toContainText("Bridge timed out");
    await page.locator("#mobile-view").getByRole("button", { name: "Switch mode" }).click();
    await expect(page.locator("#mode-screen")).toBeVisible();
  });

  test("a scan takes the chosen file's place in the picker", async ({ page }) => {
    await withHearthScan(page);
    await page.getByRole("button", { name: "Contract", exact: true }).click();
    const form = page.locator("form[data-save-type='contracts']");
    await form.locator('input[type="file"]').setInputFiles({ name: "lease.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7") });
    await expect(form.locator("[data-file-name]")).toHaveText("lease.pdf");
    await form.getByRole("button", { name: "Scan with camera" }).click();
    await expect(form.locator("[data-file-name]")).toHaveText(/^Scan \d{4}-\d{2}-\d{2}\.pdf$/);
  });

  test("a control shows that it is being pressed", async ({ page }) => {
    const pressed = async (selector: string, property: string) => {
      const target = page.locator(selector).first();
      const before = await target.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
      const box = (await target.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      const during = await target.evaluate((el, name) => getComputedStyle(el).getPropertyValue(name), property);
      // Let go somewhere else, so nothing is tapped.
      await page.mouse.move(1, 1);
      await page.mouse.up();
      return { before, during };
    };
    expect(await pressed('.nav-item[data-nav="more"]', "opacity")).toEqual({ before: "1", during: "0.6" });
    await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
    const row = await pressed('.record-card[data-id="contract-1"]', "background-color");
    expect(row.during).not.toBe(row.before);
    // A card that isn't a control stays as it is.
    await page.locator(".bottom-nav").getByRole("button", { name: "More" }).click();
    await page.locator('#mobile-view button[data-nav="settings"]').click();
    const card = await pressed("article.record-card", "background-color");
    expect(card.during).toBe(card.before);
  });
});

// #621: the shell's text follows the phone's text-size setting. iOS gives the
// page's root its body size (`font: -apple-system-body`), which no browser
// here understands, so these tests set the root's size as iOS would: 1.35x is
// its largest standard size (23px against 17px) and 2x is WCAG 1.4.4's 200%.
// Android enlarges the text itself, which no test can switch on: the runs
// tagged @android check Android's styling under the same root sizes.
test.describe("text follows the phone's text-size setting (#621)", () => {
  const setTextScale = async (page: ShellPage, scale: number) => {
    await page.evaluate((size) => {
      document.documentElement.style.fontSize = `${size}px`;
      // Two frames, for the room under the page to follow the taller tab bar.
      return new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, 16 * scale);
  };
  const fontSize = (page: ShellPage, selector: string) =>
    page.locator(selector).first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

  // What is cut off, pushed off the side of the screen or covered by the tab bar.
  const layoutProblems = (page: ShellPage) =>
    page.evaluate(() => {
      const problems: string[] = [];
      const name = (el: Element) => `${el.tagName.toLowerCase()}.${el.className} "${(el.textContent ?? "").trim().slice(0, 30)}"`;
      const width = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > width) problems.push("the page scrolls sideways");
      const screen = document.querySelector("#standalone-screen")!;
      for (const el of screen.querySelectorAll<HTMLElement>("*")) {
        const box = el.getBoundingClientRect();
        if (!box.width || !box.height || getComputedStyle(el).visibility === "hidden") continue;
        // A row of chips or actions scrolls sideways by design.
        const scroller = el.closest<HTMLElement>(".chips, .actions:not(.actions-wrap)");
        if (!(scroller && scroller !== el) && (box.left < -0.5 || box.right > width + 0.5)) problems.push(`off screen: ${name(el)}`);
        // A file's name is cut short with an ellipsis on purpose, and a field scrolls its own value.
        if (el.matches(".file-picker-name, .sr-only, input, select, textarea") || el === scroller) continue;
        const style = getComputedStyle(el);
        if (style.overflowX !== "visible" && el.scrollWidth > el.clientWidth + 1) problems.push(`cut off: ${name(el)}`);
        if (style.overflowY !== "visible" && el.scrollHeight > el.clientHeight + 1) problems.push(`cut off: ${name(el)}`);
      }
      // The header's Back and title sit side by side.
      const [back, title] = [document.querySelector("#back-button")!.getBoundingClientRect(), document.querySelector("#view-title")!.getBoundingClientRect()];
      if (back.width && title.left < back.right - 0.5) problems.push("the title runs under Back");
      // The end of the page clears the tab bar.
      window.scrollTo(0, document.documentElement.scrollHeight);
      const rows = document.querySelectorAll("#mobile-view > *");
      const barTop = document.querySelector(".bottom-nav")!.getBoundingClientRect().top;
      if (rows[rows.length - 1].getBoundingClientRect().bottom > barTop) problems.push("the tab bar covers the end of the page");
      window.scrollTo(0, 0);
      return problems;
    });

  for (const [width, scale] of [[393, 1.35], [393, 2], [360, 2]] as const) {
    test(`text is ${scale}x bigger at ${width}px, and nothing is cut off or covered`, { tag: "@android" }, async ({ page }) => {
      await page.setViewportSize({ width, height: 760 });
      const nav = page.locator(".bottom-nav");
      await setTextScale(page, scale);
      const check = async (screen: string) => {
        expect(await layoutProblems(page), screen).toEqual([]);
        expect(await tooSmallHitAreas(page), screen).toEqual([]);
      };

      await expect(page.locator("#view-title")).toHaveText("Dashboard");
      expect(await fontSize(page, "#view-title")).toBeCloseTo(20 * scale, 1);
      expect(await fontSize(page, ".card-meta")).toBeCloseTo(12 * scale, 1);
      // A tab's label grows to 14px and no further, so the five names fit.
      expect(await fontSize(page, ".nav-item")).toBe(14);
      await check("Dashboard");

      await nav.getByRole("button", { name: "Contracts" }).click();
      expect(await fontSize(page, ".chip")).toBeCloseTo(13 * scale, 1);
      await check("Contracts");
      await page.getByRole("button", { name: /Broadband Plan/ }).click();
      await expect(page.getByRole("button", { name: "Copy Contract number" })).toBeVisible();
      expect(await fontSize(page, ".detail-label")).toBeCloseTo(12 * scale, 1);
      await check("Contract");
      await page.locator("#mobile-view").getByRole("button", { name: "Edit", exact: true }).click();
      await expect(page.locator("#mobile-view form")).toBeVisible();
      expect(await fontSize(page, "#mobile-view input")).toBeCloseTo(16 * scale, 1);
      expect(await fontSize(page, "#mobile-view label")).toBeCloseTo(13 * scale, 1);
      await check("Edit contract");

      await nav.getByRole("button", { name: "More" }).click();
      await expect(page.locator("#view-title")).toHaveText("More");
      await check("More");
      await page.locator('#mobile-view button[data-nav="calendar"]').click();
      await expect(page.locator("#view-title")).toHaveText("Upcoming");
      await check("Upcoming");
      await page.locator("#back-button").click();
      await page.locator('#mobile-view button[data-nav="settings"]').click();
      await expect(page.locator("#view-title")).toHaveText("Settings");
      await check("Settings");
    });
  }

  test("text stops growing at twice its normal size", async ({ page }) => {
    await setTextScale(page, 3.12);
    expect(await fontSize(page, "#view-title")).toBe(40);
    expect(await fontSize(page, ".card-meta")).toBe(24);
  });

  test("the first screens grow with the text too", async ({ page }) => {
    await page.goto(shellUrl);
    await setTextScale(page, 2);
    expect(await fontSize(page, "#mode-screen h1")).toBeCloseTo(44, 1);
    expect(await fontSize(page, "#mode-screen .hint")).toBeCloseTo(28, 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    await page.getByRole("button", { name: "Connect to my server" }).click();
    expect(await fontSize(page, "#server-url")).toBeCloseTo(32, 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
  });

  // Every visible element's text size and box, on the screens a person sees first.
  const everySize = async (page: ShellPage) => {
    const sizes: Record<string, string[]> = {};
    const read = async (screen: string) => {
      sizes[screen] = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("body *")]
          .filter((el) => el.getBoundingClientRect().height > 0)
          .map((el) => {
            const box = el.getBoundingClientRect();
            return `${el.tagName} ${getComputedStyle(el).fontSize} ${box.width.toFixed(1)}x${box.height.toFixed(1)}`;
          }),
      );
    };
    const nav = page.locator(".bottom-nav");
    await nav.getByRole("button", { name: "Dashboard" }).click();
    await expect(page.locator("#view-title")).toHaveText("Dashboard");
    await read("Dashboard");
    await nav.getByRole("button", { name: "Contracts" }).click();
    await page.getByRole("button", { name: /Broadband Plan/ }).click();
    await expect(page.getByRole("button", { name: "Copy Contract number" })).toBeVisible();
    await read("Contract");
    await nav.getByRole("button", { name: "More" }).click();
    await expect(page.locator("#view-title")).toHaveText("More");
    await page.locator('#mobile-view button[data-nav="settings"]').click();
    await expect(page.locator("#view-title")).toHaveText("Settings");
    await read("Settings");
    return sizes;
  };

  test("with iOS's default text size, every size is the one in the stylesheet", async ({ page }) => {
    const plain = await everySize(page);
    expect(plain.Dashboard.length).toBeGreaterThan(30);
    expect(await fontSize(page, "#view-title")).toBe(20);
    expect(await fontSize(page, ".nav-item")).toBe(12);
    expect(await fontSize(page, ".hero-card p, p.muted")).toBe(16);
    // The root as iOS sets it at its default: 17px, and a unit of a 17th.
    await page.addStyleTag({ content: "html { font-size: 17px; --text-unit: min(calc(1rem / 17), 2px); }" });
    expect(await everySize(page)).toEqual(plain);
  });

  for (const width of [320, 360]) {
    test(`Quick add stays three equal buttons to a row at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      const boxes = await page.locator(".grid-3 > button").evaluateAll((buttons) => buttons.map((el) => el.getBoundingClientRect()).map((box) => ({ top: box.top, width: box.width })));
      expect(boxes.length).toBeGreaterThanOrEqual(3);
      expect(new Set(boxes.map((box) => box.width.toFixed(1))).size).toBe(1);
      const rows = [...new Set(boxes.map((box) => box.top))];
      expect(rows.length).toBe(Math.ceil(boxes.length / 3));
      expect(boxes.filter((box) => box.top === rows[0])).toHaveLength(3);
    });
  }

  test("a field's text stays at 16px with small text, so iOS doesn't zoom in on it", async ({ page }) => {
    await setTextScale(page, 14 / 17);
    await page.locator(".bottom-nav").getByRole("button", { name: "Contracts" }).click();
    await page.getByRole("button", { name: /Broadband Plan/ }).click();
    await page.locator("#mobile-view").getByRole("button", { name: "Edit", exact: true }).click();
    expect(await fontSize(page, "#mobile-view input")).toBe(16);
    expect(await fontSize(page, "#mobile-view label")).toBeLessThan(13);
  });
});

// ---- A file sent to Hearth from another app (#1112) -----------------------

type SharedFileTest = {
  sharedFileCalls: string[];
  shareFile: (name: string) => void;
  sharedFileStillWaiting: () => void;
  failSharedFileClear: (fail: boolean) => void;
};

function sharedFileCalls(page: import("@playwright/test").Page) {
  return page.evaluate(() => (window as Window & { __hearthStandaloneTest?: SharedFileTest }).__hearthStandaloneTest?.sharedFileCalls ?? []);
}

async function inboxInserts(page: import("@playwright/test").Page) {
  return (await standaloneRuns(page)).filter((run) => run.statement.includes("INSERT INTO inbox_documents"));
}

test("a file sent to Hearth before it opens lands in the Inbox", async ({ page }) => {
  await reloadWithTestFlags(page, { "hearth-test-shared-file": "pdf" });

  await expect(page.locator("#standalone-status")).toContainText("warranty.pdf added to the Inbox.");
  await expect(page.locator("#view-title")).toHaveText("Documents");
  await expect(page.locator("[data-file-inbox-id]")).toHaveCount(1);
  const inserts = await inboxInserts(page);
  expect(inserts).toHaveLength(1);
  expect(inserts[0].values).toEqual(expect.arrayContaining(["warranty.pdf", "application/pdf", "NEEDS_REVIEW"]));
  // Forgotten once it is stored, and not asked for again without a new share.
  expect(await sharedFileCalls(page)).toEqual(["pending", "clear"]);
});

test("a file sent to Hearth while it is open lands in the Inbox, and leaves a half-filled form alone", async ({ page }) => {
  await reloadWithTestFlags(page, { "hearth-test-shared-file": "none" });
  expect(await inboxInserts(page)).toHaveLength(0);
  await page.getByRole("button", { name: "Contract", exact: true }).click();
  await page.locator("form[data-save-type='contracts'] input[name='title']").fill("Half typed");

  await page.evaluate(() => (window as Window & { __hearthStandaloneTest?: SharedFileTest }).__hearthStandaloneTest?.shareFile("pdf"));

  await expect(page.locator("#standalone-status")).toContainText("warranty.pdf added to the Inbox.");
  expect(await inboxInserts(page)).toHaveLength(1);
  await expect(page.locator("form[data-save-type='contracts'] input[name='title']")).toHaveValue("Half typed");
});

test("a file sent to Hearth that is too large is refused and forgotten", async ({ page }) => {
  await reloadWithTestFlags(page, { "hearth-test-shared-file": "too-large" });

  await expect(page.locator("#standalone-status")).toContainText("That file is too large (15MB max). Nothing was added.");
  expect(await inboxInserts(page)).toHaveLength(0);
  expect(await sharedFileCalls(page)).toEqual(["pending", "clear"]);
});

test("a file sent to Hearth whose contents aren't a supported type is refused and forgotten", async ({ page }) => {
  await reloadWithTestFlags(page, { "hearth-test-shared-file": "not-a-document" });

  await expect(page.locator("#standalone-status")).toContainText("That file's contents don't match a supported format.");
  expect(await inboxInserts(page)).toHaveLength(0);
  expect(await sharedFileCalls(page)).toEqual(["pending", "clear"]);
});

test("an empty file sent to Hearth is refused and forgotten", async ({ page }) => {
  await reloadWithTestFlags(page, { "hearth-test-shared-file": "empty" });

  await expect(page.locator("#standalone-status")).toContainText("Hearth couldn't read the file that was sent to it. Nothing was added.");
  expect(await inboxInserts(page)).toHaveLength(0);
  expect(await sharedFileCalls(page)).toEqual(["pending", "clear"]);
});

test("a file sent to Hearth waits on the mode picker", async ({ page }) => {
  const url = new URL(page.url());
  url.searchParams.set("hearth-test-shared-file", "pdf");
  await page.goto(url.toString());
  await expect(page.getByRole("button", { name: "Use on this device" })).toBeVisible();
  await page.evaluate(() => (window as Window & { __hearthStandaloneTest?: SharedFileTest }).__hearthStandaloneTest?.shareFile("pdf"));

  expect(await sharedFileCalls(page)).toEqual([]);

  await page.getByRole("button", { name: "Use on this device" }).click();
  await expect(page.locator("#standalone-status")).toContainText("warranty.pdf added to the Inbox.");
});

test("a second file sent to Hearth while the first is being added is added too", async ({ page }) => {
  await reloadWithTestFlags(page, { "hearth-test-shared-file": "two" });

  await expect.poll(async () => (await inboxInserts(page)).length).toBe(2);
  expect(await sharedFileCalls(page)).toEqual(["pending", "clear", "pending", "clear"]);
});

// Connected mode: the server's pages upload it (src/lib/nativeShare.ts).
test("connected mode leaves a file sent to Hearth for the server's pages", async ({ page }) => {
  const url = new URL(page.url());
  url.searchParams.set("hearth-test-shared-file", "pdf");
  await page.goto(url.toString());
  await page.locator("#choose-connected").click();
  await expect(page.locator("#connected-screen")).toBeVisible();
  // openConnected() has finished once it has saved the mode.
  await expect.poll(() => page.evaluate(() => localStorage.getItem("hearth.mobile.runtimeMode"))).toBe("connected");
  expect(await sharedFileCalls(page)).toEqual([]);
});

// Hermes review of #1113: the native copy is the only one once the sender's
// is gone, so it is kept until the Inbox has the file.
test("a file sent to Hearth that couldn't be saved is kept and added on the next try, once", async ({ page }) => {
  // Launch asks once and finds nothing.
  await reloadWithTestFlags(page, { "hearth-test-shared-file": "none" });
  const shell = () => (window as Window & { __hearthStandaloneTest?: SharedFileTest }).__hearthStandaloneTest;
  await page.evaluate(() => localStorage.setItem("hearth-test-inbox-write-error", "1"));

  await page.evaluate((read) => new Function(`return (${read})()`)()?.shareFile("pdf"), shell.toString());
  await expect(page.locator("#standalone-status")).toContainText("warranty.pdf couldn't be added to the Inbox (Disk full). Hearth will try again when it next opens.");
  expect(await inboxInserts(page)).toHaveLength(0);
  expect(await sharedFileCalls(page)).toEqual(["pending", "pending"]);

  await page.evaluate(() => localStorage.removeItem("hearth-test-inbox-write-error"));
  await page.evaluate((read) => new Function(`return (${read})()`)()?.sharedFileStillWaiting(), shell.toString());
  await expect(page.locator("#standalone-status")).toContainText("warranty.pdf added to the Inbox.");
  expect(await inboxInserts(page)).toHaveLength(1);
  expect(await sharedFileCalls(page)).toEqual(["pending", "pending", "pending", "clear"]);
});

test("a file sent to Hearth that was added but couldn't be forgotten isn't added twice", async ({ page }) => {
  // Launch asks once and finds nothing.
  await reloadWithTestFlags(page, { "hearth-test-shared-file": "none" });
  const shell = () => (window as Window & { __hearthStandaloneTest?: SharedFileTest }).__hearthStandaloneTest;
  await page.evaluate((read) => {
    const test = new Function(`return (${read})()`)();
    test.failSharedFileClear(true);
    test.shareFile("pdf");
  }, shell.toString());
  await expect.poll(async () => (await inboxInserts(page)).length).toBe(1);
  await expect.poll(() => sharedFileCalls(page)).toEqual(["pending", "pending", "clear"]);

  await page.evaluate((read) => {
    const test = new Function(`return (${read})()`)();
    test.failSharedFileClear(false);
    test.sharedFileStillWaiting();
  }, shell.toString());
  await expect.poll(() => sharedFileCalls(page)).toEqual(["pending", "pending", "clear", "pending", "clear"]);
  expect(await inboxInserts(page)).toHaveLength(1);
});
