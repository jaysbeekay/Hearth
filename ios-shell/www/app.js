// Shipped Capacitor shell for iOS and Android.
//
// Connected mode still hands off to the user's self-hosted Hearth server.
// Standalone mode is a native-device local app backed by encrypted SQLite and
// app-private file storage. Keep the standalone UI/data behavior in this live
// entrypoint until the mobile shell is generated from shared app components.
const { Capacitor } = window;
const Plugins = Capacitor?.Plugins ?? {};
const ServerConfig = Plugins.ServerConfig;
const SQLite = Plugins.CapacitorSQLite;
const Filesystem = Plugins.Filesystem;
const Preferences = Plugins.Preferences;
const LocalNotifications = Plugins.LocalNotifications;
const Purchases = Plugins.Purchases;
const Share = Plugins.Share;
// ios/App/App/SecureClipboardPlugin.swift and its Android counterpart.
const SecureClipboard = Plugins.SecureClipboard;
// iOS only (#492): marks the standalone file folders as excluded from iCloud
// and Finder device backups. Android needs nothing: allowBackup is false.
const BackupExclusion = Plugins.BackupExclusion;
// ios-shell/www/backup-format.js, loaded before this file.
const BackupFormat = window.HearthBackupFormat;
// ios-shell/www/assistant-questions.js, loaded before this file.
const AssistantQuestions = window.HearthAssistantQuestions;
// On-device document scanning and text recognition: a local native plugin
// (ios/App/App/HearthScanPlugin.swift — VisionKit, Vision, PDFKit;
// android/.../HearthScanPlugin.java — ML Kit). Nothing leaves the phone.
// Absent outside the native apps, so every caller treats it as optional.
const HearthScan = Plugins.HearthScan;
const Intents = Plugins.Intents;
// A file sent to Hearth from another app (HearthSharePlugin, #1112).
const HearthShare = Plugins.HearthShare;
const AppLifecycle = Plugins.App;
// ios/App/App/AppLockPlugin.swift and its Android counterpart (#841).
const AppLock = Plugins.AppLock;
// #950: native confirmations and haptics. Absent outside the native apps.
const Dialog = Plugins.Dialog;
const ActionSheet = Plugins.ActionSheet;
const Haptics = Plugins.Haptics;
// style.css draws the Back button as each platform does.
document.documentElement.dataset.platform = Capacitor?.getPlatform?.() ?? "web";

// RevenueCat public SDK keys — safe to embed client-side (same class of key
// as a Stripe publishable key). See docs/mobile/revenuecat.md for the
// dashboard setup steps and key rotation.
const REVENUECAT_API_KEY_IOS = "appl_GWwsCtugRTtWUOtifcguEeJXnUH";
const REVENUECAT_API_KEY_ANDROID = "goog_qWXMNlhAWFOPaVIRACsZcqcjEYe";
const STANDALONE_ENTITLEMENT_ID = "standalone_mode";
const STANDALONE_PRODUCT_ID = "standalone_unlock";

const DB = "hearth_standalone";
const ENCRYPTED_MODE = "secret";
const ENCRYPT_EXISTING_MODE = "encryption";
const MODE_KEY = "hearth.mobile.runtimeMode";
const LAST_ATTEMPT_KEY = "lastConnectAttempt";
const LOCAL_REMINDERS_KEY = "hearth.mobile.localRemindersEnabled";
const SCHEDULED_REMINDERS_KEY = "hearth.mobile.scheduledReminderIds";
// #898 — set while the phone's Settings have notifications off for Hearth, so
// reminders are scheduled again once they're back on.
const NOTIFICATIONS_OFF_KEY = "hearth.mobile.notificationsOff";
const NOTIFICATIONS_OFF = "Notifications are off for Hearth. Turn them on in the phone's Settings."; // as in src/lib/notifications/reminderSummary.ts
const STANDALONE_MODULES_KEY = "hearth.mobile.enabledStandaloneModules";
// #536 — the household default Reminder thresholds, the standalone
// counterpart of the web's reminder.defaultDays setting.
const DEFAULT_REMINDER_DAYS_KEY = "hearth.mobile.defaultReminderDays";
// #799: "Connect anyway" is a pass for one connection, not a remembered
// answer: the same private address can be someone else's device on another
// network, so every start asks again. The pass has to be stored, because
// saving the address rebuilds the web view and the new page does the
// connecting (#781). That page uses it up; unused, it lapses in a minute.
const HTTP_PASS_KEY = "hearth.mobile.httpPass";
const HTTP_PASS_MS = 60 * 1000;
// #243 - Cost reviews: "off" or the months between them, and the day they were switched on.
const COST_REVIEW_MONTHS_KEY = "hearth.mobile.costReviewMonths";
const COST_REVIEW_SINCE_KEY = "hearth.mobile.costReviewSince";
const DEFAULT_COST_REVIEW_MONTHS = 6;
const COST_REVIEW_CHOICES = [3, 6, 12, 24];
const RETRY_DEBOUNCE_MS = 5000;
const APP_LOCK_AFTER_MS = 60 * 1000;
const CLEARTEXT_HOSTS = ["localhost", "127.0.0.1", "::1", "[::1]"];
const CLEARTEXT_SUFFIXES = [".local", ".home.arpa"];
// #799: home network IP addresses (10/8, 172.16/12, 192.168/16 and fc00::/7),
// in their usual spelling only. The same pattern is in ServerUrlRules.swift and
// ServerUrlRules.java; tests/fixtures/server-address-cases.json covers all three.
const HOME_NETWORK_ADDRESS =
  /^(?:10(?:\.(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){3}|(?:172\.(?:1[6-9]|2[0-9]|3[01])|192\.168)(?:\.(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){2}|\[f[cd][0-9a-f]{2}:[0-9a-f:]*\])$/;
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const MAX_EXTRACTED_TEXT_LENGTH = 200000;
const RECOGNIZABLE_MIME_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"]);
const FILE_DIRECTORY = "DATA";
// Backups are built in the app cache and leave it only through the share
// sheet, never through a shared folder (#226).
const BACKUP_EXPORT_DIRECTORY = "CACHE";
// A shared copy left in the cache (Android, below, or an export the app
// was killed in) is deleted at the next launch or export once this old.
const BACKUP_CACHE_MAX_AGE_MS = 60 * 60 * 1000;
// How long a copied backup password stays on the clipboard.
const BACKUP_PASSWORD_CLIPBOARD_MS = 60 * 1000;
const RESTORE_STAGING_ROOT = "standalone-restore-staging";
// Files a restore replaced, kept until its database write commits.
const RESTORE_ASIDE_ROOT = "standalone-restore-previous";
const RESTORE_JOURNAL_KEY = "hearth.mobile.restoreJournal";
const FILE_ROOT = "standalone-documents";
const BACKUP_ROOT = "hearth-backups";
// Where versions before #226 wrote unencrypted JSON backups (on Android, the
// public Documents folder). Hearth only lists and offers to delete them.
const LEGACY_BACKUP_DIRECTORY = "DOCUMENTS";
const LEGACY_BACKUP_NOTICE_KEY = "hearth.mobile.legacyBackupNoticeDismissed";
// Set by "Start fresh" on the new-phone restore offer (#491), in the
// encrypted database's schema_metadata rather than Preferences: iOS copies
// UserDefaults to a new iPhone (iCloud backup, Quick Start), which would hide
// the offer there. schema_metadata is not in BACKUP_TABLES, so a backup never
// carries it and a Replace restore never clears it.
const NEW_PHONE_OFFER_METADATA_KEY = "new_phone_offer_dismissed";
const NEW_PHONE_NOT_EMPTY_MESSAGE = "This phone already has records. To restore over them, use Restore from a file in Settings.";
// #492: the promise shown before purchase (set into index.html's paywall at
// boot) and in Help. docs/mobile/store-listing.md quotes it too.
const DEVICE_ONLY_NOTICE = "Standalone mode keeps everything on this phone only. Nothing is sent to Hearth or any cloud. Back up regularly to a file protected by your own password, and keep it somewhere safe. If you lose your phone and have no backup, your data cannot be recovered.";
const REMINDER_CHANNEL_ID = "hearth-standalone-reminders";
const REMINDER_HOUR = 9;
// iOS keeps only the soonest 64 pending notifications per app and drops the
// rest without saying; leave room, as src/lib/nativeReminders.ts does.
// Android allows an app 500 alarms.
const standaloneReminderLimit = () => (Capacitor.getPlatform() === "ios" ? 60 : 400);
// Bump with every ensureStandaloneSchema change; backups record it too.
const STANDALONE_SCHEMA_VERSION = 13;
const MAX_IMPORTED_TRADES = 5000;
const LAST_BACKUP_KEY = "hearth.mobile.lastBackupAt";
const BACKUP_NUDGE_DAYS = 30;
// Preferences that travel with a backup. Backup bookkeeping does not.
// The household's default Reminder thresholds (#536) travel with a backup
// too; an unreadable value falls back to 30,14,7,1 when it's loaded.
const BACKUP_PREFERENCE_KEYS = [STANDALONE_MODULES_KEY, LOCAL_REMINDERS_KEY, DEFAULT_REMINDER_DAYS_KEY, COST_REVIEW_MONTHS_KEY, COST_REVIEW_SINCE_KEY];
const BACKUP_PREFERENCE_LABELS = {
  [STANDALONE_MODULES_KEY]: "which modules are turned on",
  [LOCAL_REMINDERS_KEY]: "phone reminders on or off",
  [DEFAULT_REMINDER_DAYS_KEY]: "default reminder thresholds",
  [COST_REVIEW_MONTHS_KEY]: "how often costs are reviewed",
  [COST_REVIEW_SINCE_KEY]: "when cost reviews were switched on",
};
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);
// #712: a document type read back from storage or a restored backup is only
// trusted when it is one uploads allow; anything else opens as a download.
function safeDocumentMimeType(value) {
  return ALLOWED_MIME_TYPES.has(value) ? value : "application/octet-stream";
}
const HEIC_BRANDS = ["heic", "heix", "hevc", "hevx", "mif1", "msf1", "heim", "heis"];
const CONTAINER_EQUIVALENTS = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ],
};
const GENERIC_MIME_TYPES = new Set(["", "application/octet-stream", "binary/octet-stream"]);
// Listed A-Z by title, matching the web nav and Settings > Modules (#597).
const OPTIONAL_MODULES = [
  { key: "inventoryItems", title: "Inventory", copy: "Household items, serial numbers, locations and value.", recordType: "inventoryItems", countKey: "inventoryItems" },
  { key: "properties", title: "Properties", copy: "Properties, rental records, household costs, repairs and improvements.", recordType: "properties", countKey: "properties" },
  { key: "trips", title: "Travel", copy: "Trips, bookings, confirmations and travel documents.", recordType: "trips", countKey: "trips" },
  { key: "vehicles", title: "Vehicles", copy: "Cars, registration, insurance and service history.", recordType: "vehicles", countKey: "vehicles" },
  { key: "portfolios", title: "Wealth", copy: "Portfolios, holdings and local trade history.", recordType: "portfolios", countKey: "portfolios" },
];
// #380 — Items: a Warranty and the Inventory items linked to it are one
// Item, and an Inventory item with no Warranty is an Item without one. Off
// until the switch-over; the tests turn it on through their hook.
//
// Once on, the record type "products" is the Item. Its rows come from the
// `items` table, where an Item made from a Warranty keeps the Warranty's id,
// so its Documents, Reminders and Snooze go on finding it; the "inventoryItems"
// type and its module are gone from every screen. `itemsOn` is set at launch,
// only after the Warranties and Inventory items were moved across in one
// transaction: a move that fails leaves this launch on the old screens.
// Turning this on must come with a higher STANDALONE_SCHEMA_VERSION, so a
// build without Items refuses a backup that holds them.
const ITEMS_CANONICAL = false;
let itemsOn = false;
function itemsCanonical() {
  return ITEMS_CANONICAL || window.__hearthStandaloneTest?.itemsCanonical === true;
}
// An Item with no Warranty: nothing to remind about, and nothing to be Due.
function itemWithoutWarranty(type, row) {
  return itemsOn && type === "products" && !Number(row.has_warranty);
}
// A Document filed on an Inventory item belongs to the Item made from it.
// The Document's own row is left as it was; this is how it is read (#380).
let itemDocumentOwner = (doc) => doc;
async function loadItemDocumentOwners() {
  if (!itemsOn) return;
  const itemIds = new Map();
  for (const item of await query("SELECT id, legacy_inventory_ids FROM items")) {
    for (const inventoryId of JSON.parse(item.legacy_inventory_ids ?? "[]")) itemIds.set(inventoryId, item.id);
  }
  itemDocumentOwner = (doc) => (doc.owner_type === "inventory_item" ? { ...doc, owner_type: "product", owner_id: itemIds.get(doc.owner_id) ?? doc.owner_id } : doc);
}
// What a backup holds and a restore writes. Once Items are on, the Items
// take the place of the Warranties and Inventory items, whose tables stay
// as they were at the switch-over (#380).
function backupTables() {
  if (!itemsOn) return BACKUP_TABLES;
  return [...BACKUP_TABLES.filter((table) => !["products", "inventoryItems"].includes(table.key)), { key: "items", table: "items", columns: ITEM_COLUMNS }];
}
// The table behind the "products" record type.
function warrantyTable() {
  return itemsOn ? "items" : "products";
}
const DEFAULT_STANDALONE_MODULE_KEYS = OPTIONAL_MODULES.map((module) => module.key);
// The record types that can be Snoozed (#914), named as their tables.
const SNOOZE_TYPES = ["contracts", "products", "vehicles"];
const RECORD_MODULE_ROOTS = {
  vehicles: "vehicles",
  vehicleItems: "vehicles",
  properties: "properties",
  homeItems: "properties",
  rentalAgreements: "properties",
  rentalStatements: "properties",
  inventoryItems: "inventoryItems",
  trips: "trips",
  tripSegments: "trips",
  portfolios: "portfolios",
  holdings: "portfolios",
  trades: "portfolios",
};

const schema = `
CREATE TABLE IF NOT EXISTS local_profile (
  id TEXT PRIMARY KEY,
  display_name TEXT,
  default_currency TEXT NOT NULL DEFAULT 'AUD',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS contracts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  provider TEXT NOT NULL,
  contract_number TEXT,
  start_date TEXT,
  end_date TEXT,
  renewal_type TEXT NOT NULL DEFAULT 'MANUAL_RENEWAL',
  notice_period_days INTEGER,
  cost REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  billing_frequency TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  contact_name TEXT,
  contact_phone TEXT,
  contact_email TEXT,
  notes TEXT,
  reminder_days_before TEXT DEFAULT '30,14,7,1',
  is_tax_deductible INTEGER NOT NULL DEFAULT 0,
  extraction_pending INTEGER NOT NULL DEFAULT 0,
  extraction_confirmed_at TEXT,
  property_id TEXT,
  vehicle_id TEXT,
  snoozed_until TEXT,
  snoozed_for TEXT,
  last_cost_review_at TEXT,
  last_cost_review_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  manufacturer TEXT,
  model TEXT,
  vendor TEXT,
  serial_number TEXT,
  barcode TEXT,
  purchase_date TEXT,
  warranty_end_date TEXT,
  price REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  notes TEXT,
  reminder_days_before TEXT DEFAULT '30,14,7,1',
  extraction_pending INTEGER NOT NULL DEFAULT 0,
  extraction_confirmed_at TEXT,
  property_id TEXT,
  snoozed_until TEXT,
  snoozed_for TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS vehicles (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  make TEXT,
  model TEXT,
  year INTEGER,
  colour TEXT,
  license_plate TEXT,
  vin TEXT,
  rego_expiry TEXT,
  insurance_expiry TEXT,
  next_service_due TEXT,
  reminder_days_before TEXT DEFAULT '30,14,7,1',
  notes TEXT,
  archived_at TEXT,
  snoozed_until TEXT,
  snoozed_for TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS vehicle_items (
  id TEXT PRIMARY KEY,
  vehicle_id TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  provider TEXT,
  date TEXT,
  cost REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  notes TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS properties (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  street TEXT,
  suburb TEXT,
  state TEXT,
  postcode TEXT,
  country TEXT,
  notes TEXT,
  is_rented INTEGER NOT NULL DEFAULT 0,
  occupancy_status TEXT NOT NULL DEFAULT 'OWNER_OCCUPIED',
  estimated_value REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS home_items (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  provider TEXT,
  date TEXT,
  cost REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  is_tax_deductible INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS rental_agreements (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL,
  contract_id TEXT,
  tenant_name TEXT,
  weekly_rent REAL NOT NULL DEFAULT 0,
  management_fee_percent REAL,
  lease_start TEXT,
  lease_end TEXT,
  bond_amount REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  notes TEXT,
  reminder_days_before TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS rental_statements (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL,
  period_start TEXT,
  period_end TEXT,
  statement_date TEXT,
  gross_rent REAL,
  management_fee REAL,
  other_deductions REAL,
  net_amount REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'OTHER',
  brand TEXT,
  model TEXT,
  serial_number TEXT,
  purchase_date TEXT,
  purchase_price REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  location TEXT,
  warranty_product_id TEXT,
  warranty_registered INTEGER NOT NULL DEFAULT 0,
  warranty_extended INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  category TEXT,
  manufacturer TEXT,
  model TEXT,
  vendor TEXT,
  serial_number TEXT,
  barcode TEXT,
  purchase_date TEXT,
  price REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  location TEXT,
  notes TEXT,
  property_id TEXT,
  has_warranty INTEGER NOT NULL DEFAULT 0,
  warranty_end_date TEXT,
  reminder_days_before TEXT,
  warranty_registered INTEGER NOT NULL DEFAULT 0,
  warranty_extended INTEGER NOT NULL DEFAULT 0,
  snoozed_until TEXT,
  snoozed_for TEXT,
  extraction_pending INTEGER NOT NULL DEFAULT 0,
  extraction_confirmed_at TEXT,
  legacy_product_id TEXT,
  legacy_inventory_ids TEXT,
  merge_conflict_fields TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  destination TEXT,
  start_date TEXT,
  end_date TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS trip_segments (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  provider TEXT,
  confirmation_code TEXT,
  start_date TEXT,
  end_date TEXT,
  location TEXT,
  cost REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS portfolios (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  currency TEXT NOT NULL DEFAULT 'AUD',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS holdings (
  id TEXT PRIMARY KEY,
  portfolio_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  name TEXT,
  asset_class TEXT NOT NULL DEFAULT 'SHARE',
  exchange TEXT,
  units REAL,
  average_price REAL,
  market_price REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS trades (
  id TEXT PRIMARY KEY,
  portfolio_id TEXT NOT NULL,
  holding_id TEXT NOT NULL,
  ticker TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'BUY',
  trade_date TEXT NOT NULL,
  units REAL NOT NULL DEFAULT 0,
  price_per_unit REAL NOT NULL DEFAULT 0,
  fees REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS inbox_documents (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'NEEDS_REVIEW',
  target_type TEXT,
  extracted_text TEXT,
  sha256 TEXT,
  uploaded_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  kind TEXT,
  extracted_text TEXT,
  sha256 TEXT,
  important INTEGER NOT NULL DEFAULT 0,
  supersedes_id TEXT,
  is_head INTEGER NOT NULL DEFAULT 1,
  uploaded_at TEXT NOT NULL,
  deleted_at TEXT,
  version INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS contract_terms (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL,
  start_date TEXT,
  end_date TEXT,
  cost REAL,
  currency TEXT NOT NULL DEFAULT 'AUD',
  billing_frequency TEXT,
  document_id TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reminder_delivery_logs (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  field TEXT NOT NULL DEFAULT '',
  channel TEXT NOT NULL,
  threshold_days INTEGER,
  status TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  error TEXT
);
CREATE TABLE IF NOT EXISTS schema_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT OR REPLACE INTO schema_metadata (key, value) VALUES ('standalone_schema_version', '${STANDALONE_SCHEMA_VERSION}');
`;

const $ = (id) => document.getElementById(id);
const modeScreen = $("mode-screen");
const connectedScreen = $("connected-screen");
const standaloneScreen = $("standalone-screen");
const paywallScreen = $("paywall-screen");
const currencyScreen = $("currency-screen");
const lockScreen = $("lock-screen");
const connectedStatus = $("connected-status");
const httpWarningScreen = $("http-warning-screen");
const standaloneStatus = $("standalone-status");
const paywallStatus = $("paywall-status");
// The paywall's copy of the promise comes from the one constant (#492).
const paywallNotice = paywallScreen.querySelector("[data-device-only-notice]");
if (paywallNotice) paywallNotice.textContent = DEVICE_ONLY_NOTICE;
const mobileView = $("mobile-view");
const viewTitle = $("view-title");
const backButton = $("back-button");

// #621: bigger text makes the tab bar taller. style.css leaves that much room
// under the page, so the bar never covers the last row.
new ResizeObserver(([bar]) => {
  standaloneScreen.style.setProperty("--bar-height", `${bar.target.offsetHeight}px`);
}).observe(standaloneScreen.querySelector(".bottom-nav"));

const state = {
  route: "dashboard",
  recordType: "contracts",
  recordFilter: "all",
  recordQuery: "",
  documentFilter: "all",
  searchQuery: "",
  assistantQuery: "",
  localRemindersEnabled: false,
  notificationsOff: false,
  pendingNotificationCount: null,
  lastBackupAt: null,
  legacyPlaintextBackups: [],
  legacyBackupNoticeDismissed: false,
  newPhoneOfferDismissed: false,
  // The password just chosen for an export, shown once so it can be saved
  // in a password manager; cleared once the backup is shared, on Cancel, and
  // as soon as Settings is left. A failed or cancelled share keeps it, so
  // "Try again" makes the backup with the password already saved.
  pendingBackupPassword: null,
  pendingBackupName: null,
  backupExportFailed: false,
  backupExportRunning: false,
  // A restore journal this build can't read, with files still set aside.
  unreadableRestoreJournal: false,
  defaultReminderDays: null,
  costReview: null,
  // What AppLock.getStatus() last said; null when it couldn't be read.
  appLock: null,
  enabledStandaloneModules: [...DEFAULT_STANDALONE_MODULE_KEYS],
  detail: null,
  detailBack: null,
  form: null,
  // True once the open add/edit form has input the user hasn't saved. A Siri
  // route never replaces such a form (#533).
  formDirty: false,
  backTo: null,
  // Search or the Assistant, while a record opened from its results is being
  // looked at or edited. Back from that record returns there.
  resultsRoute: null,
};

let cache = emptyCache();

const BACKUP_TABLES = [
  { key: "profile", table: "local_profile", columns: ["id", "display_name", "default_currency", "created_at", "updated_at", "version"] },
  { key: "contracts", table: "contracts", columns: ["id", "title", "category", "provider", "contract_number", "start_date", "end_date", "renewal_type", "notice_period_days", "cost", "currency", "billing_frequency", "status", "contact_name", "contact_phone", "contact_email", "notes", "reminder_days_before", "is_tax_deductible", "extraction_pending", "extraction_confirmed_at", "property_id", "vehicle_id", "snoozed_until", "snoozed_for", "last_cost_review_at", "last_cost_review_by", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "contractTerms", table: "contract_terms", columns: ["id", "contract_id", "start_date", "end_date", "cost", "currency", "billing_frequency", "document_id", "created_at"] },
  { key: "products", table: "products", columns: ["id", "description", "manufacturer", "model", "vendor", "serial_number", "barcode", "purchase_date", "warranty_end_date", "price", "currency", "notes", "reminder_days_before", "extraction_pending", "extraction_confirmed_at", "property_id", "snoozed_until", "snoozed_for", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "vehicles", table: "vehicles", columns: ["id", "label", "make", "model", "year", "colour", "license_plate", "vin", "rego_expiry", "insurance_expiry", "next_service_due", "reminder_days_before", "notes", "archived_at", "snoozed_until", "snoozed_for", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "vehicleItems", table: "vehicle_items", columns: ["id", "vehicle_id", "type", "title", "provider", "date", "cost", "currency", "notes", "deleted_at", "created_at", "updated_at", "version"] },
  { key: "properties", table: "properties", columns: ["id", "label", "street", "suburb", "state", "postcode", "country", "notes", "is_rented", "occupancy_status", "estimated_value", "currency", "archived_at", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "homeItems", table: "home_items", columns: ["id", "property_id", "type", "title", "provider", "date", "cost", "currency", "is_tax_deductible", "notes", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "rentalAgreements", table: "rental_agreements", columns: ["id", "property_id", "contract_id", "tenant_name", "weekly_rent", "management_fee_percent", "lease_start", "lease_end", "bond_amount", "currency", "notes", "reminder_days_before", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "rentalStatements", table: "rental_statements", columns: ["id", "property_id", "period_start", "period_end", "statement_date", "gross_rent", "management_fee", "other_deductions", "net_amount", "currency", "notes", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "inventoryItems", table: "inventory_items", columns: ["id", "label", "category", "brand", "model", "serial_number", "purchase_date", "purchase_price", "currency", "location", "warranty_product_id", "warranty_registered", "warranty_extended", "notes", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "trips", table: "trips", columns: ["id", "title", "destination", "start_date", "end_date", "notes", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "tripSegments", table: "trip_segments", columns: ["id", "trip_id", "type", "title", "provider", "confirmation_code", "start_date", "end_date", "location", "cost", "currency", "notes", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "portfolios", table: "portfolios", columns: ["id", "name", "description", "currency", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "holdings", table: "holdings", columns: ["id", "portfolio_id", "ticker", "name", "asset_class", "exchange", "units", "average_price", "market_price", "currency", "notes", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "trades", table: "trades", columns: ["id", "portfolio_id", "holding_id", "ticker", "type", "trade_date", "units", "price_per_unit", "fees", "currency", "notes", "created_at", "updated_at", "deleted_at", "version"] },
  { key: "documents", table: "documents", columns: ["id", "owner_type", "owner_id", "filename", "storage_key", "mime_type", "size", "kind", "extracted_text", "sha256", "important", "supersedes_id", "is_head", "uploaded_at", "deleted_at", "version"] },
  { key: "inboxDocuments", table: "inbox_documents", columns: ["id", "filename", "storage_key", "mime_type", "size", "status", "target_type", "extracted_text", "sha256", "uploaded_at", "deleted_at", "version"] },
  { key: "reminderLogs", table: "reminder_delivery_logs", columns: ["id", "owner_type", "owner_id", "field", "channel", "threshold_days", "status", "sent_at", "error"] },
];

// #616: mirrors src/lib/navCurrent.ts (#558). The bottom-nav entry for the
// screen being shown is the current "page"; the section a detail, form or
// More screen sits under is "true", so it isn't announced as a second current
// page. style.css marks the entry from this attribute, as each platform does (#951).
function navCurrentFor(button, route) {
  const nav = button.dataset.nav;
  const navRecordType = button.dataset.recordType;
  if (route === nav && (!navRecordType || state.recordType === navRecordType)) return "page";
  if (isSecondaryRoute(route) && nav === "more") return "true";
  if (!["records", "detail", "form"].includes(route)) return null;
  // #949 — a record or form sits under the bar entry for its own type, and a
  // module's list, record or form sits under More, where it is reached from.
  const section = navSectionFor(screenRecordType(route));
  if (section === "more") return nav === "more" ? "true" : null;
  return route !== "records" && nav === "records" && navRecordType === section ? "true" : null;
}

// The record type of the screen that is open, not of the list last visited.
function screenRecordType(route) {
  if (route === "detail") return state.detail?.type;
  if (route === "form") return state.form?.type === "snooze" ? state.form.recordType : state.form?.type;
  return state.recordType;
}

function navSectionFor(type) {
  if (type === "contracts" || type === "contractRenewal") return "contracts";
  if (type === "products") return "products";
  return type ? "more" : null;
}

// The standalone screens with an on-screen Back.
function hasBack(route) {
  return ["detail", "form"].includes(route) || isSecondaryRoute(route);
}

function isSecondaryRoute(route) {
  return ["more", "search", "spend", "calendar", "reminders", "import", "assistant", "settings", "help", "trash"].includes(route);
}

// #355 — Archived: the household no longer has this Vehicle, Property or Item (sold,
// given away, or its lease ended). Set deliberately, never by a date passing. An Archived
// record keeps its Documents and history but has no Due entries or
// Reminders, and leaves Needs attention, Upcoming and the dashboard counts.
function isArchived(row) {
  return row?.archived_at != null && row.archived_at !== "";
}

function activeRows(rows) {
  return rows.filter((row) => !isArchived(row));
}

function emptyCache() {
  return {
    profile: null,
    contracts: [],
    contractTerms: [],
    products: [],
    vehicles: [],
    vehicleItems: [],
    properties: [],
    homeItems: [],
    rentalAgreements: [],
    rentalStatements: [],
    inventoryItems: [],
    trips: [],
    tripSegments: [],
    portfolios: [],
    holdings: [],
    trades: [],
    documents: [],
    inboxDocuments: [],
    reminderLogs: [],
  };
}

function showStatus(node, message, ok = false) {
  node.textContent = message;
  node.hidden = false;
  node.classList.toggle("ok", ok);
}

let standaloneStatusTimer = null;
// Undo actions still on offer (#455). A second delete, or any other status
// message, keeps the earlier Undo: the button always undoes the latest one.
const pendingUndos = [];
const STATUS_MS = 3600;
const UNDO_STATUS_MS = 10000;

// `action` ({ run }) puts an Undo button on the toast.
// #950: a native confirmation. On iOS a delete is an action sheet with the
// destructive choice marked. Android's sheet shows neither the message nor the
// style, so it gets a dialog there, as does a confirmation that deletes
// nothing. Outside the native apps it is the browser's own confirm.
// One question at a time: a second tap while one is open is a no, and so is
// an answer that arrives after the app has locked.
let confirmOpen = false;

async function confirmAction(question) {
  if (confirmOpen) return false;
  confirmOpen = true;
  try {
    return (await askToConfirm(question)) && !appLocked;
  } finally {
    confirmOpen = false;
  }
}

async function askToConfirm({ title, message = "", confirmLabel, destructive = false }) {
  if (destructive && ActionSheet && Capacitor.getPlatform() === "ios") {
    const { index, canceled } = await ActionSheet.showActions({
      title,
      message,
      options: [
        { title: confirmLabel, style: "DESTRUCTIVE" },
        { title: "Cancel", style: "CANCEL" },
      ],
    });
    return index === 0 && !canceled;
  }
  if (Dialog) {
    // A dialog needs a message, so a question with nothing to add is the message.
    const text = message ? { title, message } : { message: title };
    const { value } = await Dialog.confirm({ ...text, okButtonTitle: confirmLabel, cancelButtonTitle: "Cancel" });
    return value === true;
  }
  return window.confirm(message ? `${title} ${message}` : title);
}

// #950: a tap the hand can feel when a save or delete has gone through. The
// work is already done, so a phone that can't play it changes nothing.
function hapticSuccess() {
  Haptics?.notification({ type: "SUCCESS" }).catch(() => undefined);
}

// #950: the browser's file control stays in the page, for the form, its label
// and screen readers, but is drawn as a button with the chosen file's name.
function fileField(label, attributes) {
  return `<label class="file-field">${label}<input name="file" type="file" ${attributes}/><span class="file-picker" aria-hidden="true"><span class="file-picker-button">Choose file</span><span class="file-picker-name" data-file-name>No file chosen</span></span></label>`;
}

// A scan takes the place of a chosen file (scanIntoForm), so it is the name shown.
function showChosenFileName(input) {
  const name = input.closest(".file-field")?.querySelector("[data-file-name]");
  if (name) name.textContent = (input.files?.[0] ?? scannedFormFiles.get(input.form))?.name ?? "No file chosen";
}

document.addEventListener("change", (event) => {
  if (event.target.matches?.('.file-field input[type="file"]')) showChosenFileName(event.target);
});

// #950: the header no longer has Switch mode, and Settings can't be drawn
// without the phone's data, so a failed open offers the way out itself.
function showStandaloneOpenFailure(error) {
  showStatus(standaloneStatus, error.message || "Could not open standalone mode.");
  mobileView.innerHTML = `
    <section class="card">
      <h2>Hearth couldn't open its data on this phone</h2>
      <p class="muted">Close Hearth and open it again. To use a Hearth server instead, switch mode.</p>
      <button class="secondary" data-switch-runtime-mode>Switch mode</button>
    </section>
  `;
}

function showStandaloneStatus(message, ok = false, action = null) {
  // It can name a record, so it waits until Hearth is unlocked (#934).
  if (appLocked) {
    statusesWhileLocked.push({ message, ok, action });
    return;
  }
  if (action) pendingUndos.push(action);
  showStatus(standaloneStatus, message, ok);
  if (pendingUndos.length > 0) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "status-action";
    button.textContent = pendingUndos.length > 1 ? `Undo (${pendingUndos.length})` : "Undo";
    button.addEventListener("click", undoLatestAction);
    standaloneStatus.append(" ", button);
  }
  scheduleStandaloneStatusHide();
}

function scheduleStandaloneStatusHide() {
  window.clearTimeout(standaloneStatusTimer);
  standaloneStatusTimer = window.setTimeout(hideStandaloneStatus, pendingUndos.length > 0 ? UNDO_STATUS_MS : STATUS_MS);
}

function hideStandaloneStatus() {
  window.clearTimeout(standaloneStatusTimer);
  pendingUndos.length = 0;
  standaloneStatus.hidden = true;
  standaloneStatus.textContent = "";
  standaloneStatus.classList.remove("ok");
}

async function undoLatestAction() {
  const action = pendingUndos.pop();
  if (!action) return;
  try {
    await action.run();
  } catch (error) {
    showStandaloneStatus(error?.message || "Could not undo.");
  }
}

// The toast stays up while its button has focus.
standaloneStatus.addEventListener("focusin", () => window.clearTimeout(standaloneStatusTimer));
standaloneStatus.addEventListener("focusout", scheduleStandaloneStatusHide);

function show(screen) {
  modeScreen.hidden = screen !== "mode";
  connectedScreen.hidden = screen !== "connected";
  standaloneScreen.hidden = screen !== "standalone";
  paywallScreen.hidden = screen !== "paywall";
  currencyScreen.hidden = screen !== "currency";
  httpWarningScreen.hidden = screen !== "http-warning";
  lockScreen.hidden = screen !== "lock";
  // The native cover is only for standalone mode.
  AppLock?.setActive({ active: screen === "standalone" || screen === "lock" }).catch((error) => console.error("[app lock] setActive failed:", error));
  $("mode-status").hidden = true;
}

async function prefGet(key) {
  if (Preferences) return (await Preferences.get({ key })).value;
  return localStorage.getItem(key);
}

async function prefSet(key, value) {
  if (Preferences) await Preferences.set({ key, value });
  localStorage.setItem(key, value);
}

async function prefRemove(key) {
  if (Preferences) await Preferences.remove({ key });
  localStorage.removeItem(key);
}

function allowsCleartext(hostname) {
  const host = hostname.toLowerCase();
  return CLEARTEXT_HOSTS.includes(host) || CLEARTEXT_SUFFIXES.some((suffix) => host.endsWith(suffix)) || HOME_NETWORK_ADDRESS.test(host);
}

/** The host as typed. new URL() rewrites other spellings of an address (3232235796), which the native checks refuse. */
function typedHost(url) {
  return /^https?:\/\/([^/?#]*?)(?::\d*)?(?:[/?#]|$)/i.exec(url)?.[1] ?? "";
}

function mayUseHttp(url) {
  return allowsCleartext(typedHost(url)) && allowsCleartext(new URL(url).hostname);
}

/** #799: whether to warn before opening this address: http to a home network IP address. */
function needsHttpWarning(url) {
  const { protocol, hostname } = new URL(url);
  return protocol === "http:" && HOME_NETWORK_ADDRESS.test(hostname);
}

// iOS 16 has no URL.canParse.
function parseUrl(text) {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

// #794: an address with no prefix gets https://, never http://.
function normalizeUrl(raw) {
  const typed = raw.trim().replace(/\/+$/, "");
  const trimmed = /^(https?:|[a-z][a-z0-9+.-]*:(\/\/|$))/i.test(typed) ? typed : `https://${typed}`;
  const parsed = /^https?:\/\/[^\s/]\S*$/i.test(trimmed) ? parseUrl(trimmed) : null;
  if (!parsed || parsed.username || parsed.password) {
    throw new Error("That isn't a server address. Try one like hearth.example.com.");
  }
  if (parsed.protocol === "http:" && !mayUseHttp(trimmed)) {
    throw new Error(
      `http:// isn't encrypted, so Hearth only allows it for home network addresses such as 192.168.1.20, and names ending in .local or .home.arpa. Use https:// for ${parsed.hostname}.`,
    );
  }
  // Pages report an IPv6 address in its short form, and the native side compares the two.
  return parsed.hostname.startsWith("[") ? trimmed.replace(typedHost(trimmed), parsed.hostname) : trimmed;
}

/** Whether a URL's hostname is an IP address (IPv6 comes in brackets). */
function isIpAddress(hostname) {
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname) || hostname.startsWith("[");
}

/** #794: the http:// form of a local https address, to offer when https fails; otherwise null. */
function httpAlternative(url) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !mayUseHttp(url)) return null;
  return url.replace(/^https:/i, "http:");
}

function recordAttempt(url) {
  localStorage.setItem(LAST_ATTEMPT_KEY, JSON.stringify({ url, ts: Date.now() }));
  sessionStorage.setItem(LAST_ATTEMPT_KEY, url);
}

function forgetAttempt() {
  localStorage.removeItem(LAST_ATTEMPT_KEY);
  sessionStorage.removeItem(LAST_ATTEMPT_KEY);
}

// `path` is a Siri route's server path (#533), from the fixed list in
// IntentsPlugin.swift; anything else is ignored.
function navigateToConnectedServer(rawUrl, path = "") {
  const url = normalizeUrl(rawUrl);
  const destination = new URL(url);
  if (INTENT_SERVER_PATHS.has(path)) {
    destination.pathname = destination.pathname.replace(/\/+$/, "") + path;
    destination.search = "";
    destination.hash = "";
  }
  const testHook = window.__hearthStandaloneTest?.onConnectedNavigate;
  if (typeof testHook === "function") {
    testHook(destination.href.replace(/\/+$/, ""));
    return;
  }
  window.location.replace(destination.href.replace(/\/+$/, ""));
}

function recentFailedAttempt() {
  // #781: session storage lasts as long as this web view. If it holds an
  // attempt, that load failed and the native side came back here, however long
  // that took. A new launch or a newly saved address starts without one, and
  // openConnected() drops one whose server did open.
  const tried = sessionStorage.getItem(LAST_ATTEMPT_KEY);
  if (tried) return tried;
  try {
    const raw = localStorage.getItem(LAST_ATTEMPT_KEY);
    if (!raw) return null;
    const { url, ts } = JSON.parse(raw);
    if (url && Date.now() - ts < RETRY_DEBOUNCE_MS) return url;
  } catch {
    // Ignore malformed entries.
  }
  return null;
}

async function initDb() {
  if (!SQLite) throw new Error("Native SQLite bridge unavailable.");
  await ensureEncryptionSecret();
  const mode = await sqliteConnectionMode();
  await SQLite.createConnection({
    database: DB,
    encrypted: true,
    mode,
    version: 1,
    readonly: false,
  }).catch(() => undefined);
  await SQLite.open({ database: DB, readonly: false });
  await SQLite.execute({ database: DB, statements: schema, transaction: true });
  await ensureStandaloneSchema();
}

async function ensureStandaloneSchema() {
  await ensureColumn("documents", "sha256", "TEXT");
  await ensureColumn("documents", "important", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("documents", "supersedes_id", "TEXT");
  await ensureColumn("documents", "is_head", "INTEGER NOT NULL DEFAULT 1");
  await ensureColumn("inbox_documents", "sha256", "TEXT");
  await ensureColumn("contracts", "extraction_pending", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("contracts", "extraction_confirmed_at", "TEXT");
  await ensureColumn("products", "extraction_pending", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("products", "extraction_confirmed_at", "TEXT");
  await ensureColumn("vehicles", "next_service_due", "TEXT");
  await ensureColumn("inventory_items", "warranty_product_id", "TEXT");
  await ensureColumn("inventory_items", "warranty_registered", "INTEGER NOT NULL DEFAULT 0");
  await ensureColumn("inventory_items", "warranty_extended", "INTEGER NOT NULL DEFAULT 0");
  // #388 — a Tenancy's own Reminder thresholds for its lease end; null means the default.
  await ensureColumn("rental_agreements", "reminder_days_before", "TEXT");
  // #355 — Archived: a Vehicle or Property the household no longer has.
  await ensureColumn("vehicles", "archived_at", "TEXT");
  await ensureColumn("properties", "archived_at", "TEXT");
  await ensureColumn("items", "archived_at", "TEXT");
  // #914 — a Snooze: the day it ends, and the dates it was set against.
  for (const table of SNOOZE_TYPES) {
    await ensureColumn(table, "snoozed_until", "TEXT");
    await ensureColumn(table, "snoozed_for", "TEXT");
  }
  // #243 - the day a Contract's cost was last reviewed ("Still needed").
  await ensureColumn("contracts", "last_cost_review_at", "TEXT");
  await ensureColumn("contracts", "last_cost_review_by", "TEXT");
  await run("INSERT OR REPLACE INTO schema_metadata (key, value) VALUES ('standalone_schema_version', ?)", [String(STANDALONE_SCHEMA_VERSION)]);
  await stageItems();
}

async function ensureColumn(table, column, definition) {
  const rows = await query(`PRAGMA table_info(${table})`).catch(() => []);
  if (rows.some((row) => row.name === column)) return;
  await run(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

async function ensureEncryptionSecret() {
  const stored = await SQLite.isSecretStored().catch(() => ({ result: false }));
  if (stored.result) return;
  await SQLite.setEncryptionSecret({ passphrase: generatePassphrase() });
}

async function sqliteConnectionMode() {
  const exists = await SQLite.isDatabase({ database: DB }).catch(() => ({ result: false }));
  if (!exists.result) return ENCRYPTED_MODE;
  const encrypted = await SQLite.isDatabaseEncrypted({ database: DB }).catch(() => ({ result: false }));
  return encrypted.result ? ENCRYPTED_MODE : ENCRYPT_EXISTING_MODE;
}

function generatePassphrase() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

// Backup export reads every table, and restore rewrites them, as one
// exclusive step: other writes wait for it, so a backup is a consistent
// snapshot and a restore never interleaves with an edit (#226).
let dbGate = Promise.resolve();

async function withExclusiveDb(work) {
  const previous = dbGate;
  let release;
  dbGate = new Promise((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await work();
  } finally {
    release();
  }
}

// Every write takes its own turn at the gate (waiting on it is not enough:
// two waiters released together could interleave with the next exclusive
// step). Never call run()/runSet() from inside withExclusiveDb, which would
// wait on itself: code already holding the gate uses the *Locked forms.
async function runSetLocked(set) {
  await SQLite.executeSet({ database: DB, set, transaction: true });
}

async function runLocked(statement, values = []) {
  await SQLite.run({ database: DB, statement, values, transaction: true });
}

async function runSet(set) {
  await withExclusiveDb(() => runSetLocked(set));
}

async function run(statement, values = []) {
  await withExclusiveDb(() => runLocked(statement, values));
}

async function query(statement, values = []) {
  const result = await SQLite.query({ database: DB, statement, values });
  // #782: on iOS the plugin puts a row of column names ({ ios_columns: [...] })
  // before any results. Its own JS wrapper removes it; this calls the plugin directly.
  return (result.values ?? []).filter((row) => Object.keys(row).length > 0 && !("ios_columns" in row));
}

async function loadData() {
  const [
    profileRows,
    contracts,
    contractTerms,
    products,
    vehicles,
    vehicleItems,
    properties,
    homeItems,
    rentalAgreements,
    rentalStatements,
    inventoryItems,
    trips,
    tripSegments,
    portfolios,
    holdings,
    trades,
    documents,
    inboxDocuments,
    trashedDocLinks,
    reminderLogs,
  ] = await Promise.all([
    query("SELECT * FROM local_profile WHERE id = 'local' LIMIT 1"),
    query("SELECT * FROM contracts WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    query("SELECT * FROM contract_terms ORDER BY created_at DESC"),
    query(`SELECT * FROM ${warrantyTable()} WHERE deleted_at IS NULL ORDER BY updated_at DESC`),
    query("SELECT * FROM vehicles WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    query("SELECT * FROM vehicle_items WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    query("SELECT * FROM properties WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    query("SELECT * FROM home_items WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    query("SELECT * FROM rental_agreements WHERE deleted_at IS NULL ORDER BY lease_end ASC, updated_at DESC"),
    query("SELECT * FROM rental_statements WHERE deleted_at IS NULL ORDER BY statement_date DESC, updated_at DESC"),
    itemsOn ? [] : query("SELECT * FROM inventory_items WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    query("SELECT * FROM trips WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    query("SELECT * FROM trip_segments WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    query("SELECT * FROM portfolios WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    query("SELECT * FROM holdings WHERE deleted_at IS NULL ORDER BY updated_at DESC"),
    query("SELECT * FROM trades WHERE deleted_at IS NULL ORDER BY trade_date DESC, updated_at DESC"),
    query("SELECT * FROM documents WHERE deleted_at IS NULL ORDER BY uploaded_at DESC"),
    query("SELECT * FROM inbox_documents WHERE deleted_at IS NULL ORDER BY uploaded_at DESC"),
    query("SELECT id, owner_type, owner_id, supersedes_id FROM documents WHERE deleted_at IS NOT NULL"),
    query("SELECT * FROM reminder_delivery_logs ORDER BY sent_at DESC LIMIT 200"),
  ]);
  await loadItemDocumentOwners();
  cache = {
    profile: profileRows[0] ?? { id: "local", display_name: "Hearth standalone", default_currency: "AUD" },
    contracts,
    contractTerms,
    products,
    vehicles,
    vehicleItems,
    properties,
    homeItems,
    rentalAgreements,
    rentalStatements,
    inventoryItems,
    trips,
    tripSegments,
    portfolios,
    holdings,
    trades,
    documents: documents.map(itemDocumentOwner),
    inboxDocuments,
    trashedDocLinks: trashedDocLinks.map(itemDocumentOwner),
    reminderLogs,
  };
}

async function loadReminderDeliveryState() {
  state.defaultReminderDays = normaliseDefaultReminderDays(await prefGet(DEFAULT_REMINDER_DAYS_KEY)) ?? DEFAULT_REMINDER_DAYS;
  state.costReview = await loadCostReviewSetting();
  state.localRemindersEnabled = (await prefGet(LOCAL_REMINDERS_KEY)) === "true";
  if (!LocalNotifications || !state.localRemindersEnabled) {
    state.pendingNotificationCount = null;
    return;
  }
  state.pendingNotificationCount = await pendingStandaloneReminderCount();
}

// #898 — whether the phone's Settings have notifications off for Hearth, for
// someone who turned phone reminders on. Android answers "prompt" for a
// permission taken away there. A check that fails changes nothing.
async function refreshNotificationsOff() {
  if (!LocalNotifications || !state.localRemindersEnabled) {
    state.notificationsOff = false;
    return;
  }
  const display = await LocalNotifications.checkPermissions().then((status) => status.display, () => null);
  if (!display) return;
  state.notificationsOff = display !== "granted";
  if (state.notificationsOff) {
    await prefSet(NOTIFICATIONS_OFF_KEY, "true");
  } else if ((await prefGet(NOTIFICATIONS_OFF_KEY)) === "true") {
    // Back on: schedule what changed meanwhile.
    await syncLocalReminders(false);
  } else if (await remindersNeedTopUp()) {
    // Earlier Reminders have passed, and there's room for later ones.
    await syncLocalReminders(false, true).catch((error) => {
      topUpFailed = true;
      throw error;
    });
  }
}

// A tapped Reminder opens its record. One tapped while the app was closed
// arrives before the records are open, so it's kept until they are.
let tappedReminder = null;
async function openTappedReminder() {
  // The lock screen hides the records, so wait for it first.
  if (appLocked) await appUnlocked;
  if (!tappedReminder || standaloneScreen.hidden) return;
  let { type, id } = tappedReminder;
  tappedReminder = null;
  // As a Siri route (handlePendingIntentRoute): a half-filled form stays.
  if (state.route === "form" && state.formDirty) return;
  await loadData();
  // A Lease's Reminder from a build that didn't say which screen to open.
  if (type === "rentalAgreements") {
    id = getRecord(type, id)?.property_id;
    type = "properties";
  }
  // Deleted or hidden since it was scheduled: the app just opens.
  if (!Array.isArray(cache[type]) || !recordTypeEnabled(type) || !getRecord(type, id)) return;
  state.route = "detail";
  state.detail = { type, id };
  state.detailBack = null;
  state.resultsRoute = null;
  state.backTo = "dashboard";
  await render();
}
LocalNotifications?.addListener?.("localNotificationActionPerformed", ({ notification }) => {
  const extra = notification?.extra;
  // The connected app's Reminders are the server pages' to open.
  if (extra?.source !== "hearth-standalone") return;
  const type = extra.openType ?? extra.recordType;
  const id = extra.openId ?? extra.recordId;
  if (typeof type !== "string" || typeof id !== "string") return;
  tappedReminder = { type, id };
  openTappedReminder().catch((error) => console.error("[reminders] could not open the tapped reminder:", error));
});

let checkAfterUnlock = false;
// Coming back from the phone's Settings.
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible") return;
  // The lock screen can be up already (#934).
  if (appLocked) {
    if (checkAfterUnlock) return;
    checkAfterUnlock = true;
    await appUnlocked;
    checkAfterUnlock = false;
  }
  if (standaloneScreen.hidden) return;
  const before = state.notificationsOff;
  await refreshNotificationsOff().catch((error) => showStandaloneStatus(error.message || "Reminders could not be rescheduled."));
  if (state.notificationsOff !== before && ["reminders", "settings"].includes(state.route)) await render();
});

async function loadStandaloneModuleSettings() {
  const raw = await prefGet(STANDALONE_MODULES_KEY);
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) {
      state.enabledStandaloneModules = parsed.filter((key) => DEFAULT_STANDALONE_MODULE_KEYS.includes(key));
      return;
    }
  } catch {
    // Ignore malformed preferences and fall back to all optional modules.
  }
  state.enabledStandaloneModules = [...DEFAULT_STANDALONE_MODULE_KEYS];
}

async function saveStandaloneModuleSettings() {
  await prefSet(STANDALONE_MODULES_KEY, JSON.stringify(state.enabledStandaloneModules));
  // Turning a module off (or on) changes which records get Reminders.
  if (state.localRemindersEnabled) {
    await syncLocalReminders(false).catch((error) => showStandaloneStatus(error.message || "Saved, but reminders could not be rescheduled."));
  }
}

function moduleEnabled(moduleKey) {
  // Items are always on, and take the Inventory module's place (#380).
  if (itemsOn && moduleKey === "inventoryItems") return false;
  return state.enabledStandaloneModules.includes(moduleKey);
}

function recordTypeEnabled(type) {
  const root = RECORD_MODULE_ROOTS[type];
  return !root || moduleEnabled(root);
}

function visibleOptionalModules() {
  return OPTIONAL_MODULES.filter((module) => moduleEnabled(module.key));
}

function localId(prefix) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function nowIso() {
  return new Date().toISOString();
}

function valueOrNull(value) {
  const text = String(value ?? "").trim();
  return text.length > 0 ? text : null;
}

function numberOrNull(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

// An amount field, rounded to its currency (capAmount).
function amountOrNull(form, name, currency) {
  return capAmount(numberOrNull(fieldValue(form, name)), currency || defaultCurrency());
}

// A Contract's, Warranty's or Vehicle's own thresholds, normalised, or null
// when blank or unreadable, so the household default applies (#536), as
// on the web, where a blank field means "none of its own".
function reminderDaysOrDefault(value) {
  const days = parseReminderDays(value);
  if (days.length === 0) return null;
  return days.join(",");
}

// A Tenancy's thresholds (#388), normalised, or null when blank (the
// default applies) or when they don't parse: every part must be a whole
// number of days. saveRentalAgreement refuses the unparseable case.
function reminderDaysOrNull(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const parts = text.split(",").map((part) => part.trim());
  const valid = parts.every((part) => /^\d+$/.test(part) && Number(part) <= 3650);
  return valid ? parseReminderDays(text).join(",") : null;
}

function dateInputValue(value) {
  return value ? String(value).slice(0, 10) : "";
}

// Calendar days from today (device-local) to a date, as the web's Due policy
// counts them (duePolicy.ts daysBetween): both days go through Date.UTC, so a
// 23- or 25-hour DST day can't add or drop one.
function daysUntil(value) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!match) return null;
  const target = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(target)) return null;
  const today = new Date();
  return Math.round((target - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86400000);
}

// Every currency in use, copied from src/lib/currencies.ts, which says where
// the list comes from. tests/unit/currencies.test.ts checks that they match.
const CURRENCIES = {
  AED: "United Arab Emirates Dirham", AFN: "Afghan Afghani", ALL: "Albanian Lek", AMD: "Armenian Dram",
  AOA: "Angolan Kwanza", ARS: "Argentine Peso", AUD: "Australian Dollar", AWG: "Aruban Florin",
  AZN: "Azerbaijani Manat", BAM: "Bosnia-Herzegovina Convertible Mark", BBD: "Barbadian Dollar",
  BDT: "Bangladeshi Taka", BHD: "Bahraini Dinar", BIF: "Burundian Franc", BMD: "Bermudan Dollar",
  BND: "Brunei Dollar", BOB: "Bolivian Boliviano", BRL: "Brazilian Real", BSD: "Bahamian Dollar",
  BTN: "Bhutanese Ngultrum", BWP: "Botswanan Pula", BYN: "Belarusian Ruble", BZD: "Belize Dollar",
  CAD: "Canadian Dollar", CDF: "Congolese Franc", CHF: "Swiss Franc", CLP: "Chilean Peso", CNY: "Chinese Yuan",
  COP: "Colombian Peso", CRC: "Costa Rican Colón", CUP: "Cuban Peso", CVE: "Cape Verdean Escudo", CZK: "Czech Koruna",
  DJF: "Djiboutian Franc", DKK: "Danish Krone", DOP: "Dominican Peso", DZD: "Algerian Dinar", EGP: "Egyptian Pound",
  ERN: "Eritrean Nakfa", ETB: "Ethiopian Birr", EUR: "Euro", FJD: "Fijian Dollar", FKP: "Falkland Islands Pound",
  GBP: "British Pound", GEL: "Georgian Lari", GHS: "Ghanaian Cedi", GIP: "Gibraltar Pound", GMD: "Gambian Dalasi",
  GNF: "Guinean Franc", GTQ: "Guatemalan Quetzal", GYD: "Guyanaese Dollar", HKD: "Hong Kong Dollar",
  HNL: "Honduran Lempira", HTG: "Haitian Gourde", HUF: "Hungarian Forint", IDR: "Indonesian Rupiah",
  ILS: "Israeli New Shekel", INR: "Indian Rupee", IQD: "Iraqi Dinar", IRR: "Iranian Rial", ISK: "Icelandic Króna",
  JMD: "Jamaican Dollar", JOD: "Jordanian Dinar", JPY: "Japanese Yen", KES: "Kenyan Shilling", KGS: "Kyrgyz Som",
  KHR: "Cambodian Riel", KMF: "Comorian Franc", KPW: "North Korean Won", KRW: "South Korean Won",
  KWD: "Kuwaiti Dinar", KYD: "Cayman Islands Dollar", KZT: "Kazakhstani Tenge", LAK: "Laotian Kip",
  LBP: "Lebanese Pound", LKR: "Sri Lankan Rupee", LRD: "Liberian Dollar", LSL: "Lesotho Loti", LYD: "Libyan Dinar",
  MAD: "Moroccan Dirham", MDL: "Moldovan Leu", MGA: "Malagasy Ariary", MKD: "Macedonian Denar", MMK: "Myanmar Kyat",
  MNT: "Mongolian Tugrik", MOP: "Macanese Pataca", MRU: "Mauritanian Ouguiya", MUR: "Mauritian Rupee",
  MVR: "Maldivian Rufiyaa", MWK: "Malawian Kwacha", MXN: "Mexican Peso", MYR: "Malaysian Ringgit",
  MZN: "Mozambican Metical", NAD: "Namibian Dollar", NGN: "Nigerian Naira", NIO: "Nicaraguan Córdoba",
  NOK: "Norwegian Krone", NPR: "Nepalese Rupee", NZD: "New Zealand Dollar", OMR: "Omani Rial",
  PAB: "Panamanian Balboa", PEN: "Peruvian Sol", PGK: "Papua New Guinean Kina", PHP: "Philippine Peso",
  PKR: "Pakistani Rupee", PLN: "Polish Zloty", PYG: "Paraguayan Guarani", QAR: "Qatari Riyal", RON: "Romanian Leu",
  RSD: "Serbian Dinar", RUB: "Russian Ruble", RWF: "Rwandan Franc", SAR: "Saudi Riyal", SBD: "Solomon Islands Dollar",
  SCR: "Seychellois Rupee", SDG: "Sudanese Pound", SEK: "Swedish Krona", SGD: "Singapore Dollar",
  SHP: "St. Helena Pound", SLE: "Sierra Leonean Leone", SOS: "Somali Shilling", SRD: "Surinamese Dollar",
  SSP: "South Sudanese Pound", STN: "São Tomé & Príncipe Dobra", SVC: "Salvadoran Colón", SYP: "Syrian Pound",
  SZL: "Swazi Lilangeni", THB: "Thai Baht", TJS: "Tajikistani Somoni", TMT: "Turkmenistani Manat",
  TND: "Tunisian Dinar", TOP: "Tongan Paʻanga", TRY: "Turkish Lira", TTD: "Trinidad & Tobago Dollar",
  TWD: "New Taiwan Dollar", TZS: "Tanzanian Shilling", UAH: "Ukrainian Hryvnia", UGX: "Ugandan Shilling",
  USD: "US Dollar", UYU: "Uruguayan Peso", UZS: "Uzbekistani Som", VES: "Venezuelan Bolívar", VND: "Vietnamese Dong",
  VUV: "Vanuatu Vatu", WST: "Samoan Tala", XAF: "Central African CFA Franc", XCD: "East Caribbean Dollar",
  XCG: "Caribbean Guilder", XOF: "West African CFA Franc", XPF: "CFP Franc", YER: "Yemeni Rial",
  ZAR: "South African Rand", ZMW: "Zambian Kwacha", ZWG: "Zimbabwean Gold",
};
const POPULAR_CURRENCIES = "AUD USD EUR GBP CAD NZD JPY CHF CNY HKD SGD INR MXN BRL ZAR SEK NOK DKK KRW THB".split(" ");
const NO_DECIMALS = "BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF".split(" ");
const THREE_DECIMALS = "BHD IQD JOD KWD LYD OMR TND".split(" ");

function currencyDecimals(currency) {
  const code = String(currency ?? "").toUpperCase();
  if (NO_DECIMALS.includes(code)) return 0;
  return THREE_DECIMALS.includes(code) ? 3 : 2;
}

// An amount as it's saved, rounded to its currency's decimals, and the step of
// its field. These mirror src/lib/currencies.ts, which says why.
function shiftPoint(n, places) {
  const [digits, exponent = "0"] = String(n).split("e");
  return Number(`${digits}e${Number(exponent) + places}`);
}

function capAmount(amount, currency) {
  if (amount == null || !Object.hasOwn(CURRENCIES, currency.toUpperCase())) return amount;
  const decimals = currencyDecimals(currency);
  return Math.sign(amount) * shiftPoint(Math.round(shiftPoint(Math.abs(amount), decimals)), -decimals) || 0;
}

function amountStep(currency, saved) {
  if (!Object.hasOwn(CURRENCIES, currency.toUpperCase())) return "any";
  const amount = Number(saved ?? 0);
  if (Number.isFinite(amount) && capAmount(amount, currency) !== amount) return "any";
  return (10 ** -currencyDecimals(currency)).toFixed(currencyDecimals(currency));
}

// The regions whose own currency each one is.
const CURRENCY_REGIONS = {
  AUD: "AU",
  USD: "US",
  EUR: "AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MT NL PT SI SK",
  GBP: "GB",
  CAD: "CA",
  NZD: "NZ",
  JPY: "JP",
  CHF: "CH LI",
  CNY: "CN",
  HKD: "HK",
  SGD: "SG",
  INR: "IN",
  MXN: "MX",
  BRL: "BR",
  ZAR: "ZA",
  SEK: "SE",
  NOK: "NO",
  DKK: "DK",
  KRW: "KR",
  THB: "TH",
};

// The currency of the phone's region ("en-ZA" gives ZAR), or "" when there is
// no clear match.
function currencyForLocale(locale) {
  let region;
  try {
    region = new Intl.Locale(locale).region;
  } catch {
    return "";
  }
  return Object.keys(CURRENCY_REGIONS).find((code) => CURRENCY_REGIONS[code].split(" ").includes(region)) ?? "";
}

// #948: an amount with its currency's symbol and decimals, as formatCurrency
// in src/lib/utils.ts writes it ("$89.00" for AUD on an Australian phone), in
// the phone's region, as the household region is used on the web ("en-ZA"
// writes R 1 234,56).
function displayLocale() {
  return (typeof navigator !== "undefined" && navigator.language) || "en-AU";
}

function money(amount, currency = "AUD", locale = displayLocale()) {
  if (amount == null || amount === "") return null;
  const decimals = currencyDecimals(currency);
  const value = Number(amount);
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
  } catch {
    return `${currency} ${value.toFixed(decimals)}`;
  }
}

function defaultCurrency() {
  return String(cache.profile?.default_currency || "AUD").trim().toUpperCase() || "AUD";
}

function defaultDisplayName() {
  return String(cache.profile?.display_name || "Hearth standalone").trim() || "Hearth standalone";
}

function currencyOrDefault(value) {
  const text = String(value ?? "").trim().toUpperCase();
  return text || defaultCurrency();
}

// #948: how often a cost is paid, after the amount ("$89.00 a month"), and
// labels for stored values, as on the web (src/lib/contractTerms.ts and
// src/lib/utils.ts).
const COST_PERIODS = {
  WEEKLY: "a week",
  FORTNIGHTLY: "a fortnight",
  MONTHLY: "a month",
  QUARTERLY: "a quarter",
  ANNUALLY: "a year",
  ONE_OFF: "one-off",
};
const BILLING_LABELS = { WEEKLY: "Weekly", FORTNIGHTLY: "Fortnightly", MONTHLY: "Monthly", QUARTERLY: "Quarterly", ANNUALLY: "Annually", ONE_OFF: "One-off" };
const CONTRACT_STATUS_LABELS = { ACTIVE: "Active", CANCELLED: "Cancelled" };
const OCCUPANCY_LABELS = { OWNER_OCCUPIED: "Owner-occupied", RENTED: "Rented", VACANT: "Vacant", OTHER: "Other" };

function costPerPeriod(amount, billingFrequency) {
  if (!amount) return amount;
  const period = COST_PERIODS[billingFrequency];
  return period ? `${amount} ${period}` : amount;
}

// A stored value's label, or the value itself when it has none.
function valueLabel(labels, value) {
  if (value == null || value === "") return null;
  return Object.hasOwn(labels, value) ? labels[value] : String(value);
}

// "30 Jun 2099", or "Jun 30, 2099" where the phone's region writes the month
// first, with English month names as on the web (formatDate in src/lib/utils.ts).
const MONTH_FIRST = new Map();

// Whether the region writes the month before the day and year (en-US). A
// year-first region (ja-JP, sv-SE) gets "30 Jun 2099", the web's default.
function writesMonthFirst(locale) {
  if (!MONTH_FIRST.has(locale)) {
    let monthFirst = false;
    try {
      const parts = new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(2026, 0, 1));
      monthFirst = parts.find((part) => part.type !== "literal")?.type === "month";
    } catch {
      // A malformed language tag writes the day first.
    }
    MONTH_FIRST.set(locale, monthFirst);
  }
  return MONTH_FIRST.get(locale);
}

function dayLabel(year, month, day, locale) {
  const name = DUE_MONTHS[month - 1];
  return writesMonthFirst(locale) ? `${name} ${day}, ${year}` : `${day} ${name} ${year}`;
}

// A calendar date (an end date, purchase date and so on). These are days,
// not moments, so the stored day is shown whatever the phone's time zone.
function readableDate(value, locale = displayLocale()) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  if (!match) return String(value);
  return dayLabel(Number(match[1]), Number(match[2]), Number(match[3]), locale);
}

// The day a moment (an upload, a deletion, a sent reminder) fell on in the
// phone's time zone, as formatTimestamp does on the web.
function readableTimestamp(value, locale = displayLocale(), timeZone = undefined) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return readableDate(value, locale);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(date);
  const part = (type) => Number(parts.find((p) => p.type === type)?.value);
  return dayLabel(part("year"), part("month"), part("day"), locale);
}

function bytesLabel(size) {
  const number = Number(size);
  if (!Number.isFinite(number)) return "";
  if (number < 1024 * 1024) return `${Math.max(1, Math.round(number / 1024))} KB`;
  return `${(number / (1024 * 1024)).toFixed(1)} MB`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[char]);
}

// A saved money amount as a form field's starting value, padded to the
// currency's decimals (0 for JPY, 3 for KWD, else 2): 510.10 is stored as
// 510.1 and would otherwise show without its trailing zero. Only pads, never
// rounds: the padded text must read back as exactly the stored number
// (mirrors moneyInputValue in src/lib/utils.ts).
function moneyInputValue(value, currency) {
  if (value == null || value === "") return "";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value);
  const padded = amount.toFixed(currencyDecimals(currency));
  return Number(padded) === amount ? padded : String(amount);
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, "&#096;");
}

function getRecord(type, id) {
  return (cache[type] ?? []).find((row) => row.id === id) ?? null;
}

// The title of a linked record, or null when there is no link or its record
// is gone (#1038), so the detail shows no row.
function linkedTitle(type, id) {
  const row = id ? getRecord(type, id) : null;
  return row ? recordTitle(type, row) : null;
}

function docsFor(ownerType, ownerId) {
  return cache.documents.filter((doc) => doc.owner_type === ownerType && doc.owner_id === ownerId);
}

function ownerTypeForRecordType(type) {
  if (type === "contracts") return "contract";
  if (type === "products") return "product";
  if (type === "vehicles") return "vehicle";
  if (type === "vehicleItems") return "vehicle_item";
  if (type === "properties") return "property";
  if (type === "homeItems") return "home_item";
  if (type === "rentalAgreements") return "rental_agreement";
  if (type === "rentalStatements") return "rental_statement";
  if (type === "inventoryItems") return "inventory_item";
  if (type === "trips") return "trip";
  if (type === "tripSegments") return "trip_segment";
  if (type === "portfolios") return "portfolio";
  if (type === "holdings") return "holding";
  if (type === "trades") return "trade";
  return type;
}

function typeLabel(type) {
  // Mirrors src/components/nav-items.ts (#362) — keep these in sync with
  // that file's BASE_NAV_ITEMS labels and the glossary's nouns.
  return {
    contracts: "Contracts",
    products: itemsOn ? "Items" : "Warranties",
    vehicles: "Vehicles",
    vehicleItems: "Service records",
    properties: "Properties",
    homeItems: "Maintenance records",
    rentalAgreements: "Tenancies",
    rentalStatements: "Rental statements",
    inventoryItems: "Inventory",
    trips: "Travel",
    tripSegments: "Trip segments",
    portfolios: "Wealth",
    holdings: "Holdings",
    trades: "Trades",
    contract: "Contract",
    product: itemsOn ? "Item" : "Warranty",
    vehicle: "Vehicle",
    vehicle_item: "Service record",
    property: "Property",
    home_item: "Maintenance record",
    rental_agreement: "Tenancy",
    rental_statement: "Rental statement",
    inventory_item: "Item",
    trip: "Trip",
    trip_segment: "Trip segment",
    portfolio: "Portfolio",
    holding: "Holding",
    trade: "Trade",
    inbox: "Inbox",
  }[type] ?? type;
}

function recordTitle(type, row) {
  if (!row) return "Record";
  if (type === "contracts") return row.title;
  if (type === "products") return row.description;
  if (type === "vehicles") return row.label;
  if (type === "vehicleItems") return row.title;
  if (type === "properties") return row.label;
  if (type === "homeItems") return row.title;
  if (type === "rentalAgreements") return row.tenant_name ? `Tenancy · ${row.tenant_name}` : "Tenancy";
  if (type === "rentalStatements") return row.statement_date ? `Statement · ${readableDate(row.statement_date)}` : "Rental statement";
  if (type === "inventoryItems") return row.label;
  if (type === "trips") return row.title;
  if (type === "tripSegments") return row.title;
  if (type === "portfolios") return row.name;
  if (type === "holdings") return row.ticker;
  if (type === "trades") return `${row.type} ${row.ticker}`;
  return row.title ?? row.description ?? row.label ?? "Record";
}

function ownerLabel(doc) {
  const map = {
    contract: ["contracts", doc.owner_id],
    product: ["products", doc.owner_id],
    vehicle: ["vehicles", doc.owner_id],
    vehicle_item: ["vehicleItems", doc.owner_id],
    property: ["properties", doc.owner_id],
    home_item: ["homeItems", doc.owner_id],
    rental_agreement: ["rentalAgreements", doc.owner_id],
    rental_statement: ["rentalStatements", doc.owner_id],
    inventory_item: ["inventoryItems", doc.owner_id],
    trip: ["trips", doc.owner_id],
    trip_segment: ["tripSegments", doc.owner_id],
    portfolio: ["portfolios", doc.owner_id],
    holding: ["holdings", doc.owner_id],
    trade: ["trades", doc.owner_id],
  };
  const target = map[doc.owner_type];
  if (!target) return typeLabel(doc.owner_type);
  const record = getRecord(target[0], target[1]);
  return `${typeLabel(doc.owner_type)} · ${recordTitle(target[0], record)}`;
}

function hasDocument(type, id) {
  return docsFor(ownerTypeForRecordType(type), id).length > 0;
}

// ─── Due policy (#386, ADR 0002) ─────────────────────────────────────────────
// Hand-ported from src/lib/duePolicy.ts, which can't be imported here. It
// takes the same records (camelCase, as in the web) and gives the same
// entries: which dated obligations a record has, how many days each has left,
// its state and its badge text. tests/fixtures/due-policy-cases.json pins
// both: vitest runs it against the web module and the standalone suite runs
// it against this port, so a rule changed on one side only fails a suite.
// Lists, Needs attention, Upcoming and local Reminders all ask dueEntries();
// a standalone install is one household on one device, so "today" is the
// device's day (dueContext).
const DUE_DAY_MS = 86400000;
const DUE_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DUE_TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
const DUE_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DEFAULT_REMINDER_DAYS = "30,14,7,1";

function dueValidTimeZone(timeZone) {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

// The calendar day `now` falls on in `timeZone` (an invalid zone counts as UTC).
function dueHouseholdDay(now, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: dueValidTimeZone(timeZone) ? timeZone : "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type) => Number(parts.find((p) => p.type === type)?.value);
  const pad = (n, width = 2) => String(n).padStart(width, "0");
  return `${pad(part("year"), 4)}-${pad(part("month"))}-${pad(part("day"))}`;
}

// What every Due question on this device is asked with.
function dueContext() {
  return { today: localTermToday(), defaultReminderDays: householdDefaultReminderDays(), costReview: state.costReview };
}

// #243 - the Cost review setting, as the web's getCostReviewSetting: every six
// months unless changed, null when off. The first time it is read, today
// becomes the day Cost reviews were switched on, so Contracts already on the
// phone aren't all Overdue at once.
async function loadCostReviewSetting() {
  const stored = await prefGet(COST_REVIEW_MONTHS_KEY);
  if (stored === "off") return null;
  const months = Number(stored);
  let since = dueDay(await prefGet(COST_REVIEW_SINCE_KEY));
  if (!since) {
    since = localTermToday();
    // Not worth failing to open over: it is stored again on the next read.
    await prefSet(COST_REVIEW_SINCE_KEY, since).catch((error) => console.warn("Cost review start not saved:", error?.message));
  }
  return {
    intervalMonths: Number.isInteger(months) && months >= 1 && months <= MAX_COST_REVIEW_MONTHS ? months : DEFAULT_COST_REVIEW_MONTHS,
    since,
    // Days here are the phone's own, so the day a Contract was added is too.
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

// The household default Reminder thresholds (#536): the device's setting,
// else 30,14,7,1.
function householdDefaultReminderDays() {
  return state.defaultReminderDays || DEFAULT_REMINDER_DAYS;
}

// The default as typed, checked with the web's reminder.defaultDays rule
// (whole days, comma-separated), deduplicated and largest first; null
// when blank or invalid.
function normaliseDefaultReminderDays(value) {
  const text = String(value ?? "").trim();
  if (!text || !/^\d+(\s*,\s*\d+)*$/.test(text)) return null;
  const numbers = text.split(",").map((part) => Number(part.trim()));
  // A digit run too long for a safe integer would round or become Infinity.
  if (!numbers.every((number) => Number.isSafeInteger(number))) return null;
  return Array.from(new Set(numbers)).sort((a, b) => b - a).join(",");
}

function dueUtcMidnight(y, m, d) {
  const date = new Date(0);
  date.setUTCFullYear(y, m - 1, d);
  return date.getTime();
}

function dueDayOf(ms) {
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  if (Number.isNaN(year) || year < 0 || year > 9999) return null;
  const pad = (n, width = 2) => String(n).padStart(width, "0");
  return `${pad(year, 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

// A stored date's calendar day (its UTC date), or null when it isn't one.
function dueDay(value) {
  if (value == null || value === "") return null;
  if (value instanceof Date) return dueDayOf(value.getTime());
  if (typeof value !== "string") return null;
  if (DUE_DAY_PATTERN.test(value)) {
    const [y, m, d] = value.split("-").map(Number);
    return dueDayOf(dueUtcMidnight(y, m, d)) === value ? value : null;
  }
  if (DUE_TIMESTAMP_PATTERN.test(value)) return dueDayOf(new Date(value).getTime());
  return null;
}

function dueDayNumber(day) {
  const [y, m, d] = day.split("-").map(Number);
  return dueUtcMidnight(y, m, d) / DUE_DAY_MS;
}

function dueAddDays(day, days) {
  return dueDayOf((dueDayNumber(day) + days) * DUE_DAY_MS) ?? day;
}

function dueDaysBetween(from, to) {
  return dueDayNumber(to) - dueDayNumber(from);
}

// "3 Nov", or "3 Nov 2027" when it isn't this year.
function dueDateText(day, today) {
  const [, m, d] = day.split("-").map(Number);
  const short = `${d} ${DUE_MONTHS[m - 1] ?? ""}`;
  return day.slice(0, 4) === today.slice(0, 4) ? short : `${short} ${day.slice(0, 4)}`;
}

const DUE_VERBS = {
  cancelBy: "Cancel by",
  renews: "Renews",
  expires: "Expires",
  ends: "Ends",
  regoDue: "Registration due",
  insuranceDue: "Insurance due",
  serviceDue: "Service due",
  leaseEnds: "Lease ends",
  costReview: "Cost review",
  ended: "Ended",
  lapsed: "Lapsed",
};

function dueLabelText(label) {
  const ago = (days) => (days === 1 ? "yesterday" : `${days} days ago`);
  switch (label.key) {
    case "expiredAgo":
      return `Expired ${ago(label.days)}`;
    case "regoExpiredAgo":
      return `Registration expired ${ago(label.days)}`;
    case "insuranceExpiredAgo":
      return `Insurance expired ${ago(label.days)}`;
    case "serviceOverdue":
      return `Service overdue by ${label.days} ${label.days === 1 ? "day" : "days"}`;
    case "costReviewOverdue":
      return `Cost review overdue by ${label.days} ${label.days === 1 ? "day" : "days"}`;
    case "needsNewEndDate":
      return "Needs new end date";
    case "leaseEnded":
      return "Lease ended: set the new lease end";
    default: {
      const on = label.date === label.today ? "today" : dueDateText(label.date, label.today);
      return `${DUE_VERBS[label.key]} ${on}`;
    }
  }
}

function dueEntry(field, date, daysLeft, state, labelParts) {
  return { field, date, daysLeft, state, label: dueLabelText(labelParts) };
}

// Thresholds as the web's parseThresholds reads them, whole days only.
function dueWholeDayThresholds(value) {
  if (!value || !String(value).trim()) return [];
  const days = String(value)
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0 && Number.isInteger(n));
  return Array.from(new Set(days)).sort((a, b) => a - b);
}

// A record's Reminder thresholds, ascending: its own, else the default's.
function dueThresholds(reminderDaysBefore, defaultReminderDays = householdDefaultReminderDays()) {
  const own = dueWholeDayThresholds(reminderDaysBefore);
  return own.length > 0 ? own : dueWholeDayThresholds(defaultReminderDays);
}

// How far ahead a record becomes Due: its largest Reminder threshold.
function dueSoonWindow(reminderDaysBefore, defaultReminderDays) {
  const days = dueThresholds(reminderDaysBefore, defaultReminderDays);
  return days.length > 0 ? Math.max(...days) : 0;
}

function isDueEntry(entry) {
  return entry.state === "due-soon" || entry.state === "overdue";
}

function dueNoticeApplies(record) {
  return (
    record.renewalType !== "FIXED_TERM" &&
    record.noticePeriodDays != null &&
    Number.isInteger(record.noticePeriodDays) &&
    record.noticePeriodDays > 0
  );
}

function dueUpcoming(field, date, daysLeft, window, key, today) {
  return dueEntry(field, date, daysLeft, daysLeft <= window ? "due-soon" : "later", { key, date, today });
}

// #243 - Cost review (ADR 0005), hand-ported from src/lib/duePolicy.ts.
// tests/fixtures/cost-review-cases.json pins both copies.
const MAX_COST_REVIEW_MONTHS = 120;

function dueAddMonths(day, months) {
  const [y, m, d] = day.split("-").map(Number);
  const index = y * 12 + (m - 1) + months;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const pad = (n) => String(n).padStart(2, "0");
  return `${year}-${pad(month)}-${pad(Math.min(d, lastDay))}`;
}

// The day a Contract was added. `createdAt` is a moment, so its day is the
// one it falls on in the Cost review setting's zone (UTC when it has none).
function dueAddedDay(createdAt, timeZone) {
  if (createdAt instanceof Date) return dueDayOf(createdAt.getTime()) && dueHouseholdDay(createdAt, timeZone ?? "UTC");
  return typeof createdAt === "string" && DUE_TIMESTAMP_PATTERN.test(createdAt) ? dueAddedDay(new Date(createdAt), timeZone) : dueDay(createdAt);
}

function dueNoticeDeadline(record) {
  const end = dueDay(record.endDate);
  return end && dueNoticeApplies(record) ? dueAddDays(end, -record.noticePeriodDays) : null;
}

// The day a Contract's Cost review falls on, or null when it has none: Cost
// reviews are on and it is not Cancelled, auto-renews, has a cost and has no
// notice deadline. The household's interval after its last Cost review; never
// reviewed, after its start date (else the day it was added) or the day Cost
// reviews were switched on, whichever is later.
function costReviewDay(record, ctx) {
  const setting = ctx.costReview;
  if (!setting || !Number.isInteger(setting.intervalMonths)) return null;
  if (setting.intervalMonths < 1 || setting.intervalMonths > MAX_COST_REVIEW_MONTHS) return null;
  if (record.status === "CANCELLED" || record.renewalType !== "AUTO_RENEW") return null;
  if (typeof record.cost !== "number" || !(record.cost > 0)) return null;
  if (dueNoticeDeadline(record)) return null;
  const reviewed = dueDay(record.lastCostReviewAt);
  if (reviewed) return dueAddMonths(reviewed, setting.intervalMonths);
  const started = dueDay(record.startDate) ?? dueAddedDay(record.createdAt, setting.timeZone);
  const from = [started, dueDay(setting.since)].filter((day) => day != null).sort().at(-1);
  return from ? dueAddMonths(from, setting.intervalMonths) : null;
}

function dueContractEntries(record, ctx) {
  const entries = dueContractDateEntries(record, ctx);
  const review = costReviewDay(record, ctx);
  if (!review) return entries;
  const daysLeft = dueDaysBetween(ctx.today, review);
  // Once its day passes it is Overdue until someone answers it.
  if (daysLeft < 0) return [...entries, dueEntry("costReview", review, daysLeft, "overdue", { key: "costReviewOverdue", days: -daysLeft })];
  return [...entries, dueUpcoming("costReview", review, daysLeft, dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays), "costReview", ctx.today)];
}

// The notice deadline or the end date: only ever one of them.
function dueContractDateEntries(record, ctx) {
  if (record.status === "CANCELLED") return [];
  const end = dueDay(record.endDate);
  if (!end) return [];
  const { today } = ctx;
  const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
  if (dueNoticeApplies(record)) {
    const deadline = dueAddDays(end, -record.noticePeriodDays);
    const days = dueDaysBetween(today, deadline);
    if (days >= 0) return [dueUpcoming("noticeDeadline", deadline, days, window, "cancelBy", today)];
  }
  const daysLeft = dueDaysBetween(today, end);
  if (daysLeft >= 0) {
    if (record.renewalType === "AUTO_RENEW") return [dueEntry("endDate", end, daysLeft, "later", { key: "renews", date: end, today })];
    return [dueUpcoming("endDate", end, daysLeft, window, record.renewalType === "FIXED_TERM" ? "ends" : "expires", today)];
  }
  if (record.renewalType === "FIXED_TERM") return [dueEntry("endDate", end, daysLeft, "ended", { key: "ended", date: end, today })];
  if (record.renewalType === "AUTO_RENEW") return [dueEntry("endDate", end, daysLeft, "needs-new-end-date", { key: "needsNewEndDate" })];
  return [dueEntry("endDate", end, daysLeft, "overdue", { key: "expiredAgo", days: -daysLeft })];
}

function dueWarrantyEntries(record, ctx) {
  const end = dueDay(record.warrantyEndDate);
  if (!end) return [];
  const daysLeft = dueDaysBetween(ctx.today, end);
  if (daysLeft < 0) return [dueEntry("warrantyEndDate", end, daysLeft, "lapsed", { key: "lapsed", date: end, today: ctx.today })];
  return [dueUpcoming("warrantyEndDate", end, daysLeft, dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays), "ends", ctx.today)];
}

const DUE_VEHICLE_FIELDS = [
  { field: "regoExpiry", due: "regoDue", passed: "regoExpiredAgo" },
  { field: "insuranceExpiry", due: "insuranceDue", passed: "insuranceExpiredAgo" },
  { field: "nextServiceDue", due: "serviceDue", passed: "serviceOverdue" },
];

function dueVehicleEntries(record, ctx) {
  if (record.archivedAt != null) return [];
  const window = dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays);
  const entries = [];
  for (const { field, due, passed } of DUE_VEHICLE_FIELDS) {
    if (record.coveredFields?.includes(field)) {
      const ended = dueDay(record.fixedTermCoverEnds?.[field]);
      const daysLeft = ended ? dueDaysBetween(ctx.today, ended) : 0;
      if (ended && daysLeft < 0) entries.push(dueEntry(field, ended, daysLeft, "overdue", { key: passed, days: -daysLeft }));
      continue;
    }
    const date = dueDay(record[field]);
    if (!date) continue;
    const daysLeft = dueDaysBetween(ctx.today, date);
    entries.push(
      daysLeft < 0
        ? dueEntry(field, date, daysLeft, "overdue", { key: passed, days: -daysLeft })
        : dueUpcoming(field, date, daysLeft, window, due, ctx.today),
    );
  }
  return entries;
}

function dueTenancyEntries(record, ctx) {
  if (record.coveredFields?.includes("leaseEnd")) {
    const ended = dueDay(record.fixedTermCoverEnds?.leaseEnd);
    const daysLeft = ended ? dueDaysBetween(ctx.today, ended) : 0;
    return ended && daysLeft < 0 ? [dueEntry("leaseEnd", ended, daysLeft, "needs-new-end-date", { key: "leaseEnded" })] : [];
  }
  const end = dueDay(record.leaseEnd);
  if (!end) return [];
  const daysLeft = dueDaysBetween(ctx.today, end);
  if (daysLeft < 0) return [dueEntry("leaseEnd", end, daysLeft, "needs-new-end-date", { key: "leaseEnded" })];
  return [dueUpcoming("leaseEnd", end, daysLeft, dueSoonWindow(record.reminderDaysBefore, ctx.defaultReminderDays), "leaseEnds", ctx.today)];
}

// Every Due entry of a record, soonest first (a Vehicle's ties keep rego,
// insurance, service order). Trips are never Due.
function dueEntries(record, ctx) {
  const entries =
    record.kind === "contract" ? dueContractEntries(record, ctx)
    : record.kind === "warranty" ? dueWarrantyEntries(record, ctx)
    : record.kind === "vehicle" ? dueVehicleEntries(record, ctx)
    : record.kind === "tenancy" ? dueTenancyEntries(record, ctx)
    : [];
  return entries.sort((a, b) => a.daysLeft - b.daysLeft);
}

// The entries that get local Reminders, as the web's reminderEntries: today
// or ahead and not Ended, Lapsed or waiting on a new date, and never an
// auto-renewing Contract's end date (it just renews).
function dueReminderEntries(record, ctx) {
  return dueEntries(record, ctx).filter(
    (entry) =>
      entry.daysLeft >= 0 &&
      (entry.state === "due-soon" || entry.state === "later") &&
      !(record.kind === "contract" && record.renewalType === "AUTO_RENEW" && entry.field === "endDate"),
  );
}

// Which Reminders a record gets, as the web's phone reminders
// (upcomingReminderDays in src/lib/notifications/deviceReminders.ts): one per
// threshold whose day is today or ahead, and none while it Needs review. Like
// those, it has no catch-up for a threshold already passed. While the record is
// Snoozed it keeps only those from the day the Snooze ends: the web has none
// then and adds them when it next syncs, but nothing here syncs by itself.
// tests/fixtures/reminder-plan-cases.json pins both copies.
function reminderPlan(record, ctx) {
  const held = record.extractionPending === true;
  const thresholds = dueThresholds(record.reminderDaysBefore, ctx.defaultReminderDays);
  const from = activeSnoozeUntil(record, ctx) ?? ctx.today;
  const reminders = (held ? [] : dueReminderEntries(record, ctx)).flatMap((entry) =>
    thresholds
      .map((threshold) => ({ field: entry.field, date: entry.date, threshold, day: dueAddDays(entry.date, -threshold) }))
      .filter((reminder) => reminder.day >= from),
  );
  return { held, thresholds, reminders };
}

// ─── Snooze (#914), hand-ported from src/lib/snooze.ts ────────────────────────
// tests/fixtures/snooze-end-cases.json pins both copies.

const MAX_SNOOZE_DAYS = 366;
const SNOOZE_PRESETS = [
  { days: 7, label: "1 week" },
  { days: 30, label: "30 days" },
];

// The dates a Snooze is set against: change any of them and the Snooze ends.
function snoozeKey(record) {
  const day = (value) => dueDay(value) ?? "";
  if (record.kind === "contract") {
    // #243 - a Still needed answer ends the Snooze too. Only added once there
    // is one, so a Snooze set before then keeps its key.
    const reviewed = day(record.lastCostReviewAt);
    return `contract:${day(record.endDate)}:${record.noticePeriodDays ?? ""}${reviewed && `:${reviewed}`}`;
  }
  if (record.kind === "warranty") return `warranty:${day(record.warrantyEndDate)}`;
  return `vehicle:${day(record.regoExpiry)}:${day(record.insuranceExpiry)}:${day(record.nextServiceDue)}`;
}

// The day the record comes back while it's Snoozed, else null.
function activeSnoozeUntil(record, ctx) {
  if (record.kind === "tenancy") return null;
  const until = dueDay(record.snoozedUntil);
  if (!until || !record.snoozedFor || until <= ctx.today) return null;
  return record.snoozedFor === snoozeKey(record) ? until : null;
}

function snoozedUntilFor(type, row, ctx = dueContext()) {
  return SNOOZE_TYPES.includes(type) && !isArchived(row) ? activeSnoozeUntil(dueRecordFor(type, row), ctx) : null;
}

// ─── One Item from a Warranty and its Inventory items (#380) ─────────────────

// The web's mergeItemSources (src/lib/items/mergeSources.ts):
// tests/fixtures/item-merge-cases.json pins both copies. Values from the
// Inventory item added first win, the Warranty fills the gaps, every field
// whose values differ is flagged, and the Item is in Trash from the earliest
// day any of its sources was. Dates are compared as the strings they're
// stored as.
const ITEM_MERGE_FIELDS = ["description", "manufacturer", "model", "serialNumber", "purchaseDate", "price", "currency", "notes"];

function mergeItemSources({ product, inventoryItems }) {
  const present = (value) => value !== null && value !== undefined && value !== "";
  const sorted = [...inventoryItems].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id));
  const fields = {};
  const conflicts = [];
  for (const name of ITEM_MERGE_FIELDS) {
    const values = [...sorted.map((item) => item[name]), product[name]].filter(present);
    // A day stored with a time is still that day, and a price stored as text that number.
    const comparable = (value) => (name === "purchaseDate" ? String(value).slice(0, 10) : name === "price" ? Number(value) : value);
    if (values.some((value) => comparable(value) !== comparable(values[0]))) conflicts.push(name);
    if (values.length > 0) fields[name] = values[0];
  }
  const trashed = [product.deletedAt, ...sorted.map((item) => item.deletedAt)].filter(present);
  trashed.sort((a, b) => Date.parse(a) - Date.parse(b));
  return { fields, inventoryItemIds: sorted.map((item) => item.id), deletedAt: trashed[0] ?? null, conflicts };
}

const ITEM_COLUMNS = [
  "id", "description", "category", "manufacturer", "model", "vendor", "serial_number", "barcode", "purchase_date", "price",
  "currency", "location", "notes", "property_id", "has_warranty", "warranty_end_date", "reminder_days_before",
  "warranty_registered", "warranty_extended", "snoozed_until", "snoozed_for", "extraction_pending", "extraction_confirmed_at",
  "legacy_product_id", "legacy_inventory_ids", "merge_conflict_fields", "archived_at", "created_at", "updated_at", "deleted_at", "version",
];

// The Items this device's Warranties and Inventory items become, as the
// web stages them (src/lib/items/syncLegacyItem.ts): a Warranty and the
// Inventory items linked to it are one Item with a Warranty, which keeps the
// Warranty's id; an Inventory item with no Warranty is an Item without one,
// under its own id, and its two warranty switches are dropped.
function stagedItemRows(products, inventoryItems) {
  const productIds = new Set(products.map((product) => product.id));
  const mergeFields = (row, description, manufacturer, price) => ({
    id: row.id, description, manufacturer, model: row.model, serialNumber: row.serial_number, purchaseDate: row.purchase_date,
    price, currency: row.currency, notes: row.notes, createdAt: row.created_at, deletedAt: row.deleted_at,
  });
  const fromInventory = (row) => mergeFields(row, row.label, row.brand, row.purchase_price);
  const blank = Object.fromEntries(ITEM_COLUMNS.map((column) => [column, null]));

  const linkedTo = new Map();
  for (const item of inventoryItems) {
    if (productIds.has(item.warranty_product_id)) linkedTo.set(item.warranty_product_id, [...(linkedTo.get(item.warranty_product_id) ?? []), item]);
  }
  const withWarranty = products.map((product) => {
    const linked = linkedTo.get(product.id) ?? [];
    const merged = mergeItemSources({
      product: mergeFields(product, product.description, product.manufacturer, product.price),
      inventoryItems: linked.map(fromInventory),
    });
    const first = linked.find((item) => item.id === merged.inventoryItemIds[0]);
    return {
      ...blank,
      id: product.id,
      description: merged.fields.description ?? product.description,
      category: first?.category ?? null,
      manufacturer: merged.fields.manufacturer ?? null,
      model: merged.fields.model ?? null,
      vendor: product.vendor ?? null,
      serial_number: merged.fields.serialNumber ?? null,
      barcode: product.barcode ?? null,
      purchase_date: merged.fields.purchaseDate ?? null,
      price: merged.fields.price ?? null,
      currency: merged.fields.currency ?? product.currency ?? "AUD",
      location: first?.location ?? null,
      notes: merged.fields.notes ?? null,
      property_id: product.property_id ?? null,
      has_warranty: 1,
      warranty_end_date: product.warranty_end_date ?? null,
      reminder_days_before: product.reminder_days_before ?? null,
      warranty_registered: linked.some((item) => Number(item.warranty_registered)) ? 1 : 0,
      warranty_extended: linked.some((item) => Number(item.warranty_extended)) ? 1 : 0,
      snoozed_until: product.snoozed_until ?? null,
      snoozed_for: product.snoozed_for ?? null,
      extraction_pending: Number(product.extraction_pending) ? 1 : 0,
      extraction_confirmed_at: product.extraction_confirmed_at ?? null,
      legacy_product_id: product.id,
      legacy_inventory_ids: JSON.stringify(merged.inventoryItemIds),
      merge_conflict_fields: merged.conflicts.length ? JSON.stringify(merged.conflicts) : null,
      created_at: product.created_at,
      updated_at: product.updated_at,
      deleted_at: merged.deletedAt,
      // Its record's own version, so that an edit made after the switch
      // outranks the same record in a backup made before it.
      version: product.version ?? 1,
    };
  });

  const withoutWarranty = inventoryItems
    .filter((item) => !productIds.has(item.warranty_product_id))
    .map((item) => ({
      ...blank,
      id: item.id,
      description: item.label,
      category: item.category ?? null,
      manufacturer: item.brand ?? null,
      model: item.model ?? null,
      serial_number: item.serial_number ?? null,
      purchase_date: item.purchase_date ?? null,
      price: item.purchase_price ?? null,
      currency: item.currency ?? "AUD",
      location: item.location ?? null,
      notes: item.notes ?? null,
      has_warranty: 0,
      warranty_registered: 0,
      warranty_extended: 0,
      extraction_pending: 0,
      legacy_inventory_ids: JSON.stringify([item.id]),
      created_at: item.created_at,
      updated_at: item.updated_at,
      deleted_at: item.deleted_at ?? null,
      version: item.version ?? 1,
    }));

  return [...withWarranty, ...withoutWarranty];
}

// The Items as they are once switched on. An Item is in Trash only when
// every record it was made from is: a Warranty still in use isn't lost to a
// deleted duplicate.
function switchedItemRows(products, inventoryItems) {
  const live = new Set([...products, ...inventoryItems].filter((row) => !row.deleted_at).map((row) => row.id));
  const hasLiveSource = (row) => live.has(row.id) || JSON.parse(row.legacy_inventory_ids ?? "[]").some((id) => live.has(id));
  return stagedItemRows(products, inventoryItems).map((row) => (hasLiveSource(row) ? { ...row, deleted_at: null } : row));
}

// Brings the staged Items in line with the Warranties and Inventory items,
// in one transaction, at each launch: every Item is written again, and one
// no record stands behind any more is removed. No screen, Reminder or
// backup reads them yet (#380): the old records stay the ones in use, and a
// staging that fails leaves the app as it was.
async function stageItems() {
  // Once switched on, the Items are the records: nothing is staged over them.
  // This read is outside the catch below: if it fails the launch fails, and
  // doesn't carry on with the old records, whose edits would then be lost.
  const canonical = itemsCanonical();
  if (canonical && (await query("SELECT value FROM schema_metadata WHERE key = 'items_switched_on'")).length > 0) {
    itemsOn = true;
    return;
  }
  try {
    // Read and written in one turn at the database, so an edit can't land between the two.
    await withExclusiveDb(async () => {
      const [products, inventoryItems, staged] = await Promise.all([
        query("SELECT * FROM products"),
        query("SELECT * FROM inventory_items"),
        query("SELECT * FROM items"),
      ]);
      const rows = canonical ? switchedItemRows(products, inventoryItems) : stagedItemRows(products, inventoryItems);
      const ids = new Set(rows.map((row) => row.id));
      const before = new Map(staged.map((row) => [row.id, row]));
      // Only what changed is written: most launches write nothing.
      const same = (row) => {
        const old = before.get(row.id);
        return old !== undefined && ITEM_COLUMNS.every((column) => (old[column] ?? null) === (row[column] ?? null));
      };
      const insert = `INSERT OR REPLACE INTO items (${ITEM_COLUMNS.join(", ")}) VALUES (${ITEM_COLUMNS.map(() => "?").join(", ")})`;
      const set = [
        ...staged.filter((row) => !ids.has(row.id)).map((row) => ({ statement: "DELETE FROM items WHERE id = ?", values: [row.id] })),
        ...rows.filter((row) => !same(row)).map((row) => ({ statement: insert, values: ITEM_COLUMNS.map((column) => row[column]) })),
      ];
      // The marker goes in with the move: both or neither.
      if (canonical) set.push({ statement: "INSERT OR REPLACE INTO schema_metadata (key, value) VALUES ('items_switched_on', '1')", values: [] });
      if (set.length > 0) await runSetLocked(set);
    });
    itemsOn = canonical;
  } catch (error) {
    console.error("[items] staging failed:", error instanceof Error ? error.message : "unknown error");
  }
}

// ─── Local rows as Due records ────────────────────────────────────────────────

// A local row's date for the policy, under the web's input contract: the
// shell stores YYYY-MM-DD (forms and imports normalise to it), and anything
// the web would read as no date is no date here too.
function rowDueDate(value) {
  if (value == null || value === "") return null;
  return dueDay(String(value));
}

function snoozeFields(row) {
  return { snoozedUntil: rowDueDate(row.snoozed_until), snoozedFor: row.snoozed_for ?? null };
}

function contractDueRecord(row) {
  return {
    kind: "contract",
    endDate: rowDueDate(row.end_date),
    noticePeriodDays: row.notice_period_days == null || row.notice_period_days === "" ? null : Number(row.notice_period_days),
    renewalType: row.renewal_type ?? "MANUAL_RENEWAL",
    status: row.status ?? "ACTIVE",
    reminderDaysBefore: row.reminder_days_before,
    extractionPending: Number(row.extraction_pending ?? 0) === 1,
    cost: row.cost == null || row.cost === "" ? null : Number(row.cost),
    startDate: rowDueDate(row.start_date),
    createdAt: row.created_at ?? null,
    lastCostReviewAt: rowDueDate(row.last_cost_review_at),
    ...snoozeFields(row),
  };
}

function warrantyDueRecord(row) {
  return {
    kind: "warranty",
    // An Archived Item is never Due (#355).
    warrantyEndDate: isArchived(row) ? null : rowDueDate(row.warranty_end_date),
    reminderDaysBefore: row.reminder_days_before,
    extractionPending: !isArchived(row) && Number(row.extraction_pending ?? 0) === 1,
    ...snoozeFields(row),
  };
}

// As the web's vehicleDueRecord: a rego or insurance date a Contract Covers is
// named rather than left out, since a Snooze is set against the Vehicle's own
// dates (#456, #487, #914).
function vehicleDueRecordFor(row) {
  const covers = [...COVERED_VEHICLE_COLUMNS].flatMap(([field, column]) => {
    const cover = vehicleCoverRows(row.id).get(column);
    return cover ? [{ field, cover }] : [];
  });
  return {
    kind: "vehicle",
    regoExpiry: rowDueDate(row.rego_expiry),
    insuranceExpiry: rowDueDate(row.insurance_expiry),
    nextServiceDue: rowDueDate(row.next_service_due),
    reminderDaysBefore: row.reminder_days_before,
    coveredFields: covers.map(({ field }) => field),
    // A fixed-term Contract just ends, so from then the Vehicle is Overdue.
    fixedTermCoverEnds: Object.fromEntries(
      covers.filter(({ cover }) => cover.renewal_type === "FIXED_TERM").map(({ field, cover }) => [field, rowDueDate(cover.end_date)]),
    ),
    archivedAt: isArchived(row) ? row.archived_at : null,
    ...snoozeFields(row),
  };
}

// #457 — a Tenancy's linked Contract Covers it when its end date is the
// lease end and it is not Cancelled, in Trash or awaiting review, as on the
// web (isCoveringTenancy): the Contract's entries stand in for the lease end.
function tenancyCoveringContract(row) {
  if (!row.contract_id) return null;
  const contract = cache.contracts.find((c) => c.id === row.contract_id);
  if (!contract || contract.deleted_at || contract.status === "CANCELLED" || Number(contract.extraction_pending ?? 0) === 1) return null;
  const end = rowDueDate(contract.end_date);
  return end && end === rowDueDate(row.lease_end) ? contract : null;
}

function tenancyDueRecordFor(row) {
  const cover = tenancyCoveringContract(row);
  return {
    kind: "tenancy",
    leaseEnd: rowDueDate(row.lease_end),
    reminderDaysBefore: row.reminder_days_before,
    ...(cover
      ? { coveredFields: ["leaseEnd"], ...(cover.renewal_type === "FIXED_TERM" ? { fixedTermCoverEnds: { leaseEnd: rowDueDate(cover.end_date) } } : {}) }
      : {}),
  };
}

function dueRecordFor(type, row) {
  if (type === "contracts") return contractDueRecord(row);
  // An Item without a Warranty has no end date, so it is never Due (#380).
  if (type === "products") return warrantyDueRecord(row);
  if (type === "vehicles") return vehicleDueRecordFor(row);
  if (type === "rentalAgreements") return tenancyDueRecordFor(row);
  return null;
}

function dueEntriesFor(type, row, ctx = dueContext()) {
  const record = dueRecordFor(type, row);
  return record ? dueEntries(record, ctx) : [];
}

// #456 - Covers, hand-ported from src/lib/covers.ts. A Contract linked to a
// Vehicle, in a Covering Category, not cancelled, trashed or awaiting review,
// and with an end date, supplies the Vehicle's rego or insurance date. With several, the one
// ending last wins, then the one entered last. The Vehicle's own dates are
// never changed, so cancelling the Contract brings the manual date back.
// tests/fixtures/covers-cases.json pins both copies.
const COVERED_VEHICLE_FIELDS = new Map([
  ["CAR_INSURANCE", "insuranceExpiry"],
  ["REGISTRATION", "regoExpiry"],
]);
const COVERED_VEHICLE_COLUMNS = new Map([
  ["insuranceExpiry", "insurance_expiry"],
  ["regoExpiry", "rego_expiry"],
]);

// A stored date or timestamp as milliseconds; missing or unreadable sorts first.
function timeOf(value) {
  const time = value ? Date.parse(String(value)) : NaN;
  return Number.isNaN(time) ? 0 : time;
}

// Which of a Vehicle's linked Contracts Covers each date, at most one per date.
function vehicleCovers(contracts) {
  const winners = new Map();
  for (const contract of contracts) {
    const field = COVERED_VEHICLE_FIELDS.get(contract.category);
    if (!field || contract.deletedAt || contract.status === "CANCELLED" || contract.extractionPending || !contract.endDate) continue;
    const current = winners.get(field);
    // Same order as the web's compareCovers: later end (full timestamp), then
    // entered later, then id.
    const order = current
      ? timeOf(contract.endDate) - timeOf(current.endDate) ||
        timeOf(contract.createdAt) - timeOf(current.createdAt) ||
        String(contract.id).localeCompare(String(current.id))
      : 1;
    if (order > 0) winners.set(field, contract);
  }
  return [...winners].map(([field, contract]) => ({ field, contractId: contract.id, fixedTerm: contract.renewalType === "FIXED_TERM" }));
}

// The Covering Contract rows of a stored Vehicle, by the column they Cover.
function vehicleCoverRows(vehicleId) {
  const rows = cache.contracts.filter((row) => row.vehicle_id === vehicleId);
  const covers = vehicleCovers(
    rows.map((row) => ({
      id: row.id,
      category: row.category,
      status: row.status,
      renewalType: row.renewal_type,
      extractionPending: Number(row.extraction_pending ?? 0) === 1,
      endDate: row.end_date,
      createdAt: row.created_at,
      deletedAt: row.deleted_at,
    })),
  );
  return new Map(covers.map((cover) => [COVERED_VEHICLE_COLUMNS.get(cover.field), rows.find((row) => row.id === cover.contractId)]));
}

// The date the Vehicle shows for a field: the Covering Contract's end date, else its own.
function vehicleDerivedDate(row, field) {
  return vehicleCoverRows(row.id).get(field)?.end_date ?? row[field];
}

// A detail line for a rego or insurance date: where a Covered date comes from,
// or the hint to add the policy as a Contract when it was typed in by hand.
function vehicleDateLine(row, field) {
  const cover = vehicleCoverRows(row.id).get(field);
  const date = readableDate(vehicleDerivedDate(row, field));
  if (cover) return `${date} · From ${cover.title}`;
  const thing = field === "rego_expiry" ? "registration" : "policy";
  return row[field] ? `${date} · Add the ${thing} as a contract to track cost and documents` : date;
}

// Why a record is in Needs attention, split into Due and Housekeeping as on
// the web (src/lib/needsAttention.ts): the fields of its Due entries, and
// what needs tidying. Ended Contracts and Lapsed Warranties give neither, and
// a Snoozed record only Needs review.
// tests/fixtures/attention-group-cases.json pins both copies.
function attentionGroups(record, ctx) {
  const entries = activeSnoozeUntil(record, ctx) ? [] : dueEntries(record, ctx);
  return {
    due: entries.filter(isDueEntry).map((entry) => entry.field),
    housekeeping: [
      ...(record.extractionPending ? ["needs-review"] : []),
      ...(entries.some((entry) => entry.state === "needs-new-end-date") ? ["needs-new-end-date"] : []),
    ],
  };
}

// #386 — a record's rows in Needs attention. One that Needs review and is Due
// has a row for each, as on the web.
function attentionRowsFor(type, row) {
  // Only a rented Property's current Tenancy has a Due lease end (#388, #355).
  if (type === "rentalAgreements" && !isCurrentTenancy(row)) return [];
  const ctx = dueContext();
  const record = dueRecordFor(type, row);
  if (!record) return [];
  const groups = attentionGroups(record, ctx);
  const entries = dueEntries(record, ctx);
  const rows = [];
  if (groups.housekeeping.includes("needs-review")) {
    // #412 — Needs review is Housekeeping: a neutral badge, as in the web app.
    rows.push({ tone: "neutral", label: "Needs review", meta: "Confirm details before reminders run", daysLeft: null });
  }
  if (groups.due.length > 0) {
    const due = entries.filter((entry) => groups.due.includes(entry.field));
    const overdue = due.some((entry) => entry.state === "overdue");
    rows.push({
      tone: overdue ? "danger" : "warning",
      label: overdue ? "Overdue" : "Due soon",
      meta: due.map((entry) => entry.label).join(" · "),
      daysLeft: due[0].daysLeft,
      canSnooze: SNOOZE_TYPES.includes(type),
      // #243 - a Cost review is answered here: what it costs a year, and Still needed.
      ...(groups.due.includes("costReview") ? { stillNeeded: true, meta: [due.map((entry) => entry.label).join(" · "), yearlyCostText(row)].filter(Boolean).join(" · ") } : {}),
    });
  }
  if (groups.housekeeping.includes("needs-new-end-date")) {
    const tidy = entries.find((entry) => entry.state === "needs-new-end-date");
    rows.push({ tone: "neutral", label: "Needs new end date", meta: tidy.label, daysLeft: tidy.daysLeft });
  }
  return rows;
}

// The one badge a record's own card shows: Needs review comes first (#412).
function attentionForRecord(type, row) {
  return attentionRowsFor(type, row)[0] ?? null;
}

// A Tenancy whose lease end can be Due: its Property is rented, not
// Archived, and this is that Property's current (most recent) lease.
function isCurrentTenancy(row) {
  const property = cache.properties.find((candidate) => candidate.id === row.property_id);
  if (!property || isArchived(property) || Number(property.is_rented ?? 0) !== 1) return false;
  return currentTenancyFor(property.id)?.id === row.id;
}

const ATTENTION_TONE_ORDER = { danger: 0, warning: 1, neutral: 2 };

function buildAttentionItems() {
  const rows = [
    ...cache.contracts.map((row) => ({ type: "contracts", row })),
    ...activeRows(cache.products).map((row) => ({ type: "products", row })),
    ...(moduleEnabled("vehicles") ? activeRows(cache.vehicles).map((row) => ({ type: "vehicles", row })) : []),
    ...(moduleEnabled("properties") ? cache.rentalAgreements.map((row) => ({ type: "rentalAgreements", row })) : []),
  ];
  // Due first (overdue, then due soon), then Housekeeping; soonest first in each.
  return rows
    .flatMap((item) => attentionRowsFor(item.type, item.row).map((attention) => ({ ...item, attention })))
    .sort((a, b) =>
      ATTENTION_TONE_ORDER[a.attention.tone] - ATTENTION_TONE_ORDER[b.attention.tone] ||
      (a.attention.daysLeft ?? 0) - (b.attention.daysLeft ?? 0) ||
      String(recordTitle(a.type, a.row)).localeCompare(String(recordTitle(b.type, b.row))));
}

async function storeFile(ownerType, ownerId, file) {
  if (!file || file.size === 0) return null;
  if (!Filesystem) throw new Error("Native file storage bridge unavailable.");
  const { bytes, mimeType } = await validateFile(file);
  const sha256 = await sha256Hex(bytes);
  const extension = (file.name.toLowerCase().match(/\.[a-z0-9]{1,10}$/) ?? [""])[0];
  const storageKey = `${ownerType}/${ownerId}/${crypto.randomUUID()}${extension}`;
  const data = bytesToBase64(bytes);
  // On-device OCR can take up to RECOGNIZE_TEXT_TIMEOUT_MS, so it runs
  // before the gate rather than holding up every other write.
  const extractedText = await extractedTextFor(file, data, mimeType);
  // The file and its row are written as one step at the gate, like every
  // document change, so a restore never runs in between (#226 review).
  await withExclusiveDb(async () => {
    await Filesystem.writeFile({
      directory: FILE_DIRECTORY,
      path: `${FILE_ROOT}/${storageKey}`,
      data,
      recursive: true,
    });
    try {
      await runLocked(
        "INSERT INTO documents (id, owner_type, owner_id, filename, storage_key, mime_type, size, sha256, extracted_text, uploaded_at, version, important, is_head) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 1)",
        [localId("document"), ownerType, ownerId, file.name.slice(0, 255), storageKey, mimeType, file.size, sha256, extractedText, nowIso()],
      );
    } catch (error) {
      await Filesystem.deleteFile({ directory: FILE_DIRECTORY, path: `${FILE_ROOT}/${storageKey}` }).catch(() => undefined);
      throw error;
    }
  });
  return storageKey;
}

async function storeInboxFile(file) {
  if (!file || file.size === 0) return null;
  if (!Filesystem) throw new Error("Native file storage bridge unavailable.");
  const { bytes, mimeType } = await validateFile(file);
  const sha256 = await sha256Hex(bytes);
  const extension = (file.name.toLowerCase().match(/\.[a-z0-9]{1,10}$/) ?? [""])[0];
  const storageKey = `inbox/${crypto.randomUUID()}${extension}`;
  const data = bytesToBase64(bytes);
  // OCR runs before the gate, as in storeFile.
  const extractedText = await extractedTextFor(file, data, mimeType);
  await withExclusiveDb(async () => {
    await Filesystem.writeFile({
      directory: FILE_DIRECTORY,
      path: `${FILE_ROOT}/${storageKey}`,
      data,
      recursive: true,
    });
    try {
      await runLocked(
        "INSERT INTO inbox_documents (id, filename, storage_key, mime_type, size, status, sha256, extracted_text, uploaded_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
        [localId("inbox"), file.name.slice(0, 255), storageKey, mimeType, file.size, inboxStatusForHash(sha256), sha256, extractedText, nowIso()],
      );
    } catch (error) {
      await Filesystem.deleteFile({ directory: FILE_DIRECTORY, path: `${FILE_ROOT}/${storageKey}` }).catch(() => undefined);
      throw error;
    }
  });
  return storageKey;
}

// --- On-device scanning and text recognition (HearthScan) ------------------
// Text already read off a just-scanned file, so storing it doesn't OCR twice.
const scannedFileText = new WeakMap();
// A form's scanned file, used when its file input has nothing chosen.
const scannedFormFiles = new WeakMap();
// Native OCR runs off the main thread but can still be slow on a long PDF.
// Past this, an import or upload goes ahead without text rather than hang.
const RECOGNIZE_TEXT_TIMEOUT_MS = 30000;
// Set once from HearthScan.isAvailable() when standalone mode opens, so the
// Scan button only shows on a device that can actually scan.
let scannerAvailable = false;

async function checkScannerAvailability() {
  if (!HearthScan) return;
  try {
    const result = await HearthScan.isAvailable();
    scannerAvailable = result?.scanner === true;
  } catch {
    scannerAvailable = false;
  }
}

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function documentFileInput(required = false) {
  const input = fileField("Document file", `accept=".pdf,.doc,.docx,image/jpeg,image/png,image/webp,image/heic" ${required ? "required " : ""}`);
  if (!HearthScan || !scannerAvailable) return input;
  return `${input}
      <button type="button" class="secondary" data-scan-document>Scan with camera</button>
      <p class="muted" data-scan-summary hidden></p>`;
}

function cleanExtractedText(text) {
  const cleaned = String(text ?? "").trim();
  return cleaned ? cleaned.slice(0, MAX_EXTRACTED_TEXT_LENGTH) : null;
}

// Best-effort: a device that can't read the file (or a Word document) just
// stores no text, exactly as before on-device recognition existed.
async function recognizeDocumentText(base64, mimeType) {
  if (!HearthScan || !RECOGNIZABLE_MIME_TYPES.has(mimeType)) return null;
  try {
    const result = await withTimeout(HearthScan.recognizeText({ data: base64, mimeType }), RECOGNIZE_TEXT_TIMEOUT_MS, "Reading text took too long.");
    return cleanExtractedText(result?.text);
  } catch {
    return null;
  }
}

async function extractedTextFor(file, base64, mimeType) {
  if (scannedFileText.has(file)) return scannedFileText.get(file);
  return recognizeDocumentText(base64, mimeType);
}

async function scanIntoForm(form) {
  if (!HearthScan || !form) return;
  const result = await HearthScan.scanDocument();
  if (!result || result.cancelled) return;
  const file = new File([base64ToBlob(String(result.pdf ?? ""), "application/pdf")], `Scan ${nowIso().slice(0, 10)}.pdf`, { type: "application/pdf" });
  if (file.size === 0) throw new Error("The scan came back empty.");
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("That scan is over 15MB. Try scanning fewer pages.");
  const text = cleanExtractedText(result.text);
  scannedFileText.set(file, text);
  scannedFormFiles.set(form, file);
  const input = form.elements.namedItem("file");
  if (input) {
    input.value = "";
    input.required = false;
    showChosenFileName(input);
  }
  const pages = Number(result.pageCount ?? 0);
  const skipped = Number(result.skippedPages ?? 0);
  const summary = form.querySelector("[data-scan-summary]");
  if (summary) {
    const kept = skipped > 0 ? ` (the first ${pages}; ${skipped} more page${skipped === 1 ? " was" : "s were"} left out)` : "";
    summary.textContent = `Scanned ${pages} page${pages === 1 ? "" : "s"}${kept}${text ? "" : " (no text found)"}. It's attached when you save.`;
    summary.hidden = false;
  }
  const filled = prefillFromScan(form, text);
  showStandaloneStatus(
    filled > 0
      ? `Filled ${filled} field${filled === 1 ? "" : "s"} from the scan. Check them before saving.`
      : "Scanned. The document is attached when you save.",
    true,
  );
}

// #806: an auto-renewing Contract reminds before its notice deadline, so
// without a notice period it gets no Reminders.
function lacksNoticePeriod(renewalType, days) {
  return renewalType === "AUTO_RENEW" && !(Number(days) > 0);
}

// #806: the notice deadline counts back from the end date, so with both
// missing the note asks for both, in place of the end date note.
function noticePeriodNote(hasEndDate) {
  return `This contract renews automatically, so Hearth reminds you before the notice deadline, not the end date. Add ${hasEndDate ? "a notice period" : "an end date and a notice period"} to get reminders.`;
}

// #941: the web's warrantyLength.ts. Fifty years: past this, a typed length
// is a typo, not a warranty.
const MAX_WARRANTY_MONTHS = 600;

/** A typed length as whole months, or null when it isn't 1 to MAX_WARRANTY_MONTHS. */
function warrantyMonths(text) {
  const typed = String(text ?? "").trim();
  if (!/^\d+$/.test(typed)) return null;
  const months = Number(typed);
  return months >= 1 && months <= MAX_WARRANTY_MONTHS ? months : null;
}

/** The warranty end date a typed length gives from the purchase date, or null when either is unusable. */
function warrantyLengthEnd({ purchaseDate, months }) {
  const count = warrantyMonths(months);
  const day = validTermDay(purchaseDate);
  // 30 February parses as a date; adding no months gives it back only if it is a real day.
  if (count === null || !day || day !== purchaseDate || termAddMonths(day, 0) !== day) return null;
  return termAddMonths(day, count);
}

// #941: while a Warranty has no end date, "Warranty length (months)" offers
// the end date it gives. A calculator only: the field has no name, so the
// length isn't saved, and the date is filled in only when the offer is taken.
function updateWarrantyLength(form) {
  const field = form?.querySelector("[data-warranty-length]");
  if (!field) return;
  const hasEndDate = Boolean(fieldValue(form, "warrantyEndDate"));
  field.hidden = hasEndDate;
  const typed = hasEndDate ? "" : field.querySelector("[data-warranty-months]").value;
  const months = warrantyMonths(typed);
  const day = warrantyLengthEnd({ purchaseDate: fieldValue(form, "purchaseDate"), months: typed });
  const offer = form.querySelector("[data-use-warranty-end]");
  offer.hidden = !day;
  offer.dataset.useWarrantyEnd = day ?? "";
  offer.textContent = day ? `Use ${readableDate(day)} (${months} ${months === 1 ? "month" : "months"} from purchase)` : "";
  const note = form.querySelector("[data-warranty-length-note]");
  note.hidden = typed.trim() === "" || Boolean(day);
  // Emptied while hidden: a hidden note still describes the field to a screen reader.
  if (note.hidden) note.textContent = "";
  else note.textContent = months === null ? `Enter a whole number of months, up to ${MAX_WARRANTY_MONTHS}.` : "Add a purchase date to work out the end date.";
}

// #789, #806: the notes for what a Contract or Warranty still needs before it
// can be reminded about, kept up to date as the fields change.
function updateReminderNotes(form) {
  const endNote = form?.querySelector("[data-no-end-date]");
  if (!endNote) return;
  const hasEndDate = Boolean(form.querySelector('[name="endDate"], [name="warrantyEndDate"]')?.value);
  const noticeNote = form.querySelector("[data-no-notice-period]");
  const needsNotice = Boolean(noticeNote) && lacksNoticePeriod(form.elements.namedItem("renewalType").value, fieldValue(form, "noticePeriodDays"));
  if (noticeNote) {
    noticeNote.hidden = !needsNotice;
    noticeNote.textContent = noticePeriodNote(hasEndDate);
  }
  endNote.hidden = hasEndDate || needsNotice;
}

// #957: a cost with no billing frequency adds nothing to the monthly total or
// Spending. Same words as the web (NO_BILLING_FREQUENCY_NOTE in
// src/components/EndDateNote.tsx).
const NO_BILLING_FREQUENCY_NOTE = "This cost won't count toward the dashboard's monthly total or Spending until a billing frequency is set.";

function lacksBillingFrequency(cost, billingFrequency) {
  return String(cost ?? "").trim() !== "" && !billingFrequency;
}

function updateBillingNote(form) {
  const note = form?.querySelector("[data-no-billing-frequency]");
  if (note) note.hidden = !lacksBillingFrequency(fieldValue(form, "cost"), fieldValue(form, "billingFrequency"));
}

// Only fills empty fields on a new Contract or Warranty, and ticks Needs
// review so reminders wait until a person has checked the guesses.
function prefillFromScan(form, text) {
  if (!text || form.dataset.id) return 0;
  const type = form.dataset.saveType;
  const values = type === "contracts" ? contractFieldsFromText(text) : type === "products" ? productFieldsFromText(text) : null;
  if (!values) return 0;
  let filled = 0;
  for (const [name, value] of Object.entries(values)) {
    if (value == null || value === "") continue;
    const control = form.elements.namedItem(name);
    if (!control || control.value) continue;
    control.value = value;
    if (control.value !== value) continue;
    filled += 1;
    // #920: these forms have no currency of their own and save the default.
    const amount = name === "cost" || name === "price";
    const summary = form.querySelector("[data-scan-summary]");
    if (amount && summary && values.currency && values.currency !== defaultCurrency()) {
      summary.textContent += ` The document's ${name} is in ${values.currency}, but Hearth will save it in ${defaultCurrency()}. Change the amount if you need to.`;
    }
  }
  updateReminderNotes(form);
  updateBillingNote(form);
  updateWarrantyLength(form);
  const review = form.elements.namedItem("needsReview");
  if (filled > 0 && review) review.checked = true;
  return filled;
}

async function readStoredDocumentText(id) {
  const doc = cache.documents.find((item) => item.id === id);
  if (!doc || !Filesystem) return;
  const file = await Filesystem.readFile({ directory: FILE_DIRECTORY, path: `${FILE_ROOT}/${doc.storage_key}` });
  const text = await recognizeDocumentText(String(file.data ?? ""), doc.mime_type);
  if (!text) {
    showStandaloneStatus("No text found in this document.");
    return;
  }
  await run("UPDATE documents SET extracted_text = ?, version = version + 1 WHERE id = ?", [text, id]);
  showStandaloneStatus("Text read. This document now shows up in search.", true);
  await render();
}

// Hand port of the server's regex field rules (src/lib/documents/
// textHeuristics.ts, fieldExtraction.ts, invoiceFieldExtraction.ts) — the
// shell has no build step to share them. Keep the patterns in step.
const SCAN_MONTHS = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };

function scanIsoDate(day, month, year) {
  const y = year.length === 2 ? `20${year}` : year;
  const d = Number(day);
  const m = Number(month);
  if (m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return Number.isNaN(new Date(iso).getTime()) ? undefined : iso;
}

// Numeric dates are read day/month/year when ambiguous, as on the server.
function scanMatchDate(text) {
  const numeric = text.match(/\b(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})\b/);
  if (numeric) {
    const iso = scanIsoDate(numeric[1], numeric[2], numeric[3]);
    if (iso) return iso;
  }
  const iso8601 = text.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (iso8601) {
    const iso = scanIsoDate(iso8601[3], iso8601[2], iso8601[1]);
    if (iso) return iso;
  }
  const monthName = text.match(/\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})\b/i);
  if (monthName) {
    const iso = scanIsoDate(monthName[1], SCAN_MONTHS[monthName[2].toLowerCase()], monthName[3]);
    if (iso) return iso;
  }
  return undefined;
}

function scanLabeledDate(text, labels) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!labels.test(lines[i])) continue;
    const iso = scanMatchDate(lines.slice(i, i + 2).join(" "));
    if (iso) return iso;
  }
  return undefined;
}

function scanLabeledValue(text, labels, valuePattern) {
  for (const line of text.split(/\r?\n/)) {
    if (!labels.test(line)) continue;
    const match = line.match(valuePattern);
    if (match) return match[1].trim();
  }
  return undefined;
}

// --- Amount parsing: a port of parseAmount in src/lib/documents/textHeuristics.ts.
// tests/unit/text-heuristics-cost.test.ts runs this block and the server's
// functions on tests/fixtures/amount-scan-cases.json, so change both together.
// An amount after a currency sign or code: "$1,234.56", "€1.234,56",
// "R 1 234,56", "¥12,000", "CHF 1'234.50", "kr 450". The sign and number are
// on one line, and the number takes one of three forms:
// - grouped in threes by one consistent comma, dot, apostrophe, non-breaking
//   space or thin space, with an optional decimal part;
// - grouped in threes by plain spaces, but only with a decimal part or at the
//   end of the line / before punctuation, so "$50 100 items" reads as 50;
// - a plain digit run with an optional decimal part.
// "R" only counts when a digit follows it (after an optional space), and the
// amount mustn't run on into more digits. Any three capitals match here;
// scanIsCurrencyMark says which are codes.
const SCAN_AMOUNT_PATTERN =
  /(\b(?:[A-Z]{3}|[Kk]r\.?)|[$£€¥]|\bR(?=[^\S\r\n]?\d))[^\S\r\n]*(\d{1,3}([,.'\u2019\u00A0\u2009\u202F])\d{3}(?:\3\d{3})*(?:(?!\3)[.,]\d+)?|\d{1,3} \d{3}(?: \d{3})*(?:[.,]\d+|(?=[^\S\r\n]*(?:[\r\n]|$|[^\w\s])))|\d+(?:[.,]\d+)?)(?!\d)/g;

// An amount before its code: "45.00 PLN", "1 234,56 kr". Group 4 is a number
// straight after the code, which the code may belong to instead ("2 USD 45.00").
// It isn't consumed, so it can still be an amount itself ("2 PCS 45.00 PLN").
// A percentage there is a rate, not an amount ("100 CHF 20% VAT", #1090).
const SCAN_AMOUNT_BEFORE_CODE_PATTERN =
  /(?:^|[^\w,.'\u2019/$£€¥-])(\d{1,3}([ ,.'\u2019\u00A0\u2009\u202F])\d{3}(?:\2\d{3}){0,5}(?:(?!\2)[.,]\d+)?|\d+(?:[.,]\d+)?)[^\S\r\n]*([A-Z]{3}|[Kk]r)\b(?=(?:[^\S\r\n]*(\d[\d.,]*)(?![\d.,]|[^\S\r\n]?%))?)/g;

const SCAN_AMOUNT_SPACES = /[ '\u2019\u00A0\u2009\u202F]/g;

// An amount cut short by a malformed grouping ("$1.234.56", "$12,34,567", "CHF 1'23'456").
const SCAN_MALFORMED_TAIL = /[.,'\u2019]\d/y;
// "EUR 8.1% VAT": a rate, not an amount (#1090).
const SCAN_PERCENT_TAIL = /[^\S\r\n]?%/y;
// "R2D2", "R2 D2": a reference, not an amount in rand.
const SCAN_REFERENCE_TAIL = /[A-Za-z]|[^\S\r\n]?[A-Za-z]\d/y;
// "CAD 2D", "SEK 14/11/2026": a name or a date, not a whole amount.
const SCAN_NAME_OR_DATE_TAIL = /[A-Za-z]|[/:-]\d/y;

// These count whatever the number after them looks like.
const SCAN_PLAIN_MARKS = new Set(["$", "£", "€", "¥", "AUD", "USD", "NZD", "GBP", "EUR", "JPY", "ZAR"]);
// Codes that are also words, names or abbreviations ("ALL 12", "TOP 10"). They
// only count beside a number written as money ("ALL 1,200.00").
const SCAN_WORD_CODES = new Set("ALL AMD BAM BOB COP CUP CVE GEL MAD MOP PEN RON SDG SOS TOP TRY".split(" "));

// "$45.00 CAD" and "NZD $45.00": a code that says which $ it is, unless it goes
// with another number ("$45.00 USD 30.00").
const SCAN_CODE_AFTER_AMOUNT = /[^\S\r\n]*([A-Z]{3})\b(?![^\S\r\n]*(?:[$£€¥]|\d(?![\d.,]*[^\S\r\n]?%)))/y;
const SCAN_CODE_BEFORE_MARK = /(\d[^\S\r\n]*)?\b([A-Z]{3})[^\S\r\n]*$/;

// How sure it is that a number is an amount. The surest one in a line wins,
// and the first of those.
const SCAN_CLEAR = 0;
const SCAN_RAND = 1;
const SCAN_POSSIBLE = 2;
const SCAN_UNLIKELY = 3;

function scanFollowedBy(pattern, text, at) {
  pattern.lastIndex = at;
  return pattern.test(text);
}

function scanIsCurrencyMark(mark) {
  return SCAN_PLAIN_MARKS.has(mark) || /^(?:R|kr\.?)$/i.test(mark) || Object.hasOwn(CURRENCIES, mark);
}

// With one kind of separator, three digits after a lone one are a thousands
// group ("1.234"), except after a lone 0 ("0.500"), or after a dot in a
// currency with three decimals ("KWD 1.234"). Tunisia writes that dot as a comma.
function scanIsGrouped(parts, separator, mark) {
  if (parts.length > 2) return true;
  if (parts[0] === "0" || parts[0].length > 3 || parts[1].length !== 3) return false;
  return currencyDecimals(mark) !== 3 || (separator === "," && mark !== "TND");
}

// Turns a matched number into a plain decimal string ("1.234,56" → "1234.56").
// With both "." and "," the last one is the decimal separator. With one kind
// only, it's a thousands separator when it splits the number into groups of
// three ("1.234", "12,000,000"), otherwise a decimal separator ("12,50", "12.5").
function scanNormaliseNumber(raw, mark) {
  const digits = raw.replace(SCAN_AMOUNT_SPACES, "");
  const lastDot = digits.lastIndexOf(".");
  const lastComma = digits.lastIndexOf(",");
  let whole;
  let fraction;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalAt = Math.max(lastDot, lastComma);
    whole = digits.slice(0, decimalAt).replace(/[.,]/g, "");
    fraction = digits.slice(decimalAt + 1);
  } else if (lastDot >= 0 || lastComma >= 0) {
    const parts = digits.split(/[.,]/);
    if (scanIsGrouped(parts, lastDot >= 0 ? "." : ",", mark)) {
      whole = parts.join("");
    } else {
      whole = parts[0];
      fraction = parts[1];
    }
  } else {
    whole = digits;
  }
  // Yen and the like have no minor unit, so a decimal part is dropped rather than kept.
  if (fraction === undefined || currencyDecimals(mark === "¥" ? "JPY" : mark) === 0) return whole;
  return `${whole}.${fraction}`;
}

// Undefined when the number isn't an amount: a bare one beside a word code
// ("ALL 12"), or one that starts with a 0.
function scanRankBesideCode(mark, number) {
  const isWord = SCAN_WORD_CODES.has(mark);
  if (/\D/.test(number)) return isWord ? SCAN_POSSIBLE : SCAN_CLEAR;
  return isWord || /^0\d/.test(number) ? undefined : SCAN_POSSIBLE;
}

// A single digit straight after the R ("Unit R2") is more likely a name than an amount.
function scanRankRand(number, text, end) {
  if (/^0\d/.test(number) || scanFollowedBy(SCAN_REFERENCE_TAIL, text, end)) return undefined;
  return /^\d$/.test(number) && text[end - 2] === "R" ? SCAN_UNLIKELY : SCAN_RAND;
}

function scanRankAfterMark(mark, number, text, end) {
  if (mark === "R") return scanRankRand(number, text, end);
  if (SCAN_PLAIN_MARKS.has(mark)) return SCAN_CLEAR;
  if (/^\d+$/.test(number) && scanFollowedBy(SCAN_NAME_OR_DATE_TAIL, text, end)) return undefined;
  return scanRankBesideCode(mark, number);
}

// The currency of an amount after `mark`: the mark's own, or a code beside it
// when the mark is shared by several currencies ("$", "¥", "kr", "R").
function scanCurrencyOfMark(mark, text, at, end) {
  if (mark === "£") return "GBP";
  if (mark === "€") return "EUR";
  if (Object.hasOwn(CURRENCIES, mark)) return mark;
  SCAN_CODE_AFTER_AMOUNT.lastIndex = end;
  const before = SCAN_CODE_BEFORE_MARK.exec(text.slice(Math.max(0, at - 40), at));
  const codes = [SCAN_CODE_AFTER_AMOUNT.exec(text)?.[1], before?.[1] ? undefined : before?.[2]];
  return codes.find((code) => code !== undefined && Object.hasOwn(CURRENCIES, code) && !SCAN_WORD_CODES.has(code));
}

function scanAmountsAfterMarks(text) {
  const amounts = [];
  for (const match of text.matchAll(SCAN_AMOUNT_PATTERN)) {
    const [whole, mark] = match;
    const at = match.index;
    let number = match[2];
    let end = at + whole.length;
    if (scanFollowedBy(SCAN_PERCENT_TAIL, text, end)) {
      // "$45 100% refundable": the amount ends before the rate.
      const lead = /^\d{1,3}(?= \d)/.exec(number)?.[0];
      if (!lead) continue;
      end -= number.length - lead.length;
      number = lead;
    }
    if (!scanIsCurrencyMark(mark) || scanFollowedBy(SCAN_MALFORMED_TAIL, text, end)) continue;
    const rank = scanRankAfterMark(mark, number, text, end);
    if (rank === undefined) continue;
    amounts.push({ at, value: scanNormaliseNumber(number, mark), rank, currency: scanCurrencyOfMark(mark, text, at, end) });
  }
  return amounts;
}

// "Invoice 2024 PLN" or "Tel 021 555 1234 CHF": a year, or the end of a phone
// number or another run of numbers, not an amount. One written with decimals or
// a thousands separator is an amount, and a date before it doesn't count as a run.
function scanIsYearOrRun(number, text, start) {
  if (/[.,'\u2019]/.test(number)) return false;
  if (/^(?:(?:19|20)\d\d$|0\d)/.test(number)) return true;
  const before = text.slice(Math.max(0, start - 12), start);
  // The spaces a number can be grouped with all count (#1090).
  if (/(?:\d{4}-\d\d-\d\d|[/:.,]\d+)[ \u00A0\u2009\u202F]$/.test(before)) return false;
  return /(?:\d\)?[ \u00A0\u2009\u202F]|\+)$/.test(before);
}

function scanAmountsBeforeCodes(text) {
  const amounts = [];
  for (const match of text.matchAll(SCAN_AMOUNT_BEFORE_CODE_PATTERN)) {
    const [, number, , mark, next] = match;
    if (!scanIsCurrencyMark(mark)) continue;
    // "2 USD 45.00": the code belongs to the second number, unless only the
    // first is written as money ("45.00 PLN 12 months").
    if (next && (/^\d+$/.test(number) || /[.,]\d/.test(next))) continue;
    // The match can start with the character before the number.
    if (scanIsYearOrRun(number, text, match.index + (/^\d/.test(match[0]) ? 0 : 1))) continue;
    const rank = scanRankBesideCode(mark, number);
    if (rank === undefined) continue;
    const currency = Object.hasOwn(CURRENCIES, mark) ? mark : undefined;
    amounts.push({ at: match.index, value: scanNormaliseNumber(number, mark), rank, currency });
  }
  return amounts;
}

// The surest currency-marked amount in the text, or undefined if there isn't
// one. parseAmount on the server has the full rules.
function scanReadAmount(text) {
  return [...scanAmountsAfterMarks(text), ...scanAmountsBeforeCodes(text)].sort((a, b) => a.rank - b.rank || a.at - b.at)[0];
}

// The amount on a "total" line, or else the first one. On each kind of line, a
// clear amount comes before a possible one.
function scanCost(text) {
  return scanReadCost(text)?.value;
}

// The currency of the amount scanCost picks, or undefined when its mark doesn't say (#920).
function scanCostCurrency(text) {
  return scanReadCost(text)?.currency;
}

function scanReadCost(text) {
  const priority = /(total|amount due|balance due|premium|monthly fee|amount payable|payment)/i;
  const found = [];
  for (const line of text.split(/\r?\n/)) {
    const amount = scanReadAmount(line);
    if (!amount) continue;
    const order = (priority.test(line) ? 0 : 2) + (amount.rank === SCAN_POSSIBLE ? 1 : 0);
    if (order === 0) return amount;
    found[order] ??= amount;
  }
  return found.find((amount) => amount !== undefined);
}
// --- End of amount parsing.

function scanEmail(text) {
  return text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/)?.[0];
}

function scanCompanyLine(text) {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 1 && line.length < 80);
  const companyLine = lines.find(
    (line) => !/\$|gst|total|balance due|amount due/i.test(line) && /(pty ltd|ltd\.?|inc\.?|llc|limited|insurance|telecom|energy|utilities)/i.test(line),
  );
  return (companyLine ?? lines[0])?.slice(0, 200);
}

const SCAN_FREQUENCY_WORDS = [
  ["WEEKLY", /\bweekly\b/],
  ["MONTHLY", /\bmonthly\b/],
  ["QUARTERLY", /\bquarterly\b/],
  ["ANNUALLY", /\b(annual(ly)?|yearly|per annum|p\.a\.)\b/],
  ["ONE_OFF", /\bone[\s-]?(off|time)\b/],
];
const SCAN_AMOUNT_LINE = /(total|amount due|balance due|premium|monthly fee|amount payable|payment).*\d/i;
// The line up to its first rate: "Annual payment discount: 10% until 2026"
// states a rate, not the amount (#1090). Walked by hand, so a long run of
// digits is read once.
function scanBeforeRate(line) {
  let at = line.indexOf("%");
  if (at < 0) return line;
  if (/\s/.test(line[at - 1] ?? "")) at--;
  while (/[\d.,]/.test(line[at - 1] ?? "")) at--;
  return line.slice(0, at);
}

// An amount with its currency: "EUR 600", "R 14,946.00", "$50".
const SCAN_MARKED_AMOUNT = /(?:[$£€¥]|\b(?:AUD|USD|NZD|GBP|EUR|JPY|ZAR|R))[^\S\r\n]?\d/;

// Whether the line states the amount. A rate doesn't, but an amount after it
// does: "Annual premium incl. 20% tax: EUR 600".
function scanStatesAmount(line) {
  if (SCAN_AMOUNT_LINE.test(scanBeforeRate(line))) return true;
  const rate = line.indexOf("%");
  return rate >= 0 && SCAN_AMOUNT_LINE.test(line) && SCAN_MARKED_AMOUNT.test(line.slice(rate + 1));
}

function scanFrequenciesIn(text) {
  const lower = text.toLowerCase();
  return SCAN_FREQUENCY_WORDS.filter(([, word]) => word.test(lower)).map(([frequency]) => frequency);
}

// The one frequency the document states, or the one on the amount's own line
// when it names several, else none (#937). Port of findBillingFrequency;
// tests/fixtures/billing-frequency-scan-cases.json runs against both.
function scanBillingFrequency(text) {
  const all = scanFrequenciesIn(text);
  if (all.length <= 1) return all[0];
  const onAmountLines = scanFrequenciesIn(text.split(/\r?\n/).filter(scanStatesAmount).join("\n"));
  return onAmountLines.length === 1 ? onAmountLines[0] : undefined;
}

// Keys are the contract form's input names.
function contractFieldsFromText(text) {
  return {
    provider: scanCompanyLine(text),
    contractNumber: scanLabeledValue(text, /(account|policy|contract|reference|customer|member)\s*(no\.?|number|id)/i, /[:#]?\s*([A-Za-z0-9-/]{4,30})\s*$/),
    startDate: scanLabeledDate(text, /(start date|commencement|effective date|policy start|contract start|term start|cover start)/i),
    endDate: scanLabeledDate(text, /(end date|expiry|expiration|renewal date|valid until|valid to|policy end|contract end|term end|cover end)/i),
    cost: scanCost(text),
    currency: scanCostCurrency(text),
    billingFrequency: scanBillingFrequency(text),
    contactEmail: scanEmail(text),
  };
}

// "Manufacturer warranty: 24 months" and "Brand new" aren't brands (#788).
// tests/fixtures/invoice-scan-cases.json runs against this and the server.
const SCAN_MANUFACTURER =
  /\b(?:(?:manufacturer|brand)(?:\s*name)?\s*[:#]|made by\b[:#]?)(?!\s*\d+\s*(?:months?|years?)\b)\s*([A-Za-z0-9&'.\- ]{2,60})\s*$/i;
const SCAN_WARRANTY_END =
  /\b(?:warranty|guarantee)(?:\s+(?:period|cover|coverage))?\s+(?:expires|expiry|expiration|ends?|valid\s+(?:until|to|till)|until)\b(?:\s+(?:date|on)\b)?/i;

// A date with nothing but punctuation, a format hint or a weekday before it, so
// "24 months from 14/11/2026" isn't an end date.
const SCAN_LEADING_DATE =
  /^[\s:#|.,–—-]*(?:\([dmy\s/.-]+\)[\s:]*)?(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*[\s.,]+)?(\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}\s+[a-z]{3,9}\.?\s+\d{4})\b/i;

// The date after the label, or alone at the start of the next line.
function scanWarrantyEndDate(text) {
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const label = SCAN_WARRANTY_END.exec(lines[i]);
    if (!label) continue;
    const rest = lines[i].slice(label.index + label[0].length);
    const next = lines[i + 1] ?? "";
    const date = SCAN_LEADING_DATE.exec(/^[\s:]*$/.test(rest) ? next : rest);
    const iso = date ? scanMatchDate(date[1]) : undefined;
    if (iso) return iso;
  }
  return undefined;
}

// Keys are the warranty form's input names.
function productFieldsFromText(text) {
  return {
    vendor: scanCompanyLine(text),
    manufacturer: scanLabeledValue(text, /(manufacturer|brand|made by)/i, SCAN_MANUFACTURER),
    model: scanLabeledValue(text, /model\s*(no\.?|number)?\s*[:#]/i, /[:#]\s*([A-Za-z0-9-/]{2,40})\s*$/),
    description: scanLabeledValue(text, /(product|item)\s*(name|description)?\s*[:#]/i, /[:#]\s*(.{3,100})\s*$/),
    serialNumber: scanLabeledValue(text, /(serial\s*(no\.?|number)?|s\/n|imei)/i, /[:#]?\s*([A-Za-z0-9-/]{4,40})\s*$/),
    purchaseDate: scanLabeledDate(text, /(invoice date|purchase date|date of purchase|order date|tax invoice|receipt date)/i),
    price: scanCost(text),
    currency: scanCostCurrency(text),
    warrantyEndDate: scanWarrantyEndDate(text),
  };
}
// ---------------------------------------------------------------------------

function inboxStatusForHash(sha256) {
  if (!sha256) return "NEEDS_REVIEW";
  return cache.documents.some((doc) => doc.sha256 === sha256) ? "POSSIBLE_DUPLICATE" : "NEEDS_REVIEW";
}

async function validateFile(file) {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("File is too large (15MB max).");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const sniffed = sniffMimeType(bytes);
  if (!sniffed) throw new Error("That file's contents don't match a supported format.");
  const labelled = GENERIC_MIME_TYPES.has(file.type) ? sniffed : file.type;
  if (!ALLOWED_MIME_TYPES.has(labelled)) throw new Error("Unsupported file type. Use PDF, Word, or image files.");
  const acceptable = CONTAINER_EQUIVALENTS[sniffed] ?? [sniffed];
  if (!acceptable.includes(labelled)) throw new Error(`That file is labelled ${labelled} but its contents are ${sniffed}.`);
  return { bytes, mimeType: labelled };
}

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function startsWith(bytes, expected, offset = 0) {
  if (bytes.length < offset + expected.length) return false;
  return expected.every((byte, index) => bytes[offset + index] === byte);
}

function ascii(bytes, start, end) {
  return String.fromCharCode(...bytes.slice(start, end));
}

function sniffMimeType(bytes) {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  if (startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4) && HEIC_BRANDS.includes(ascii(bytes, 8, 12))) return "image/heic";
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return "application/msword";
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  return null;
}

let purchasesConfigured = false;

// One-time in-app purchase gate: standalone/local-hosting mode requires
// buying "standalone_unlock" (see REVENUECAT_* constants above); connecting
// to a self-hosted server stays free and never touches this SDK at all.
async function ensurePurchasesConfigured() {
  if (!Purchases) throw new Error("In-app purchase bridge unavailable.");
  if (purchasesConfigured) return;
  const platform = Capacitor.getPlatform();
  const apiKey = platform === "ios" ? REVENUECAT_API_KEY_IOS : REVENUECAT_API_KEY_ANDROID;
  await Purchases.configure({ apiKey, appUserID: null });
  purchasesConfigured = true;
}

async function isStandaloneUnlocked() {
  await ensurePurchasesConfigured();
  const { customerInfo } = await Purchases.getCustomerInfo();
  return Boolean(customerInfo.entitlements.active[STANDALONE_ENTITLEMENT_ID]);
}

async function fetchStandalonePackage() {
  await ensurePurchasesConfigured();
  const offerings = await Purchases.getOfferings();
  const packages = offerings.current?.availablePackages ?? [];
  // Only the unlock itself: another product in the offering is never sold in its place.
  return packages.find((pkg) => pkg.product.identifier === STANDALONE_PRODUCT_ID) ?? null;
}

async function purchaseStandaloneUnlock() {
  const pkg = await fetchStandalonePackage();
  if (!pkg) throw new Error("Standalone unlock is not available for purchase right now.");
  const { customerInfo } = await Purchases.purchasePackage({ aPackage: pkg });
  return Boolean(customerInfo.entitlements.active[STANDALONE_ENTITLEMENT_ID]);
}

async function restoreStandalonePurchase() {
  await ensurePurchasesConfigured();
  const { customerInfo } = await Purchases.restorePurchases();
  return Boolean(customerInfo.entitlements.active[STANDALONE_ENTITLEMENT_ID]);
}

function showPaywallStatus(message, ok = false) {
  showStatus(paywallStatus, message, ok);
}

// #791: what the store library says goes to the log, never to the screen. API
// keys (appl_…, goog_…) are cut out in case a message quotes one.
function logPurchaseError(step, error) {
  const detail = String(error?.message ?? error).replace(/\b[a-z]{2,5}_[A-Za-z0-9]{8,}/g, "[key]");
  console.error(`[purchases] ${step} failed:`, error?.code ?? "no code", detail);
}

async function showPaywall({ checkFailed = false } = {}) {
  show("paywall");
  const priceEl = $("paywall-price");
  const buyButton = $("paywall-buy-button");
  const retryButton = $("paywall-retry-button");
  priceEl.textContent = "Loading price…";
  buyButton.disabled = true;
  retryButton.hidden = true;
  paywallStatus.hidden = true;
  try {
    const pkg = await fetchStandalonePackage();
    if (pkg) {
      priceEl.textContent = `${pkg.product.priceString}, paid once. Unlocks standalone mode on this device for good.`;
      buyButton.disabled = false;
    } else {
      priceEl.textContent = "This purchase isn't available right now. Try again later.";
      retryButton.hidden = false;
    }
    if (checkFailed) {
      showPaywallStatus("Couldn't check whether you've already bought this. If you have, tap Restore purchases.");
    }
  } catch (error) {
    logPurchaseError("load price", error);
    priceEl.textContent = "Couldn't load the price. Check your internet connection and try again.";
    retryButton.hidden = false;
  }
}

async function openStandalone() {
  let checkFailed = false;
  const unlocked = await isStandaloneUnlocked().catch((error) => {
    logPurchaseError("check purchase", error);
    checkFailed = true;
    return false;
  });
  if (unlocked) {
    await enterStandaloneApp();
    return;
  }
  // A check that failed doesn't mean it isn't bought, so Siri keeps its answers.
  if (!checkFailed) {
    await writeDueSummary({}, "Standalone mode isn't unlocked on this phone. Open Hearth to unlock it.");
  }
  await showPaywall({ checkFailed });
}

// Runs a Buy or Restore, then opens the app if it unlocked it. Opening is
// apart from the purchase, so a failure there never reads as a failed payment.
async function unlockFromPaywall(button, { step, busy, locked, failed, unlock }) {
  button.disabled = true;
  showPaywallStatus(busy, true);
  let unlocked = false;
  try {
    try {
      unlocked = await unlock();
    } catch (error) {
      if (error?.userCancelled) {
        showPaywallStatus("Purchase cancelled.");
        return;
      }
      logPurchaseError(step, error);
      showPaywallStatus(failed);
      return;
    }
    if (!unlocked) {
      showPaywallStatus(locked);
      return;
    }
    await enterStandaloneApp();
  } catch (error) {
    console.error("[standalone] opening after unlock failed:", error);
    show("paywall");
    showPaywallStatus("Hearth is unlocked, but it couldn't open. Close the app and open it again.");
  } finally {
    button.disabled = false;
    // Paid for, so there is nothing left to buy even if opening failed.
    if (unlocked) $("paywall-buy-button").disabled = true;
  }
}

// #492: on iOS, FILE_DIRECTORY (DATA) is the app's Documents folder, which
// iCloud and Finder device backups include. The plugin creates each folder
// and sets isExcludedFromBackup on it; Apple excludes a folder's contents
// with it, so files written later are covered without marking each one. The
// SQLite plugin already excludes its own database folder. A folder removed
// with rmdir loses the flag, so every rmdir of one is followed by this call.
// A failure doesn't stop the app, and the next launch tries again; it is
// logged, with the folder names only.
const BACKUP_EXCLUDED_FOLDERS = [FILE_ROOT, RESTORE_STAGING_ROOT, RESTORE_ASIDE_ROOT];
function backupExclusionApplies() {
  return Boolean(BackupExclusion) && Capacitor?.getPlatform?.() === "ios";
}

async function excludeFromBackup(options) {
  if (!backupExclusionApplies()) return;
  await BackupExclusion.excludeFolders(options).catch((error) => {
    console.error(`[backup-exclusion] ${options.paths.join(", ")}:`, error instanceof Error ? error.message : "unknown error");
  });
}

async function excludeStandaloneFoldersFromBackup() {
  if (!backupExclusionApplies()) return;
  await excludeFromBackup({ paths: BACKUP_EXCLUDED_FOLDERS });
  // Document files a cleared, unreadable restore kept (clearUnreadableRestoreJournal).
  const { files = [] } = await Promise.resolve().then(() => Filesystem.readdir({ directory: FILE_DIRECTORY, path: "" })).catch(() => ({}));
  const kept = files.map((entry) => (typeof entry === "string" ? entry : entry?.name)).filter((name) => name?.startsWith(`${RESTORE_ASIDE_ROOT}-kept-`));
  if (kept.length > 0) await excludeFromBackup({ paths: kept, ifExists: true });
}

// Unencrypted backups from before #226 sit in DOCUMENTS/hearth-backups,
// also the iOS Documents folder. Excluded too, but only if the folder is
// already there: creating it would change what the legacy-backup card finds.
async function excludeLegacyBackupFolderFromBackup() {
  await excludeFromBackup({ paths: [BACKUP_ROOT], ifExists: true });
}

async function enterStandaloneApp() {
  standaloneRecordsOpen = false;
  await checkScannerAvailability();
  if (await appLockEnabled()) await lockApp();
  show("standalone");
  await prefSet(MODE_KEY, "standalone");
  await initDb();
  await excludeStandaloneFoldersFromBackup();
  await excludeLegacyBackupFolderFromBackup();
  await recoverInterruptedRestore().catch(() => undefined);
  // #818: only a new install has no profile yet; it gets one with its currency.
  if ((await query("SELECT id FROM local_profile WHERE id = 'local' LIMIT 1")).length === 0) {
    askForCurrency();
    return;
  }
  await openStandaloneRecords();
}

function askForCurrency() {
  const suggested = currencyForLocale(navigator.language);
  $("first-currency").innerHTML = `<option value="">Choose a currency</option>${currencyOptions(suggested)}`;
  show("currency");
}

async function saveFirstCurrency() {
  const now = nowIso();
  await run(
    "INSERT OR IGNORE INTO local_profile (id, display_name, default_currency, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, 1)",
    ["local", "Hearth standalone", $("first-currency").value, now, now],
  );
  show("standalone");
  await openStandaloneRecords();
}

async function openStandaloneRecords() {
  // A failure leaves the Trash as it was; the next launch tries again.
  await purgeExpiredTrashedDocuments().catch(() => undefined);
  await loadStandaloneModuleSettings();
  await loadReminderDeliveryState();
  await refreshNotificationsOff().catch((error) => showStandaloneStatus(error.message || "Reminders could not be rescheduled."));
  await loadBackupState().catch(() => undefined);
  await render();
  await openTappedReminder();
  standaloneRecordsOpen = true;
  takeSharedFileNow();
}

async function openConnected() {
  show("connected");
  // #543 covers answering from the server.
  await writeDueSummary({}, 'Hearth is connected to your server. Say "Show what\'s due in Hearth" to open it.');
  await prefSet(MODE_KEY, "connected");
  if (!ServerConfig) {
    showStatus(connectedStatus, "Native bridge unavailable. Open this build on a device or simulator.");
    return;
  }
  // `opened`: the server's page has loaded since the last time this was asked,
  // so it was a later page that failed. Connect again, as on a new launch.
  const { url, opened } = await ServerConfig.getServerUrl();
  if (opened) forgetAttempt();
  if (url) $("server-url").value = url;
}

// #799: a Siri route asked for while the http warning shows. The native side
// keeps it for 15 seconds only, so it travels with the pass.
let httpWarningPath = "";

/** #799: whether "Connect anyway" was just chosen for this address. `useUp` spends the pass. */
async function hasHttpPass(origin, useUp) {
  const stored = await prefGet(HTTP_PASS_KEY);
  if (!stored) return false;
  if (useUp) await prefRemove(HTTP_PASS_KEY);
  try {
    const pass = JSON.parse(stored);
    const age = Date.now() - pass.at;
    const valid = pass.origin === origin && age >= 0 && age < HTTP_PASS_MS;
    if (valid && useUp) httpWarningPath = pass.path ?? "";
    return valid;
  } catch {
    return false;
  }
}

/** #799: shows the warning and returns true, unless it isn't needed or "Connect anyway" was just chosen for this address. */
async function stopForHttpWarning(url, useUpPass = false) {
  if (!needsHttpWarning(url)) {
    if (useUpPass) await prefRemove(HTTP_PASS_KEY);
    return false;
  }
  const { origin } = new URL(url);
  if (await hasHttpPass(origin, useUpPass)) return false;
  $("http-warning-address").textContent = origin;
  show("http-warning");
  $("http-warning-cancel").focus();
  return true;
}

async function acceptHttpWarning() {
  await prefSet(HTTP_PASS_KEY, JSON.stringify({ origin: $("http-warning-address").textContent, at: Date.now(), path: httpWarningPath }));
  show("connected");
  $("connect-form").requestSubmit();
}

function cancelHttpWarning() {
  httpWarningPath = "";
  show("connected");
  $("connect-form").querySelector("[type=submit]").focus();
  showStatus(connectedStatus, "Not connected.", true);
}

async function autoConnectIfSaved() {
  if (!ServerConfig) return;
  const { url } = await ServerConfig.getServerUrl();
  if (!url) return;
  const normalizedUrl = normalizeUrl(url);
  $("server-url").value = normalizedUrl;
  const failedUrl = recentFailedAttempt();
  if (failedUrl === normalizedUrl) {
    forgetAttempt();
    const http = httpAlternative(normalizedUrl);
    let help = "";
    if (http) {
      help = " If your server doesn't use https, you can use http:// instead. http:// isn't encrypted, so only use it on your own network.";
    } else if (isIpAddress(new URL(normalizedUrl).hostname)) {
      help = " Hearth needs https:// with this IP address. If your server doesn't use https, connect with its home network address or a name ending in .local or .home.arpa.";
    }
    showStatus(connectedStatus, `Could not reach ${normalizedUrl}. Check the address and try again.${help}`);
    $("try-http-btn").hidden = !http;
    return;
  }
  if (await stopForHttpWarning(normalizedUrl, true)) return;
  showStatus(connectedStatus, `Connecting to ${normalizedUrl}...`, true);
  recordAttempt(normalizedUrl);
  const intent = await takePendingIntentRoute();
  navigateToConnectedServer(normalizedUrl, intent?.path ?? httpWarningPath);
}

// Siri and Shortcuts (#533). The native side holds one route in memory; it
// is taken at most once. Standalone opens it with openForm/routeTo; when the
// app isn't ready for it (mode picker, paywall, a form with unsaved input)
// the route is dropped and the app just opens. Connected mode is handled in
// autoConnectIfSaved() on launch and natively once the server page is up.
const INTENT_STANDALONE_ACTIONS = {
  addContract: () => openForm("contracts"),
  addProduct: () => openForm("products"),
  whatsDue: () => routeTo("dashboard"),
};
const INTENT_SERVER_PATHS = new Set(["/contracts/new", "/products/new", "/dashboard"]);
let intentLaunchHandled = false;

async function takePendingIntentRoute() {
  if (!Intents?.consumePendingRoute) return null;
  try {
    const result = await Intents.consumePendingRoute();
    return result?.route ? result : null;
  } catch {
    return null;
  }
}

async function handlePendingIntentRoute() {
  // While locked the route stays with the native side; onAppReturned() asks again.
  if (!intentLaunchHandled || appLocked) return;
  const intent = await takePendingIntentRoute();
  // "Connect anyway" opens it (#799).
  if (intent && !httpWarningScreen.hidden) {
    httpWarningPath = intent.path ?? "";
    return;
  }
  // On the connect screen autoConnectIfSaved() has already had its chance
  // (or the server is unreachable), so the route is dropped.
  if (!intent || !connectedScreen.hidden) return;
  if (!modeScreen.hidden) {
    showStatus($("mode-status"), "Open Hearth first to finish setup.");
    return;
  }
  if (standaloneScreen.hidden) return;
  if (state.route === "form" && state.formDirty) return;
  const action = Object.hasOwn(INTENT_STANDALONE_ACTIONS, intent.route) ? INTENT_STANDALONE_ACTIONS[intent.route] : null;
  if (action) action();
}

function onIntentWake() {
  handlePendingIntentRoute().catch(() => undefined);
}

Intents?.addListener?.("pendingRoute", onIntentWake);
AppLifecycle?.addListener?.("resume", onIntentWake);

// ---- A file sent to Hearth from another app (#1112) ----------------------
//
// The native side keeps the one file last shared to Hearth, or opened with
// it, until something takes it. Standalone takes it here once its records
// are open and Hearth is unlocked; on the mode picker, the purchase screen
// and the lock screen it waits. In connected mode the server's pages take it
// (src/lib/nativeShare.ts), and switching to another server drops it.

const SHARED_FILE_ERRORS = {
  "too-large": "That file is too large (15MB max). Nothing was added.",
  unreadable: "Hearth couldn't read the file that was sent to it. Nothing was added.",
};
// The id of the last sent file added to the Inbox.
const SHARED_FILE_ADDED_KEY = "hearth.mobile.sharedFileAdded";
let standaloneRecordsOpen = false;
let takingSharedFile = false;
// Another file arrived while one was being taken.
let sharedFileArrivedSince = false;

async function takeSharedFile() {
  if (!HearthShare || appLocked || standaloneScreen.hidden || !standaloneRecordsOpen) return;
  if (takingSharedFile) {
    sharedFileArrivedSince = true;
    return;
  }
  takingSharedFile = true;
  sharedFileArrivedSince = false;
  try {
    const shared = await HearthShare.pending();
    // An empty file has empty data, and is refused below.
    if (!shared || (shared.data === undefined && !shared.error)) return;
    // Only this file is forgotten: a newer one that has replaced it stays.
    const forget = () => HearthShare.clear({ id: shared.id });
    // Already in the Inbox: it was added, but couldn't be forgotten then.
    if (shared.id && shared.id === (await prefGet(SHARED_FILE_ADDED_KEY))) {
      await forget();
      return;
    }
    let file = null;
    try {
      if (shared.error) throw new Error(Object.hasOwn(SHARED_FILE_ERRORS, shared.error) ? SHARED_FILE_ERRORS[shared.error] : SHARED_FILE_ERRORS.unreadable);
      file = new File([base64ToBlob(shared.data, shared.mimeType || "")], shared.name || "Shared file", { type: shared.mimeType || "" });
      if (file.size === 0) throw new Error(SHARED_FILE_ERRORS.unreadable);
      await validateFile(file);
    } catch (error) {
      // A file Hearth won't take is no better next time.
      await forget();
      throw error;
    }
    // A file that couldn't be saved stays with the native side, and is tried
    // again the next time Hearth opens or comes back.
    try {
      await storeInboxFile(file);
    } catch (error) {
      throw new Error(`${file.name} couldn't be added to the Inbox (${error.message || "it couldn't be saved"}). Hearth will try again when it next opens.`);
    }
    // Noted first, so a file that can't be forgotten isn't added twice.
    if (shared.id) await prefSet(SHARED_FILE_ADDED_KEY, shared.id).catch(() => undefined);
    await forget().catch(() => undefined);
    showStandaloneStatus(`${file.name} added to the Inbox.`, true);
    // A half-filled form stays; the file is in the Inbox when it is done.
    if (state.route === "form" && state.formDirty) return;
    state.documentFilter = "inbox";
    routeTo("documents");
  } finally {
    takingSharedFile = false;
    if (sharedFileArrivedSince) takeSharedFileNow();
  }
}

function takeSharedFileNow() {
  takeSharedFile().catch((error) => showStandaloneStatus(error.message || "Hearth couldn't add the file that was sent to it."));
}

// With app lock on, coming back is onAppReturned()'s to handle: it locks
// first when Hearth was away too long, and this could run before it.
async function onSharedFileWake() {
  if (!(await appLockEnabled())) takeSharedFileNow();
}

// The native side sends this once Hearth is back in front and app lock has
// had its say, so a locked app leaves the file for the unlock.
HearthShare?.addListener?.("sharedFile", takeSharedFileNow);
AppLifecycle?.addListener?.("resume", onSharedFileWake);

// ---- App lock (#841) -----------------------------------------------------
//
// Standalone only, and off by default. The native plugin keeps the setting,
// runs the phone's check and covers the app in the background. It reports
// how long the app was away, and this decides whether to lock.

let appLocked = false;
let appUnlocked = null;
let resolveAppUnlocked = null;
// The screen from before locking. It is taken out of the page, not thrown
// away, so a half-filled form is still there after unlocking.
let lockedView = null;
let renderAfterUnlock = false;
// showStandaloneStatus() calls made while locked, shown on unlocking.
let statusesWhileLocked = [];

// If the setting can't be read, lock: the check itself still opens it.
async function appLockEnabled() {
  if (!AppLock) return false;
  return AppLock.getStatus().then(({ enabled }) => enabled !== false, () => true);
}

// Resolves once the person has unlocked it.
function lockApp() {
  if (appLocked) return appUnlocked;
  hideStandaloneStatus();
  appLocked = true;
  renderAfterUnlock = false;
  lockedView = document.createDocumentFragment();
  lockedView.append(...mobileView.childNodes);
  appUnlocked = new Promise((resolve) => {
    resolveAppUnlocked = resolve;
  });
  show("lock");
  uncoverApp();
  askToUnlock();
  return appUnlocked;
}

function uncoverApp() {
  AppLock.uncover().catch((error) => console.error("[app lock] uncover failed:", error));
}

async function askToUnlock() {
  const button = $("unlock-button");
  const status = $("lock-status");
  button.disabled = true;
  button.textContent = "Unlock";
  status.hidden = true;
  let result = null;
  try {
    ({ result } = await AppLock.unlock());
    if (result !== "unlocked" && result !== "noPasscode") throw new Error("Unexpected answer");
  } catch (error) {
    if (!isNativeCancel(error)) {
      button.textContent = "Try again";
      showStatus(status, "The check didn't work. Hearth is still locked.");
    }
    return;
  } finally {
    button.disabled = false;
  }
  appLocked = false;
  mobileView.append(lockedView);
  lockedView = null;
  show("standalone");
  if (renderAfterUnlock) render().catch((error) => showStandaloneStatus(error.message || "Could not open screen."));
  // Taking the passcode off a phone needs the passcode, so this doesn't let a
  // stranger in, and refusing would lock the records away for good.
  if (result === "noPasscode") showStandaloneStatus("App lock can't check who you are: this phone has no passcode. Set one to lock Hearth again.");
  showStatusesWhileLocked();
  resolveAppUnlocked();
}

// In one toast, since each new one replaces the last.
function showStatusesWhileLocked() {
  const statuses = statusesWhileLocked;
  statusesWhileLocked = [];
  if (statuses.length === 0) return;
  pendingUndos.push(...statuses.flatMap(({ action }) => action ?? []));
  const messages = [standaloneStatus.hidden ? "" : standaloneStatus.textContent, ...statuses.map(({ message }) => message)];
  showStandaloneStatus(messages.filter(Boolean).join(" "), statuses.every(({ ok }) => ok));
}

async function onAppReturned({ awayMs } = {}) {
  if (appLocked || standaloneScreen.hidden || awayMs < APP_LOCK_AFTER_MS) {
    uncoverApp();
    takeSharedFileNow();
    return;
  }
  await lockApp();
  onIntentWake();
  takeSharedFileNow();
}

async function loadAppLock() {
  state.appLock = AppLock ? await AppLock.getStatus().catch(() => null) : null;
}

function renderAppLockCard() {
  if (!AppLock) return "";
  const { enabled, hasPasscode, blocksScreenshots } = state.appLock ?? {};
  const note = !state.appLock
    ? "Hearth couldn't read this setting. Go back and open Settings again."
    : hasPasscode
      ? ""
      : enabled
        ? "This phone has no passcode, so Hearth opens without asking. Set one in the phone's settings to lock it again."
        : "This phone has no passcode. Set one in the phone's settings to use app lock.";
  return `
    <section id="app-lock-card" class="card form-card">
      <h2>App lock</h2>
      <p class="muted">Ask for your face, fingerprint or phone's passcode when Hearth opens, and after a minute in the background. Reminder notifications still name the record.${Intents?.setDueSummary ? " Siri only says that Hearth is locked." : ""}${blocksScreenshots ? " You can't take screenshots of Hearth while it is on." : ""}</p>
      <div class="detail-grid">${detailLine("App lock", state.appLock ? (enabled ? "On" : "Off") : "Unknown")}</div>
      ${note ? `<p>${escapeHtml(note)}</p>` : ""}
      <div class="actions">
        <button class="secondary" data-toggle-app-lock ${enabled || hasPasscode ? "" : "disabled"}>${enabled ? "Turn off app lock" : "Turn on app lock"}</button>
      </div>
    </section>
  `;
}

// Redraws only this card, so a form open elsewhere in Settings keeps its input.
async function refreshAppLockCard() {
  if (!$("app-lock-card")) return;
  await loadAppLock();
  const card = $("app-lock-card");
  if (card) card.outerHTML = renderAppLockCard();
}

async function toggleAppLock(button) {
  button.disabled = true;
  try {
    await AppLock.setEnabled({ enabled: !state.appLock.enabled });
  } catch (error) {
    showStandaloneStatus(isNativeCancel(error) ? "App lock not changed." : "The check didn't work. App lock not changed.");
  }
  await refreshDueSummary();
  await refreshAppLockCard();
}

$("unlock-button").addEventListener("click", askToUnlock);
AppLock?.addListener("returned", onAppReturned);
// A passcode may have been set in the phone's settings meanwhile.
AppLifecycle?.addListener?.("resume", refreshAppLockCard);

// What Siri answers to "What's due in Hearth" (#542). The Due rules stay
// here: this writes one ready-made answer per day for the next month, and
// DueSummary.swift only looks up the phone's date, so an answer asked for
// after midnight is still right. `otherwise` is what it says on any other
// day. Only the iPhone app's plugin has these methods.
const DUE_SUMMARY_VERSION = 1;
const DUE_SUMMARY_DAYS = 30;
const DUE_SUMMARY_ITEMS = 5;
// Whether `cache` holds the records as they are now.
let dueSummaryReady = false;
// What the saved summary was worked out from, so moving between screens
// doesn't work it out again.
let dueSummaryInput = null;

function dueSummaryText(day, writtenOn) {
  const due = reminderTargets({ ...dueContext(), today: day })
    .filter((target) => target.health.enabled && target.entry && target.entry.daysLeft <= DUE_SUMMARY_DAYS)
    .sort((a, b) => a.entry.daysLeft - b.entry.daysLeft);
  const overdue = due.filter((target) => target.entry.state === "overdue").length;
  const counts = [
    overdue > 0 ? `${overdue} overdue` : "",
    due.length > overdue ? `${due.length - overdue} due in the next ${DUE_SUMMARY_DAYS} days` : "",
  ].filter(Boolean);
  const parts = [due.length === 0 ? `Nothing is due in the next ${DUE_SUMMARY_DAYS} days.` : `${counts.join(" and ")}.`];
  for (const target of due.slice(0, DUE_SUMMARY_ITEMS)) {
    const label = target.entry.label.charAt(0).toLowerCase() + target.entry.label.slice(1);
    parts.push(`${target.title ?? recordTitle(target.type, target.row)}, ${target.kind === "Warranty" ? "warranty " : ""}${label}.`);
  }
  if (due.length > DUE_SUMMARY_ITEMS) parts.push(`And ${due.length - DUE_SUMMARY_ITEMS} more.`);
  const age = dueDaysBetween(writtenOn, day);
  if (age > 0) parts.push(`Last updated ${age === 1 ? "yesterday" : dueDateText(writtenOn, day)}.`);
  return parts.join(" ");
}

async function writeDueSummary(answers, otherwise) {
  const summary = JSON.stringify({ version: DUE_SUMMARY_VERSION, generatedAt: nowIso(), appLock: false, answers, otherwise });
  // The native side deletes the old summary when it can't save the new one,
  // so Siri then asks to open Hearth rather than giving an old answer.
  await Intents?.setDueSummary?.({ summary })?.catch((error) => {
    dueSummaryInput = null;
    console.warn("Siri summary not saved:", error?.message);
  });
}

async function refreshDueSummary() {
  if (!Intents?.setDueSummary || !dueSummaryReady || standaloneScreen.hidden) return;
  // With app lock on, Siri only says that Hearth is locked, so no answers are
  // kept (#841). An unreadable setting counts as on.
  if (await appLockEnabled()) {
    await deleteDueSummary();
    return;
  }
  // It may have been cleared or left while the setting was read.
  if (!dueSummaryReady || standaloneScreen.hidden) return;
  const today = localTermToday();
  const { contracts, products, vehicles, properties, rentalAgreements } = cache;
  const input = JSON.stringify([today, householdDefaultReminderDays(), state.costReview, state.enabledStandaloneModules, contracts, products, vehicles, properties, rentalAgreements]);
  if (input === dueSummaryInput) return;
  dueSummaryInput = input;
  const answers = {};
  for (let offset = 0; offset <= DUE_SUMMARY_DAYS; offset += 1) {
    const day = dueAddDays(today, offset);
    answers[day] = dueSummaryText(day, today);
  }
  // With no "today" to compare to, dueDateText always gives the year.
  await writeDueSummary(answers, `Hearth last checked what's due on ${dueDateText(today, "")}. Open Hearth to update it, then ask again.`);
}

async function clearDueSummary() {
  dueSummaryReady = false;
  await deleteDueSummary();
}

async function deleteDueSummary() {
  dueSummaryInput = null;
  await Intents?.clearDueSummary?.()?.catch((error) => console.warn("Siri summary not deleted:", error?.message));
}

AppLifecycle?.addListener?.("resume", refreshDueSummary);

async function render() {
  // The backup password is only ever on the Settings screen.
  if (state.route !== "settings" && !state.backupExportRunning) clearPendingBackupPassword();
  await loadData();
  if (!recordTypeEnabled(state.recordType)) {
    state.recordType = "contracts";
    state.recordFilter = "all";
  }
  dueSummaryReady = true;
  refreshDueSummary();
  const route = state.route;
  const trashed = route === "trash" ? (await query("SELECT * FROM documents WHERE deleted_at IS NOT NULL")).map(itemDocumentOwner) : [];
  if (route === "settings") await loadAppLock();
  // Something that was still running when Hearth locked: draw it once unlocked.
  if (appLocked) {
    renderAfterUnlock = true;
    return;
  }
  const titleMap = {
    dashboard: "Dashboard",
    records: typeLabel(state.recordType),
    documents: "Documents",
    search: "Search",
    more: "More",
    spend: "Spending",
    calendar: "Upcoming",
    reminders: "Reminders",
    import: "Import",
    assistant: "Assistant",
    settings: "Settings",
    help: "Help",
    trash: "Recently deleted documents",
    detail: "Details",
    form: state.form?.type === "contractRenewal" ? "Renew contract" : state.form?.type === "snooze" ? "Snooze" : state.form?.id ? "Edit record" : "Add record",
  };
  viewTitle.textContent = titleMap[route] ?? "Hearth";
  const canGoBack = hasBack(route);
  backButton.classList.toggle("is-hidden", !canGoBack);
  backButton.toggleAttribute("aria-hidden", !canGoBack);
  backButton.disabled = !canGoBack;
  document.querySelectorAll(".nav-item").forEach((button) => {
    const current = navCurrentFor(button, route);
    if (current) button.setAttribute("aria-current", current);
    else button.removeAttribute("aria-current");
    // The Warranties entry is the Items entry once Items are on (#380).
    if (button.dataset.recordType === "products") button.querySelector("span").textContent = typeLabel("products");
  });

  if (route === "dashboard") mobileView.innerHTML = renderDashboard();
  if (route === "records") mobileView.innerHTML = renderRecords();
  if (route === "documents") mobileView.innerHTML = renderDocuments();
  if (route === "search") mobileView.innerHTML = renderSearch();
  if (route === "more") mobileView.innerHTML = renderMore();
  if (route === "spend") mobileView.innerHTML = renderSpend();
  if (route === "calendar") mobileView.innerHTML = renderCalendar();
  if (route === "reminders") mobileView.innerHTML = renderReminders();
  if (route === "import") mobileView.innerHTML = renderImport();
  if (route === "assistant") mobileView.innerHTML = renderAssistant();
  if (route === "settings") mobileView.innerHTML = renderSettings();
  if (route === "help") mobileView.innerHTML = renderHelp();
  if (route === "trash") mobileView.innerHTML = renderTrash(trashed);
  if (route === "detail") mobileView.innerHTML = renderDetail();
  if (route === "form") mobileView.innerHTML = renderForm();
  mobileView.focus({ preventScroll: true });
}

function attentionSummary(count) {
  if (count === 0) return "Nothing needs attention.";
  return count === 1 ? "1 thing needs a look." : `${count} things need a look.`;
}

function renderDashboard() {
  const activeContracts = cache.contracts.filter((row) => row.status === "ACTIVE");
  const docsNeedingReview = [
    ...cache.documents.filter((doc) => !doc.kind && !doc.extracted_text),
    ...cache.inboxDocuments.filter((doc) => doc.status === "NEEDS_REVIEW"),
  ];
  const attention = buildAttentionItems();
  // #943 — as the web dashboard (getNextDueEvent): with nothing Due, name the
  // first Due entry ahead that isn't Snoozed. Housekeeping rows aren't Due.
  const nothingDue = attention.every((item) => item.attention.tone === "neutral");
  const nextEvent = nothingDue ? calendarEvents().find((event) => event.due && !event.snoozedUntil) : null;
  // A Vehicle's or Property's title is its label alone, so say which date it is, as the web's titles do.
  const nextTitle = ["vehicles", "properties"].includes(nextEvent?.type) ? `${nextEvent.title} · ${nextEvent.label}` : nextEvent?.title;
  const nextLine = nextEvent ? `Next is ${nextTitle} on ${readableDate(nextEvent.date)}.` : null;
  const monthlySpend = activeContracts.reduce((sum, row) => sum + monthlyEquivalent(Number(row.cost), row.billing_frequency), 0);
  // Once Items are on, every Item still owned counts, with or without a Warranty (#380).
  const showItemValue = itemsOn || moduleEnabled("inventoryItems");
  const inventoryValue = itemsOn
    ? activeRows(cache.products).reduce((sum, row) => sum + (Number(row.price) || 0), 0)
    : moduleEnabled("inventoryItems") ? cache.inventoryItems.reduce((sum, row) => sum + (Number(row.purchase_price) || 0), 0) : 0;
  const propertyValue = moduleEnabled("properties") ? activeRows(cache.properties).reduce((sum, row) => sum + (Number(row.estimated_value) || 0), 0) : 0;
  const holdingsValue = moduleEnabled("portfolios") ? cache.holdings.reduce((sum, row) => sum + holdingValue(row), 0) : 0;
  // #440: the web Wealth page lists net worth as parts — Shares, ETFs and
  // crypto / Property / Items — each shown only when its module is on, and
  // the total is their sum. Each value above is already 0 when its module is
  // off, so adding the three matches exactly the parts the tiles list.
  const netWorthTotal = holdingsValue + propertyValue + inventoryValue;
  const contractsMissingInfo = activeContracts.filter((row) => missingInfo("contracts", row)).length;
  const productsMissingInfo = activeRows(cache.products).filter((row) => missingInfo("products", row)).length;
  const vehiclesMissingInfo = moduleEnabled("vehicles") ? activeRows(cache.vehicles).filter((row) => missingInfo("vehicles", row)).length : 0;
  const currency = defaultCurrency();
  const amount = (value) => money(value, currency) ?? `${currency} 0`;
  const counts = [
    countLabel(activeContracts.length, "active contract"),
    itemsOn ? countLabel(activeRows(cache.products).length, "item") : countLabel(cache.products.length, "warranty", "warranties"),
    moduleEnabled("vehicles") ? countLabel(activeRows(cache.vehicles).length, "vehicle") : null,
    moduleEnabled("properties") ? countLabel(activeRows(cache.properties).length, "property", "properties") : null,
    moduleEnabled("inventoryItems") ? countLabel(cache.inventoryItems.length, "item") : null,
    moduleEnabled("trips") ? countLabel(cache.trips.length, "trip") : null,
    moduleEnabled("portfolios") ? countLabel(cache.portfolios.length, "portfolio") : null,
    countLabel(cache.documents.length + cache.inboxDocuments.length, "document"),
  ].filter(Boolean).join(" · ");
  // #949 — what is Due leads, as on the web dashboard. The counts are one
  // line under it, and a missing-details row shows only when it has something.
  return `
    ${renderNewPhoneRestore()}
    <section>
      <div class="section-title">
        <h2>What needs attention</h2>
        <button class="subtle-button" data-nav="calendar">Upcoming</button>
      </div>
      ${attention.length > 0 ? `<p class="muted">${nextLine ? `Nothing due. ${escapeHtml(nextLine)}` : attentionSummary(attention.length)}</p>` : ""}
      <div class="list">
        ${attention.length === 0 ? empty("Nothing due", nextLine ?? "Contracts, warranties, registration and insurance coming due will appear here.") : attention.slice(0, 6).map(renderAttentionCard).join("")}
      </div>
    </section>
    ${renderLegacyBackupNotice({ dashboard: true })}
    ${renderBackupNudge()}

    <section>
      <h2>On this phone</h2>
      <p class="muted" data-dashboard-counts>${escapeHtml(counts)}</p>
      <div class="list">
        ${warrantyContractsRow()}
        ${missingDetailsRow(contractsMissingInfo, "contract", "contracts", "No end date, or a cost with no billing frequency")}
        ${itemsOn
          ? missingDetailsRow(productsMissingInfo, "item", "products", "No warranty end date, or no serial number or barcode")
          : missingDetailsRow(productsMissingInfo, "warranty", "products", "No end date, or no serial number or barcode", "warranties")}
        ${moduleEnabled("vehicles") ? missingDetailsRow(vehiclesMissingInfo, "vehicle", "vehicles", "No VIN or plate") : ""}
      </div>
      <div class="detail-grid" data-dashboard-figures>
        ${figureRow("Est. monthly cost", amount(monthlySpend))}
        ${figureRow("Documents without extracted text", String(docsNeedingReview.length))}
        ${(moduleEnabled("portfolios") || moduleEnabled("properties") || showItemValue) ? figureRow("Net worth", amount(netWorthTotal)) : ""}
        ${moduleEnabled("portfolios") ? figureRow("Shares, ETFs and crypto", amount(holdingsValue)) : ""}
        ${moduleEnabled("properties") ? figureRow("Property", amount(propertyValue)) : ""}
        ${showItemValue ? figureRow("Items", amount(inventoryValue)) : ""}
      </div>
    </section>

    <section>
      <div class="section-title">
        <h2>Quick add</h2>
      </div>
      <div class="grid-3">
        <button class="secondary" data-form-type="contracts">Contract</button>
        <button class="secondary" data-form-type="products">${escapeHtml(typeLabel("product"))}</button>
        ${moduleEnabled("vehicles") ? '<button class="secondary" data-form-type="vehicles">Vehicle</button>' : ""}
        ${moduleEnabled("properties") ? '<button class="secondary" data-form-type="properties">Property</button>' : ""}
        ${moduleEnabled("inventoryItems") ? '<button class="secondary" data-form-type="inventoryItems">Inventory</button>' : ""}
        ${moduleEnabled("trips") ? '<button class="secondary" data-form-type="trips">Trip</button>' : ""}
        ${moduleEnabled("portfolios") ? '<button class="secondary" data-form-type="portfolios">Portfolio</button>' : ""}
        <button class="secondary" data-nav="import">Import</button>
        <button class="secondary" data-nav="reminders">Reminders</button>
        <button class="secondary" data-nav="more">More</button>
      </div>
    </section>
  `;
}

function renderMore() {
  const modules = visibleOptionalModules().map((module) => ({ ...module, nav: "records", recordType: module.recordType }));
  const tools = [
    { title: "Search", copy: "Find records and documents stored on this phone.", nav: "search" },
    { title: "Spending", copy: "Monthly and yearly household cost view.", nav: "spend" },
    { title: "Upcoming", copy: "Renewals, warranties, trips and vehicle dates coming up.", nav: "calendar" },
    { title: "Reminders", copy: "What Hearth reminds you about, and when.", nav: "reminders" },
    { title: "Import", copy: "Add documents to the Inbox.", nav: "import" },
    { title: "Assistant", copy: "Ask about the records on this phone.", nav: "assistant" },
    { title: "Recently deleted documents", copy: "Restore documents from Trash.", nav: "trash" },
    { title: "Settings", copy: "Mode, storage, modules and backups.", nav: "settings" },
    { title: "Help", copy: "How Hearth works on this phone.", nav: "help" },
  ];
  return `
    <section>
      <div class="section-title">
        <h2>Modules</h2>
      </div>
      <div class="list">
        ${modules.length === 0 ? empty("No optional modules enabled", `Turn modules back on from Settings. Contracts, ${itemsOn ? "items" : "warranties"} and documents stay available.`) : modules.map(renderMoreDestination).join("")}
      </div>
    </section>
    <section>
      <div class="section-title">
        <h2>Tools</h2>
      </div>
      <div class="list">
        ${tools.map(renderMoreDestination).join("")}
      </div>
    </section>
  `;
}

function renderMoreDestination(destination) {
  return `
    <button class="record-card" data-nav="${escapeAttr(destination.nav)}"${destination.recordType ? ` data-record-type="${escapeAttr(destination.recordType)}"` : ""}>
      <h3>${escapeHtml(destination.title)}</h3>
      <p class="card-meta">${escapeHtml(destination.copy)}</p>
    </button>
  `;
}

function renderSpend() {
  const currency = defaultCurrency();
  const activeContracts = cache.contracts.filter((row) => row.status === "ACTIVE");
  const monthly = activeContracts.reduce((sum, row) => sum + monthlyEquivalent(Number(row.cost), row.billing_frequency), 0);
  // An Archived Item still counts: the money was spent.
  const oneOffProducts = cache.products.reduce((sum, row) => sum + (Number(row.price) || 0), 0);
  const homeCosts = cache.homeItems.reduce((sum, row) => sum + (Number(row.cost) || 0), 0);
  const vehicleCosts = cache.vehicleItems.reduce((sum, row) => sum + (Number(row.cost) || 0), 0);
  const tripCosts = cache.tripSegments.reduce((sum, row) => sum + (Number(row.cost) || 0), 0);
  const rows = spendRows(activeContracts);
  return `
    <section class="hero-card">
      <h2>${escapeHtml(money(monthly, currency) ?? `${currency} 0`)} / month</h2>
      <p>Estimated from the active contracts on this phone. Amounts in other currencies are added as they are, not converted.</p>
    </section>
    <section class="grid-2">
      ${miniCard("Annualised contracts", money(monthly * 12, currency) ?? `${currency} 0`, "Recurring estimate")}
      ${miniCard("Bought (one-off)", money(oneOffProducts, currency) ?? `${currency} 0`, itemsOn ? "Purchase prices of items" : "Purchase prices of warranties")}
      ${miniCard("Maintenance records", money(homeCosts, currency) ?? `${currency} 0`, "Logged costs")}
      ${miniCard("Service records", money(vehicleCosts, currency) ?? `${currency} 0`, "Logged costs")}
      ${miniCard("Travel segments", money(tripCosts, currency) ?? `${currency} 0`, "Logged bookings")}
      ${miniCard("Active contracts", String(activeContracts.length), "Included in the monthly total")}
    </section>
    <section class="card form-card">
      <div class="section-title">
        <h2>By category</h2>
        <button class="subtle-button" data-record-type="contracts" data-nav="records">Contracts</button>
      </div>
      <div class="detail-grid">
        ${rows.length === 0 ? empty("No spending yet", "Add contracts with cost and billing frequency to build this view.") : rows.map(([category, amount]) => `
          <div class="detail-row"><span class="detail-label">${escapeHtml(category)}</span><span class="detail-value">${escapeHtml(money(amount, currency) ?? `${currency} 0`)}</span></div>
        `).join("")}
      </div>
    </section>
  `;
}

function spendRows(contracts) {
  const categories = new Map();
  for (const row of contracts) {
    const category = row.category || "OTHER";
    categories.set(category, (categories.get(category) ?? 0) + monthlyEquivalent(Number(row.cost), row.billing_frequency));
  }
  return [...categories.entries()].sort((a, b) => b[1] - a[1]);
}

const CALENDAR_LIMIT = 80;

function renderCalendar() {
  const all = calendarEvents();
  const events = all.slice(0, CALENDAR_LIMIT);
  return `
    <section class="hero-card">
      <h2>${all.length} date${all.length === 1 ? "" : "s"} coming up</h2>
      <p>Renewals, warranties, registration, insurance, trips and bookings from local records.</p>
    </section>
    <section class="list">
      ${events.length === 0 ? empty("No upcoming dates", "Add end dates, warranty dates, trip dates or vehicle expiry dates to see them here.") : events.map(renderCalendarEvent).join("")}
      ${all.length > events.length ? `<p class="card-meta calendar-more">Showing the next ${events.length} of ${all.length} dates.</p>` : ""}
    </section>
  `;
}

// Upcoming's label for each kind of Due entry.
const UPCOMING_LABELS = {
  noticeDeadline: "Notice deadline",
  endDate: "Contract ends",
  costReview: "Cost review",
  warrantyEndDate: "Warranty ends",
  regoExpiry: "Registration expires",
  insuranceExpiry: "Insurance expires",
  nextServiceDue: "Service due",
  leaseEnd: "Lease end",
};

// #476, #402, #386 — Upcoming runs from today with no history, as on the
// web: anything Overdue is in Needs attention instead. Contracts,
// Warranties, Vehicles and the current Tenancy list their Due policy entries
// that are today or ahead (a Contract's notice deadline while it's ahead,
// else its end date), and only a due-soon entry is coloured. A Contract or
// Warranty still held for review is listed but never coloured. A Trip
// segment is a plain neutral date. The web lists Trip segments, not the Trip
// itself, and a segment stays while any of it is ahead (its end, or its
// start when it has none); once it has begun it sorts at today and says "In
// progress", keeping its real start date on the card.
function calendarEvents() {
  const today = localTermToday();
  const ctx = dueContext();
  const events = [];
  const add = (date, label, title, type, id, { tone = "neutral", lastDate = date, snoozedUntil = null, due = false } = {}) => {
    if (!date) return;
    const days = daysUntil(date);
    const lastDays = daysUntil(lastDate);
    if (days == null || lastDays == null || lastDays < 0) return;
    const inProgress = days < 0;
    const day = String(date).slice(0, 10);
    events.push({ date: day, sortDate: inProgress ? today : day, inProgress, label, title, type, id, days: Math.max(days, 0), tone: inProgress ? "neutral" : tone, snoozedUntil, due });
  };
  const held = (row) => Number(row.extraction_pending ?? 0) === 1;
  const addEntries = (type, row, { open = { type, id: row.id }, title = recordTitle(type, row) } = {}) => {
    const snoozedUntil = snoozedUntilFor(type, row, ctx);
    for (const entry of dueEntriesFor(type, row, ctx)) {
      if (entry.daysLeft < 0) continue;
      const tone = entry.state === "due-soon" && !held(row) ? "warning" : "neutral";
      add(entry.date, UPCOMING_LABELS[entry.field] ?? entry.field, title, open.type, open.id, { tone, snoozedUntil, due: true });
    }
  };
  for (const row of cache.contracts) addEntries("contracts", row);
  for (const row of activeRows(cache.products)) addEntries("products", row);
  // #456 — a Covered rego/insurance date is the Covering Contract's, which
  // has its own event, so the Vehicle lists only its own.
  if (moduleEnabled("vehicles")) {
    for (const row of activeRows(cache.vehicles)) addEntries("vehicles", row);
  }
  // #388, #457 — the current Tenancy's lease end, unless its Contract Covers it.
  if (moduleEnabled("properties")) {
    for (const row of cache.rentalAgreements) {
      if (!isCurrentTenancy(row)) continue;
      const property = cache.properties.find((candidate) => candidate.id === row.property_id);
      addEntries("rentalAgreements", row, { open: { type: "properties", id: property.id }, title: recordTitle("properties", property) });
    }
  }
  if (moduleEnabled("trips")) {
    for (const row of cache.tripSegments) {
      add(row.start_date, typeLabel(row.type), recordTitle("tripSegments", row), "tripSegments", row.id, { lastDate: row.end_date || row.start_date });
    }
  }
  // Deterministic order: by the day it sorts on, then real start, label, title, id.
  return events.sort((a, b) =>
    a.sortDate.localeCompare(b.sortDate) ||
    a.date.localeCompare(b.date) ||
    String(a.label).localeCompare(String(b.label)) ||
    String(a.title).localeCompare(String(b.title)) ||
    String(a.id).localeCompare(String(b.id)));
}

function renderCalendarEvent(event) {
  const badgeTone = event.tone === "neutral" ? "" : event.tone;
  const relative = event.inProgress ? "In progress" : event.days === 0 ? "Today" : `In ${event.days}d`;
  const when = event.inProgress ? `Since ${readableDate(event.date)}` : readableDate(event.date);
  return `
    <button class="record-card ${badgeTone === "warning" ? "warning-card" : ""}" data-open-record="${escapeAttr(event.type)}" data-id="${escapeAttr(event.id)}">
      <div class="badge-row">
        <span class="badge ${escapeAttr(badgeTone)}">${escapeHtml(relative)}</span>
        <span class="badge">${escapeHtml(event.label)}</span>
        ${event.snoozedUntil ? `<span class="badge">Snoozed until ${escapeHtml(readableDate(event.snoozedUntil))}</span>` : ""}
      </div>
      <h3>${escapeHtml(event.title)}</h3>
      <p class="card-meta">${escapeHtml(when)}</p>
    </button>
  `;
}

function renderReminders() {
  const targets = reminderTargets();
  const ready = targets.filter((target) => target.health.enabled && target.health.nextReminderDate);
  // #412 — only a record whose reminders can run counts as due soon or
  // overdue; one missing its date or thresholds is "Missing setup" instead.
  const dueSoon = targets.filter((target) => target.health.enabled && ["danger", "warning"].includes(target.health.tone));
  const missing = targets.filter((target) => target.health.missing);
  const scheduleable = reminderNotifications().length;
  return `
    <section class="hero-card">
      <h2>${ready.length} reminder${ready.length === 1 ? "" : "s"} ready</h2>
      <p>${LocalNotifications ? "Hearth can remind you with notifications on this phone." : "This build can show reminder dates, but the native notifications plugin is unavailable."}</p>
    </section>
    <section class="card form-card">
      <div class="section-title">
        <h2>Phone reminders</h2>
        <span class="badge">${state.localRemindersEnabled && !state.notificationsOff ? "On" : "Off"}</span>
      </div>
      ${state.notificationsOff ? `<p>${NOTIFICATIONS_OFF}</p>` : ""}
      <div class="detail-grid">
        ${detailLine("Pending notifications", state.pendingNotificationCount == null ? "—" : String(state.pendingNotificationCount))}
        ${detailLine("Ready to schedule", String(scheduleable))}
        ${detailLine("Delivery", LocalNotifications ? "Local device notifications" : "Unavailable in this build")}
      </div>
      <div class="actions">
        <button data-enable-local-reminders ${LocalNotifications ? "" : "disabled"}>${state.localRemindersEnabled ? "Resync reminders" : "Enable reminders"}</button>
        <button class="secondary" data-disable-local-reminders ${state.localRemindersEnabled ? "" : "disabled"}>Turn off</button>
      </div>
    </section>
    <section class="grid-2">
      ${miniCard("Due soon / overdue", String(dueSoon.length), "Needs attention")}
      ${miniCard("Missing setup", String(missing.length), "Date or thresholds missing")}
      ${miniCard("Default thresholds", `${describeThresholds(dueThresholds(householdDefaultReminderDays()))} before`, "For records with none of their own")}
      ${miniCard("Delivery", "Local view only", "No server sharing")}
    </section>
    <section class="card form-card">
      <h2>Default reminder thresholds</h2>
      <p class="muted">Used by records with no thresholds of their own, to work out what's due soon, and for phone reminders. Leave blank for 30,14,7,1.</p>
      <form data-save-default-reminder-days class="field-grid">
        <label>Days before due date<input name="defaultReminderDays" inputmode="numeric" value="${escapeAttr(householdDefaultReminderDays())}" placeholder="${escapeAttr(DEFAULT_REMINDER_DAYS)}" /></label>
        <div class="actions"><button type="submit" class="secondary">Save default</button></div>
      </form>
    </section>
    <section class="card form-card">
      <h2>Cost reviews</h2>
      <p class="muted">Asks whether an auto-renewing contract with a cost is still needed. Contracts with a notice period are asked at their notice deadline instead.</p>
      <form data-save-cost-review class="field-grid">
        <label>Review recurring costs every<select name="costReviewMonths">${costReviewOptions()}</select></label>
        <div class="actions"><button type="submit" class="secondary">Save cost reviews</button></div>
      </form>
    </section>
    <section class="list">
      ${targets.length === 0 ? empty("No reminder-capable records", "Add contracts, products, vehicles or tenancies with expiry dates to build this view.") : targets.map(renderReminderCard).join("")}
    </section>
  `;
}

function renderReminderCard(target) {
  const { health } = target;
  return `
    <button class="record-card ${health.tone === "danger" ? "danger-card" : health.tone === "warning" ? "warning-card" : ""}" data-open-record="${escapeAttr(target.open?.type ?? target.type)}" data-id="${escapeAttr(target.open?.id ?? target.row.id)}">
      <div class="badge-row">
        <span class="badge ${escapeAttr(health.tone === "neutral" ? "" : health.tone)}">${escapeHtml(health.label)}</span>
        <span class="badge">${escapeHtml(target.kind)}</span>
      </div>
      <h3>${escapeHtml(target.title ?? recordTitle(target.type, target.row))}</h3>
      <p class="card-meta">${escapeHtml(health.summary)}</p>
      <p class="card-meta">${escapeHtml(reminderDeliverySummary(health))}</p>
    </button>
  `;
}

// #386 — a Reminder target per Due entry, from the Due policy as on the
// web's Reminder schedule: a Contract reminds for its notice deadline while
// it's ahead, then its end date unless it auto-renews; nothing reminds once
// its date has passed; a Cancelled Contract has none. A Covered date (#456,
// #457) is the Covering Contract's to remind about.
function reminderTargets(ctx = dueContext()) {
  return [
    ...cache.contracts.flatMap((row) => recordReminderTargets("contracts", row, "Contract", ctx)),
    ...activeRows(cache.products).flatMap((row) => recordReminderTargets("products", row, "Warranty", ctx)),
    // #674 — none while the Vehicles module is off, as on the web.
    ...(moduleEnabled("vehicles") ? activeRows(cache.vehicles).flatMap((row) => vehicleReminderTargets("vehicles", row, ctx)) : []),
    ...leaseReminderTargets(ctx),
  ].sort((a, b) => {
    const aDate = a.health.sortDate ?? "9999-12-31";
    const bDate = b.health.sortDate ?? "9999-12-31";
    return aDate.localeCompare(bDate);
  });
}

// A Contract's or Warranty's targets: one for its current Due entry.
function recordReminderTargets(type, row, kind, ctx = dueContext()) {
  if (type === "contracts" && row.status === "CANCELLED") return [];
  if (itemWithoutWarranty(type, row)) return [];
  const dateField = type === "contracts" ? row.end_date : row.warranty_end_date;
  if (Number(row.extraction_pending ?? 0) === 1) return [reminderTarget(type, row, kind, null, dateField)];
  const record = dueRecordFor(type, row);
  const entries = dueEntries(record, ctx);
  if (entries.length === 0) return [reminderTarget(type, row, kind, null, dateField)];
  const remindable = dueReminderEntries(record, ctx);
  const targets = entries.map((entry) =>
    // #243 - a Cost review is its own target, about the review's own day.
    reminderTarget(type, row, entry.field === "costReview" ? "Cost review" : kind, entry, entry.field === "costReview" ? entry.date : dateField, remindable.some((candidate) => candidate.field === entry.field)),
  );
  return pauseWhileSnoozed(entries.some((entry) => entry.field === "costReview") ? targets.map(endDateBesideCostReview) : targets, activeSnoozeUntil(record, ctx));
}

// #243 - beside a Cost review, an auto-renewing Contract's end date isn't
// missing a notice period: the Cost review is what asks about it.
function endDateBesideCostReview(target) {
  if (!target.health.noNoticePeriod) return target;
  const summary = `${target.entry.label}. No reminders for the end date: it renews automatically, and its cost review asks whether it's still needed.`;
  return { ...target, health: { ...target.health, noNoticePeriod: false, tone: "neutral", summary } };
}

// #914 — a Snoozed record's Reminders wait until it's back.
function pauseWhileSnoozed(targets, until) {
  if (!until) return targets;
  return targets.map((target) =>
    target.health.enabled
      ? {
          ...target,
          snoozed: true,
          health: { ...target.health, enabled: false, tone: "neutral", label: "Snoozed", summary: `Snoozed: reminders resume on ${readableDate(until)}.`, nextReminderDate: null, sortDate: until },
        }
      : target,
  );
}

// Record types whose save or delete changes the scheduled local Reminders.
// A Property's rental tracking and its Tenancies decide the lease-end ones (#388).
const REMINDER_RECORD_TYPES = ["contracts", "products", "vehicles", "properties", "rentalAgreements"];

// #388 — a rented Property's current Tenancy gets Reminders for its lease
// end, as on the web: the latest lease start, then the latest lease end, then
// the latest entered. Older leases are history.
function currentTenancyFor(propertyId) {
  const stamp = (value) => (value ? String(value).slice(0, 10) : "");
  return cache.rentalAgreements
    .filter((row) => row.property_id === propertyId)
    .reduce((current, row) => {
      if (!current) return row;
      const order =
        stamp(row.lease_start).localeCompare(stamp(current.lease_start)) ||
        stamp(row.lease_end).localeCompare(stamp(current.lease_end)) ||
        String(row.created_at ?? "").localeCompare(String(current.created_at ?? ""));
      return order > 0 ? row : current;
    }, null);
}

// A Vehicle's rego, insurance and service Reminders, leaving out a date a
// Covering Contract supplies (#456): that Contract's own Reminder stands in.
// Once a fixed-term Covering Contract has ended, the Vehicle reminds from
// its end date again (fixedTermCoverEnds, #487).
function vehicleReminderTargets(type, row, ctx = dueContext()) {
  const record = vehicleDueRecordFor(row);
  const entries = dueEntries(record, ctx);
  const remindable = dueReminderEntries(record, ctx);
  const covered = vehicleCoverRows(row.id);
  const target = (field, dueField, kind) => {
    const entry = entries.find((candidate) => candidate.field === dueField);
    if (entry) return reminderTarget(type, row, kind, entry, row[field], remindable.some((candidate) => candidate.field === entry.field));
    if (covered.has(field)) return null;
    return reminderTarget(type, row, kind, null, row[field]);
  };
  const targets = [
    target("rego_expiry", "regoExpiry", "Registration"),
    target("insurance_expiry", "insuranceExpiry", "Insurance"),
    target("next_service_due", "nextServiceDue", "Service"),
  ].filter(Boolean);
  return pauseWhileSnoozed(targets, activeSnoozeUntil(record, ctx));
}

// A rented Property's current Tenancy, for its lease end (#388). While its
// linked Contract Covers it (#457) the Contract reminds instead, and past
// its lease end it needs a new one rather than a Reminder.
function leaseReminderTargets(ctx = dueContext()) {
  if (!moduleEnabled("properties")) return [];
  return activeRows(cache.properties)
    .filter((property) => Number(property.is_rented ?? 0) === 1)
    .flatMap((property) => {
      const tenancy = currentTenancyFor(property.id);
      if (!tenancy?.lease_end) return [];
      const record = tenancyDueRecordFor(tenancy);
      const [entry] = dueEntries(record, ctx);
      if (!entry) return record.coveredFields ? [] : [{ ...reminderTarget("rentalAgreements", tenancy, "Lease", null, tenancy.lease_end), title: recordTitle("properties", property), open: { type: "properties", id: property.id } }];
      const target = reminderTarget("rentalAgreements", tenancy, "Lease", entry, tenancy.lease_end, dueReminderEntries(record, ctx).some((candidate) => candidate.field === entry.field));
      return [
        {
          ...target,
          title: recordTitle("properties", property),
          open: { type: "properties", id: property.id },
          health:
            entry.state === "needs-new-end-date"
              ? { ...target.health, enabled: false, missing: false, tone: "neutral", label: "Lease ended", summary: "Set the new lease end.", nextReminderDate: null }
              : target.health,
        },
      ];
    });
}

// One Reminder target: `entry` is its Due entry (null when the record has
// no readable date), `rawDate` the stored date, and `remindable` whether the
// entry gets Reminders at all.
function reminderTarget(type, row, kind, entry, rawDate, remindable = false) {
  const field = reminderFieldForKind(kind);
  const heldForReview = ["contracts", "products"].includes(type) && Number(row.extraction_pending ?? 0) === 1;
  const thresholds = dueThresholds(row.reminder_days_before);
  const health = heldForReview
    ? {
        enabled: false,
        // #412 — it can't run until confirmed, so it counts as Missing setup.
        missing: true,
        tone: "neutral",
        label: "Held",
        summary: "Details need review; reminders are held until confirmed.",
        nextReminderDate: null,
        sortDate: String(rawDate ?? "9999-12-31").slice(0, 10),
      }
    : entryReminderHealth(entry, rawDate, thresholds, remindable, lacksNoticePeriod(row.renewal_type, row.notice_period_days));
  const logs = reminderLogsFor(type, row.id, field);
  return {
    type,
    row,
    kind,
    field,
    entry,
    dueDate: entry?.date ?? null,
    thresholds,
    health: {
      ...health,
      lastScheduled: latestReminderLog(logs, "SCHEDULED"),
      lastFailure: latestReminderLog(logs, "FAILED"),
    },
  };
}

// Why an entry that has a date gets no Reminder.
const QUIET_ENTRY_LABELS = {
  ended: ["Ended", "Fixed term has ended; nothing to remind about."],
  lapsed: ["Lapsed", "Warranty has lapsed; nothing to remind about."],
  "needs-new-end-date": ["Needs new end date", "Renewed automatically; set the new end date."],
};

// "Due 2099-03-15", or "Cancel by …" for a notice deadline, in the shell's date style.
function entryDueText(entry) {
  return `${entry.field === "noticeDeadline" ? "Cancel by" : "Due"} ${readableDate(entry.date)}`;
}

function entryReminderHealth(entry, rawDate, thresholds, remindable, noNoticePeriod) {
  if (!entry) {
    if (!rawDate) return { enabled: false, missing: true, tone: "neutral", label: "No date", summary: "Add a target date before reminders can be planned.", nextReminderDate: null, sortDate: null };
    return { enabled: false, missing: true, tone: "neutral", label: "Invalid date", summary: "The saved date could not be read.", nextReminderDate: null, sortDate: null };
  }
  if (thresholds.length === 0) return { enabled: false, missing: true, tone: "neutral", label: "No thresholds", summary: "Add comma-separated reminder days, for example 30,14,7,1.", nextReminderDate: null, sortDate: entry.date };
  const listed = [...thresholds].sort((a, b) => b - a);
  if (entry.state === "overdue") {
    return { enabled: true, missing: false, tone: "danger", label: "Overdue", summary: `${entryDueText(entry)}. This date has passed.`, quiet: true, nextReminderDate: null, sortDate: entry.date };
  }
  // #806 — an auto-renewing Contract's end date, still ahead.
  if (!remindable && entry.state === "later") {
    return {
      enabled: false,
      missing: false,
      quiet: true,
      noNoticePeriod,
      tone: noNoticePeriod ? "warning" : "neutral",
      label: "Renews",
      summary: noNoticePeriod
        ? `${entry.label}. No reminders: this contract renews automatically and has no notice period.`
        : `The notice deadline has passed. This contract renews on ${readableDate(entry.date)}.`,
      nextReminderDate: null,
      sortDate: entry.date,
    };
  }
  if (!remindable) {
    const [label, summary] = QUIET_ENTRY_LABELS[entry.state] ?? ["No reminder", entry.label];
    return { enabled: false, missing: false, quiet: true, tone: "neutral", label, summary: `${entry.label}. ${summary}`, nextReminderDate: null, sortDate: entry.date };
  }
  const nextThreshold = listed.find((threshold) => threshold <= entry.daysLeft);
  const nextReminderDate = nextThreshold == null ? localTermToday() : dueAddDays(entry.date, -nextThreshold);
  const dueSoon = entry.state === "due-soon";
  return {
    enabled: true,
    missing: false,
    tone: dueSoon ? "warning" : "neutral",
    label: dueSoon ? "Due soon" : "Planned",
    summary:
      nextThreshold == null
        ? `${entryDueText(entry)}; all configured reminder thresholds have passed.`
        : `${entryDueText(entry)}; next reminder ${nextReminderDate} (${nextThreshold} days before).`,
    nextReminderDate,
    sortDate: nextReminderDate,
  };
}

function reminderFieldForKind(kind) {
  if (kind === "Registration") return "regoExpiry";
  if (kind === "Insurance") return "insuranceExpiry";
  if (kind === "Service") return "nextServiceDue";
  if (kind === "Lease") return "leaseEnd";
  if (kind === "Cost review") return "costReview";
  return "";
}

function reminderLogsFor(type, id, field) {
  return cache.reminderLogs.filter((log) => log.owner_type === ownerTypeForReminderType(type) && log.owner_id === id && (log.field ?? "") === field);
}

function ownerTypeForReminderType(type) {
  if (type === "contracts") return "CONTRACT";
  if (type === "products") return "PRODUCT";
  if (type === "vehicles") return "VEHICLE";
  if (type === "rentalAgreements") return "TENANCY";
  return type.toUpperCase();
}

function latestReminderLog(logs, status) {
  return logs.find((log) => log.status === status) ?? null;
}

function reminderDeliverySummary(health) {
  const parts = [];
  if (health.lastScheduled) {
    parts.push(`Last scheduled ${readableTimestamp(health.lastScheduled.sent_at)} (${health.lastScheduled.threshold_days ?? "?"}d)`);
  }
  if (health.lastFailure) {
    parts.push(`Last failure ${readableTimestamp(health.lastFailure.sent_at)}${health.lastFailure.error ? `: ${health.lastFailure.error}` : ""}`);
  }
  return parts.length > 0 ? parts.join(" · ") : "No local delivery history yet.";
}

function parseReminderDays(value) {
  const text = String(value ?? "").trim();
  if (!text) return [];
  return text
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((number) => Number.isInteger(number) && number >= 0 && number <= 3650)
    .sort((a, b) => b - a);
}

function reminderNotifications() {
  return reminderTargets()
    .flatMap((target) => reminderNotificationPlans(target))
    .filter(Boolean);
}

// The ones to put on the phone now: the soonest the phone will hold. The
// later ones follow once these pass (remindersNeedTopUp).
function soonestReminderNotifications() {
  const all = reminderNotifications();
  const limit = standaloneReminderLimit();
  if (all.length <= limit) return all;
  const soonest = new Set([...all].sort((a, b) => a.schedule.at - b.schedule.at).slice(0, limit));
  return all.filter((notification) => soonest.has(notification));
}

// A top-up that failed isn't tried again until the app is next started, or
// something is saved: each try is a toast and a row per Reminder in the history.
let topUpFailed = false;

// Whether a Reminder that belongs on the phone isn't there yet: one that was
// past the limit when they were last scheduled. Also when more were asked for
// than the phone holds, as builds without the limit did.
async function remindersNeedTopUp() {
  if (topUpFailed || restoreRunning) return false;
  await loadData();
  const ids = await readScheduledReminderIds();
  if (ids.length > standaloneReminderLimit()) return true;
  const scheduled = new Set(ids);
  return soonestReminderNotifications().some((notification) => !scheduled.has(notification.id));
}

// The Reminders to schedule for a target. Once a Contract's notice deadline has
// passed its end date is Due instead, and nothing here syncs by itself, so the
// end date's Reminders from the day after are scheduled now too (#933).
function targetReminders(target) {
  const record = dueRecordFor(target.type, target.row);
  const ctx = dueContext();
  const reminders = reminderPlan(record, ctx).reminders.filter((reminder) => reminder.field === target.entry.field);
  if (target.entry.field !== "noticeDeadline") return reminders;
  return [...reminders, ...reminderPlan(record, { ...ctx, today: dueAddDays(target.dueDate, 1) }).reminders];
}

function reminderNotificationPlans(target) {
  if (!(target.health.enabled || target.snoozed) || !target.dueDate) return [];
  const title = target.title ?? recordTitle(target.type, target.row);
  return targetReminders(target)
    .map(({ field, date, threshold, day: reminderDate }) => {
      const at = notificationDate(reminderDate);
      if (!at) return null;
      return {
        id: notificationId(`${target.type}:${target.row.id}:${target.kind}:${reminderDate}:${threshold}`),
        title: `Hearth reminder: ${title}`,
        body:
          target.kind === "Lease"
            ? `Lease for ${title} ends ${readableDate(date)} (${threshold} days to go).`
            : field === "noticeDeadline"
              ? `Cancel by ${readableDate(date)} or it renews (${threshold} days to go).`
            : field === "costReview"
              ? `Up for a cost review on ${readableDate(date)} (${threshold} days to go). It renews automatically, so check that it's still needed.`
              : `${target.kind} is due ${readableDate(date)} (${threshold} days to go).`,
        schedule: { at },
        // As in src/lib/nativeReminders.ts: no exact alarm, so Android doesn't
        // open its settings to ask for one.
        isExactNotification: false,
        channelId: REMINDER_CHANNEL_ID,
        extra: {
          source: "hearth-standalone",
          recordType: target.type,
          recordId: target.row.id,
          // The screen a tap opens: a Lease's is its Property.
          openType: target.open?.type ?? target.type,
          openId: target.open?.id ?? target.row.id,
          ownerType: ownerTypeForReminderType(target.type),
          field: target.field,
          reminderKind: target.kind,
          threshold,
        },
      };
    })
    .filter(Boolean);
}

function notificationDate(value) {
  if (!value) return null;
  const date = new Date(`${String(value).slice(0, 10)}T${String(REMINDER_HOUR).padStart(2, "0")}:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  const soon = new Date(Date.now() + 60000);
  return date > soon ? date : null;
}

function notificationId(value) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash % 2000000000) + 1000;
}

async function ensureLocalNotificationPermission(tapped) {
  if (!LocalNotifications) throw new Error("Native local notifications bridge unavailable.");
  const checked = await LocalNotifications.checkPermissions();
  if (checked.display === "granted") return;
  // #898: once they're off in the phone's Settings, saving a record doesn't ask.
  if (tapped || !state.notificationsOff) {
    const requested = await LocalNotifications.requestPermissions();
    if (requested.display === "granted") return;
  }
  if (state.localRemindersEnabled) {
    state.notificationsOff = true;
    await prefSet(NOTIFICATIONS_OFF_KEY, "true");
  }
  throw new Error(NOTIFICATIONS_OFF);
}

async function ensureReminderChannel() {
  if (!LocalNotifications?.createChannel) return;
  await LocalNotifications.createChannel({
    id: REMINDER_CHANNEL_ID,
    name: "Hearth reminders",
    description: "Standalone reminders for contracts, warranties, registration, insurance and lease ends.",
    importance: 4,
    visibility: 1,
  }).catch(() => undefined);
}

async function readScheduledReminderIds() {
  try {
    const raw = await prefGet(SCHEDULED_REMINDERS_KEY);
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? parsed.filter((id) => Number.isInteger(id)) : [];
  } catch {
    return [];
  }
}

async function writeScheduledReminderIds(ids) {
  await prefSet(SCHEDULED_REMINDERS_KEY, JSON.stringify(ids));
}

// Cancels these Reminders on the phone, and gives back the ones it couldn't,
// so they stay on the list for the next sync to try again.
async function cancelReminderIds(ids) {
  if (ids.length === 0) return [];
  return LocalNotifications.cancel({ notifications: ids.map((id) => ({ id })) }).then(
    () => [],
    () => ids,
  );
}

async function cancelStoredLocalReminders() {
  if (!LocalNotifications) return [];
  const left = await cancelReminderIds(await readScheduledReminderIds());
  await writeScheduledReminderIds(left);
  state.pendingNotificationCount = 0;
  return left;
}

// For a top-up: the stored Reminders that are still wanted and still on the
// phone (it can lose them while the list survives: a force-stop on Android,
// an iPhone restored from a backup). The rest are cancelled. If the phone
// can't say what it holds, the list is taken at its word.
async function keepScheduledReminders(stored, wanted) {
  const pending = await LocalNotifications.getPending().then(
    (result) => new Set((result.notifications ?? []).map((notification) => notification.id)),
    () => null,
  );
  const kept = stored.filter((id) => wanted.has(id) && (!pending || pending.has(id)));
  const keeping = new Set(kept);
  const left = await cancelReminderIds(stored.filter((id) => !keeping.has(id)));
  await writeScheduledReminderIds([...kept, ...left]);
  state.pendingNotificationCount = kept.length;
  return { keeping, left };
}

// One at a time, in the order asked: each cancels what the last one stored,
// so two running together would leave Reminders on the phone that nothing
// tracks, and that a deleted record's could never be cancelled.
let reminderSyncs = Promise.resolve();
function syncLocalReminders(showToast = true, topUp = false) {
  const run = reminderSyncs.then(() => runLocalReminderSync(showToast, topUp));
  reminderSyncs = run.catch(() => undefined);
  return run;
}

// A top-up puts back most of what was there, so only what it adds goes in
// the history.
async function runLocalReminderSync(showToast, topUp) {
  if (!LocalNotifications) throw new Error("Native local notifications bridge unavailable.");
  await loadData();
  await ensureLocalNotificationPermission(showToast);
  await ensureReminderChannel();
  const stored = topUp ? await readScheduledReminderIds() : [];
  const before = new Set(stored);
  const notifications = soonestReminderNotifications();
  const logged = notifications.filter((notification) => !before.has(notification.id));
  // A top-up leaves what is already on the phone where it is and adds the
  // rest, so one the phone refuses takes nothing away. More stored than the
  // phone holds (a build without the limit) can't be trusted to be there, so
  // that, like any other sync, starts again from nothing.
  const adding = topUp && stored.length <= standaloneReminderLimit();
  let toSchedule = notifications;
  let left;
  if (adding) {
    const kept = await keepScheduledReminders(stored, new Set(notifications.map((notification) => notification.id)));
    toSchedule = notifications.filter((notification) => !kept.keeping.has(notification.id));
    left = kept.left;
  } else {
    left = await cancelStoredLocalReminders();
  }
  try {
    if (toSchedule.length > 0) {
      await LocalNotifications.schedule({ notifications: toSchedule });
    }
  } catch (error) {
    await recordReminderScheduleAttempt(logged, "FAILED", error?.message || "Could not schedule local notification.");
    throw error;
  }
  if (logged.length > 0) {
    await recordReminderScheduleAttempt(logged, "SCHEDULED", null);
  }
  topUpFailed = false;
  const ids = notifications.map((notification) => notification.id);
  // Ones the phone wouldn't cancel stay listed, so the next sync tries again.
  await writeScheduledReminderIds([...new Set([...ids, ...left])]);
  await prefSet(LOCAL_REMINDERS_KEY, "true");
  await prefSet(NOTIFICATIONS_OFF_KEY, "false");
  state.localRemindersEnabled = true;
  state.notificationsOff = false;
  state.pendingNotificationCount = ids.length;
  if (showToast) showStandaloneStatus(`${ids.length} reminder${ids.length === 1 ? "" : "s"} scheduled.`, true);
}

async function recordReminderScheduleAttempt(notifications, status, error) {
  const sentAt = nowIso();
  for (const notification of notifications) {
    await run(
      "INSERT INTO reminder_delivery_logs (id, owner_type, owner_id, field, channel, threshold_days, status, sent_at, error) VALUES (?, ?, ?, ?, 'local', ?, ?, ?, ?)",
      [
        localId("reminder_log"),
        notification.extra?.ownerType ?? ownerTypeForReminderType(notification.extra?.recordType ?? ""),
        notification.extra?.recordId ?? "",
        notification.extra?.field ?? "",
        notification.extra?.threshold ?? null,
        status,
        sentAt,
        error,
      ],
    );
  }
}

async function disableLocalReminders() {
  await cancelStoredLocalReminders();
  await prefSet(LOCAL_REMINDERS_KEY, "false");
  await prefSet(NOTIFICATIONS_OFF_KEY, "false");
  state.localRemindersEnabled = false;
  state.notificationsOff = false;
  showStandaloneStatus("Phone reminders turned off.", true);
}

async function pendingStandaloneReminderCount() {
  if (!LocalNotifications) return null;
  const ids = await readScheduledReminderIds();
  if (ids.length === 0) return 0;
  const pending = await LocalNotifications.getPending().catch(() => ({ notifications: [] }));
  const pendingIds = new Set((pending.notifications ?? []).map((notification) => notification.id));
  return ids.filter((id) => pendingIds.has(id)).length;
}

function renderImport() {
  return `
    <section class="hero-card">
      <h2>Bring records into Hearth</h2>
      <p>Imports stay on this phone. Add documents to the Inbox, or open a Wealth portfolio to import broker CSV trades.</p>
    </section>
    ${renderInboxImportSection()}
    <section class="card form-card">
      <h2>Standalone import limits</h2>
      <div class="detail-grid">
        ${detailLine("Document extraction", HearthScan ? "Text is read on this device, and a scan fills empty contract and warranty fields. AI classification needs connected mode." : "Connected mode only.")}
        ${detailLine("Broker CSV trades", "Supported locally for CommSec, SelfWealth, Stake and generic trade CSV files.")}
        ${detailLine("Email inbox polling", "Connected server only; this phone can import files selected locally.")}
      </div>
    </section>
    <section class="list">
      ${cache.inboxDocuments.length === 0 ? empty("Inbox is empty", "Imported files that need review will appear here.") : cache.inboxDocuments.map(renderInboxCard).join("")}
    </section>
  `;
}

function renderInboxImportSection() {
  return `
    <section class="form-card">
      <h2>Import to inbox</h2>
      <p class="muted">Store a document privately on this phone, then file it to a record later.</p>
      <form data-import-inbox-form class="field-grid">
        ${documentFileInput(true)}
        <button type="submit">Upload document</button>
      </form>
    </section>
  `;
}

function renderAssistant() {
  return `
    <section class="hero-card">
      <h2>Ask about records on this phone</h2>
      <p>Answers come from the records on this phone, and nothing is sent anywhere. AI chat needs a Hearth server.</p>
    </section>
    <section class="search-row">
      <input id="assistant-query" enterkeyhint="search" aria-label="Ask a question or search" value="${escapeAttr(state.assistantQuery)}" placeholder="Ask a question or search…" />
      <button class="secondary" data-clear-assistant>Clear</button>
    </section>
    <section id="assistant-results" class="list">${renderAssistantResults()}</section>
  `;
}

function renderAssistantResults() {
  if (state.assistantQuery.trim() === "") return renderAssistantExamples();
  const answer = assistantAnswer(AssistantQuestions.parseQuestion(state.assistantQuery, localTermToday()));
  if (answer) {
    return `
      <article class="card form-card" data-assistant-answer>
        <h2>${escapeHtml(answer.lead)}</h2>
        ${answer.notes?.length ? `<p class="card-meta">${escapeHtml(answer.notes.join(" "))}</p>` : ""}
      </article>
      ${(answer.cards ?? []).slice(0, ASSISTANT_LIMIT).join("")}
      ${answer.cards?.length > ASSISTANT_LIMIT ? `<p class="card-meta">Showing the first ${ASSISTANT_LIMIT} of ${answer.cards.length}.</p>` : ""}
    `;
  }
  const results = assistantResults();
  return results.length === 0 ? empty("No local answer", "Try a shorter question, or search for a title, provider, serial number, plate, ticker, booking code or filename.") : results.map(renderSearchResult).join("");
}

function renderAssistantExamples() {
  const examples = [
    "What is due soon?",
    "What ends in the next 90 days?",
    "How much do I spend each month?",
    "Which contracts have no end date?",
    itemsOn ? "Which items have no documents?" : "Which warranties have no documents?",
    ...(moduleEnabled("vehicles") ? ["When does my registration expire?"] : []),
  ];
  return `
    <h2>Try asking</h2>
    ${examples.map((question) => `<button class="record-card" data-assistant-question="${escapeAttr(question)}"><h3>${escapeHtml(question)}</h3></button>`).join("")}
  `;
}

// ─── Assistant answers ───────────────────────────────────────────────────────
// assistant-questions.js says what was asked; these look it up with the rules
// the other screens use. Each gives { lead, notes, cards }, or null to search.

const ASSISTANT_LIMIT = 60;

function assistantAnswer(query) {
  if (!query) return null;
  if (query.type === "due") return dueAnswer(query);
  if (query.type === "date") return dateAnswer(query);
  if (query.type === "spending") return spendingAnswer(query);
  if (query.type === "cost") return costAnswer(query);
  if (query.type === "list") return listAnswer(query);
  if (query.type === "find") return findAnswer(query.subject);
  return null;
}

// Whether every word asked for starts a word of `text`, plurals aside. A word
// of three letters or fewer has to match whole: "car" isn't "card".
function matchesWords(text, words) {
  const stem = (word) => (word.length > 4 && word.endsWith("ies") ? `${word.slice(0, -3)}y` : word.length > 3 && word.endsWith("s") ? word.slice(0, -1) : word);
  const has = text.toLowerCase().replace(/['’]/g, "").split(/[^\p{L}\p{N}]+/u);
  return words.every((asked) => {
    const word = stem(asked);
    return has.some((candidate) => stem(candidate) === word || (word.length > 3 && candidate.startsWith(word)));
  });
}

// The Property a record belongs to. A Contract can be linked to one only
// through the Tenancy it covers.
function propertyIdOf(type, row) {
  return row.property_id ?? (type === "contracts" ? cache.rentalAgreements.find((tenancy) => tenancy.contract_id === row.id)?.property_id : null) ?? null;
}

function recordMatches(type, row, words) {
  const kinds = { vehicles: "car", properties: "home house", rentalAgreements: "lease tenancy rental" };
  // What it belongs to counts too: a Vehicle's Contract is found by the Vehicle,
  // and a flight by its Trip's destination. The owner's notes are about the owner.
  const owners = [["vehicles", row.vehicle_id], ["properties", propertyIdOf(type, row)], ["trips", row.trip_id]].flatMap(([ownerType, id]) => {
    const owner = id && moduleEnabled(ownerType) ? cache[ownerType].find((candidate) => candidate.id === id) : null;
    return owner ? [recordTitle(ownerType, owner), recordSearchText(ownerType, { ...owner, notes: "" }), kinds[ownerType] ?? ""] : [];
  });
  return matchesWords([recordTitle(type, row), recordSearchText(type, row), ...recordKindWords(type, row), kinds[type] ?? "", ...owners].join(" "), words);
}

// Whether a dated record is of the kind asked for. A Vehicle's or Property's
// dates can be on a Contract or Tenancy of its own.
function isOfKind({ type, row }, records) {
  if (!records) return true;
  if (records === "vehicles") return type === "vehicles" || Boolean(row.vehicle_id);
  if (records === "properties") return Boolean(propertyIdOf(type, row));
  if (records === "trips") return type === "trips" || type === "tripSegments";
  return type === (records === "contracts" ? "contracts" : "products");
}

// A Tenancy goes by its Property's name, as in Upcoming.
function factTitle({ type, row, gone }) {
  const title = type === "rentalAgreements" ? recordTitle("properties", cache.properties.find((property) => property.id === row.property_id)) : recordTitle(type, row);
  return gone ? `${title} (${gone})` : title;
}

// Every date on a live record, whether or not it is Due. `coveredBy` is the
// Contract a Vehicle's or Tenancy's date comes from, which has the date too.
// `past` adds Tenancies that are over, `gone` what is cancelled or archived, and
// `ends` gives when travel ends rather than starts.
function datedFacts({ past = false, gone = false, ends = false } = {}) {
  const archived = (row) => (isArchived(row) ? { gone: "archived" } : {});
  const shown = (rows) => (gone ? rows : activeRows(rows));
  const facts = [];
  const ctx = dueContext();
  const add = (type, row, field, date, more = {}) => {
    const day = dueDay(date);
    if (day) facts.push({ type, row, field, date: day, label: UPCOMING_LABELS[field], open: { type, id: row.id }, ...more });
  };
  for (const row of cache.contracts) {
    if (row.status === "CANCELLED") {
      if (gone) add("contracts", row, "endDate", row.end_date, { gone: "cancelled" });
      continue;
    }
    add("contracts", row, "noticeDeadline", dueNoticeDeadline(contractDueRecord(row)));
    add("contracts", row, "endDate", row.end_date, row.renewal_type === "AUTO_RENEW" ? { label: "Contract renews" } : {});
    const review = dueEntriesFor("contracts", row, ctx).find((entry) => entry.field === "costReview");
    add("contracts", row, "costReview", review?.date);
  }
  for (const row of shown(cache.products)) add("products", row, "warrantyEndDate", row.warranty_end_date, archived(row));
  if (moduleEnabled("vehicles")) {
    for (const row of shown(cache.vehicles)) {
      const covers = vehicleCoverRows(row.id);
      for (const [field, column] of COVERED_VEHICLE_COLUMNS) add("vehicles", row, field, vehicleDerivedDate(row, column), { coveredBy: covers.get(column) ?? null, ...archived(row) });
      add("vehicles", row, "nextServiceDue", row.next_service_due, archived(row));
    }
  }
  if (moduleEnabled("properties")) {
    const properties = new Set(activeRows(cache.properties).map((property) => property.id));
    for (const row of cache.rentalAgreements.filter((tenancy) => isCurrentTenancy(tenancy) || (past && properties.has(tenancy.property_id)))) {
      add("rentalAgreements", row, "leaseEnd", row.lease_end, { coveredBy: tenancyCoveringContract(row), ...(isCurrentTenancy(row) ? {} : { gone: "past" }), open: { type: "properties", id: row.property_id } });
    }
  }
  if (moduleEnabled("trips")) {
    for (const row of cache.trips) add("trips", row, "tripDate", ends ? row.end_date : row.start_date, { label: ends ? "Trip ends" : "Trip starts" });
    for (const row of cache.tripSegments) add("tripSegments", row, "segmentDate", ends ? row.end_date : row.start_date, { label: ends ? `${typeLabel(row.type)} ends` : typeLabel(row.type) });
  }
  return sortFacts(facts);
}

function sortFacts(facts) {
  return facts.sort((a, b) => a.date.localeCompare(b.date) || String(factTitle(a)).localeCompare(String(factTitle(b))));
}

// What is due soon or overdue. Snoozed ones count, as what's due was asked for.
function dueFacts() {
  const ctx = dueContext();
  const rows = [
    ...cache.contracts.map((row) => ["contracts", row]),
    ...activeRows(cache.products).map((row) => ["products", row]),
    ...(moduleEnabled("vehicles") ? activeRows(cache.vehicles).map((row) => ["vehicles", row]) : []),
    ...(moduleEnabled("properties") ? cache.rentalAgreements.filter(isCurrentTenancy).map((row) => ["rentalAgreements", row]) : []),
  ];
  return sortFacts(rows.flatMap(([type, row]) =>
    dueEntriesFor(type, row, ctx)
      .filter((entry) => entry.state === "due-soon" || entry.state === "overdue")
      .map((entry) => ({
        type, row, field: entry.field, date: entry.date, state: entry.state, label: UPCOMING_LABELS[entry.field],
        open: type === "rentalAgreements" ? { type: "properties", id: row.property_id } : { type, id: row.id },
      }))));
}

function factDays(date) {
  const days = daysUntil(date);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${-days} days ago`;
}

function renderFact(fact) {
  const snoozed = snoozedUntilFor(fact.type, fact.row);
  return `
    <button class="record-card" data-open-record="${escapeAttr(fact.open.type)}" data-id="${escapeAttr(fact.open.id)}">
      <div class="badge-row">
        <span class="badge">${escapeHtml(fact.label)}</span>
        ${snoozed ? `<span class="badge">Snoozed until ${escapeHtml(readableDate(snoozed))}</span>` : ""}
      </div>
      <h3>${escapeHtml(factTitle(fact))}</h3>
      <p class="card-meta">${escapeHtml(`${readableDate(fact.date)}, ${factDays(fact.date)}`)}</p>
    </button>
  `;
}

// Nothing has these words in it. Said as that, since "nothing is due" would be
// an answer to a question that may not have been understood.
function noMatchAnswer(subject) {
  return assistantResults().length > 0 ? null : { lead: `Nothing matches “${subject.join(" ")}”` };
}

// The dates a question asks for. Only "due" and "coming up" mean every date:
// a service, a cost review or a flight doesn't end or expire.
function factsInRange({ from, to, ended, ends, upcoming, records, field }) {
  const ending = new Set(ended ? ["endDate", "warrantyEndDate", "regoExpiry", "insuranceExpiry", "leaseEnd"] : ["endDate", "noticeDeadline", "warrantyEndDate", "regoExpiry", "insuranceExpiry", "leaseEnd"]);
  return datedFacts({ past: ended, ends })
    .filter((fact) => (!from || fact.date >= from) && fact.date <= to && !fact.coveredBy)
    .filter((fact) => upcoming || field || ending.has(fact.field))
    // Upcoming lists a Trip by its segments; only a question about Trips adds the Trip.
    .filter((fact) => fact.type !== "trips" || records === "trips")
    // A Contract that renews itself hasn't ended.
    .filter((fact) => !ended || upcoming || fact.type !== "contracts" || fact.row.renewal_type !== "AUTO_RENEW");
}

// Facts about what was asked. A Vehicle's or Tenancy's date can be on a
// Contract, whose own words say what it is for. "Streaming service" and "car
// lease" can be names, so with none of that field its word is one more to match.
// `contractFields` are the Contract dates that answer the question.
function factsAbout(facts, { field, word, subject }, contractFields = ["endDate"]) {
  const matching = (words) => (fact) => recordMatches(fact.type, fact.row, words);
  if (!field) return facts.filter(matching(subject));
  const kind = DATE_FIELD_WORDS[field];
  const covering = new Set(datedFacts().filter((fact) => fact.field === field && fact.coveredBy).map((fact) => fact.coveredBy.id));
  const found = facts.filter((fact) => {
    if (fact.field === field) return matching(subject)(fact);
    if (fact.type !== "contracts" || !contractFields.includes(fact.field)) return false;
    return (covering.has(fact.row.id) && matching(subject)(fact)) || (kind != null && matching([...subject, kind])(fact));
  });
  return found.length > 0 || subject.length === 0 ? found : facts.filter(matching([...subject, word]));
}

function rangeText(from, to) {
  if (!from) return `up to ${readableDate(to)}`;
  return from === to ? `on ${readableDate(from)}` : `from ${readableDate(from)} to ${readableDate(to)}`;
}

// The module a date belongs to, when that is hidden: its dates aren't lost.
function hiddenModuleOf(field) {
  const owner = field === "leaseEnd" ? "properties" : ["regoExpiry", "nextServiceDue"].includes(field) ? "vehicles" : null;
  return owner && !moduleEnabled(owner) ? owner : null;
}

function dueAnswer(query) {
  const { from, to, state: wanted, ended, upcoming, records, field, word, subject } = query;
  if (["vehicles", "properties", "trips"].includes(records) && !moduleEnabled(records)) return hiddenAnswer(records);
  const dated = wanted ? dueFacts().filter((fact) => wanted === "due" || fact.state === "overdue") : factsInRange(query);
  // Insurance that is due can be a notice deadline or a cost review.
  const contractFields = ["endDate", ...(ended ? [] : ["noticeDeadline"]), ...(wanted || upcoming ? ["costReview"] : [])];
  const facts = factsAbout(dated.filter((fact) => isOfKind(fact, records)), query, contractFields);
  if (facts.length === 0 && subject.length > 0 && !searchableRecords().some(({ type, row }) => recordMatches(type, row, subject))) return noMatchAnswer(subject);
  if (facts.length === 0 && subject.length === 0 && hiddenModuleOf(field)) return hiddenAnswer(hiddenModuleOf(field));
  const words = word ? [...subject, word] : subject;
  const about = words.length > 0 ? ` for “${words.join(" ")}”` : "";
  const kind = { contracts: "contract ", warranties: "warranty ", items: "item ", vehicles: "vehicle ", properties: "property ", trips: "trip " }[records] ?? "";
  const snoozed = wanted ? facts.filter((fact) => snoozedUntilFor(fact.type, fact.row)).length : 0;
  const notes = [
    ...(snoozed > 0 ? [`${snoozed} of these ${snoozed === 1 ? "is" : "are"} snoozed.`] : []),
    ...(ended && records !== "warranties" && records !== "items" ? ["Cancelled contracts, and ones that renew themselves, are left out."] : []),
  ];
  const what = wanted ? (wanted === "due" ? "due soon or overdue" : "overdue") : rangeText(from, to);
  if (facts.length === 0) return { lead: `No ${kind}dates ${what}${about}`, notes };
  return { lead: `${countLabel(facts.length, `${kind}date`)} ${what}${about}`, notes, cards: facts.map(renderFact) };
}

// What a Contract's own words say when it is where a date comes from.
const DATE_FIELD_WORDS = { regoExpiry: "registration", insuranceExpiry: "insurance", leaseEnd: "rental", warrantyEndDate: "warranty" };

function dateAnswer(query) {
  const { from, to, field, word, subject } = query;
  const inRange = (fact) => !to || ((!from || fact.date >= from) && fact.date <= to);
  const about = (facts) => factsAbout(facts.filter((fact) => fact.field !== "costReview" && inRange(fact)), query);
  const today = localTermToday();
  // "When did" is about what is over, such as the Tenancy before this one. A
  // notice deadline gone by, or a Contract that renewed itself, isn't an end.
  const isOver = (fact) => fact.date < today && (query.field || fact.field !== "noticeDeadline")
    && !(fact.type === "contracts" && fact.field === "endDate" && fact.row.renewal_type === "AUTO_RENEW");
  let facts = query.past ? about(datedFacts({ past: true, gone: true, ends: query.ends }).filter(isOver)) : [];
  if (facts.length === 0) facts = about(datedFacts({ ends: query.ends }));
  if (facts.length === 0) facts = about(datedFacts({ past: true, gone: true }).filter((fact) => fact.gone));
  // "When is my trip" is about the one to come.
  const isTravel = (fact) => fact.type === "trips" || fact.type === "tripSegments";
  const toCome = (fact) => fact.date >= today;
  if (!to && !query.past && facts.some((fact) => isTravel(fact) && toCome(fact))) facts = facts.filter((fact) => !isTravel(fact) || toCome(fact));
  // A Covered date and its Contract's end date are one date.
  const covering = new Set(facts.map((fact) => fact.coveredBy?.id).filter(Boolean));
  facts = facts.filter((fact) => fact.type !== "contracts" || fact.field !== "endDate" || !covering.has(fact.row.id));
  if (facts.length === 1) {
    const [fact] = facts;
    return { lead: `${factTitle(fact)}: ${fact.label.toLowerCase()} ${readableDate(fact.date)}, ${factDays(fact.date)}`, cards: facts.map(renderFact) };
  }
  if (facts.length > 1) return { lead: `${facts.length} dates match`, cards: facts.map(renderFact) };
  if (subject.length === 0 && hiddenModuleOf(field)) return hiddenAnswer(hiddenModuleOf(field));
  const none = to ? `No dates ${rangeText(from, to)} for “${[...subject, ...(word ? [word] : [])].join(" ")}”` : "No date saved for that";
  if (subject.length === 0) return { lead: none };
  const found = findAnswer(subject);
  return found?.cards ? { ...found, lead: none, notes: ["These match what you asked about."] } : found;
}

// What a Contract comes to over a week, month or year; 0 with no regular cost.
function costOver(row, period) {
  return monthlyEquivalent(Number(row.cost), row.billing_frequency) * ({ year: 12, week: 12 / 52 }[period] ?? 1);
}

function spendingAnswer({ group, period }) {
  const [name, categories] = group ? SPENDING_GROUPS[group] : [null, null];
  const contracts = cache.contracts.filter((row) => row.status === "ACTIVE" && (!categories || categories.includes(row.category)));
  const counted = contracts.filter((row) => monthlyEquivalent(Number(row.cost), row.billing_frequency) > 0);
  const totals = new Map();
  for (const row of counted) {
    const amount = costOver(row, period);
    const currency = currencyOrDefault(row.currency);
    totals.set(currency, (totals.get(currency) ?? 0) + amount);
  }
  const unclear = contracts.filter((row) => Number(row.cost) > 0 && !row.billing_frequency).length;
  const notes = [
    ...(counted.length > 0 ? [`Estimated from ${countLabel(counted.length, "active contract")} with a regular cost.`] : []),
    ...(totals.size > 1 ? ["Each currency has its own total."] : []),
    ...(unclear > 0 ? [`${countLabel(unclear, "contract")} with a cost but no billing frequency ${unclear === 1 ? "isn’t" : "aren’t"} counted.`] : []),
  ];
  const on = name ? ` on ${name}` : "";
  const lead = counted.length === 0
    ? `No regular spending${on} on this phone`
    : `About ${[...totals].map(([currency, amount]) => money(amount, currency)).join(" and ")} a ${period}${on}`;
  return { lead, notes, cards: counted.map((row) => renderRecordCard("contracts", row)) };
}

function recordCost(type, row) {
  if (type === "contracts") return costPerPeriod(money(row.cost, row.currency), row.billing_frequency);
  return money({ products: row.price, inventoryItems: row.purchase_price }[type] ?? row.cost, row.currency);
}

function costAnswer({ period, subject }) {
  const priced = new Set(["contracts", "products", "inventoryItems", "vehicleItems", "homeItems", "tripSegments"]);
  const matches = searchableRecords().filter(({ type, row }) => priced.has(type) && recordMatches(type, row, subject));
  const priceable = matches.filter(({ type, row }) => recordCost(type, row));
  const cancelled = ({ type, row }) => type === "contracts" && row.status === "CANCELLED";
  const live = priceable.filter((match) => !cancelled(match));
  const withCost = live.length > 0 ? live : priceable;
  const about = `“${subject.join(" ")}”`;
  if (matches.length === 0) {
    const others = searchableRecords().filter(({ type, row }) => recordMatches(type, row, subject));
    return others.length === 0 ? noMatchAnswer(subject) : { lead: `No cost saved for ${about}`, cards: others.map(({ type, row }) => renderRecordCard(type, row)) };
  }
  const cards = (withCost.length > 0 ? withCost : matches).map(({ type, row }) => renderRecordCard(type, row));
  if (withCost.length === 0) return { lead: `No cost saved for ${about}`, cards };
  if (withCost.length > 1) return { lead: `${withCost.length} costs match ${about}`, cards };
  const [{ type, row }] = withCost;
  const cost = recordCost(type, row);
  // Billed by the month but asked for by the year: both.
  const over = period && type === "contracts" && !cost.endsWith(` a ${period}`) ? costOver(row, period) : 0;
  return { lead: `${recordTitle(type, row)}: ${cost}${over > 0 ? `, about ${money(over, row.currency)} a ${period}` : ""}${cancelled(withCost[0]) ? " (cancelled)" : ""}`, cards };
}

function hiddenAnswer(type) {
  return { lead: `“${typeLabel(type)}” is hidden on this phone`, notes: ["Turn it on under Modules on this phone in Settings."] };
}

function listAnswer({ records, missing, active }) {
  const type = { warranties: "products", items: itemsOn ? "products" : "inventoryItems" }[records] ?? records;
  if (!recordTypeEnabled(type)) return hiddenAnswer(type);
  const endColumn = { contracts: "end_date", products: "warranty_end_date" }[type];
  if (missing === "endDate" && !endColumn) return null;
  const rows = activeRows(cache[type])
    .filter((row) => type !== "contracts" || row.status !== "CANCELLED")
    .filter((row) => (records !== "warranties" && missing !== "endDate") || !itemWithoutWarranty(type, row))
    .filter((row) => missing !== "endDate" || !row[endColumn])
    .filter((row) => !active || type !== "contracts" || row.status === "ACTIVE")
    .filter((row) => !active || type !== "products" || !row[endColumn] || daysUntil(row[endColumn]) >= 0)
    .filter((row) => missing !== "documents" || !hasDocument(type, row.id));
  const noun = { contracts: "contract", warranties: "warranty", vehicles: "vehicle", properties: "property", items: "item", trips: "trip" }[records];
  const count = countLabel(rows.length, noun, noun.endsWith("y") ? `${noun.slice(0, -1)}ies` : `${noun}s`);
  const without = { endDate: " with no end date", documents: " with no documents" }[missing] ?? "";
  const lapsed = active && type === "products";
  return {
    lead: `${count}${without}${lapsed ? " not past the end date" : ""}`,
    notes: [
      ...(type === "contracts" && rows.length > 0 ? ["Cancelled contracts are left out."] : []),
      ...(lapsed && rows.some((row) => !row[endColumn]) ? ["Ones with no end date are included."] : []),
    ],
    cards: rows.map((row) => renderRecordCard(type, row)),
  };
}

function findAnswer(subject) {
  const records = searchableRecords().filter(({ type, row }) => recordMatches(type, row, subject)).map(({ type, row }) => renderRecordCard(type, row));
  const documents = [
    ...searchableDocuments().filter((doc) => matchesWords([doc.filename, ownerLabel(doc), doc.extracted_text].join(" "), subject)).map(renderDocumentCard),
    ...cache.inboxDocuments.filter((doc) => matchesWords([doc.filename, doc.extracted_text].join(" "), subject)).map(renderInboxCard),
  ];
  const cards = [...records, ...documents];
  const about = `“${subject.join(" ")}”`;
  return cards.length === 0 ? noMatchAnswer(subject) : { lead: `${countLabel(cards.length, "match", "matches")} for ${about}`, cards };
}

function renderHelp() {
  const helpItems = [
    ["Standalone vs connected", "Standalone mode (private records on this device only) is a one-time purchase. Connecting to your own self-hosted Hearth server is always free. That gives you the full household app, with users, integrations and server automation."],
    ["Adding records", "Use Dashboard quick add for common entries, Records for module lists, or the Documents page to import a file first and file it later."],
    ["Documents", "Standalone stores PDF, Word and image files in app-protected storage and keeps document metadata in encrypted SQLite."],
    ["Reminders", "Standalone can schedule phone reminders for contracts, warranties, vehicles and leases. Reminders by email or ntfy, a free notification app, need a server."],
    ["Backups", "Settings exports an encrypted backup, protected by a password you choose, that you can save to Files, iCloud Drive or Google Drive. Hearth never sees your backups, and a lost password cannot be reset."],
    ["Old unencrypted backups", "Versions before encrypted backups saved unencrypted files named hearth-standalone-….json. Settings offers to delete the ones Hearth can still see. On Android, a copy made before Hearth was reinstalled, or one you moved, can't be seen: delete it from the Documents folder in the Files app."],
    ["Privacy", "No standalone record is shared with a server or another person unless you switch modes or manually export/share a backup or file."],
  ];
  return `
    <section class="hero-card">
      <h2>Using Hearth on mobile</h2>
      <p>How Hearth works on this phone, and what needs a Hearth server.</p>
    </section>
    <section class="card form-card" data-device-only-notice>
      <h2>Your data is only on this phone</h2>
      <p class="card-meta">${escapeHtml(DEVICE_ONLY_NOTICE)}</p>
      <p class="card-meta">Hearth also leaves its records and documents out of iCloud and Android device backups, so a new phone gets them only from your backup file.</p>
      <div class="actions">
        <button class="secondary" data-nav="settings">Back up this phone</button>
      </div>
    </section>
    <section class="list">
      ${helpItems.map(([title, copy]) => `<article class="record-card"><h3>${escapeHtml(title)}</h3><p class="card-meta">${escapeHtml(copy)}</p></article>`).join("")}
    </section>
    <section class="card form-card" data-new-phone-steps>
      <h2>Moving to a new phone</h2>
      <ol class="card-meta steps">
        <li>On the old phone, open Settings, Back up this phone, and export a backup. Save its password in your password manager.</li>
        <li>Save the backup file somewhere the new phone can reach: Files, iCloud Drive, Google Drive, or send it to yourself.</li>
        <li>Install Hearth on the new phone and choose Use on this device.</li>
        <li>Buy the standalone unlock, or tap Restore purchases if you bought it before on the same kind of phone with the same Apple or Google account. Moving between iPhone and Android means buying the unlock again.</li>
        <li>Choose a currency when asked, then choose Restore from a backup, pick the file and enter its password. The currency in the backup replaces the one you chose.</li>
      </ol>
      <p class="card-meta">The backup file itself works on both iPhone and Android. If you already started using the new phone, use Restore from a file in Settings instead.</p>
    </section>
    <a class="link-button" href="https://github.com/jaysbeekay/Hearth/blob/main/PRIVACY.md" target="_blank" rel="noopener noreferrer">Privacy policy</a>
    <section class="card form-card">
      <h2>Need the full web app?</h2>
      <p class="muted">Connected mode opens your self-hosted Hearth server with users, passkeys, household settings, integrations and AI-backed extraction.</p>
      <div class="actions">
        <button class="secondary" data-switch-runtime-mode>Switch mode</button>
      </div>
    </section>
  `;
}

function assistantResults() {
  const priorSearch = state.searchQuery;
  state.searchQuery = state.assistantQuery;
  const results = searchResults();
  state.searchQuery = priorSearch;
  return results;
}

function renderSettings() {
  const moduleRows = [
    ["Contracts", cache.contracts.length],
    [typeLabel("products"), cache.products.length],
  ];
  return `
    <section class="hero-card">
      <h2>Private on this device</h2>
      <p>Standalone mode uses encrypted native SQLite and app-protected file storage. Nothing is shared unless you switch to a self-hosted server.</p>
    </section>
    <section class="card form-card">
      <h2>Mode</h2>
      <div class="detail-grid">
        ${detailLine("Current mode", "Standalone")}
        ${detailLine("Profile", defaultDisplayName())}
        ${detailLine("Default currency", defaultCurrency())}
        ${detailLine("Sharing", "Off. Records stay on this device.")}
        ${detailLine("Storage", "Encrypted SQLite plus protected document files")}
        ${detailLine("Phone reminders", state.notificationsOff ? "Off in the phone's Settings" : LocalNotifications ? `${state.localRemindersEnabled ? "On" : "Off"}${state.pendingNotificationCount == null ? "" : ` · ${state.pendingNotificationCount} pending`}` : "Unavailable in this build")}
      </div>
      <div class="actions">
        <button class="secondary" data-switch-runtime-mode>Switch mode</button>
        <button class="secondary" data-enable-local-reminders ${LocalNotifications ? "" : "disabled"}>${state.localRemindersEnabled ? "Resync reminders" : "Enable reminders"}</button>
      </div>
    </section>
    <section class="card form-card">
      <h2>Local profile</h2>
      <p class="muted">Used for standalone display and as the default currency for new local records. Existing records keep their saved currency.</p>
      <form data-save-local-profile class="field-grid">
        <label>Display name<input name="displayName" value="${escapeAttr(defaultDisplayName())}" required /></label>
        <label>Default currency<select name="defaultCurrency">${currencyOptions(defaultCurrency())}</select></label>
        <button type="submit">Save profile</button>
      </form>
    </section>
    <section class="card form-card">
      <h2>Modules on this phone</h2>
      <p class="muted">Hide optional modules you do not use. This only changes the standalone mobile screens; existing records stay in encrypted local storage and backups.</p>
      <div class="detail-grid">
        ${moduleRows.map(([label, count]) => detailLine(label, `${count} record${count === 1 ? "" : "s"}`)).join("")}
      </div>
      <div class="list compact-list">
        ${OPTIONAL_MODULES.filter((module) => !(itemsOn && module.key === "inventoryItems")).map(renderModuleSetting).join("")}
      </div>
    </section>
    <section class="card form-card">
      <h2>Recently deleted documents</h2>
      <p class="muted">Deleted documents stay on this phone for ${TRASH_RETENTION_DAYS} days, and can be restored until then.</p>
      <div class="actions">
        <button class="secondary" data-nav="trash">Open recently deleted documents</button>
      </div>
    </section>
    ${renderAppLockCard()}
    ${renderBackupSettings()}
    <section class="card form-card">
      <h2>Needs a Hearth server</h2>
      <div class="detail-grid">
        ${detailLine("Users, passkeys, 2FA", "Available from the self-hosted web app.")}
        ${detailLine("Server reminder channels", "Email and ntfy (a free notification app) need a server. Phone reminders are handled on this phone.")}
        ${detailLine("Backups and integrations", "S3, SFTP, IMAP, AI providers and live prices require connected mode.")}
      </div>
      <div class="actions">
        <button class="secondary" data-nav="help">Open help</button>
      </div>
    </section>
  `;
}

function renderModuleSetting(module) {
  const enabled = moduleEnabled(module.key);
  const count = cache[module.countKey]?.length ?? 0;
  return `
    <article class="record-card module-setting-card">
      <div class="badge-row">
        <span class="badge">${enabled ? "Shown" : "Hidden"}</span>
        <span class="badge">${count} record${count === 1 ? "" : "s"}</span>
      </div>
      <h3>${escapeHtml(module.title)}</h3>
      <p class="card-meta">${escapeHtml(module.copy)}</p>
      <div class="actions">
        <button class="secondary" data-toggle-standalone-module="${escapeAttr(module.key)}">${enabled ? "Hide module" : "Show module"}</button>
      </div>
    </article>
  `;
}

function detailLine(label, value) {
  return `<div class="detail-row"><span class="detail-label">${escapeHtml(label)}</span><span class="detail-value">${escapeHtml(value)}</span></div>`;
}

// ---- Standalone backup and restore (#226) --------------------------------
//
// Backups use the encrypted, line-per-record format in backup-format.js. A
// backup is written to the app cache, handed to the OS share sheet, and the
// cache copy is deleted: no readable copy is left in a shared folder. Restore decrypts and
// checks every record and stages document files before it touches the
// database, then applies all rows in one transaction.

// The random suffix keeps two backups made in the same second (on this phone
// or another one saving to the same folder) from having the same name.
function backupFilename(iso = nowIso()) {
  const suffix = Array.from(crypto.getRandomValues(new Uint8Array(3)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `hearth-standalone-${iso.slice(0, 10)}-${iso.slice(11, 19).replace(/:/g, "")}-${suffix}${BackupFormat.FILE_EXTENSION}`;
}

function documentStorageKeys(tables) {
  const keys = new Set();
  for (const rows of [tables.documents, tables.inboxDocuments]) {
    for (const row of Array.isArray(rows) ? rows : []) if (row?.storage_key) keys.add(row.storage_key);
  }
  return keys;
}

async function collectBackupPreferences() {
  const entries = [];
  for (const key of BACKUP_PREFERENCE_KEYS) {
    const value = await prefGet(key);
    if (value != null) entries.push([key, value]);
  }
  return Object.fromEntries(entries);
}

// Writes an encrypted backup of everything on this phone to `path`, one
// record at a time, so no more than one document is in memory at once.
async function writeEncryptedBackup(password, directory, path) {
  if (!Filesystem) throw new Error("Native file storage bridge unavailable.");
  if (!BackupFormat) throw new Error("Backup support is missing from this build.");
  const writer = await BackupFormat.createWriter({ password, schemaVersion: STANDALONE_SCHEMA_VERSION, exportedAt: nowIso() });
  const { tables, restoreMarker } = await readBackupTables();
  await Filesystem.writeFile({ directory, path, data: `${writer.headerLine}\n`, encoding: "utf8", recursive: true });
  const append = async (record) => {
    const line = await writer.encrypt(record);
    await Filesystem.appendFile({ directory, path, data: `${line}\n`, encoding: "utf8" });
  };
  await append({ type: "manifest", tables, preferences: await collectBackupPreferences() });
  let missingFiles = 0;
  for (const key of documentStorageKeys(tables)) {
    const data = await readStoredFileBase64(key).catch(() => null);
    if (data == null) {
      missingFiles += 1;
      continue;
    }
    for (const record of BackupFormat.fileRecords(key, data)) await append(record);
  }
  // Files are read after the gate is released, so a long backup doesn't hold
  // up edits. A restore that committed meanwhile may have swapped files under
  // these rows: such a backup is thrown away rather than saved mixed.
  if ((await currentRestoreMarker()) !== restoreMarker) {
    throw new Error("A restore finished while this backup was being made, so it was not saved. Make the backup again.");
  }
  const endLine = await writer.end();
  await Filesystem.appendFile({ directory, path, data: `${endLine}\n`, encoding: "utf8" });
  return { missingFiles };
}

function sameText(left, right) {
  return left === right;
}

// Every table is read inside one SQLite read transaction while other writes
// wait (withExclusiveDb), so the backup is a single point-in-time snapshot.
async function readBackupTables() {
  return withExclusiveDb(async () => {
    const began = await SQLite.beginTransaction?.({ database: DB }).then(() => true, () => false);
    try {
      const tables = {};
      for (const table of backupTables()) tables[table.key] = await query(`SELECT * FROM ${table.table}`);
      return { tables, restoreMarker: await currentRestoreMarker() };
    } finally {
      if (began) await SQLite.commitTransaction({ database: DB }).catch(() => undefined);
    }
  });
}

async function currentRestoreMarker() {
  const rows = await query("SELECT value FROM schema_metadata WHERE key = 'last_restore_id'");
  return rows[0]?.value ?? null;
}

function checkNewBackupPassword(password, confirm) {
  BackupFormat.checkPassword(password);
  // Both values are what the user just typed: no stored secret is compared.
  if (!sameText(password, confirm)) throw new Error("The two passwords do not match.");
}

async function markBackedUp() {
  const at = nowIso();
  await prefSet(LAST_BACKUP_KEY, at);
  state.lastBackupAt = at;
}

// A backup missing document files is still saved (the records in it are
// worth keeping) but is never counted as this phone's last complete backup.
function missingFilesNote(missingFiles) {
  if (missingFiles === 0) return "";
  return ` ${missingFiles} document file${missingFiles === 1 ? "" : "s"} could not be read on this phone and ${missingFiles === 1 ? "is" : "are"} not in it, so it is not counted as a complete backup.`;
}

async function markCompleteBackup(missingFiles) {
  if (missingFiles === 0) await markBackedUp();
}

function checkSharingAvailable() {
  if (!Share || !Filesystem) throw new Error("Sharing is unavailable in this build, so a backup can't be saved anywhere. Nothing was made.");
}

// Makes the backup in the app cache and hands it to the share sheet.
// Returns true once it is shared, false if sharing was cancelled; throws on
// any other failure. Only a shared backup counts as the last backup.
//
// The cache copy is deleted as soon as it is no longer needed: at once on
// iOS, which has copied the file by the time share() resolves, and after a
// failure or a cancel. On Android share() resolves when the chosen app is
// started, and that app (Drive, Gmail) may read the file after that, so
// there the copy is left for sweepBackupCache (#226 review).
async function exportAndShareBackup(password, confirm, name = backupFilename()) {
  checkNewBackupPassword(password, confirm);
  checkSharingAvailable();
  const path = `${BACKUP_ROOT}/${name}`;
  await sweepBackupCache();
  showStandaloneStatus("Encrypting backup…", true);
  let keepCopy = false;
  try {
    const { missingFiles } = await writeEncryptedBackup(password, BACKUP_EXPORT_DIRECTORY, path);
    const { uri } = await Filesystem.getUri({ directory: BACKUP_EXPORT_DIRECTORY, path });
    try {
      await Share.share({ title: "Hearth backup", dialogTitle: "Save your Hearth backup", files: [uri] });
    } catch (error) {
      if (/cancel/i.test(String(error?.message ?? ""))) {
        showStandaloneStatus("Backup not saved: sharing was cancelled. Try again to share it with the same password.");
        return false;
      }
      throw error;
    }
    keepCopy = Capacitor.getPlatform() === "android";
    await markCompleteBackup(missingFiles);
    showStandaloneStatus(`Backup ${name} shared. Keep the password safe.${missingFilesNote(missingFiles)}`, true);
    return true;
  } finally {
    if (!keepCopy) await Filesystem.deleteFile({ directory: BACKUP_EXPORT_DIRECTORY, path }).catch(() => undefined);
  }
}

// Deletes backups in the app cache older than BACKUP_CACHE_MAX_AGE_MS: a
// copy Android shared an hour or more ago, or the part-written file of an
// export the app was killed in. Never fails the caller.
async function sweepBackupCache(now = Date.now()) {
  if (!Filesystem?.readdir) return;
  let entries;
  try {
    ({ files: entries = [] } = await Filesystem.readdir({ directory: BACKUP_EXPORT_DIRECTORY, path: BACKUP_ROOT }));
  } catch {
    return;
  }
  for (const entry of entries) {
    const name = typeof entry === "string" ? entry : entry?.name;
    const modified = Number(entry?.mtime ?? entry?.ctime);
    if (!name || !/^hearth-standalone-[\w.-]*$/.test(name)) continue;
    if (Number.isFinite(modified) && now - modified < BACKUP_CACHE_MAX_AGE_MS) continue;
    await Filesystem.deleteFile({ directory: BACKUP_EXPORT_DIRECTORY, path: `${BACKUP_ROOT}/${name}` }).catch(() => undefined);
  }
}

function clearPendingBackupPassword() {
  state.pendingBackupPassword = null;
  state.pendingBackupName = null;
  state.backupExportFailed = false;
}

async function loadBackupState() {
  state.newPhoneOfferDismissed = await newPhoneOfferDismissed().catch(() => false);
  await sweepBackupCache();
  state.unreadableRestoreJournal = await unreadableRestoreJournalPending().catch(() => false);
  state.lastBackupAt = await prefGet(LAST_BACKUP_KEY);
  state.legacyBackupNoticeDismissed = (await prefGet(LEGACY_BACKUP_NOTICE_KEY)) === "true";
  state.legacyPlaintextBackups = await listLegacyPlaintextBackups();
}

// Unencrypted backups an older version left in DOCUMENTS/hearth-backups.
async function listLegacyPlaintextBackups() {
  if (!Filesystem?.readdir) return [];
  try {
    const { files = [] } = await Filesystem.readdir({ directory: LEGACY_BACKUP_DIRECTORY, path: BACKUP_ROOT });
    return files
      .map((file) => (typeof file === "string" ? file : file?.name))
      .filter((name) => typeof name === "string" && /^hearth-standalone-[\w.-]*\.json$/.test(name))
      .sort();
  } catch {
    return [];
  }
}

// Only ever on the user's say-so: Hearth never deletes these by itself.
async function deleteLegacyPlaintextBackups() {
  const names = await listLegacyPlaintextBackups();
  if (names.length === 0) return;
  const label = `${names.length} unencrypted backup${names.length === 1 ? "" : "s"}`;
  const confirmed = await confirmAction({
    title: `Delete ${label} from an older version of Hearth?`,
    message: "Make sure you have exported an encrypted backup first.",
    confirmLabel: "Delete",
    destructive: true,
  });
  if (!confirmed) return;
  let failed = 0;
  for (const name of names) {
    await Filesystem.deleteFile({ directory: LEGACY_BACKUP_DIRECTORY, path: `${BACKUP_ROOT}/${name}` }).catch(() => {
      failed += 1;
    });
  }
  state.legacyPlaintextBackups = await listLegacyPlaintextBackups();
  showStandaloneStatus(failed === 0 ? `Deleted ${label}.` : `${failed} of ${names.length} could not be deleted. Try again.`, failed === 0);
  if (failed === 0) hapticSuccess();
}

async function dismissLegacyBackupNotice() {
  await prefSet(LEGACY_BACKUP_NOTICE_KEY, "true");
  state.legacyBackupNoticeDismissed = true;
}

// ---- Restore ----

function fileBackupSource(file) {
  return { ...BackupFormat.blobSource(file), text: () => file.text() };
}

async function restoreFromFile(form, options = restoreOptions) {
  const file = formFile(form);
  if (!file) throw new Error("Choose a backup file first.");
  const submit = form.querySelector('button[type="submit"]');
  if (submit) submit.disabled = true;
  try {
    await restoreStandaloneBackup(fileBackupSource(file), await options(form));
  } finally {
    if (submit) submit.disabled = false;
  }
}

// #491: the first-screen offer always runs a Replace restore. It has no
// confirm tick because there is nothing to replace; that is checked again
// against the database here, so a record added since the offer was drawn is
// never wiped without the Settings confirm.
async function newPhoneRestoreOptions(form) {
  await loadData();
  if (!isNewPhone()) throw newPhoneNotEmptyError();
  return { mode: "replace", password: String(new FormData(form).get("password") ?? ""), requireEmpty: true };
}

function restoreOptions(form) {
  const data = new FormData(form);
  const mode = data.get("mode") === "merge" ? "merge" : "replace";
  if (mode === "replace" && data.get("confirmReplace") !== "on") {
    throw new Error("Tick the box to confirm that restoring replaces everything on this phone.");
  }
  return { mode, password: String(data.get("password") ?? "") };
}

// One restore at a time: two would share the staging folder, which each
// clears before and after, and so delete each other's staged files. The
// write gate can't cover this, since staging happens before the gate is
// taken (#226 review).
let restoreRunning = false;

// `source` is { size, readSlice(start, end), text?() }. A v1 (plain JSON)
// backup is still accepted from a file, for backups made before #226.
async function restoreStandaloneBackup(source, options) {
  if (restoreRunning) throw new Error("A restore is already running. Wait for it to finish.");
  restoreRunning = true;
  try {
    return await readAndApplyBackup(source, options);
  } finally {
    restoreRunning = false;
  }
}

async function readAndApplyBackup(source, { mode, password, requireEmpty = false }) {
  if (!BackupFormat) throw new Error("Backup support is missing from this build.");
  const lines = BackupFormat.readLines(source);
  const first = await lines.next();
  if (first.done) throw new Error("That backup file is empty.");
  const header = BackupFormat.parseHeader(first.value);
  if (!header) {
    if (!source.text) throw new Error("That is not a Hearth backup.");
    return restoreLegacyBackup(await source.text(), mode, requireEmpty);
  }
  if (header.schemaVersion > STANDALONE_SCHEMA_VERSION) {
    throw new Error("This backup was made by a newer version of Hearth. Update the app to restore it.");
  }
  showStandaloneStatus("Checking backup…", true);
  const reader = await BackupFormat.createReader(first.value, password);
  await clearRestoreStaging();
  try {
    // readRecords checks the record order (manifest first, nothing after
    // the end record, nothing missing); the file parts are checked here.
    let manifest = null;
    const nextSeq = new Map();
    for await (const record of BackupFormat.readRecords(lines, reader)) {
      if (!manifest) {
        manifest = record;
        continue;
      }
      const expected = nextSeq.get(record.key) ?? 0;
      if (!BackupFormat.isSafeStorageKey(record.key) || record.seq !== expected || typeof record.data !== "string") {
        throw new Error("The backup file is damaged.");
      }
      await stageRestoreFile(record.key, record.data, expected > 0);
      nextSeq.set(record.key, expected + 1);
    }
    return await applyRestore({ tables: manifest.tables, preferences: manifest.preferences ?? {}, stagedKeys: [...nextSeq.keys()], mode, requireEmpty });
  } finally {
    await clearRestoreStaging();
  }
}

async function restoreLegacyBackup(text, mode, requireEmpty = false) {
  let backup;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error("That is not a Hearth backup.");
  }
  if (backup?.kind !== "hearth-standalone-backup" || typeof backup.tables !== "object" || backup.tables == null || Array.isArray(backup.tables)) {
    throw new Error("That is not a Hearth standalone backup.");
  }
  if (Number(backup.schemaVersion) > STANDALONE_SCHEMA_VERSION) {
    throw new Error("This backup was made by a newer version of Hearth. Update the app to restore it.");
  }
  await clearRestoreStaging();
  try {
    const stagedKeys = [];
    for (const rows of [backup.tables.documents, backup.tables.inboxDocuments]) {
      for (const row of Array.isArray(rows) ? rows : []) {
        if (!row?.file_data || !BackupFormat.isSafeStorageKey(row.storage_key) || stagedKeys.includes(row.storage_key)) continue;
        await stageRestoreFile(row.storage_key, String(row.file_data), false);
        stagedKeys.push(row.storage_key);
      }
    }
    return await applyRestore({ tables: backup.tables, preferences: {}, stagedKeys, mode, legacy: true, requireEmpty });
  } finally {
    await clearRestoreStaging();
  }
}

async function stageRestoreFile(key, base64, append) {
  if (!Filesystem) throw new Error("Native file storage bridge unavailable.");
  const path = `${RESTORE_STAGING_ROOT}/${key}`;
  if (append) await Filesystem.appendFile({ directory: FILE_DIRECTORY, path, data: base64 });
  else await Filesystem.writeFile({ directory: FILE_DIRECTORY, path, data: base64, recursive: true });
}

async function clearRestoreStaging() {
  await Filesystem?.rmdir({ directory: FILE_DIRECTORY, path: RESTORE_STAGING_ROOT, recursive: true }).catch(() => undefined);
  // Recreated empty and excluded again, so decrypted files staged next are
  // never in a device backup.
  await excludeStandaloneFoldersFromBackup();
}

function restoreValue(value) {
  if (value == null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string" || (typeof value === "number" && Number.isFinite(value))) return value;
  throw new Error("The backup contains a value Hearth cannot read.");
}

// Merge: the Snooze a merged record ends up with (#914). A Snooze changes neither
// version nor updated_at, so the row that is kept doesn't say which side has it.
// It's the phone's if that still runs for the record's dates, else the backup's.
function mergedSnooze(type, record, local, backup) {
  for (const { snoozed_until, snoozed_for } of [local, backup]) {
    const until = activeSnoozeUntil(dueRecordFor(type, { ...record, snoozed_until, snoozed_for }), dueContext());
    if (until) return { snoozed_until: until, snoozed_for };
  }
  return null;
}

// Validates every row and returns the statements that restore them. Merge
// keeps a row already on this phone when its version is newer.
async function buildRestoreStatements(tables, mode) {
  // A backup made before Items holds Warranties and Inventory items: they
  // are restored as the Items they make (#380).
  if (itemsOn && tables.items == null) {
    // Checked here as every other table is below: a damaged list is refused, not read as empty.
    const legacyRows = (key) => {
      if (tables[key] != null && !Array.isArray(tables[key])) throw new Error("The backup contains a record Hearth cannot read.");
      // Without the row of column names an iPhone backup made before #782 starts each table with.
      const rows = (tables[key] ?? []).filter((row) => !(row && typeof row === "object" && "ios_columns" in row));
      if (rows.some((row) => !row || typeof row !== "object" || typeof row.id !== "string" || row.id.length === 0)) {
        throw new Error("The backup contains a record Hearth cannot read.");
      }
      return rows;
    };
    // Each Item carries its record's own version (stagedItemRows), so a Merge still knows which copy is newer.
    let inventoryItems = legacyRows("inventoryItems");
    // Merge: which Inventory item belongs to which Item is this phone's to say.
    // Folded the backup's way, one could end up on the phone twice, or be
    // dropped with the Item it was inside.
    const own = new Set();
    const inside = new Map();
    if (mode === "merge") {
      for (const row of await query("SELECT id, legacy_inventory_ids FROM items")) {
        for (const id of JSON.parse(row.legacy_inventory_ids ?? "[]")) {
          if (id === row.id) own.add(id);
          else inside.set(id, row.id);
        }
      }
      inventoryItems = inventoryItems.map((row) => {
        // An Item of its own here stays one, whatever Warranty the backup links it to.
        if (own.has(row.id)) return { ...row, warranty_product_id: null };
        // One inside an Item here stays inside that Item.
        if (inside.has(row.id)) return { ...row, warranty_product_id: inside.get(row.id) };
        return row;
      });
    }
    // An Inventory item inside another Item on this phone isn't added again
    // as an Item of its own. One that is its own Item here is merged as usual.
    const items = switchedItemRows(legacyRows("products"), inventoryItems).filter((row) => own.has(row.id) || !inside.has(row.id));
    tables = { ...tables, items };
  }
  // A backup that holds Items can't be read while this phone is on the old records.
  if (!itemsOn && tables.items != null) {
    throw new Error("This backup was made by a newer version of Hearth. Update the app to restore it.");
  }
  const set = [];
  let restored = 0;
  let kept = 0;
  // The storage keys of the document rows this restore writes: only their
  // files are moved in. A row Merge keeps keeps its file too (#226 review).
  const acceptedKeys = new Set();
  // Merge: the local rows ("table:id") that use each storage key, so a
  // backup row can never take over another local document's file. A key can
  // have several: filing an Inbox document adds a documents row with the
  // same key and keeps the Inbox row, soft-deleted (#226 review).
  const localKeyOwners = new Map();
  // Merge: the storage key each backup document row has, by "table:id".
  const backupKeys = new Map();
  if (mode === "merge") {
    for (const table of ["documents", "inbox_documents"]) {
      for (const row of await query(`SELECT id, storage_key FROM ${table}`)) {
        if (!row.storage_key) continue;
        if (!localKeyOwners.has(row.storage_key)) localKeyOwners.set(row.storage_key, new Set());
        localKeyOwners.get(row.storage_key).add(`${table}:${row.id}`);
      }
    }
    for (const table of backupTables().filter((candidate) => candidate.columns.includes("storage_key"))) {
      for (const row of Array.isArray(tables[table.key]) ? tables[table.key] : []) {
        if (row && typeof row.id === "string" && row.storage_key != null) backupKeys.set(`${table.table}:${row.id}`, row.storage_key);
      }
    }
  }
  // A backup row may use a key this phone already uses when it is one of
  // that key's local owners, or when every local owner of the key is in the
  // backup with that same key (the same filed document on both sides).
  const mayUseKey = (table, row) => {
    const owners = localKeyOwners.get(row.storage_key);
    if (!owners || owners.has(`${table.table}:${row.id}`)) return true;
    return [...owners].every((owner) => backupKeys.get(owner) === row.storage_key);
  };
  // #818: Merge into a phone that has never been used takes the backup's
  // profile, so its currency wins over the one just picked at first launch.
  const takeProfile = mode === "merge" && (await isUnusedPhone());
  for (const table of backupTables()) {
    // A table the backup leaves out has no rows; one it has must be a list.
    if (tables[table.key] != null && !Array.isArray(tables[table.key])) throw new Error("The backup contains a record Hearth cannot read.");
    // Backups made on an iPhone before #782 have the plugin's row of column
    // names at the start of each table (see query()).
    const rows = (tables[table.key] ?? []).filter((row) => !(row && typeof row === "object" && "ios_columns" in row));
    // A backup without a profile leaves this phone's row as it is, version and
    // dates included: they say whether it was ever saved in Settings (#818).
    const keepsProfile = table.key === "profile" && !rows.some((row) => row?.id === "local");
    if (mode === "replace" && !keepsProfile) set.push({ statement: `DELETE FROM ${table.table}`, values: [] });
    // Merge: a row with a version is replaced only by a backup row that is
    // newer: a higher version, or the same version with a later updated_at.
    // On a full tie, or a tie in a table without updated_at, the phone's row
    // is kept, as the restore screen promises. A row without a version (Term
    // history, the reminder log) is never replaced, only added when this
    // phone doesn't have it.
    const versioned = table.columns.includes("version");
    const stamped = table.columns.includes("updated_at");
    // An Item's Snooze is its Warranty's (#380).
    const snoozeType = table.table === "items" ? "products" : table.table;
    const snoozes = SNOOZE_TYPES.includes(snoozeType);
    const localRows = new Map();
    if (mode === "merge" && rows.length > 0) {
      const sql = snoozes ? `SELECT * FROM ${table.table}` : versioned ? `SELECT id, version${stamped ? ", updated_at" : ""} FROM ${table.table}` : `SELECT id FROM ${table.table}`;
      for (const row of await query(sql)) localRows.set(row.id, row);
    }
    const keepLocal = (row) => {
      if (!localRows.has(row.id)) return false;
      if (table.key === "profile" && takeProfile) return false;
      if (!versioned) return true;
      const local = localRows.get(row.id);
      const localVersion = Number(local.version) || 0;
      const backupVersion = Number(row.version) || 0;
      if (localVersion !== backupVersion) return localVersion > backupVersion;
      if (!stamped) return true;
      return String(local.updated_at ?? "") >= String(row.updated_at ?? "");
    };
    for (const row of rows) {
      if (!row || typeof row !== "object" || typeof row.id !== "string" || row.id.length === 0) {
        throw new Error("The backup contains a record Hearth cannot read.");
      }
      if (row.storage_key != null && !BackupFormat.isSafeStorageKey(row.storage_key)) {
        throw new Error("The backup contains a document Hearth cannot read.");
      }
      const local = localRows.get(row.id);
      if (keepLocal(row)) {
        kept += 1;
        if (snoozes && !local.deleted_at && (Number(local.version) || 0) === (Number(row.version) || 0)) {
          const snooze = mergedSnooze(snoozeType, local, local, row);
          if (snooze) set.push({ statement: `UPDATE ${table.table} SET snoozed_until = ?, snoozed_for = ? WHERE id = ?`, values: [snooze.snoozed_until, snooze.snoozed_for, row.id] });
        }
        continue;
      }
      if (row.storage_key != null && !mayUseKey(table, row)) {
        kept += 1;
        continue;
      }
      // Only the columns the row has: a backup from an older schema has
      // none of the columns added since, and those take their defaults
      // instead of a NULL that a NOT NULL column would refuse (#226 review).
      const fields = new Map(Object.entries({ ...row, ...(snoozes && local ? mergedSnooze(snoozeType, row, local, row) : null) }));
      if (fields.has("mime_type")) fields.set("mime_type", safeDocumentMimeType(fields.get("mime_type")));
      const columns = table.columns.filter((column) => fields.has(column));
      set.push({
        statement: `INSERT OR REPLACE INTO ${table.table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`,
        values: columns.map((column) => restoreValue(fields.get(column))),
      });
      if (row.storage_key != null) acceptedKeys.add(row.storage_key);
      restored += 1;
    }
  }
  return { set, restored, kept, acceptedKeys };
}

// The profile is as first launch left it, and there are no records, not even in
// Recently deleted.
async function isUnusedPhone() {
  // Read here, not from the cache, which can be behind a save just made in Settings.
  const [profile] = await query("SELECT version FROM local_profile WHERE id = 'local' LIMIT 1");
  if (Number(profile?.version) !== 1) return false;
  for (const { key, table } of backupTables()) {
    if (key !== "profile" && (await query(`SELECT id FROM ${table} LIMIT 1`)).length > 0) return false;
  }
  return true;
}

async function fileExists(path) {
  return Filesystem.stat({ directory: FILE_DIRECTORY, path }).then(() => true, () => false);
}

async function ensureParentDir(path) {
  const parent = path.slice(0, path.lastIndexOf("/"));
  await Filesystem.mkdir({ directory: FILE_DIRECTORY, path: parent, recursive: true }).catch(() => undefined);
}

async function referencedStorageKeys() {
  const rows = [
    ...(await query("SELECT storage_key FROM documents")),
    ...(await query("SELECT storage_key FROM inbox_documents")),
  ];
  return new Set(rows.map((row) => row.storage_key).filter(Boolean));
}

// The restore journal is written once, before the first file moves, and
// lists every key the restore will touch and whether this phone already had
// a file there. Recovery then works from what is on disk, so it is right
// whichever move a crash interrupted:
//   aside copy present        the original was moved aside: it goes back
//                             (rollback) or is deleted (finish)
//   no aside, had an original the original never moved: left alone
//   no aside, had none        anything at the key is the backup's: removed
//                             on rollback, kept on finish
// The aside folder is only removed once every key is accounted for; until
// then the journal stays and the next launch tries again.
const asidePath = (key) => `${RESTORE_ASIDE_ROOT}/${key}`;
const documentPath = (key) => `${FILE_ROOT}/${key}`;

async function rollbackRestoreFiles(journal) {
  let unresolved = 0;
  for (const { key, hadOriginal } of journal.files) {
    try {
      if (await fileExists(asidePath(key))) {
        if (await fileExists(documentPath(key))) await Filesystem.deleteFile({ directory: FILE_DIRECTORY, path: documentPath(key) });
        await ensureParentDir(documentPath(key));
        await Filesystem.rename({ directory: FILE_DIRECTORY, from: asidePath(key), to: documentPath(key) });
      } else if (!hadOriginal && (await fileExists(documentPath(key)))) {
        await Filesystem.deleteFile({ directory: FILE_DIRECTORY, path: documentPath(key) });
      }
    } catch {
      unresolved += 1;
    }
  }
  return unresolved;
}

async function finishAsideFiles(journal) {
  let unresolved = 0;
  for (const { key } of journal.files) {
    if (!(await fileExists(asidePath(key)))) continue;
    await Filesystem.deleteFile({ directory: FILE_DIRECTORY, path: asidePath(key) }).catch(() => {
      unresolved += 1;
    });
  }
  return unresolved;
}

// Removes the aside folder and the journal, but only when nothing in the
// folder is still needed.
async function closeRestoreJournal(unresolved) {
  if (unresolved > 0) return false;
  await Filesystem.rmdir({ directory: FILE_DIRECTORY, path: RESTORE_ASIDE_ROOT, recursive: true }).catch(() => undefined);
  await excludeStandaloneFoldersFromBackup();
  await prefRemove(RESTORE_JOURNAL_KEY);
  return true;
}

// After the database commit: drop the displaced originals and the files of
// documents no row refers to any more (Replace's dropped documents, or a
// Merge row that moved to a new file). Returns the files that could not be
// deleted.
async function finishRestoreFiles(journal) {
  let undeleted = 0;
  const referenced = await referencedStorageKeys();
  for (const key of journal.priorKeys) {
    if (referenced.has(key) || !(await fileExists(documentPath(key)))) continue;
    await Filesystem.deleteFile({ directory: FILE_DIRECTORY, path: documentPath(key) }).catch(() => {
      undeleted += 1;
    });
  }
  // An orphan that could not be deleted keeps the journal, so the next
  // launch tries again: stale document bytes are not left behind for good.
  const unresolved = await finishAsideFiles(journal);
  await closeRestoreJournal(unresolved + undeleted);
  return undeleted + unresolved;
}

// Runs at launch. A restore that stopped part-way (the app was killed, the
// phone died) is finished if its database write committed, or rolled back
// if it did not, so files and records always agree. Only one recovery runs
// per launch, however often standalone mode is entered: two running at once
// could each move the same file.
let restoreRecovery = null;
function recoverInterruptedRestore() {
  // A recovery that fails (a passing bridge error) is not kept: the next
  // call tries again instead of reusing the rejection all session.
  restoreRecovery ??= withExclusiveDb(runRestoreRecovery).catch((error) => {
    restoreRecovery = null;
    throw error;
  });
  return restoreRecovery;
}

function parseRestoreJournal(raw) {
  let journal;
  try {
    journal = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!journal || typeof journal.id !== "string" || !Array.isArray(journal.files) || !Array.isArray(journal.priorKeys)) return null;
  return journal;
}

// Counts the files under a folder of FILE_DIRECTORY; a folder that isn't
// there holds none. Throws when the folder can't be read.
async function countFilesUnder(path) {
  let entries;
  try {
    ({ files: entries = [] } = await Filesystem.readdir({ directory: FILE_DIRECTORY, path }));
  } catch (error) {
    if (!(await Filesystem.stat({ directory: FILE_DIRECTORY, path }).then(() => true, () => false))) return 0;
    throw error;
  }
  let count = 0;
  for (const entry of entries) {
    const name = typeof entry === "string" ? entry : entry?.name;
    if (!name) continue;
    count += entry?.type === "directory" ? await countFilesUnder(`${path}/${name}`) : 1;
  }
  return count;
}

// `clearStaging` is false when a restore runs this before applying itself:
// its own files are already staged.
async function runRestoreRecovery({ clearStaging = true } = {}) {
  const raw = await prefGet(RESTORE_JOURNAL_KEY);
  if (!raw || !Filesystem) return;
  const journal = parseRestoreJournal(raw);
  if (!journal) {
    // A journal this build can't read can't be finished or rolled back. If
    // no file is set aside there is nothing it could still protect, so it is
    // cleared; otherwise it stays, with the aside folder, until the user
    // chooses in Settings (clearUnreadableRestoreJournal), rather than
    // blocking every restore for good (#226 review).
    if ((await countFilesUnder(RESTORE_ASIDE_ROOT).catch(() => 1)) === 0) await closeRestoreJournal(0);
    return;
  }
  const marker = await query("SELECT value FROM schema_metadata WHERE key = 'last_restore_id'");
  if (marker.some((row) => row.value === journal.id)) {
    await finishRestoreFiles(journal);
  } else {
    await closeRestoreJournal(await rollbackRestoreFiles(journal));
  }
  if (clearStaging) await clearRestoreStaging();
}

async function unreadableRestoreJournalPending() {
  const raw = await prefGet(RESTORE_JOURNAL_KEY);
  return Boolean(raw) && !parseRestoreJournal(raw);
}

// The way out of an unreadable journal with files still set aside: the
// files are kept, moved to a folder of their own, and the journal cleared,
// so restoring works again. Nothing is deleted.
async function clearUnreadableRestoreJournal() {
  await withExclusiveDb(async () => {
    if (!(await unreadableRestoreJournalPending())) return;
    const confirmed = await confirmAction({
      title: "Clear the unfinished restore?",
      message: "The document files it set aside are kept in Hearth's storage, and restoring works again.",
      confirmLabel: "Clear",
    });
    if (!confirmed) return;
    const keptPath = `${RESTORE_ASIDE_ROOT}-kept-${Date.now()}`;
    if ((await countFilesUnder(RESTORE_ASIDE_ROOT)) > 0) {
      await Filesystem.rename({ directory: FILE_DIRECTORY, from: RESTORE_ASIDE_ROOT, to: keptPath });
      // The set-aside folder is gone and the kept one is new: mark both (#492).
      await excludeStandaloneFoldersFromBackup();
    }
    await prefRemove(RESTORE_JOURNAL_KEY);
    showStandaloneStatus("Unfinished restore cleared. You can restore a backup again.", true);
  });
  state.unreadableRestoreJournal = await unreadableRestoreJournalPending();
}

// Files first, database second: every staged file is checked, the journal
// is written, then each original the backup replaces is moved aside (never
// deleted) and the backup's file moved in; only then does one transaction
// write the rows plus a restore marker. Any failure before the commit puts
// every file back. After the commit the originals, and the files of
// documents no row refers to any more, are deleted.
//
// The whole critical section, from reading local versions and key owners to
// the commit or rollback and the cleanup, holds the write gate, so an edit
// made meanwhile waits and lands after the restore instead of being
// overwritten by it (#226 review). Nothing inside may call run()/runSet()
// (they wait on the same gate): the commit is a direct executeSet.
async function applyRestore({ tables, preferences, stagedKeys, mode, legacy = false, requireEmpty = false }) {
  const { restored, kept, missingFiles, undeletedFiles } = await withExclusiveDb(() => applyRestoreLocked({ tables, stagedKeys, mode, requireEmpty })).finally(clearDueSummary);
  // From here on the records and files are already restored and committed.
  // Nothing below may throw as if the restore had failed, or the user would
  // be told the phone was left as it was and might restore again.
  const restoredPreferences = new Map(Object.entries(preferences && typeof preferences === "object" ? preferences : {}));
  const failedSettings = [];
  for (const key of BACKUP_PREFERENCE_KEYS) {
    const value = restoredPreferences.get(key);
    if (typeof value !== "string") continue;
    try {
      await prefSet(key, value);
    } catch {
      failedSettings.push(BACKUP_PREFERENCE_LABELS[key] ?? key);
    }
  }
  // The staged Items follow the restored records (#380).
  await stageItems();
  let reloaded = true;
  try {
    await loadStandaloneModuleSettings();
    await loadReminderDeliveryState();
    await loadData();
  } catch {
    reloaded = false;
  }
  let remindersMessage = "";
  if (reloaded && state.localRemindersEnabled) {
    await syncLocalReminders(false).catch((error) => { remindersMessage = error?.message || "reminders could not be rescheduled"; });
  }
  const parts = [`Restored ${restored} record${restored === 1 ? "" : "s"}`];
  if (kept > 0) parts.push(`kept ${kept} already on this phone`);
  if (missingFiles > 0) parts.push(`${missingFiles} document file${missingFiles === 1 ? "" : "s"} missing from the backup`);
  if (undeletedFiles > 0) parts.push(`${undeletedFiles} old document file${undeletedFiles === 1 ? "" : "s"} could not be removed yet; Hearth will try again when it next starts`);
  const problems = [];
  if (failedSettings.length > 0) problems.push(`These settings from the backup could not be saved: ${failedSettings.length > 1 ? `${failedSettings.slice(0, -1).join(", ")} and ${failedSettings.at(-1)}` : failedSettings[0]}. Check them in Settings; there's no need to restore again.`);
  if (!reloaded) problems.push("Restart Hearth to see the restored records.");
  if (remindersMessage) problems.push(`Phone reminders were not rescheduled (${remindersMessage}).`);
  const legacyNote = legacy ? " This was an unencrypted older backup: export a new encrypted one." : "";
  showStandaloneStatus(`${parts.join(", ")}.${legacyNote}${problems.length ? ` ${problems.join(" ")}` : ""}`, problems.length === 0);
  return { restored, kept, missingFiles, failedSettings };
}

async function applyRestoreLocked({ tables, stagedKeys, mode, requireEmpty = false }) {
  // The new-phone offer's Replace has no confirm tick, so it may only run on
  // a phone that is still empty now that it holds the gate (#491).
  if (requireEmpty && !(await databaseIsEmptyLocked())) throw newPhoneNotEmptyError();
  const { set, restored, kept, acceptedKeys } = await buildRestoreStatements(tables, mode);
  const keys = stagedKeys.filter((key) => acceptedKeys.has(key));
  for (const key of keys) {
    if (!(await fileExists(`${RESTORE_STAGING_ROOT}/${key}`))) throw new Error("Could not prepare the backup's documents on this phone. Nothing was changed.");
  }
  // An earlier restore's journal: finish or roll it back now rather than
  // asking for a restart (#226 review).
  if (await prefGet(RESTORE_JOURNAL_KEY)) {
    await runRestoreRecovery({ clearStaging: false });
    if (await unreadableRestoreJournalPending()) {
      state.unreadableRestoreJournal = true;
      throw new Error("An earlier restore left a record Hearth can't read, with document files set aside. Nothing was changed. Clear it under Unfinished restore in Settings, then restore again.");
    }
    if (await prefGet(RESTORE_JOURNAL_KEY)) {
      throw new Error("An earlier restore still has document files Hearth could not tidy up. Nothing was changed. Hearth tries again each time it starts: restart it, then restore again.");
    }
  }
  const files = [];
  for (const key of keys) files.push({ key, hadOriginal: await fileExists(documentPath(key)) });
  const journal = { id: crypto.randomUUID(), mode, priorKeys: [...(await referencedStorageKeys())], files };
  await prefSet(RESTORE_JOURNAL_KEY, JSON.stringify(journal));
  try {
    for (const { key, hadOriginal } of files) {
      await ensureParentDir(documentPath(key));
      if (hadOriginal) {
        await ensureParentDir(asidePath(key));
        await Filesystem.rename({ directory: FILE_DIRECTORY, from: documentPath(key), to: asidePath(key) });
      }
      await Filesystem.rename({ directory: FILE_DIRECTORY, from: `${RESTORE_STAGING_ROOT}/${key}`, to: documentPath(key) });
    }
    set.push({ statement: "INSERT OR REPLACE INTO schema_metadata (key, value) VALUES ('last_restore_id', ?)", values: [journal.id] });
    await SQLite.executeSet({ database: DB, set, transaction: true });
  } catch (error) {
    // The bridge can reject after the transaction committed. The marker
    // says which: committed means finish, as recovery would; not committed
    // means roll back. If it can't be read, nothing is touched and the
    // journal stays for the next launch to decide (#226 review).
    let committed;
    try {
      committed = (await currentRestoreMarker()) === journal.id;
    } catch {
      committed = null;
    }
    if (committed === null) {
      throw new Error(`Restore stopped part-way (${error?.message || "unknown error"}). Restart Hearth: it will finish the restore or put this phone back as it was.`);
    }
    if (committed) return finishCommittedRestore({ journal, acceptedKeys, keys, restored, kept });
    const closed = await closeRestoreJournal(await rollbackRestoreFiles(journal));
    const tail = closed ? "" : " Some files could not be put back yet; Hearth will try again when it next starts.";
    throw new Error(`Restore failed, and this phone was left as it was (${error?.message || "unknown error"}).${tail}`);
  }
  return finishCommittedRestore({ journal, acceptedKeys, keys, restored, kept });
}

async function finishCommittedRestore({ journal, acceptedKeys, keys, restored, kept }) {
  const undeletedFiles = await finishRestoreFiles(journal);
  const missingFiles = [...acceptedKeys].filter((key) => !keys.includes(key)).length;
  return { restored, kept, missingFiles, undeletedFiles };
}

function backupAge(iso) {
  const at = Date.parse(iso ?? "");
  return Number.isFinite(at) ? Math.floor((Date.now() - at) / 86400000) : null;
}

function hasStandaloneData() {
  return BACKUP_TABLES.some((table) => table.key !== "profile" && table.key !== "reminderLogs" && (cache[table.key]?.length ?? 0) > 0);
}

// Nothing a Replace restore could lose: no records, and nothing in Trash.
function isNewPhone() {
  return !hasStandaloneData() && (cache.trashedDocLinks?.length ?? 0) === 0;
}

// #491: a freshly unlocked phone with no records offers to restore a backup
// made on another phone. Only the standalone app shows it, and that only
// opens once the unlock is confirmed, so it is never offered before paying.
function renderNewPhoneRestore() {
  if (state.newPhoneOfferDismissed || !isNewPhone()) return "";
  return `
    <section class="card form-card" data-new-phone-restore>
      <h2>Restore from a backup</h2>
      <p class="card-meta">Moving from another phone? Choose the .hearthbackup file you exported there and enter its password. Or start fresh with an empty phone.</p>
      <form data-new-phone-restore-form class="field-grid">
        ${fileField("Backup file", "required ")}
        <label>Backup password<input name="password" type="password" autocomplete="current-password" /></label>
        <div class="actions">
          <button type="submit">Restore backup</button>
          <button type="button" class="secondary" data-start-fresh>Start fresh</button>
        </div>
      </form>
    </section>
  `;
}

async function newPhoneOfferDismissed() {
  const rows = await query(`SELECT key, value FROM schema_metadata WHERE key = '${NEW_PHONE_OFFER_METADATA_KEY}'`);
  return rows.some((row) => row.key === NEW_PHONE_OFFER_METADATA_KEY && row.value === "true");
}

async function dismissNewPhoneOffer() {
  state.newPhoneOfferDismissed = true;
  await run(`INSERT OR REPLACE INTO schema_metadata (key, value) VALUES ('${NEW_PHONE_OFFER_METADATA_KEY}', ?)`, ["true"]);
}

function newPhoneNotEmptyError() {
  const error = new Error(NEW_PHONE_NOT_EMPTY_MESSAGE);
  error.newPhoneNotEmpty = true;
  return error;
}

// The database itself, not the cache, has nothing a Replace restore could
// lose: no live records in any backed-up table and nothing in Trash. Runs
// inside the write gate just before a new-phone restore deletes anything, so
// a record added while the backup was being checked is never wiped (#491).
// A deleted record's row doesn't count: only Documents have a Trash, so
// nothing on the phone can bring such a record back. The tables are the ones
// in use, so after the Items switch-over the old Warranty rows don't count.
async function databaseIsEmptyLocked() {
  for (const table of backupTables()) {
    if (table.key === "profile" || table.key === "reminderLogs") continue;
    const live = table.columns.includes("deleted_at") ? " WHERE deleted_at IS NULL" : "";
    if ((await query(`SELECT id FROM ${table.table}${live} LIMIT 1`)).length > 0) return false;
  }
  return (await query("SELECT id FROM documents WHERE deleted_at IS NOT NULL LIMIT 1")).length === 0;
}

function legacyBackupSummary() {
  const count = state.legacyPlaintextBackups.length;
  return `${count} unencrypted backup${count === 1 ? "" : "s"} from an older version ${count === 1 ? "is" : "are"} on this phone. Export an encrypted backup, then delete ${count === 1 ? "it" : "these"}.`;
}

// Shown on the dashboard until the files are deleted or the card is
// dismissed; Settings keeps offering the Delete button while they exist.
function renderLegacyBackupNotice({ dashboard = false } = {}) {
  if (state.legacyPlaintextBackups.length === 0) return "";
  if (dashboard && state.legacyBackupNoticeDismissed) return "";
  return `
    <section class="card form-card warning-card" data-legacy-backup-notice>
      <h2>Old unencrypted backups</h2>
      <p class="card-meta">${escapeHtml(legacyBackupSummary())}</p>
      <div class="actions">
        <button class="secondary danger" data-delete-legacy-backups>Delete</button>
        ${dashboard ? '<button class="secondary" data-dismiss-legacy-backups>Not now</button>' : ""}
      </div>
    </section>
  `;
}

// Dashboard nudge: shown once there is something to lose and the last
// backup is missing or older than BACKUP_NUDGE_DAYS.
function renderBackupNudge() {
  if (!hasStandaloneData()) return "";
  const age = backupAge(state.lastBackupAt);
  if (age != null && age < BACKUP_NUDGE_DAYS) return "";
  return `
    <section class="card form-card warning-card" data-backup-nudge>
      <h2>Back up this phone</h2>
      <p class="card-meta">${age == null ? "Nothing on this phone has been backed up yet." : `Your last backup was ${age} days ago.`} If this phone is lost or reset, records and documents that are not backed up are gone.</p>
      <div class="actions"><button data-nav="settings">Back up now</button></div>
    </section>
  `;
}

function lastBackupLabel() {
  if (!state.lastBackupAt) return "Never";
  return `${readableTimestamp(state.lastBackupAt)}${backupAge(state.lastBackupAt) >= BACKUP_NUDGE_DAYS ? " (overdue)" : ""}`;
}

function renderBackupSettings() {
  return `
    <section class="card form-card">
      <h2>Back up this phone</h2>
      <p class="muted">Backups are encrypted with a password you choose and include every record, document and module setting. Keep the password safe: without it a backup cannot be opened, and Hearth cannot reset it.</p>
      <div class="detail-grid">
        ${detailLine("Last backup", lastBackupLabel())}
        ${detailLine("Format", "Encrypted Hearth backup (.hearthbackup)")}
      </div>
      ${state.pendingBackupPassword ? renderSaveBackupPasswordStep() : renderExportBackupForm()}
    </section>
    ${renderLegacyBackupNotice()}
    ${renderUnreadableRestoreJournal()}
    <section class="card form-card">
      <h2>Restore from a file</h2>
      <p class="muted">Choose a .hearthbackup file (or an older Hearth JSON backup) from Files, iCloud Drive or Google Drive.</p>
      <form data-import-standalone-backup-form class="field-grid">
        ${fileField("Backup file", "required ")}
        <label>Backup password<input name="password" type="password" autocomplete="current-password" /></label>
        ${renderRestoreModeFields()}
        <button type="submit" class="secondary">Restore backup</button>
      </form>
    </section>
  `;
}

function renderExportBackupForm() {
  const minLength = BackupFormat?.MIN_PASSWORD_LENGTH ?? 12;
  return `
    <form data-export-standalone-backup-form class="field-grid">
      <label>Backup password<input name="password" type="password" autocomplete="new-password" minlength="${minLength}" required aria-describedby="backup-password-hint" /></label>
      <p class="muted" id="backup-password-hint">At least ${minLength} characters. A passphrase of four or more random words is easy to type and hard to guess.</p>
      <label>Confirm password<input name="confirm" type="password" autocomplete="new-password" required /></label>
      <div class="actions">
        <button type="submit" class="secondary">Export and share</button>
      </div>
    </form>
  `;
}

// Shown once, after the password is chosen and before the backup is made;
// kept after a failed or cancelled share so "Try again" uses the same
// password. The field is masked whenever it loses focus, after Copy, and
// when the app goes to the background, so the app-switcher snapshot doesn't
// show it; tapping it shows it again.
function renderSaveBackupPasswordStep() {
  const disabled = state.backupExportRunning ? " disabled" : "";
  const name = state.pendingBackupName ?? "";
  return `
    <div class="field-grid" data-save-backup-password>
      <h3>Save this password in your password manager</h3>
      <p class="muted">This is the only time Hearth shows it. If you lose it, this backup can't be opened, and Hearth can't reset it.</p>
      <p class="muted" data-backup-planned-name>Save it with the backup's name: <strong>${escapeHtml(name)}</strong></p>
      <label>Backup password<input type="text" readonly value="${escapeAttr(state.pendingBackupPassword)}" data-backup-password-value autocomplete="off" spellcheck="false" /></label>
      <div class="actions">
        <button class="secondary" data-copy-backup-password${disabled}>Copy</button>
        <button class="secondary" data-continue-backup-export${disabled}>${state.backupExportFailed ? "Try again" : "I've saved it, export now"}</button>
        <button class="secondary" data-cancel-backup-export${disabled}>Cancel</button>
      </div>
    </div>
  `;
}

function maskBackupPasswordFields() {
  for (const input of document.querySelectorAll("[data-backup-password-value]")) input.type = "password";
}

// The copied password is wiped from the clipboard after
// BACKUP_PASSWORD_CLIPBOARD_MS, unless Hearth has copied something else
// since. On a phone the native SecureClipboard plugin does the copy: it
// clears the password only while the clipboard still holds it, so a value
// copied in another app since is never wiped, and it tells without reading
// the clipboard, which would show the system paste prompt. On iOS the item
// also expires by itself and never syncs to other devices. Without the
// plugin (a plain browser) the clipboard is overwritten without that check.
// The check may be refused while Hearth isn't focused, so the first tap in
// Hearth after the deadline tries again.
let backupPasswordClipboardDeadline = null;
async function copyBackupPassword(value) {
  if (SecureClipboard) await SecureClipboard.write({ value, expiresInMs: BACKUP_PASSWORD_CLIPBOARD_MS });
  else await navigator.clipboard.writeText(value);
}

function scheduleBackupPasswordClipboardClear() {
  backupPasswordClipboardDeadline = Date.now() + BACKUP_PASSWORD_CLIPBOARD_MS;
  setTimeout(() => clearBackupPasswordClipboard().catch(() => undefined), BACKUP_PASSWORD_CLIPBOARD_MS);
}

async function clearBackupPasswordClipboard() {
  if (backupPasswordClipboardDeadline == null || Date.now() < backupPasswordClipboardDeadline) return;
  if (SecureClipboard) {
    const { cleared, changed } = await SecureClipboard.clearIfUnchanged();
    // Neither: the plugin couldn't check yet, so the next tap tries again.
    if (!cleared && !changed) return;
  } else {
    await navigator.clipboard.writeText("");
  }
  backupPasswordClipboardDeadline = null;
}

function forgetBackupPasswordClipboard() {
  backupPasswordClipboardDeadline = null;
}

async function handleUnreadableRestoreJournal() {
  await clearUnreadableRestoreJournal().catch((error) => showStandaloneStatus(error.message || "Could not clear the unfinished restore."));
}

function renderUnreadableRestoreJournal() {
  if (!state.unreadableRestoreJournal) return "";
  return `
    <section class="card form-card warning-card" data-unreadable-restore-journal>
      <h2>Unfinished restore</h2>
      <p class="card-meta">An earlier restore stopped and left a record this version of Hearth can't read, with document files it had set aside. Restoring a backup is blocked until it is cleared. Clearing keeps those files in Hearth's storage; nothing is deleted.</p>
      <div class="actions"><button class="secondary" data-clear-unreadable-restore>Clear unfinished restore</button></div>
    </section>
  `;
}

function renderRestoreModeFields() {
  return `
    <label>Restore mode
      <select name="mode">
        <option value="replace">Replace everything on this phone</option>
        <option value="merge">Merge into this phone (keep newer local edits)</option>
      </select>
    </label>
    <label class="checkbox-row"><input name="confirmReplace" type="checkbox" /> I understand Replace deletes records on this phone that are not in the backup</label>
  `;
}

async function readStoredFileBase64(storageKey) {
  if (!Filesystem || !storageKey) return null;
  const result = await Filesystem.readFile({ directory: FILE_DIRECTORY, path: `${FILE_ROOT}/${storageKey}` });
  return String(result.data ?? "");
}

function monthlyEquivalent(cost, frequency) {
  if (!Number.isFinite(cost)) return 0;
  const factor = {
    WEEKLY: 52 / 12,
    FORTNIGHTLY: 26 / 12,
    MONTHLY: 1,
    QUARTERLY: 1 / 3,
    ANNUALLY: 1 / 12,
    YEARLY: 1 / 12,
    ONE_OFF: 0,
  }[frequency] ?? 0;
  return cost * factor;
}

function countLabel(count, singular, plural = `${singular}s`) {
  return `${count} ${count === 1 ? singular : plural}`;
}

// A dashboard row into a list filtered to the records missing key details.
function missingDetailsRow(count, singular, recordType, hint, plural = `${singular}s`) {
  if (count === 0) return "";
  return `
    <button class="record-card" data-nav="records" data-record-type="${escapeAttr(recordType)}" data-record-filter="missing-info">
      <h3>${escapeHtml(countLabel(count, singular, plural))} missing key details</h3>
      <p class="card-meta">${escapeHtml(hint)}</p>
    </button>
  `;
}

function figureRow(label, value) {
  return `<div class="detail-row"><span class="detail-label">${escapeHtml(label)}</span><span class="detail-value">${escapeHtml(value)}</span></div>`;
}

function miniCard(title, value, meta) {
  return `
    <article class="mini-card">
      <strong>${escapeHtml(value)}</strong>
      <span>${escapeHtml(title)}</span>
      <span>${escapeHtml(meta)}</span>
    </article>
  `;
}

function renderAttentionCard(item) {
  const card = `
    <button class="record-card ${item.attention.tone === "danger" ? "danger-card" : item.attention.tone === "warning" ? "warning-card" : ""}" data-open-record="${escapeAttr(item.type)}" data-id="${escapeAttr(item.row.id)}">
      <span class="badge ${escapeAttr(item.attention.tone === "neutral" ? "" : item.attention.tone)}">${escapeHtml(item.attention.label)}</span>
      <h3>${escapeHtml(recordTitle(item.type, item.row))}</h3>
      <p class="card-meta">${escapeHtml(item.attention.meta)}</p>
    </button>
  `;
  if (!item.attention.canSnooze) return card;
  return `<div class="attention-item">${card}${item.attention.stillNeeded ? stillNeededButton(item.row) : ""}${snoozeButton(item.type, item.row)}</div>`;
}

// #243 - answers a Contract's Cost review with "yes, keep paying for it".
function stillNeededButton(row) {
  return `<button type="button" class="secondary" data-still-needed="${escapeAttr(row.id)}" aria-label="Still needed: ${escapeAttr(recordTitle("contracts", row))}">Still needed</button>`;
}

// What a Contract costs a year, as the web's yearlyCostText: "$240.00 a year",
// or the cost as entered with no billing frequency or a one-off.
function yearlyCostText(row) {
  if (row.cost == null || row.cost === "") return "";
  const monthly = monthlyEquivalent(Number(row.cost), row.billing_frequency);
  return monthly > 0 ? `${money(monthly * 12, row.currency)} a year` : money(row.cost, row.currency);
}

function snoozeButton(type, row) {
  return `<button type="button" class="secondary" data-snooze-record="${escapeAttr(type)}" data-id="${escapeAttr(row.id)}" aria-label="Snooze ${escapeAttr(recordTitle(type, row))}">Snooze</button>`;
}

function renderRecords() {
  const rows = filteredRecords();
  // #949 — record types are reached from the tab bar and More; the only row
  // of chips here is the filters.
  return `
    <section class="search-row">
      <input id="record-search" enterkeyhint="search" value="${escapeAttr(state.recordQuery)}" placeholder="Search ${escapeAttr(typeLabel(state.recordType).toLowerCase())}…" />
      <button data-form-type="${escapeAttr(state.recordType)}">Add</button>
    </section>
    <section class="chips" aria-label="Filters">
      ${filterChip("all", "All")}
      ${filterChip("attention", "Needs attention")}
      ${filterChip("missing-docs", "Missing document")}
      ${filterChip("missing-info", "Missing key details")}
      ${canArchive(state.recordType) ? filterChip("archived", "Archived") : ""}
    </section>
    <h2 class="sr-only">Records</h2>
    <section id="record-results" class="list">
      ${rows.length === 0 ? empty("No matching records", "Add a record or adjust the search/filter.") : rows.map((row) => renderRecordCard(state.recordType, row)).join("")}
    </section>
  `;
}

// #616: a pressed chip leads with a check mark so it doesn't rely on the
// accent colour alone. It's a real element, hidden from screen readers
// (aria-pressed already says it), and every chip reserves its space so a
// chip doesn't grow when it's pressed.
const chipCheck = '<span class="chip-check" aria-hidden="true">✓</span>';

function filterChip(filter, label) {
  return `<button class="chip" aria-pressed="${state.recordFilter === filter}" data-record-filter="${escapeAttr(filter)}">${chipCheck}${escapeHtml(label)}</button>`;
}

function filteredRecords() {
  const queryText = state.recordQuery.trim().toLowerCase();
  return cache[state.recordType].filter((row) => {
    if (!recordTypeEnabled(state.recordType)) return false;
    if (queryText && !recordSearchText(state.recordType, row).includes(queryText)) return false;
    // Archived Vehicles, Properties and Items are listed under their own filter (#355).
    if (canArchive(state.recordType) && isArchived(row) !== (state.recordFilter === "archived")) return false;
    if (state.recordFilter === "warranty-category" && state.recordType === "contracts" && row.category !== "WARRANTY") return false;
    if (state.recordFilter === "attention" && !attentionForRecord(state.recordType, row)) return false;
    if (state.recordFilter === "missing-docs" && hasDocument(state.recordType, row.id)) return false;
    if (state.recordFilter === "missing-info" && !missingInfo(state.recordType, row)) return false;
    return true;
  });
}

// Mirrors the main app's Missing key details rules (src/lib/recordFilters.ts,
// #395): a Contract with no end date (unless it auto-renews) or a cost with
// no billing frequency; a Warranty with no end date or neither serial nor
// barcode; a Vehicle with neither VIN nor plate; an Inventory item with no
// serial. Cancelled Contracts and Archived records (#355) are never missing
// anything. Contract number is not a key detail.
// tests/fixtures/missing-details-cases.json pins both copies.
function missingParts(record) {
  if (record.deletedAt != null || record.archivedAt != null) return [];
  const parts = [];
  if (record.kind === "contract" && record.status !== "CANCELLED") {
    if (record.endDate == null && record.renewalType !== "AUTO_RENEW") parts.push("No end date");
    if (record.cost != null && record.billingFrequency == null) parts.push("No billing frequency");
  }
  if (record.kind === "warranty") {
    if (record.warrantyEndDate == null) parts.push("No warranty end date");
    if (record.serialNumber == null && record.barcode == null) parts.push("No serial number or barcode");
  }
  if (record.kind === "vehicle" && record.vin == null && record.licensePlate == null) parts.push("No VIN or plate");
  if (record.kind === "inventory" && record.serialNumber == null) parts.push("No serial number");
  return parts;
}

const MISSING_DETAILS_KINDS = new Map([
  ["contracts", "contract"],
  ["products", "warranty"],
  ["vehicles", "vehicle"],
  ["inventoryItems", "inventory"],
]);

function missingInfo(type, row) {
  return recordMissingParts(type, row).length > 0;
}

function recordMissingParts(type, row) {
  const kind = MISSING_DETAILS_KINDS.get(type);
  if (!kind) return [];
  // Blank text is no value, as the web's forms save it.
  const value = (column) => (row[column] === "" ? null : (row[column] ?? null));
  // An Item without a Warranty is missing only a way to identify it, as the
  // web's itemMissingParts has it (#380).
  if (itemWithoutWarranty(type, row)) {
    const identified = value("serial_number") !== null || value("barcode") !== null;
    return identified || value("deleted_at") !== null || isArchived(row) ? [] : ["No serial number or barcode"];
  }
  return missingParts({
    kind,
    deletedAt: value("deleted_at"),
    archivedAt: value("archived_at"),
    status: row.status,
    endDate: value("end_date"),
    renewalType: row.renewal_type,
    cost: value("cost"),
    billingFrequency: value("billing_frequency"),
    warrantyEndDate: value("warranty_end_date"),
    serialNumber: value("serial_number"),
    barcode: value("barcode"),
    vin: value("vin"),
    licensePlate: value("license_plate"),
  });
}

function recordSearchText(type, row) {
  if (type === "contracts") return [row.title, row.provider, row.contract_number, row.category, row.notes].join(" ").toLowerCase();
  if (type === "products") return [row.description, row.manufacturer, row.model, row.vendor, row.serial_number, row.barcode, row.notes, row.category, row.location].join(" ").toLowerCase();
  if (type === "vehicles") return [row.label, row.make, row.model, row.license_plate, row.vin, row.notes].join(" ").toLowerCase();
  if (type === "vehicleItems") return [row.title, row.provider, row.type, row.notes].join(" ").toLowerCase();
  if (type === "properties") return [row.label, row.street, row.suburb, row.state, row.postcode, row.country, row.notes].join(" ").toLowerCase();
  if (type === "homeItems") return [row.title, row.provider, row.type, row.notes].join(" ").toLowerCase();
  if (type === "rentalAgreements") return [row.tenant_name, row.lease_start, row.lease_end, row.weekly_rent, row.bond_amount, row.notes].join(" ").toLowerCase();
  if (type === "rentalStatements") return [row.statement_date, row.period_start, row.period_end, row.gross_rent, row.net_amount, row.notes].join(" ").toLowerCase();
  if (type === "inventoryItems") return [row.label, row.category, row.brand, row.model, row.serial_number, row.location, row.notes].join(" ").toLowerCase();
  if (type === "trips") return [row.title, row.destination, row.notes].join(" ").toLowerCase();
  if (type === "tripSegments") return [row.title, row.provider, row.type, row.confirmation_code, row.location, row.notes].join(" ").toLowerCase();
  if (type === "portfolios") return [row.name, row.description, row.currency].join(" ").toLowerCase();
  if (type === "holdings") return [row.ticker, row.name, row.asset_class, row.exchange, row.notes].join(" ").toLowerCase();
  if (type === "trades") return [row.ticker, row.type, row.trade_date, row.currency, row.notes].join(" ").toLowerCase();
  return Object.values(row).join(" ").toLowerCase();
}

function renderRecordCard(type, row) {
  const attention = attentionForRecord(type, row);
  const docCount = docsFor(ownerTypeForRecordType(type), row.id).length;
  const meta = recordMeta(type, row);
  return `
    <button class="record-card ${attention?.tone === "danger" ? "danger-card" : attention?.tone === "warning" ? "warning-card" : ""}" data-open-record="${escapeAttr(type)}" data-id="${escapeAttr(row.id)}">
      <div class="badge-row">
        ${attention ? `<span class="badge ${escapeAttr(attention.tone === "neutral" ? "" : attention.tone)}">${escapeHtml(attention.label)}</span>` : ""}
        ${isArchived(row) ? '<span class="badge">Archived</span>' : ""}
        ${snoozedUntilFor(type, row) ? '<span class="badge">Snoozed</span>' : ""}
        <span class="badge">${docCount} doc${docCount === 1 ? "" : "s"}</span>
      </div>
      <h3>${escapeHtml(recordTitle(type, row))}</h3>
      <p class="card-meta">${escapeHtml(meta)}</p>
    </button>
  `;
}

function recordMeta(type, row) {
  if (type === "contracts") {
    return [row.provider, row.end_date ? `Ends ${readableDate(row.end_date)}` : null, costPerPeriod(money(row.cost, row.currency), row.billing_frequency), valueLabel(CONTRACT_STATUS_LABELS, row.status)].filter(Boolean).join(" · ");
  }
  if (type === "products") {
    const warranty = row.warranty_end_date ? `Warranty ${readableDate(row.warranty_end_date)}` : itemWithoutWarranty(type, row) ? "No warranty" : null;
    return [row.manufacturer, row.model, row.location, warranty, money(row.price, row.currency)].filter(Boolean).join(" · ");
  }
  if (type === "vehicles") {
    return [[row.make, row.model].filter(Boolean).join(" "), row.license_plate, vehicleDerivedDate(row, "rego_expiry") ? `Registration ${readableDate(vehicleDerivedDate(row, "rego_expiry"))}` : null].filter(Boolean).join(" · ");
  }
  if (type === "vehicleItems") {
    return [row.type, row.provider, readableDate(row.date), money(row.cost, row.currency)].filter(Boolean).join(" · ");
  }
  if (type === "properties") {
    return [[row.street, row.suburb, row.state].filter(Boolean).join(", "), row.is_rented ? "Rented" : valueLabel(OCCUPANCY_LABELS, row.occupancy_status), money(row.estimated_value, row.currency)].filter(Boolean).join(" · ");
  }
  if (type === "homeItems") {
    return [row.type, row.provider, readableDate(row.date), money(row.cost, row.currency), row.is_tax_deductible ? "Tax deductible" : null].filter(Boolean).join(" · ");
  }
  if (type === "rentalAgreements") {
    return [row.tenant_name, money(row.weekly_rent, row.currency) ? `${money(row.weekly_rent, row.currency)} weekly` : null, row.lease_end ? `Lease ends ${readableDate(row.lease_end)}` : null, row.management_fee_percent != null ? `${formatNumber(row.management_fee_percent)}% fee` : null].filter(Boolean).join(" · ");
  }
  if (type === "rentalStatements") {
    return [row.statement_date ? `Statement ${readableDate(row.statement_date)}` : null, [readableDate(row.period_start), row.period_end ? `to ${readableDate(row.period_end)}` : null].filter(Boolean).join(" "), money(row.net_amount, row.currency) ? `Net ${money(row.net_amount, row.currency)}` : null].filter(Boolean).join(" · ");
  }
  if (type === "inventoryItems") {
    return [row.category, [row.brand, row.model].filter(Boolean).join(" "), row.location, money(row.purchase_price, row.currency)].filter(Boolean).join(" · ");
  }
  if (type === "trips") {
    return [row.destination, readableDate(row.start_date), row.end_date ? `to ${readableDate(row.end_date)}` : null].filter(Boolean).join(" · ");
  }
  if (type === "tripSegments") {
    return [row.type, row.provider, row.confirmation_code, readableDate(row.start_date), money(row.cost, row.currency)].filter(Boolean).join(" · ");
  }
  if (type === "portfolios") {
    const holdings = cache.holdings.filter((holding) => holding.portfolio_id === row.id);
    const trades = cache.trades.filter((trade) => trade.portfolio_id === row.id);
    const value = holdings.reduce((sum, holding) => sum + holdingValue(holding), 0);
    return [row.currency, `${holdings.length} holding${holdings.length === 1 ? "" : "s"}`, `${trades.length} trade${trades.length === 1 ? "" : "s"}`, money(value, row.currency)].filter(Boolean).join(" · ");
  }
  if (type === "holdings") {
    const trades = cache.trades.filter((trade) => trade.holding_id === row.id);
    return [row.name, row.asset_class, row.exchange, `${formatNumber(row.units ?? 0)} units`, `${trades.length} trade${trades.length === 1 ? "" : "s"}`, money(holdingValue(row), row.currency)].filter(Boolean).join(" · ");
  }
  if (type === "trades") {
    const gross = (Number(row.units) || 0) * (Number(row.price_per_unit) || 0);
    return [readableDate(row.trade_date), row.ticker, `${formatNumber(row.units)} @ ${money(row.price_per_unit, row.currency)}`, row.fees ? `Fees ${money(row.fees, row.currency)}` : null, money(gross, row.currency)].filter(Boolean).join(" · ");
  }
  return "";
}

function holdingValue(row) {
  return (Number(row.units) || 0) * (Number(row.market_price || row.average_price) || 0);
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 6 });
}

function renderDetail() {
  if (!state.detail) return empty("No detail selected", "Choose a record to inspect.");
  const { type, id } = state.detail;
  const row = getRecord(type, id);
  if (!row) return empty("Record not found", "It may have been removed.");
  const ownerType = ownerTypeForRecordType(type);
  const docs = latestDocuments(docsFor(ownerType, id));
  return `
    <section class="hero-card">
      <h2>${escapeHtml(recordTitle(type, row))}</h2>
      <p>${escapeHtml(recordMeta(type, row) || "Saved on this phone")}</p>
    </section>
    ${renderNeedsReviewBanner(type, row)}
    ${renderWarrantyContractNotice(type, row)}
    ${renderSnoozedNotice(type, row)}
    <section class="card form-card">
      <div class="actions">
        <button class="secondary" data-form-type="${escapeAttr(type)}" data-id="${escapeAttr(id)}">Edit</button>
        ${type === "contracts" && canRenewContract(row) ? `<button class="secondary" data-form-type="contractRenewal" data-id="${escapeAttr(id)}">Renew</button>` : ""}
        ${attentionRowsFor(type, row).some((attention) => attention.stillNeeded) ? `${stillNeededButton(row)}<button class="secondary" data-cancel-contract="${escapeAttr(id)}">Mark as cancelled</button>` : ""}
        ${attentionRowsFor(type, row).some((attention) => attention.canSnooze) ? snoozeButton(type, row) : ""}
        ${canArchive(type) ? `<button class="secondary" data-archive-record="${escapeAttr(type)}" data-archived="${isArchived(row) ? "0" : "1"}" data-id="${escapeAttr(id)}">${isArchived(row) ? "Restore" : "Archive"}</button>` : ""}
        <button class="secondary danger" data-delete-record="${escapeAttr(type)}" data-id="${escapeAttr(id)}">Delete</button>
      </div>
      ${isArchived(row) ? `<p class="card-meta">Archived on ${escapeHtml(readableTimestamp(row.archived_at))}. It no longer reminds you or shows in Needs attention.</p>` : ""}
      <div class="detail-grid">${renderDetailRows(type, row)}</div>
      ${renderRecordReminderHealth(type, row)}
      ${renderAddBillingFrequency(type, row)}
    </section>
    ${type === "contracts" ? renderPreviousTerms(row.id) : ""}
    ${type === "vehicles" ? renderVehicleContracts(row) : ""}
    ${type === "vehicles" ? renderChildRecords("Service records", "vehicleItems", cache.vehicleItems.filter((item) => item.vehicle_id === row.id), row.id, "No service records", "Track services, repairs and roadworthies here.") : ""}
    ${type === "properties" ? renderPropertyRentalSummary(row.id) : ""}
    ${type === "properties" ? renderChildRecords(typeLabel("products"), "products", activeRows(cache.products).filter((item) => item.property_id === row.id), row.id, itemsOn ? "No items linked" : "No warranties linked", itemsOn ? "Add an item to this home so it shows up here." : "Register a warranty to this home so it shows up here.") : ""}
    ${type === "properties" ? renderChildRecords("Tenancies", "rentalAgreements", cache.rentalAgreements.filter((item) => item.property_id === row.id), row.id, "No tenancies", "Track the tenant, rent, bond and lease dates for this property.") : ""}
    ${type === "properties" ? renderChildRecords("Rental statements", "rentalStatements", cache.rentalStatements.filter((item) => item.property_id === row.id), row.id, "No rental statements", "Track rental income, fees, deductions and attached statements.") : ""}
    ${type === "properties" ? renderChildRecords("Maintenance records", "homeItems", cache.homeItems.filter((item) => item.property_id === row.id), row.id, "No maintenance records", "Track maintenance, repairs and improvements here.") : ""}
    ${type === "products" ? renderLinkedInventoryItems(row.id) : ""}
    ${type === "trips" ? renderChildRecords("Trip segments", "tripSegments", cache.tripSegments.filter((item) => item.trip_id === row.id), row.id, "No trip segments", "Track flights, accommodation, transport and activities here.") : ""}
    ${type === "portfolios" ? renderTradeCsvImportSection(row.id) : ""}
    ${type === "portfolios" ? renderChildRecords("Holdings", "holdings", cache.holdings.filter((item) => item.portfolio_id === row.id), row.id, "No holdings", "Track shares, ETFs, funds and crypto here.") : ""}
    ${type === "portfolios" ? renderChildRecords("Trade history", "trades", cache.trades.filter((item) => item.portfolio_id === row.id), row.id, "No trades", "Add buys, sells and transfers to build holdings from a ledger.") : ""}
    ${type === "holdings" ? renderChildRecords("Trade history", "trades", cache.trades.filter((item) => item.holding_id === row.id), row.portfolio_id, "No trades", "Add buys, sells and transfers for this holding.") : ""}
    <section class="card form-card">
      <div class="section-title">
        <h2>Documents</h2>
      </div>
      <form data-attach-owner-type="${escapeAttr(ownerType)}" data-owner-id="${escapeAttr(id)}" class="field-grid">
        ${documentFileInput(true)}
        <button type="submit" class="secondary">Attach document</button>
      </form>
      <div class="list">
        ${docs.length === 0 ? empty("No documents attached", "Attach invoices, policies, photos or certificates.") : docs.map(renderDocumentCard).join("")}
      </div>
    </section>
  `;
}

function renderPropertyRentalSummary(propertyId) {
  const agreements = cache.rentalAgreements.filter((item) => item.property_id === propertyId);
  const statements = cache.rentalStatements.filter((item) => item.property_id === propertyId);
  const activeAgreement = agreements.find(isCurrentTenancy);
  const annualRent = activeAgreement ? Number(activeAgreement.weekly_rent || 0) * 52 : 0;
  const netIncome = statements.reduce((sum, item) => sum + (Number(item.net_amount) || 0), 0);
  return `
    <section class="card form-card">
      <div class="section-title">
        <h2>Tenancy</h2>
      </div>
      <div class="detail-grid">
        ${detailLine("Current lease", activeAgreement ? recordMeta("rentalAgreements", activeAgreement) : agreements.length > 0 ? "No current lease" : "No lease captured")}
        ${detailLine("Annualised rent", money(annualRent, activeAgreement?.currency ?? defaultCurrency()) ?? `${defaultCurrency()} 0`)}
        ${detailLine("Statements", `${statements.length} statement${statements.length === 1 ? "" : "s"}`)}
        ${detailLine("Tracked net income", money(netIncome, statements[0]?.currency ?? defaultCurrency()) ?? `${defaultCurrency()} 0`)}
      </div>
    </section>
  `;
}

function renderNeedsReviewBanner(type, row) {
  // An Archived Item asks for nothing, its scan review included (#355).
  if (!["contracts", "products"].includes(type) || isArchived(row) || Number(row.extraction_pending ?? 0) !== 1) return "";
  return `
    <section class="record-card">
      <div class="badge-row">
        <span class="badge">Needs review</span>
        <span class="badge">Reminders held</span>
      </div>
      <h3>Confirm details before reminders run</h3>
      <p class="card-meta">This mirrors the connected app's extraction confirmation gate. Review the critical fields, then confirm them here.</p>
      <div class="actions">
        <button data-confirm-details="${escapeAttr(type)}" data-id="${escapeAttr(row.id)}">Confirm details</button>
      </div>
    </section>
  `;
}

function renderSnoozedNotice(type, row) {
  const until = snoozedUntilFor(type, row);
  if (!until) return "";
  return `
    <section class="record-card">
      <p>Snoozed until ${escapeHtml(readableDate(until))}. Its reminders resume then.</p>
      <div class="actions">
        <button class="secondary" data-unsnooze-record="${escapeAttr(type)}" data-id="${escapeAttr(row.id)}">Unsnooze</button>
      </div>
    </section>
  `;
}

function renderTradeCsvImportSection(portfolioId) {
  return `
    <section class="card form-card">
      <div class="section-title">
        <h2>Import trades</h2>
      </div>
      <p class="muted">Import CommSec, SelfWealth, Stake or generic CSV files with Date, Ticker, Type, Units, Price, Fees and Currency columns.</p>
      <form data-import-trades-portfolio-id="${escapeAttr(portfolioId)}" class="field-grid">
        ${fileField("CSV file", 'accept=".csv,text/csv" required ')}
        <button type="submit" class="secondary">Import CSV trades</button>
      </form>
    </section>
  `;
}

function renderDetailRows(type, row) {
  const thresholds = ["contracts", "products", "vehicles"].includes(type) && !itemWithoutWarranty(type, row) ? thresholdsLine(type, row) : null;
  const rows = {
    contracts: [
      ["Review status", Number(row.extraction_pending ?? 0) === 1 ? "Needs review" : row.extraction_confirmed_at ? `Confirmed ${readableTimestamp(row.extraction_confirmed_at)}` : null],
      ["Provider", row.provider],
      [contractNumberLabel(row.category), row.contract_number],
      ["Category", row.category],
      ["Status", valueLabel(CONTRACT_STATUS_LABELS, row.status)],
      ["Start", readableDate(row.start_date)],
      ["End", readableDate(row.end_date)],
      ["Renewal type", RENEWAL_LABELS.get(row.renewal_type)],
      ["Notice period", row.notice_period_days == null ? null : `${row.notice_period_days} days`],
      ["Reminds you", thresholds],
      ["Cost", [costPerPeriod(money(row.cost, row.currency), row.billing_frequency), contractCostChangeText(row)].filter(Boolean).join(" · ") || null],
      ["Billing", valueLabel(BILLING_LABELS, row.billing_frequency)],
      ["Cost review", row.last_cost_review_at ? `Last reviewed ${readableDate(row.last_cost_review_at)}${row.last_cost_review_by ? ` by ${row.last_cost_review_by}` : ""}` : null],
      ["Contact", [row.contact_name, row.contact_email, row.contact_phone].filter(Boolean).join(" · ")],
      ["Notes", row.notes],
    ],
    products: [
      ["Review status", Number(row.extraction_pending ?? 0) === 1 ? "Needs review" : row.extraction_confirmed_at ? `Confirmed ${readableTimestamp(row.extraction_confirmed_at)}` : null],
      ["Brand", row.manufacturer],
      ["Model", row.model],
      ["Vendor", row.vendor],
      ["Serial", row.serial_number],
      ["Barcode", row.barcode],
      ["Category", row.category],
      ["Location", row.location],
      ["Purchase", readableDate(row.purchase_date)],
      ["Warranty", readableDate(row.warranty_end_date)],
      ["Warranty registered", Number(row.warranty_registered) ? "Yes" : null],
      ["Extended warranty", Number(row.warranty_extended) ? "Yes" : null],
      ["Reminds you", thresholds],
      ["Price", money(row.price, row.currency)],
      // #1035: a hidden Home module's Property isn't named; the link is kept.
      ["Property", moduleEnabled("properties") ? linkedTitle("properties", row.property_id) : null],
      ["Notes", row.notes],
    ],
    vehicles: [
      ["Make", row.make],
      ["Model", row.model],
      ["Year", row.year],
      ["Colour", row.colour],
      ["Plate", row.license_plate],
      ["VIN", row.vin],
      ["Registration expires", vehicleDateLine(row, "rego_expiry")],
      ["Insurance expires", vehicleDateLine(row, "insurance_expiry")],
      ["Next service due", readableDate(row.next_service_due)],
      ["Reminds you", thresholds],
      ["Notes", row.notes],
    ],
    vehicleItems: [
      ["Type", row.type],
      ["Provider", row.provider],
      ["Date", readableDate(row.date)],
      ["Cost", money(row.cost, row.currency)],
      ["Notes", row.notes],
    ],
    properties: [
      ["Address", [row.street, row.suburb, row.state, row.postcode, row.country].filter(Boolean).join(", ")],
      ["Occupancy", valueLabel(OCCUPANCY_LABELS, row.occupancy_status)],
      ["Rented", row.is_rented ? "Yes" : "No"],
      ["Estimated value", money(row.estimated_value, row.currency)],
      ["Notes", row.notes],
    ],
    homeItems: [
      ["Type", row.type],
      ["Provider", row.provider],
      ["Date", readableDate(row.date)],
      ["Cost", money(row.cost, row.currency)],
      ["Tax deductible", row.is_tax_deductible ? "Yes" : "No"],
      ["Notes", row.notes],
    ],
    rentalAgreements: [
      ["Property", recordTitle("properties", getRecord("properties", row.property_id))],
      ["Tenant", row.tenant_name],
      ["Weekly rent", money(row.weekly_rent, row.currency)],
      ["Management fee", row.management_fee_percent != null ? `${formatNumber(row.management_fee_percent)}%` : null],
      ["Lease start", readableDate(row.lease_start)],
      ["Lease end", readableDate(row.lease_end)],
      ["Bond", money(row.bond_amount, row.currency)],
      ["Linked contract", linkedTitle("contracts", row.contract_id)],
      ["Notes", row.notes],
    ],
    rentalStatements: [
      ["Property", recordTitle("properties", getRecord("properties", row.property_id))],
      ["Period", [readableDate(row.period_start), row.period_end ? `to ${readableDate(row.period_end)}` : null].filter(Boolean).join(" ")],
      ["Statement date", readableDate(row.statement_date)],
      ["Gross rent", money(row.gross_rent, row.currency)],
      ["Management fee", money(row.management_fee, row.currency)],
      ["Other deductions", money(row.other_deductions, row.currency)],
      ["Net amount", money(row.net_amount, row.currency)],
      ["Notes", row.notes],
    ],
    inventoryItems: [
      ["Category", row.category],
      ["Brand", row.brand],
      ["Model", row.model],
      ["Serial", row.serial_number],
      ["Purchase date", readableDate(row.purchase_date)],
      ["Purchase price", money(row.purchase_price, row.currency)],
      ["Location", row.location],
      ["Warranty", linkedTitle("products", row.warranty_product_id)],
      ["Warranty registered", row.warranty_registered ? "Yes" : null],
      ["Extended warranty", row.warranty_extended ? "Yes" : null],
      ["Notes", row.notes],
    ],
    trips: [
      ["Destination", row.destination],
      ["Start", readableDate(row.start_date)],
      ["End", readableDate(row.end_date)],
      ["Notes", row.notes],
    ],
    tripSegments: [
      ["Type", row.type],
      ["Provider", row.provider],
      ["Confirmation", row.confirmation_code],
      ["Start", readableDate(row.start_date)],
      ["End", readableDate(row.end_date)],
      ["Location", row.location],
      ["Cost", money(row.cost, row.currency)],
      ["Notes", row.notes],
    ],
    portfolios: [
      ["Currency", row.currency],
      ["Description", row.description],
    ],
    holdings: [
      ["Name", row.name],
      ["Asset class", row.asset_class],
      ["Exchange", row.exchange],
      ["Units", row.units],
      ["Average price", money(row.average_price, row.currency)],
      ["Market price", money(row.market_price, row.currency)],
      ["Value", money(holdingValue(row), row.currency)],
      ["Notes", row.notes],
    ],
    trades: [
      ["Portfolio", recordTitle("portfolios", getRecord("portfolios", row.portfolio_id))],
      ["Holding", recordTitle("holdings", getRecord("holdings", row.holding_id))],
      ["Ticker", row.ticker],
      ["Type", row.type],
      ["Date", readableDate(row.trade_date)],
      ["Units", formatNumber(row.units)],
      ["Price", money(row.price_per_unit, row.currency)],
      ["Fees", money(row.fees, row.currency)],
      ["Gross", money((Number(row.units) || 0) * (Number(row.price_per_unit) || 0), row.currency)],
      ["Notes", row.notes],
    ],
  }[type] ?? [];
  return rows
    .filter(([, value]) => value != null && value !== "")
    .map(([label, value]) => renderDetailRow(label, value))
    .join("") || `<p class="muted">No extra details saved yet.</p>`;
}

function renderDetailRow(label, value) {
  const copyable = isCopyableDetail(label);
  return `
    <div class="detail-row">
      <span class="detail-label">${escapeHtml(label)}</span>
      <span class="detail-value">
        ${escapeHtml(value)}
        ${copyable ? `<button class="inline-copy" data-copy-value="${escapeAttr(value)}" aria-label="Copy ${escapeAttr(label)}">Copy</button>` : ""}
      </span>
    </div>
  `;
}

function isCopyableDetail(label) {
  return ["Contract number", "Policy number", "Serial", "Barcode", "Plate", "VIN", "Confirmation", "Ticker"].includes(label);
}

function reminderTargetsFor(type, row) {
  if (type === "contracts") return recordReminderTargets(type, row, "Contract");
  return type === "products" ? recordReminderTargets(type, row, "Warranty") : vehicleReminderTargets(type, row);
}

// "30, 14, 7 and 1 days", as on the web (src/lib/notifications/thresholds.ts).
function describeThresholds(days) {
  if (days.length === 0) return "no days";
  const sorted = [...days].sort((a, b) => b - a);
  const list = sorted.length === 1 ? `${sorted[0]}` : `${sorted.slice(0, -1).join(", ")} and ${sorted.at(-1)}`;
  return `${list} ${sorted.length === 1 && sorted[0] === 1 ? "day" : "days"}`;
}

// Left out when no Reminder can go out: the reminder card says why (#806).
function thresholdsLine(type, row) {
  if (isArchived(row) || reminderTargetsFor(type, row).every((target) => target.health.quiet)) return null;
  const words = `${describeThresholds(dueThresholds(row.reminder_days_before))} before`;
  return dueWholeDayThresholds(row.reminder_days_before).length > 0 ? words : `${words} (default)`;
}

// #957: as the web's AddBillingFrequencyCard (src/components/EndDateNote.tsx).
function renderAddBillingFrequency(type, row) {
  if (type !== "contracts" || !recordMissingParts(type, row).includes("No billing frequency")) return "";
  return `
    <div class="subsection">
      <p class="card-meta">There's no billing frequency, so this cost isn't counted in the monthly total or Spending.</p>
      <div class="actions"><button class="secondary" data-form-type="contracts" data-id="${escapeAttr(row.id)}">Add billing frequency</button></div>
    </div>
  `;
}

function renderRecordReminderHealth(type, row) {
  if (!["contracts", "products", "vehicles"].includes(type)) return "";
  if (isArchived(row)) return "";
  const targets = reminderTargetsFor(type, row);
  if (targets.length === 0) return "";
  return `
    <div class="subsection">
      <h3>Reminders</h3>
      <div class="list compact-list">
        ${targets.map((target) => `
          <article class="record-card ${target.health.tone === "danger" ? "danger-card" : target.health.tone === "warning" ? "warning-card" : ""}">
            <div class="badge-row">
              <span class="badge ${escapeAttr(target.health.tone === "neutral" ? "" : target.health.tone)}">${escapeHtml(target.health.label)}</span>
              <span class="badge">${escapeHtml(target.kind)}</span>
            </div>
            <p class="card-meta">${escapeHtml(target.health.summary)}</p>
            <p class="card-meta">${escapeHtml(reminderDeliverySummary(target.health))}</p>
            ${target.health.noNoticePeriod ? `<div class="actions"><button class="secondary" data-form-type="contracts" data-id="${escapeAttr(row.id)}">Add notice period</button></div>` : ""}
          </article>
        `).join("")}
      </div>
    </div>
  `;
}

// Read-only reverse lookup — inventory items point at their warranty via
// warranty_product_id, so this warranty has no "Add" affordance of its own
// (the link is set from the inventory item's form instead).
function renderLinkedInventoryItems(productId) {
  if (!moduleEnabled("inventoryItems")) return "";
  const items = cache.inventoryItems.filter((item) => item.warranty_product_id === productId);
  return `
    <section class="card form-card">
      <div class="section-title">
        <h2>Linked inventory</h2>
      </div>
      <div class="list">
        ${items.length === 0 ? empty("No items linked", "Pick this warranty from an item's form to link it here.") : items.map((row) => renderRecordCard("inventoryItems", row)).join("")}
      </div>
    </section>
  `;
}

// #456 - the Vehicle's linked Contracts, with shortcuts that open the Contract
// form linked to it. A shortcut goes once a Covering Contract is in place.
function renderVehicleContracts(vehicle) {
  const covered = vehicleCoverRows(vehicle.id);
  const linked = cache.contracts.filter((contract) => contract.vehicle_id === vehicle.id);
  const shortcut = (label, category) =>
    `<button class="secondary" data-form-type="contracts" data-parent-id="${escapeAttr(vehicle.id)}" data-default-category="${escapeAttr(category)}">${escapeHtml(label)}</button>`;
  return `
    <section class="card form-card">
      <div class="section-title">
        <h2>Contracts linked to this vehicle</h2>
      </div>
      <div class="actions">
        ${covered.has("insurance_expiry") ? "" : shortcut("Add insurance", "CAR_INSURANCE")}
        ${covered.has("rego_expiry") ? "" : shortcut("Add registration", "REGISTRATION")}
        <button class="secondary" data-form-type="contracts" data-parent-id="${escapeAttr(vehicle.id)}">Add contract</button>
      </div>
      <div class="list">
        ${linked.length === 0 ? empty("No contracts linked", "Add the insurance or registration as a contract to track its cost and documents.") : linked.map((row) => renderRecordCard("contracts", row)).join("")}
      </div>
    </section>
  `;
}

function renderChildRecords(title, type, rows, parentId, emptyTitle, emptyCopy) {
  return `
    <section class="card form-card">
      <div class="section-title">
        <h2>${escapeHtml(title)}</h2>
        <button class="secondary" data-form-type="${escapeAttr(type)}" data-parent-id="${escapeAttr(parentId)}">Add</button>
      </div>
      <div class="list">
        ${rows.length === 0 ? empty(emptyTitle, emptyCopy) : rows.map((row) => renderRecordCard(type, row)).join("")}
      </div>
    </section>
  `;
}

function renderDocuments() {
  const docs = filteredDocuments();
  const inboxDocs = filteredInboxDocuments();
  return `
    <section class="actions actions-wrap">
      <button class="secondary" data-nav="trash">Recently deleted documents</button>
    </section>
    ${renderInboxImportSection()}
    <section class="chips" aria-label="Document filters">
      ${documentChip("all", "All")}
      ${documentChip("inbox", "Inbox")}
      ${documentChip("inbox:NEEDS_REVIEW", "Ready to file")}
      ${documentChip("inbox:POSSIBLE_DUPLICATE", "Possible duplicate")}
      ${documentChip("important", "Important")}
      ${documentChip("contract", "Contracts")}
      ${documentChip("product", typeLabel("products"))}
      ${documentChip("vehicle", "Vehicles")}
      ${documentChip("vehicle_item", "Service records")}
      ${documentChip("property", "Properties")}
      ${documentChip("rental_agreement", "Tenancies")}
      ${documentChip("rental_statement", "Rental statements")}
      ${itemsOn ? "" : documentChip("inventory_item", "Inventory")}
      ${documentChip("trip", "Travel")}
      ${documentChip("portfolio", "Wealth")}
      ${documentChip("holding", "Holdings")}
      ${documentChip("trade", "Trades")}
    </section>
    <section class="list">
      ${inboxDocs.length === 0 && docs.length === 0 ? empty("No documents yet", "Upload to inbox or attach documents from a record detail screen.") : `${inboxDocs.map(renderInboxCard).join("")}${docs.map(renderDocumentCard).join("")}`}
    </section>
  `;
}

function documentChip(filter, label) {
  return `<button class="chip" aria-pressed="${state.documentFilter === filter}" data-document-filter="${escapeAttr(filter)}">${chipCheck}${escapeHtml(label)}</button>`;
}

function filteredDocuments() {
  return latestDocuments(cache.documents)
    .filter((doc) => recordTypeEnabled(recordTypeForOwnerType(doc.owner_type)))
    .filter((doc) => {
      if (state.documentFilter === "all") return true;
      if (state.documentFilter === "important") return Number(doc.important ?? 0) === 1;
      if (state.documentFilter.startsWith("inbox")) return false;
      return doc.owner_type === state.documentFilter;
    });
}

function recordTypeForOwnerType(ownerType) {
  return {
    contract: "contracts",
    product: "products",
    vehicle: "vehicles",
    vehicle_item: "vehicleItems",
    property: "properties",
    home_item: "homeItems",
    rental_agreement: "rentalAgreements",
    rental_statement: "rentalStatements",
    inventory_item: "inventoryItems",
    trip: "trips",
    trip_segment: "tripSegments",
    portfolio: "portfolios",
    holding: "holdings",
    trade: "trades",
  }[ownerType] ?? ownerType;
}

function filteredInboxDocuments() {
  return cache.inboxDocuments.filter((doc) => {
    if (state.documentFilter === "all" || state.documentFilter === "inbox") return true;
    if (state.documentFilter.startsWith("inbox:")) return doc.status === state.documentFilter.split(":")[1];
    return false;
  });
}

function renderDocumentCard(doc) {
  const versionCount = documentVersionChain(doc).length;
  const important = Number(doc.important ?? 0) === 1;
  return `
    <article class="record-card">
      <div class="badge-row">
        <span class="badge">${escapeHtml(typeLabel(doc.owner_type))}</span>
        <span class="badge">${escapeHtml(bytesLabel(doc.size))}</span>
        ${important ? '<span class="badge">Important</span>' : ""}
        ${versionCount > 1 ? `<span class="badge">${versionCount} versions</span>` : ""}
      </div>
      <h3>${escapeHtml(doc.filename)}</h3>
      <p class="card-meta">${escapeHtml(ownerLabel(doc))} · ${escapeHtml(readableTimestamp(doc.uploaded_at))}</p>
      <div class="actions">
        <button class="secondary" data-open-document="${escapeAttr(doc.id)}">Open</button>
        <button class="secondary" data-toggle-important-document="${escapeAttr(doc.id)}">${important ? "Unstar" : "Mark important"}</button>
        ${HearthScan && !doc.extracted_text && RECOGNIZABLE_MIME_TYPES.has(doc.mime_type) ? `<button class="secondary" data-read-document-text="${escapeAttr(doc.id)}">Read text</button>` : ""}
        <button class="secondary danger" data-delete-document="${escapeAttr(doc.id)}">Delete</button>
      </div>
      ${versionCount > 1 ? renderDocumentVersionHistory(doc) : ""}
    </article>
  `;
}

function renderInboxCard(doc) {
  const targets = filingTargets();
  const duplicateMatches = duplicateMatchesForInbox(doc);
  // A record of a hidden module isn't named here either.
  const duplicateOwners = duplicateMatches.filter((match) => recordTypeEnabled(recordTypeForOwnerType(match.owner_type))).map(ownerLabel);
  const status = inboxStatus(doc);
  return `
    <article class="record-card ${status.tone === "danger" ? "danger-card" : "warning-card"}">
      <div class="badge-row">
        <span class="badge ${escapeAttr(status.tone)}">${escapeHtml(status.label)}</span>
        <span class="badge">${escapeHtml(bytesLabel(doc.size))}</span>
      </div>
      <h3>${escapeHtml(doc.filename)}</h3>
      <p class="card-meta">Inbox · ${escapeHtml(readableTimestamp(doc.uploaded_at))}</p>
      ${duplicateOwners.length > 0 ? `<p class="card-meta">Likely duplicate of ${escapeHtml(duplicateOwners.join(", "))}. File it to the same record to attach as a new version.</p>` : ""}
      <div class="actions">
        <button class="secondary" data-open-inbox-document="${escapeAttr(doc.id)}">Open</button>
        ${duplicateMatches.length > 0 ? `<button class="secondary" data-keep-inbox-separate="${escapeAttr(doc.id)}">Keep separate</button>` : ""}
        <button class="secondary danger" data-delete-inbox-document="${escapeAttr(doc.id)}">Delete</button>
      </div>
      <form data-file-inbox-id="${escapeAttr(doc.id)}" class="field-grid">
        <label>File to existing record
          <select name="target" ${targets.length === 0 ? "disabled" : ""}>
            ${targets.length === 0 ? '<option value="">Add a record first</option>' : targets.map((target) => `<option value="${escapeAttr(target.value)}">${escapeHtml(target.label)}</option>`).join("")}
          </select>
        </label>
        <button type="submit" class="secondary" ${targets.length === 0 ? "disabled" : ""}>File document</button>
      </form>
    </article>
  `;
}

function inboxStatus(doc) {
  if (doc.status === "POSSIBLE_DUPLICATE") return { label: "Possible duplicate", tone: "warning" };
  if (doc.status === "EXTRACTION_FAILED") return { label: "Extraction failed", tone: "danger" };
  if (doc.status === "NEEDS_CLASSIFICATION") return { label: "Not classified", tone: "warning" };
  return { label: "Ready to file", tone: "warning" };
}

function duplicateMatchesForInbox(doc) {
  if (!doc.sha256 || doc.status !== "POSSIBLE_DUPLICATE") return [];
  return latestDocuments(cache.documents.filter((item) => item.sha256 === doc.sha256));
}

// A Document's versions are chained through supersedes_id. Versions in Trash
// aren't listed, but the chain is followed through them, so trashing one
// doesn't split a Document in two (#455, as on the web). The latest version
// is derived from the chain rather than read from is_head.
function documentSupersedesLinks() {
  const links = new Map();
  for (const link of cache.trashedDocLinks ?? []) links.set(link.id, link.supersedes_id ?? null);
  for (const doc of cache.documents) links.set(doc.id, doc.supersedes_id ?? null);
  return links;
}

function documentSuccessors() {
  const successors = new Map();
  for (const [id, older] of documentSupersedesLinks()) {
    if (older) successors.set(older, id);
  }
  return successors;
}

function hasLiveSuccessor(id, successors, live) {
  const seen = new Set([id]);
  let cursor = successors.get(id);
  while (cursor && !seen.has(cursor)) {
    if (live.has(cursor)) return true;
    seen.add(cursor);
    cursor = successors.get(cursor);
  }
  return false;
}

// Of the given live Documents, the ones with no newer live version. A live
// Document no chain reaches (a cycle, possible through a backup import) is
// listed on its own rather than hidden, as on the web.
function latestDocuments(docs) {
  const successors = documentSuccessors();
  const live = new Set(cache.documents.map((item) => item.id));
  const latest = cache.documents.filter((doc) => !hasLiveSuccessor(doc.id, successors, live));
  const placed = new Set();
  for (const doc of latest) {
    for (const version of documentVersionChain(doc)) placed.add(version.id);
  }
  const listed = new Set(latest.map((doc) => doc.id));
  for (const doc of cache.documents) {
    if (!placed.has(doc.id)) listed.add(doc.id);
  }
  return docs.filter((doc) => listed.has(doc.id));
}

// The newest version of a chain, trashed or not: a new version is filed on top
// of it, so it never competes with a trashed version for the same place.
function documentChainTipId(id) {
  const successors = documentSuccessors();
  const seen = new Set([id]);
  let cursor = id;
  while (successors.has(cursor) && !seen.has(successors.get(cursor))) {
    cursor = successors.get(cursor);
    seen.add(cursor);
  }
  return cursor;
}

// The live versions of a Document, newest first, starting at `doc`.
function documentVersionChain(doc) {
  const links = documentSupersedesLinks();
  const live = new Map(cache.documents.map((item) => [item.id, item]));
  const chain = [doc];
  const seen = new Set([doc.id]);
  let cursor = links.get(doc.id) ?? null;
  while (cursor && !seen.has(cursor)) {
    const older = live.get(cursor);
    if (older) chain.push(older);
    seen.add(cursor);
    cursor = links.get(cursor) ?? null;
  }
  return chain;
}

function renderDocumentVersionHistory(doc) {
  const chain = documentVersionChain(doc);
  return `
    <details class="version-history">
      <summary>Version history</summary>
      <div class="list compact-list">
        ${chain.map((version, index) => `
          <article class="mini-row">
            <span>${index === 0 ? "Current" : `Previous v${chain.length - index}`}</span>
            <span>${escapeHtml(version.filename)} · ${escapeHtml(readableTimestamp(version.uploaded_at))}</span>
          </article>
        `).join("")}
      </div>
    </details>
  `;
}

function filingTargets() {
  return [
    ...cache.contracts.map((row) => filingTarget("contract", row.id, "Contract", recordTitle("contracts", row))),
    ...cache.products.map((row) => filingTarget("product", row.id, typeLabel("product"), archivedTitle("products", row))),
    ...(moduleEnabled("vehicles") ? cache.vehicles.map((row) => filingTarget("vehicle", row.id, "Vehicle", archivedTitle("vehicles", row))) : []),
    ...(moduleEnabled("vehicles") ? cache.vehicleItems.map((row) => filingTarget("vehicle_item", row.id, "Service record", recordTitle("vehicleItems", row))) : []),
    ...(moduleEnabled("properties") ? cache.properties.map((row) => filingTarget("property", row.id, "Property", archivedTitle("properties", row))) : []),
    ...(moduleEnabled("properties") ? cache.homeItems.map((row) => filingTarget("home_item", row.id, "Maintenance record", recordTitle("homeItems", row))) : []),
    ...(moduleEnabled("properties") ? cache.rentalAgreements.map((row) => filingTarget("rental_agreement", row.id, "Tenancy", recordTitle("rentalAgreements", row))) : []),
    ...(moduleEnabled("properties") ? cache.rentalStatements.map((row) => filingTarget("rental_statement", row.id, "Rental statement", recordTitle("rentalStatements", row))) : []),
    ...(moduleEnabled("inventoryItems") ? cache.inventoryItems.map((row) => filingTarget("inventory_item", row.id, "Inventory", recordTitle("inventoryItems", row))) : []),
    ...(moduleEnabled("trips") ? cache.trips.map((row) => filingTarget("trip", row.id, "Trip", recordTitle("trips", row))) : []),
    ...(moduleEnabled("trips") ? cache.tripSegments.map((row) => filingTarget("trip_segment", row.id, "Trip segment", recordTitle("tripSegments", row))) : []),
    ...(moduleEnabled("portfolios") ? cache.portfolios.map((row) => filingTarget("portfolio", row.id, "Portfolio", recordTitle("portfolios", row))) : []),
    ...(moduleEnabled("portfolios") ? cache.holdings.map((row) => filingTarget("holding", row.id, "Holding", recordTitle("holdings", row))) : []),
    ...(moduleEnabled("portfolios") ? cache.trades.map((row) => filingTarget("trade", row.id, "Trade", recordTitle("trades", row))) : []),
  ].sort((a, b) => a.label.localeCompare(b.label));
}

// Late paperwork (a sale receipt) still files to an Archived record, so it stays
// in the picker, labelled (#355).
function archivedTitle(type, row) {
  return isArchived(row) ? `${recordTitle(type, row)} (archived)` : recordTitle(type, row);
}

function filingTarget(ownerType, ownerId, label, title) {
  return {
    value: `${ownerType}|${ownerId}`,
    label: `${label} — ${title}`,
  };
}

function renderSearch() {
  const results = searchResults();
  return `
    <section class="search-row">
      <input id="global-search" enterkeyhint="search" value="${escapeAttr(state.searchQuery)}" placeholder="Search records and documents…" />
      <button class="secondary" data-clear-search>Clear</button>
    </section>
    <h2 class="sr-only">Results</h2>
    <section id="search-results" class="list">
      ${state.searchQuery.trim() === "" ? empty("Search Hearth", "Find contracts, products, vehicles, vehicle records and documents stored on this phone.") : results.length === 0 ? empty("Nothing found", "Try another title, provider, serial, plate, filename or note.") : results.map(renderSearchResult).join("")}
    </section>
  `;
}

// #877 — the words for what a record is, which its own text needn't say:
// "warranty" finds every Warranty, and "rego", "registration" or "insurance"
// a Vehicle with that date or the Contract it comes from.
function recordKindWords(type, row) {
  const words = [typeLabel(type), typeLabel(ownerTypeForRecordType(type))];
  // #380 — an Item is still found by what it used to be called.
  if (itemsOn && type === "products") words.push("Inventory", ...(itemWithoutWarranty(type, row) ? [] : ["Warranty"]));
  if (type === "contracts" && row.category === "REGISTRATION") words.push("Rego");
  if (type === "vehicles" && vehicleDerivedDate(row, "rego_expiry")) words.push("Registration", "Rego");
  if (type === "vehicles" && vehicleDerivedDate(row, "insurance_expiry")) words.push("Insurance");
  return words.map((word) => word.toLowerCase());
}

// Every record a search or the Assistant may show: none of a hidden module's.
function searchableRecords() {
  return [
    ...cache.contracts.map((row) => ({ kind: "record", type: "contracts", row })),
    ...cache.products.map((row) => ({ kind: "record", type: "products", row })),
    ...(moduleEnabled("vehicles") ? cache.vehicles.map((row) => ({ kind: "record", type: "vehicles", row })) : []),
    ...(moduleEnabled("vehicles") ? cache.vehicleItems.map((row) => ({ kind: "record", type: "vehicleItems", row })) : []),
    ...(moduleEnabled("properties") ? cache.properties.map((row) => ({ kind: "record", type: "properties", row })) : []),
    ...(moduleEnabled("properties") ? cache.homeItems.map((row) => ({ kind: "record", type: "homeItems", row })) : []),
    ...(moduleEnabled("properties") ? cache.rentalAgreements.map((row) => ({ kind: "record", type: "rentalAgreements", row })) : []),
    ...(moduleEnabled("properties") ? cache.rentalStatements.map((row) => ({ kind: "record", type: "rentalStatements", row })) : []),
    ...(moduleEnabled("inventoryItems") ? cache.inventoryItems.map((row) => ({ kind: "record", type: "inventoryItems", row })) : []),
    ...(moduleEnabled("trips") ? cache.trips.map((row) => ({ kind: "record", type: "trips", row })) : []),
    ...(moduleEnabled("trips") ? cache.tripSegments.map((row) => ({ kind: "record", type: "tripSegments", row })) : []),
    ...(moduleEnabled("portfolios") ? cache.portfolios.map((row) => ({ kind: "record", type: "portfolios", row })) : []),
    ...(moduleEnabled("portfolios") ? cache.holdings.map((row) => ({ kind: "record", type: "holdings", row })) : []),
    ...(moduleEnabled("portfolios") ? cache.trades.map((row) => ({ kind: "record", type: "trades", row })) : []),
  ].filter((item) => recordTypeEnabled(item.type));
}

// A Document of a hidden module's record is left out with the record.
function searchableDocuments() {
  return cache.documents.filter((doc) => recordTypeEnabled(recordTypeForOwnerType(doc.owner_type)));
}

function searchResults() {
  const text = state.searchQuery.trim().toLowerCase();
  if (!text) return [];
  const records = searchableRecords();
  const matches = new Set(records.filter((item) => recordSearchText(item.type, item.row).includes(text)));
  // From three letters, so a word being typed doesn't bring in every record.
  const ofKind = text.length < 3 ? [] : records.filter((item) => !matches.has(item) && recordKindWords(item.type, item.row).some((word) => word.startsWith(text)));
  const documents = searchableDocuments()
    .filter((doc) => [doc.filename, ownerLabel(doc), doc.extracted_text].join(" ").toLowerCase().includes(text))
    .map((doc) => ({ kind: "document", doc }));
  const inbox = cache.inboxDocuments
    .filter((doc) => [doc.filename, doc.extracted_text, doc.status].join(" ").toLowerCase().includes(text))
    .map((doc) => ({ kind: "inbox", doc }));
  // Kind matches come last, so the limit never drops a record or file that has
  // the word itself, and Archived ones last among them.
  return [...matches, ...documents, ...inbox, ...ofKind.filter((item) => !isArchived(item.row)), ...ofKind.filter((item) => isArchived(item.row))].slice(0, 60);
}

function renderSearchResult(result) {
  if (result.kind === "document") return renderDocumentCard(result.doc);
  if (result.kind === "inbox") return renderInboxCard(result.doc);
  return renderRecordCard(result.type, result.row);
}

function renderForm() {
  if (!state.form) return empty("No form selected", "Choose something to add.");
  const type = state.form.type;
  if (type === "contractRenewal") return renderContractRenewalForm(getRecord("contracts", state.form.id));
  if (type === "snooze") return renderSnoozeForm(state.form.recordType, state.form.id);
  const row = state.form.id ? getRecord(type, state.form.id) : null;
  const title = state.form.id ? `Edit ${typeLabel(type).toLowerCase()}` : `Add ${typeLabel(type).toLowerCase()}`;
  const recordTypesWithoutInlineFiles = new Set(["vehicleItems", "homeItems", "tripSegments", "holdings", "trades"]);
  return `
    <form class="form-card" data-save-type="${escapeAttr(type)}" data-id="${escapeAttr(state.form.id ?? "")}" data-parent-id="${escapeAttr(state.form.parentId ?? "")}">
      <h2>${escapeHtml(title)}</h2>
      ${formFields(type, row)}
      ${recordTypesWithoutInlineFiles.has(type) ? "" : documentFileInput()}
      <div class="actions">
        <button type="submit">Save</button>
        <button type="button" class="secondary" data-cancel-form>Cancel</button>
      </div>
    </form>
  `;
}

// Contract Categories, as on the web (src/lib/validation/contract.ts). Warranty
// isn't offered any more (#458); a Contract that has it keeps it (categoryChoices). CAR_INSURANCE
// and REGISTRATION Cover a linked Vehicle's insurance and rego dates (#456).
const CONTRACT_CATEGORIES = ["RENTAL", "CAR_INSURANCE", "REGISTRATION", "HOME_INSURANCE", "STRATA_INSURANCE", "HEALTH_INSURANCE", "LIFE_INSURANCE", "UTILITY", "TELECOM", "SUBSCRIPTION", "LOAN", "OTHER"];

// As on the web (contractNumberLabel in src/lib/utils.ts, #820).
const POLICY_CATEGORIES = ["CAR_INSURANCE", "HOME_INSURANCE", "STRATA_INSURANCE", "HEALTH_INSURANCE", "LIFE_INSURANCE"];

// The Contract Categories behind each group the Assistant can total.
const SPENDING_GROUPS = {
  "car-insurance": ["car insurance", ["CAR_INSURANCE"]],
  "home-insurance": ["home insurance", ["HOME_INSURANCE"]],
  "health-insurance": ["health insurance", ["HEALTH_INSURANCE"]],
  "life-insurance": ["life insurance", ["LIFE_INSURANCE"]],
  insurance: ["insurance", POLICY_CATEGORIES],
  subscriptions: ["subscriptions", ["SUBSCRIPTION"]],
  utilities: ["utilities", ["UTILITY"]],
  loans: ["loans", ["LOAN"]],
  rent: ["rent", ["RENTAL"]],
};

function contractNumberLabel(category) {
  return POLICY_CATEGORIES.includes(category) ? "Policy number" : "Contract number";
}

// A Covered date shows read-only with its Contract; the manual date still
// rides along in a hidden field so saving keeps it for when the Contract stops Covering.
function vehicleDateField(label, name, column, row) {
  const cover = row ? vehicleCoverRows(row.id).get(column) : null;
  if (!cover) return `<label>${escapeHtml(label)}<input name="${name}" type="date" value="${escapeAttr(dateInputValue(row?.[column]))}" /></label>`;
  return `<div><span>${escapeHtml(label)}</span><input name="${name}" type="hidden" value="${escapeAttr(dateInputValue(row[column]))}" /><p class="muted">${escapeHtml(readableDate(cover.end_date))} · From ${escapeHtml(cover.title)}</p></div>`;
}

// The Categories, plus a saved value that isn't one of them (the field used to
// be free text), so editing never rewrites it to the first option.
function categoryChoices(current) {
  return current && !CONTRACT_CATEGORIES.includes(current) ? [...CONTRACT_CATEGORIES, current] : CONTRACT_CATEGORIES;
}

// As on the web (RENEWAL_LABELS in src/lib/utils.ts).
const RENEWAL_LABELS = new Map([
  ["AUTO_RENEW", "Auto-renews"],
  ["MANUAL_RENEWAL", "Manual renewal"],
  ["FIXED_TERM", "Fixed term (ends, no renewal)"],
]);

function formFields(type, row) {
  if (type === "contracts") {
    return `
      <div class="field-grid">
        <label>Title<input name="title" value="${escapeAttr(row?.title)}" required /></label>
        <label>Provider<input name="provider" value="${escapeAttr(row?.provider)}" required /></label>
        <label><span data-contract-number-label>${contractNumberLabel(row?.category ?? state.form?.defaultCategory)}</span><input name="contractNumber" value="${escapeAttr(row?.contract_number)}" /></label>
        <label>Category<select name="category">${options(categoryChoices(row?.category), row?.category ?? state.form?.defaultCategory ?? "OTHER")}</select></label>
        <label>Status<select name="status">${options(["ACTIVE", "CANCELLED", "EXPIRED"], row?.status ?? "ACTIVE")}</select></label>
        <label>Start date<input name="startDate" type="date" value="${escapeAttr(dateInputValue(row?.start_date))}" /></label>
        <label>End date<input name="endDate" type="date" value="${escapeAttr(dateInputValue(row?.end_date))}" /></label>
        <p class="muted" data-no-end-date ${row?.end_date || lacksNoticePeriod(row?.renewal_type, row?.notice_period_days) ? "hidden" : ""}>Without an end date, Hearth can't remind you.</p>
        <label>Renewal type<select name="renewalType">${[...RENEWAL_LABELS].map(([value, label]) => `<option value="${value}" ${value === (row?.renewal_type ?? "MANUAL_RENEWAL") ? "selected" : ""}>${label}</option>`).join("")}</select></label>
        <label>Notice period (days)<input name="noticePeriodDays" type="number" min="0" step="1" value="${escapeAttr(row?.notice_period_days ?? "")}" /></label>
        <p class="muted" data-no-notice-period ${lacksNoticePeriod(row?.renewal_type, row?.notice_period_days) ? "" : "hidden"}>${noticePeriodNote(Boolean(row?.end_date))}</p>
        <label>Cost<input name="cost" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.cost)}" data-amount value="${escapeAttr(moneyInputValue(row?.cost, row?.currency))}" /></label>
        <label>Billing<select name="billingFrequency">${options(["", "WEEKLY", "FORTNIGHTLY", "MONTHLY", "QUARTERLY", "ANNUALLY", "ONE_OFF"], row?.billing_frequency ?? "")}</select></label>
        <p class="muted" data-no-billing-frequency ${lacksBillingFrequency(row?.cost, row?.billing_frequency) ? "" : "hidden"}>${NO_BILLING_FREQUENCY_NOTE}</p>
        <label>Reminder thresholds (days before)<input name="reminderDaysBefore" inputmode="numeric" value="${escapeAttr(row?.reminder_days_before ?? "")}" placeholder="${escapeAttr(`${householdDefaultReminderDays()} (default)`)}" /></label>
        <label class="checkbox-row"><input name="needsReview" type="checkbox" ${Number(row?.extraction_pending ?? 0) === 1 ? "checked" : ""} /> Needs review (holds reminders until confirmed)</label>
        ${moduleEnabled("vehicles") ? `<label>Linked vehicle<select name="vehicleId"><option value="">Not linked</option>${cache.vehicles.map((vehicle) => `<option value="${escapeAttr(vehicle.id)}" ${vehicle.id === (row ? row.vehicle_id : state.form?.parentId) ? "selected" : ""}>${escapeHtml(recordTitle("vehicles", vehicle))}</option>`).join("")}</select></label>` : ""}
        <label>Contact email<input name="contactEmail" type="email" value="${escapeAttr(row?.contact_email)}" /></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "products") {
    const propertyId = row?.property_id ?? state.form?.parentId ?? "";
    return `
      <div class="field-grid">
        <label>Description<input name="description" value="${escapeAttr(row?.description)}" required /></label>
        <label>Brand<input name="manufacturer" value="${escapeAttr(row?.manufacturer)}" /></label>
        <label>Model<input name="model" value="${escapeAttr(row?.model)}" /></label>
        <label>Vendor<input name="vendor" value="${escapeAttr(row?.vendor)}" /></label>
        <label>Serial number<input name="serialNumber" value="${escapeAttr(row?.serial_number)}" /></label>
        <label>Barcode<input name="barcode" value="${escapeAttr(row?.barcode)}" /></label>
        <label>Purchase date<input name="purchaseDate" type="date" value="${escapeAttr(dateInputValue(row?.purchase_date))}" /></label>
        ${itemsOn ? `
        <label>Category<input name="category" value="${escapeAttr(row?.category)}" /></label>
        <label>Location<input name="location" value="${escapeAttr(row?.location)}" /></label>
        <label class="checkbox-row"><input name="hasWarranty" type="checkbox" ${!row || Number(row.has_warranty) ? "checked" : ""} /> This item has a warranty</label>
        <label class="checkbox-row"><input name="warrantyRegistered" type="checkbox" ${Number(row?.warranty_registered) ? "checked" : ""} /> Warranty registered with manufacturer</label>
        <label class="checkbox-row"><input name="warrantyExtended" type="checkbox" ${Number(row?.warranty_extended) ? "checked" : ""} /> Extended warranty purchased</label>` : ""}
        <label>Warranty end<input name="warrantyEndDate" type="date" value="${escapeAttr(dateInputValue(row?.warranty_end_date))}" /></label>
        <p class="muted" data-no-end-date ${row?.warranty_end_date ? "hidden" : ""}>Without an end date, Hearth can't remind you.</p>
        <label data-warranty-length ${row?.warranty_end_date ? "hidden" : ""}>Warranty length (months)<input data-warranty-months inputmode="numeric" aria-describedby="warranty-length-note" /></label>
        <button type="button" class="secondary" data-use-warranty-end hidden></button>
        <p class="muted" id="warranty-length-note" data-warranty-length-note hidden></p>
        <label>Price<input name="price" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.price)}" data-amount value="${escapeAttr(moneyInputValue(row?.price, row?.currency))}" /></label>
        <label>Reminder thresholds (days before)<input name="reminderDaysBefore" inputmode="numeric" value="${escapeAttr(row?.reminder_days_before ?? "")}" placeholder="${escapeAttr(`${householdDefaultReminderDays()} (default)`)}" /></label>
        <label class="checkbox-row"><input name="needsReview" type="checkbox" ${Number(row?.extraction_pending ?? 0) === 1 ? "checked" : ""} /> Needs review (holds reminders until confirmed)</label>
        ${propertyPickerOrHint(propertyId)}
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "vehicles") {
    return `
      <div class="field-grid">
        <label>Name<input name="label" value="${escapeAttr(row?.label)}" required /></label>
        <label>Make<input name="make" value="${escapeAttr(row?.make)}" /></label>
        <label>Model<input name="model" value="${escapeAttr(row?.model)}" /></label>
        <label>Year<input name="year" type="number" min="1900" max="2100" value="${escapeAttr(row?.year ?? "")}" /></label>
        <label>Colour<input name="colour" value="${escapeAttr(row?.colour)}" /></label>
        <label>Plate<input name="licensePlate" value="${escapeAttr(row?.license_plate)}" /></label>
        <label>VIN<input name="vin" value="${escapeAttr(row?.vin)}" /></label>
        ${vehicleDateField("Registration expires", "regoExpiry", "rego_expiry", row)}
        ${vehicleDateField("Insurance expires", "insuranceExpiry", "insurance_expiry", row)}
        <label>Next service due<input name="nextServiceDue" type="date" value="${escapeAttr(dateInputValue(row?.next_service_due))}" /></label>
        <label>Reminder thresholds (days before)<input name="reminderDaysBefore" inputmode="numeric" value="${escapeAttr(row?.reminder_days_before ?? "")}" placeholder="${escapeAttr(`${householdDefaultReminderDays()} (default)`)}" /></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "vehicleItems") {
    return `
      <div class="field-grid">
        <label>Type<select name="type">${options(["SERVICE", "REGISTRATION", "INSURANCE", "REPAIR", "OTHER"], row?.type ?? "SERVICE")}</select></label>
        <label>Title<input name="title" value="${escapeAttr(row?.title)}" required /></label>
        <label>Provider<input name="provider" value="${escapeAttr(row?.provider)}" /></label>
        <label>Date<input name="date" type="date" value="${escapeAttr(dateInputValue(row?.date))}" /></label>
        <label>Cost<input name="cost" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.cost)}" data-amount value="${escapeAttr(moneyInputValue(row?.cost, row?.currency))}" /></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "properties") {
    return `
      <div class="field-grid">
        <label>Label<input name="label" value="${escapeAttr(row?.label)}" required /></label>
        <label>Street<input name="street" value="${escapeAttr(row?.street)}" /></label>
        <label>Suburb<input name="suburb" value="${escapeAttr(row?.suburb)}" /></label>
        <label>State<input name="state" value="${escapeAttr(row?.state)}" /></label>
        <label>Postcode<input name="postcode" value="${escapeAttr(row?.postcode)}" /></label>
        <label>Country<input name="country" value="${escapeAttr(row?.country ?? "Australia")}" /></label>
        <label>Occupancy<select name="occupancyStatus">${options(["OWNER_OCCUPIED", "RENTED", "VACANT"], row?.occupancy_status ?? "OWNER_OCCUPIED")}</select></label>
        <label>Estimated value<input name="estimatedValue" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.estimated_value)}" data-amount value="${escapeAttr(moneyInputValue(row?.estimated_value, row?.currency))}" /></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "homeItems") {
    return `
      <div class="field-grid">
        <label>Type<select name="type">${options(["RATES", "INSURANCE", "MAINTENANCE", "IMPROVEMENT", "UTILITY", "OTHER"], row?.type ?? "OTHER")}</select></label>
        <label>Title<input name="title" value="${escapeAttr(row?.title)}" required /></label>
        <label>Provider<input name="provider" value="${escapeAttr(row?.provider)}" /></label>
        <label>Date<input name="date" type="date" value="${escapeAttr(dateInputValue(row?.date))}" /></label>
        <label>Cost<input name="cost" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.cost)}" data-amount value="${escapeAttr(moneyInputValue(row?.cost, row?.currency))}" /></label>
        <label>Tax deductible<select name="isTaxDeductible">${options(["NO", "YES"], row?.is_tax_deductible ? "YES" : "NO")}</select></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "rentalAgreements") {
    const propertyId = row?.property_id ?? state.form?.parentId ?? "";
    return `
      <div class="field-grid">
        <input name="propertyId" type="hidden" value="${escapeAttr(propertyId)}" />
        <label>Tenant name<input name="tenantName" value="${escapeAttr(row?.tenant_name)}" /></label>
        <label>Weekly rent<input name="weeklyRent" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.weekly_rent)}" data-amount value="${escapeAttr(moneyInputValue(row?.weekly_rent, row?.currency))}" required /></label>
        <label>Management fee %<input name="managementFeePercent" type="number" min="0" step="0.01" value="${escapeAttr(row?.management_fee_percent ?? "")}" /></label>
        <label>Lease start<input name="leaseStart" type="date" value="${escapeAttr(dateInputValue(row?.lease_start))}" /></label>
        <label>Lease end<input name="leaseEnd" type="date" value="${escapeAttr(dateInputValue(row?.lease_end))}" /></label>
        <label>Bond amount<input name="bondAmount" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.bond_amount)}" data-amount value="${escapeAttr(moneyInputValue(row?.bond_amount, row?.currency))}" /></label>
        <label>Currency<select name="currency">${currencyOptions(row?.currency ?? defaultCurrency())}</select></label>
        <label>Linked contract<select name="contractId">${contractOptions(row?.contract_id)}</select></label>
        <label>Reminder thresholds (days before lease end)<input name="reminderDaysBefore" inputmode="numeric" value="${escapeAttr(row?.reminder_days_before ?? "")}" placeholder="${escapeAttr(`${householdDefaultReminderDays()} (default)`)}" /></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "rentalStatements") {
    const propertyId = row?.property_id ?? state.form?.parentId ?? "";
    return `
      <div class="field-grid">
        <input name="propertyId" type="hidden" value="${escapeAttr(propertyId)}" />
        <label>Period start<input name="periodStart" type="date" value="${escapeAttr(dateInputValue(row?.period_start))}" /></label>
        <label>Period end<input name="periodEnd" type="date" value="${escapeAttr(dateInputValue(row?.period_end))}" /></label>
        <label>Statement date<input name="statementDate" type="date" value="${escapeAttr(dateInputValue(row?.statement_date))}" /></label>
        <label>Gross rent<input name="grossRent" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.gross_rent)}" data-amount value="${escapeAttr(moneyInputValue(row?.gross_rent, row?.currency))}" /></label>
        <label>Management fee<input name="managementFee" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.management_fee)}" data-amount value="${escapeAttr(moneyInputValue(row?.management_fee, row?.currency))}" /></label>
        <label>Other deductions<input name="otherDeductions" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.other_deductions)}" data-amount value="${escapeAttr(moneyInputValue(row?.other_deductions, row?.currency))}" /></label>
        <label>Net amount<input name="netAmount" type="number" step="${amountStep(row?.currency ?? defaultCurrency(), row?.net_amount)}" data-amount value="${escapeAttr(moneyInputValue(row?.net_amount, row?.currency))}" /></label>
        <label>Currency<select name="currency">${currencyOptions(row?.currency ?? defaultCurrency())}</select></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "inventoryItems") {
    return `
      <div class="field-grid">
        <label>Label<input name="label" value="${escapeAttr(row?.label)}" required /></label>
        <label>Category<input name="category" value="${escapeAttr(row?.category ?? "OTHER")}" /></label>
        <label>Brand<input name="brand" value="${escapeAttr(row?.brand)}" /></label>
        <label>Model<input name="model" value="${escapeAttr(row?.model)}" /></label>
        <label>Serial number<input name="serialNumber" value="${escapeAttr(row?.serial_number)}" /></label>
        <label>Purchase date<input name="purchaseDate" type="date" value="${escapeAttr(dateInputValue(row?.purchase_date))}" /></label>
        <label>Purchase price<input name="purchasePrice" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.purchase_price)}" data-amount value="${escapeAttr(moneyInputValue(row?.purchase_price, row?.currency))}" /></label>
        <label>Location<input name="location" value="${escapeAttr(row?.location)}" /></label>
        <label>Warranty<select name="warrantyProductId">${productOptions(row?.warranty_product_id)}</select></label>
        <label class="checkbox-row"><input name="warrantyRegistered" type="checkbox" ${row?.warranty_registered ? "checked" : ""} /> Warranty registered with manufacturer</label>
        <label class="checkbox-row"><input name="warrantyExtended" type="checkbox" ${row?.warranty_extended ? "checked" : ""} /> Extended warranty purchased</label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "trips") {
    return `
      <div class="field-grid">
        <label>Title<input name="title" value="${escapeAttr(row?.title)}" required /></label>
        <label>Destination<input name="destination" value="${escapeAttr(row?.destination)}" /></label>
        <label>Start date<input name="startDate" type="date" value="${escapeAttr(dateInputValue(row?.start_date))}" /></label>
        <label>End date<input name="endDate" type="date" value="${escapeAttr(dateInputValue(row?.end_date))}" /></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "tripSegments") {
    return `
      <div class="field-grid">
        <label>Type<select name="type">${options(["FLIGHT", "ACCOMMODATION", "CAR_RENTAL", "TRAIN", "ACTIVITY", "OTHER"], row?.type ?? "OTHER")}</select></label>
        <label>Title<input name="title" value="${escapeAttr(row?.title)}" required /></label>
        <label>Provider<input name="provider" value="${escapeAttr(row?.provider)}" /></label>
        <label>Confirmation<input name="confirmationCode" value="${escapeAttr(row?.confirmation_code)}" /></label>
        <label>Start<input name="startDate" type="date" value="${escapeAttr(dateInputValue(row?.start_date))}" /></label>
        <label>End<input name="endDate" type="date" value="${escapeAttr(dateInputValue(row?.end_date))}" /></label>
        <label>Location<input name="location" value="${escapeAttr(row?.location)}" /></label>
        <label>Cost<input name="cost" type="number" min="0" step="${amountStep(row?.currency ?? defaultCurrency(), row?.cost)}" data-amount value="${escapeAttr(moneyInputValue(row?.cost, row?.currency))}" /></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "portfolios") {
    return `
      <div class="field-grid">
        <label>Name<input name="name" value="${escapeAttr(row?.name)}" required /></label>
        <label>Description<textarea name="description">${escapeHtml(row?.description)}</textarea></label>
        <label>Currency<select name="currency">${currencyOptions(row?.currency ?? defaultCurrency())}</select></label>
      </div>
    `;
  }
  if (type === "holdings") {
    return `
      <div class="field-grid">
        <label>Ticker<input name="ticker" value="${escapeAttr(row?.ticker)}" required /></label>
        <label>Name<input name="name" value="${escapeAttr(row?.name)}" /></label>
        <label>Asset class<select name="assetClass">${options(["SHARE", "ETF", "FUND", "CRYPTO", "CASH", "OTHER"], row?.asset_class ?? "SHARE")}</select></label>
        <label>Exchange<input name="exchange" value="${escapeAttr(row?.exchange)}" /></label>
        <label>Units<input name="units" type="number" step="0.000001" value="${escapeAttr(row?.units ?? "")}" /></label>
        <label>Average price<input name="averagePrice" type="number" min="0" step="0.000001" value="${escapeAttr(row?.average_price ?? "")}" /></label>
        <label>Market price<input name="marketPrice" type="number" min="0" step="0.000001" value="${escapeAttr(row?.market_price ?? "")}" /></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  if (type === "trades") {
    const portfolioId = row?.portfolio_id ?? state.form?.parentId ?? "";
    const portfolio = getRecord("portfolios", portfolioId);
    return `
      <div class="field-grid">
        <label>Ticker<input name="ticker" value="${escapeAttr(row?.ticker)}" autocapitalize="characters" required /></label>
        <label>Type<select name="type">${options(["BUY", "SELL", "TRANSFER_IN", "TRANSFER_OUT"], row?.type ?? "BUY")}</select></label>
        <label>Date<input name="tradeDate" type="date" value="${escapeAttr(dateInputValue(row?.trade_date) || dateInputValue(nowIso()))}" required /></label>
        <label>Units<input name="units" type="number" min="0" step="0.000001" value="${escapeAttr(row?.units ?? "")}" required /></label>
        <label>Price per unit<input name="pricePerUnit" type="number" min="0" step="0.000001" value="${escapeAttr(row?.price_per_unit ?? "")}" required /></label>
        <label>Fees<input name="fees" type="number" min="0" step="any" value="${escapeAttr(moneyInputValue(row?.fees, row?.currency))}" /></label>
        <label>Currency<select name="currency">${currencyOptions(row?.currency ?? portfolio?.currency ?? defaultCurrency())}</select></label>
        <label>Holding name<input name="name" value="${escapeAttr(getRecord("holdings", row?.holding_id)?.name)}" /></label>
        <label>Asset class<select name="assetClass">${options(["SHARE", "ETF", "FUND", "CRYPTO", "CASH", "OTHER"], getRecord("holdings", row?.holding_id)?.asset_class ?? "SHARE")}</select></label>
        <label>Exchange<input name="exchange" value="${escapeAttr(getRecord("holdings", row?.holding_id)?.exchange)}" placeholder="XASX, XNYS, CRYPTO…" /></label>
        <label>Notes<textarea name="notes">${escapeHtml(row?.notes)}</textarea></label>
      </div>
    `;
  }
  return "";
}

function options(values, selected) {
  return values.map((value) => `<option value="${escapeAttr(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(value || "Not set")}</option>`).join("");
}

// The common currencies, then the rest. A saved currency that isn't in the list
// is added, so the select never silently shows something else (mirrors
// CurrencyOptions in src/components/CurrencySelect.tsx).
function currencyOptions(selected) {
  const option = (code) => `<option value="${escapeAttr(code)}" ${code === selected ? "selected" : ""}>${escapeHtml(CURRENCIES[code] ? `${code} — ${CURRENCIES[code]}` : code)}</option>`;
  const others = Object.keys(CURRENCIES).filter((code) => !POPULAR_CURRENCIES.includes(code));
  return `
    ${selected && !CURRENCIES[selected] ? option(selected) : ""}
    <optgroup label="Common">${POPULAR_CURRENCIES.map(option).join("")}</optgroup>
    <optgroup label="All currencies">${others.map(option).join("")}</optgroup>
  `;
}

function contractOptions(selected) {
  return [
    `<option value="" ${selected ? "" : "selected"}>Not linked</option>`,
    ...cache.contracts.map((contract) => `<option value="${escapeAttr(contract.id)}" ${contract.id === selected ? "selected" : ""}>${escapeHtml(recordTitle("contracts", contract))}</option>`),
  ].join("");
}

// Mirrors src/components/ProductForm.tsx's #239 fix: the property picker is
// only useful once a property exists and the Home module is on. Otherwise
// show a hint instead of silently hiding the field with no explanation.
function propertyPickerOrHint(propertyId) {
  if (!moduleEnabled("properties")) {
    // #1035: while Home is hidden no Property is named. A linked Warranty
    // keeps its link through a name-free option, as the web form does (#413),
    // so saving doesn't drop it.
    if (getRecord("properties", propertyId)) {
      return `
        <label>Property<select name="propertyId"><option value="">Not linked</option><option value="${escapeAttr(propertyId)}" selected>Current property</option></select></label>
      `;
    }
    return `
      <div class="field-hint">Enable the Home module in <button type="button" class="link-button" data-nav="settings">Settings</button> to link warranties to a home.</div>
    `;
  }
  if (activeRows(cache.properties).length > 0 || cache.properties.some((property) => property.id === propertyId)) {
    return `
      <label>Property<select name="propertyId">${propertyOptions(propertyId)}</select></label>
    `;
  }
  return `
    <div class="field-hint">No properties yet, so <button type="button" class="link-button" data-form-type="properties">add one</button> to link this warranty to a home.</div>
  `;
}

function propertyOptions(selected) {
  return [
    `<option value="" ${selected ? "" : "selected"}>Not linked</option>`,
    ...cache.properties.filter((property) => !isArchived(property) || property.id === selected).map((property) => `<option value="${escapeAttr(property.id)}" ${property.id === selected ? "selected" : ""}>${escapeHtml(recordTitle("properties", property))}</option>`),
  ].join("");
}

function productOptions(selected) {
  return [
    `<option value="" ${selected ? "" : "selected"}>Not linked</option>`,
    ...cache.products.map((product) => `<option value="${escapeAttr(product.id)}" ${product.id === selected ? "selected" : ""}>${escapeHtml(recordTitle("products", product))}</option>`),
  ].join("");
}

function empty(title, copy) {
  return `<article class="empty"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(copy)}</p></article>`;
}

function fieldValue(form, name) {
  const control = form.elements.namedItem(name);
  if (!control) return "";
  if ("value" in control) return control.value;
  return "";
}

function fieldChecked(form, name) {
  const control = form.elements.namedItem(name);
  return Boolean(control && "checked" in control && control.checked);
}

function formFile(form) {
  const control = form.elements.namedItem("file");
  return control?.files?.[0] ?? scannedFormFiles.get(form) ?? null;
}

async function saveForm(form) {
  const type = form.dataset.saveType;
  if (type === "contractRenewal") await renewContract(form);
  if (type === "contracts") await saveContract(form);
  if (type === "products") await saveProduct(form);
  if (type === "vehicles") await saveVehicle(form);
  if (type === "vehicleItems") await saveVehicleItem(form);
  if (type === "properties") await saveProperty(form);
  if (type === "homeItems") await saveHomeItem(form);
  if (type === "rentalAgreements") await saveRentalAgreement(form);
  if (type === "rentalStatements") await saveRentalStatement(form);
  if (type === "inventoryItems") await saveInventoryItem(form);
  if (type === "trips") await saveTrip(form);
  if (type === "tripSegments") await saveTripSegment(form);
  if (type === "portfolios") await savePortfolio(form);
  if (type === "holdings") await saveHolding(form);
  if (type === "trades") await saveTrade(form);
  if (state.localRemindersEnabled && (REMINDER_RECORD_TYPES.includes(type) || type === "contractRenewal")) {
    await syncLocalReminders(false).catch((error) => showStandaloneStatus(error.message || "Saved, but reminders could not be rescheduled."));
  }
  state.route = state.backTo ?? (["vehicleItems", "homeItems", "rentalAgreements", "rentalStatements", "tripSegments", "holdings", "trades"].includes(type) ? "detail" : "records");
  state.form = null;
  showStandaloneStatus("Saved.", true);
  hapticSuccess();
  await render();
}

async function saveContract(form) {
  const id = form.dataset.id || localId("contract");
  const exists = Boolean(form.dataset.id);
  const existing = getRecord("contracts", id);
  const extractionPending = fieldChecked(form, "needsReview") ? 1 : 0;
  const extractionConfirmedAt = extractionPending ? null : (Number(existing?.extraction_pending ?? 0) === 1 ? nowIso() : existing?.extraction_confirmed_at ?? null);
  const values = [
    valueOrNull(fieldValue(form, "title")),
    valueOrNull(fieldValue(form, "category")) ?? "OTHER",
    valueOrNull(fieldValue(form, "provider")),
    valueOrNull(fieldValue(form, "contractNumber")),
    valueOrNull(fieldValue(form, "startDate")),
    valueOrNull(fieldValue(form, "endDate")),
    amountOrNull(form, "cost", existing?.currency),
    valueOrNull(fieldValue(form, "billingFrequency")),
    valueOrNull(fieldValue(form, "status")) ?? "ACTIVE",
    valueOrNull(fieldValue(form, "contactEmail")),
    valueOrNull(fieldValue(form, "notes")),
    reminderDaysOrDefault(fieldValue(form, "reminderDaysBefore")),
    extractionPending,
    extractionConfirmedAt,
    // Without the select (Vehicles hidden) the saved link is kept.
    form.elements.namedItem("vehicleId") ? valueOrNull(fieldValue(form, "vehicleId")) : existing?.vehicle_id ?? null,
    fieldValue(form, "renewalType") || "MANUAL_RENEWAL",
    numberOrNull(fieldValue(form, "noticePeriodDays")),
    nowIso(),
  ];
  if (exists) {
    await run(
      "UPDATE contracts SET title = ?, category = ?, provider = ?, contract_number = ?, start_date = ?, end_date = ?, cost = ?, billing_frequency = ?, status = ?, contact_email = ?, notes = ?, reminder_days_before = ?, extraction_pending = ?, extraction_confirmed_at = ?, vehicle_id = ?, renewal_type = ?, notice_period_days = ?, updated_at = ?, version = version + 1 WHERE id = ?",
      [...values, id],
    );
  } else {
    await run(
      "INSERT INTO contracts (id, title, category, provider, contract_number, start_date, end_date, cost, currency, billing_frequency, status, contact_email, notes, reminder_days_before, extraction_pending, extraction_confirmed_at, vehicle_id, renewal_type, notice_period_days, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [id, ...values.slice(0, 7), defaultCurrency(), ...values.slice(7, 17), values[17], values[17]],
    );
  }
  await maybeStoreFormFile(form, "contract", id);
}

async function saveProduct(form) {
  const id = form.dataset.id || localId("product");
  const exists = Boolean(form.dataset.id);
  const existing = getRecord("products", id);
  const extractionPending = fieldChecked(form, "needsReview") ? 1 : 0;
  const extractionConfirmedAt = extractionPending ? null : (Number(existing?.extraction_pending ?? 0) === 1 ? nowIso() : existing?.extraction_confirmed_at ?? null);
  const values = [
    valueOrNull(fieldValue(form, "description")),
    valueOrNull(fieldValue(form, "manufacturer")),
    valueOrNull(fieldValue(form, "model")),
    valueOrNull(fieldValue(form, "vendor")),
    valueOrNull(fieldValue(form, "serialNumber")),
    valueOrNull(fieldValue(form, "barcode")),
    valueOrNull(fieldValue(form, "purchaseDate")),
    valueOrNull(fieldValue(form, "warrantyEndDate")),
    amountOrNull(form, "price", existing?.currency),
    valueOrNull(fieldValue(form, "notes")),
    reminderDaysOrDefault(fieldValue(form, "reminderDaysBefore")),
    extractionPending,
    extractionConfirmedAt,
    valueOrNull(fieldValue(form, "propertyId")),
    nowIso(),
  ];
  if (itemsOn) {
    await saveItem(form, id, exists, values);
  } else if (exists) {
    await run(
      "UPDATE products SET description = ?, manufacturer = ?, model = ?, vendor = ?, serial_number = ?, barcode = ?, purchase_date = ?, warranty_end_date = ?, price = ?, notes = ?, reminder_days_before = ?, extraction_pending = ?, extraction_confirmed_at = ?, property_id = ?, updated_at = ?, version = version + 1 WHERE id = ?",
      [...values, id],
    );
  } else {
    await run(
      "INSERT INTO products (id, description, manufacturer, model, vendor, serial_number, barcode, purchase_date, warranty_end_date, price, currency, notes, reminder_days_before, extraction_pending, extraction_confirmed_at, property_id, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [id, ...values.slice(0, 9), defaultCurrency(), ...values.slice(9, 14), values[14], values[14]],
    );
  }
  await maybeStoreFormFile(form, "product", id);
}

// #380 — the Item behind the Warranty form, once Items are on. Unticking
// "has a warranty" removes the Warranty with its fields, as the web's Item
// command does: its end date, thresholds, switches, Snooze and held review.
async function saveItem(form, id, exists, values) {
  const existing = getRecord("products", id);
  // An end date typed on an Item that had no Warranty adds one, rather than being dropped with the box unticked.
  const addsWarranty = existing && !Number(existing.has_warranty) && Boolean(fieldValue(form, "warrantyEndDate"));
  const hasWarranty = fieldChecked(form, "hasWarranty") || addsWarranty;
  const [description, manufacturer, model, vendor, serialNumber, barcode, purchaseDate, warrantyEndDate, price, notes, reminderDays, extractionPending, extractionConfirmedAt, propertyId, now] = values;
  const fields = [
    ["description", description], ["manufacturer", manufacturer], ["model", model], ["vendor", vendor], ["serial_number", serialNumber],
    ["barcode", barcode], ["purchase_date", purchaseDate], ["price", price], ["notes", notes], ["property_id", propertyId],
    ["category", valueOrNull(fieldValue(form, "category"))], ["location", valueOrNull(fieldValue(form, "location"))],
    ["has_warranty", hasWarranty ? 1 : 0],
    ["warranty_end_date", hasWarranty ? warrantyEndDate : null],
    ["reminder_days_before", hasWarranty ? reminderDays : null],
    ["warranty_registered", hasWarranty && fieldChecked(form, "warrantyRegistered") ? 1 : 0],
    ["warranty_extended", hasWarranty && fieldChecked(form, "warrantyExtended") ? 1 : 0],
    ["snoozed_until", hasWarranty ? (existing?.snoozed_until ?? null) : null],
    ["snoozed_for", hasWarranty ? (existing?.snoozed_for ?? null) : null],
    ["extraction_pending", hasWarranty ? extractionPending : 0],
    ["extraction_confirmed_at", hasWarranty ? extractionConfirmedAt : null],
    ["updated_at", now],
  ];
  if (exists) {
    await run(`UPDATE items SET ${fields.map(([column]) => `${column} = ?`).join(", ")}, version = version + 1 WHERE id = ?`, [...fields.map(([, value]) => value), id]);
    return;
  }
  const insert = [["id", id], ...fields, ["currency", defaultCurrency()], ["created_at", now]];
  await run(`INSERT INTO items (${insert.map(([column]) => column).join(", ")}, version) VALUES (${insert.map(() => "?").join(", ")}, 1)`, insert.map(([, value]) => value));
}

async function saveVehicle(form) {
  const id = form.dataset.id || localId("vehicle");
  const exists = Boolean(form.dataset.id);
  const values = [
    valueOrNull(fieldValue(form, "label")),
    valueOrNull(fieldValue(form, "make")),
    valueOrNull(fieldValue(form, "model")),
    numberOrNull(fieldValue(form, "year")),
    valueOrNull(fieldValue(form, "colour")),
    valueOrNull(fieldValue(form, "licensePlate")),
    valueOrNull(fieldValue(form, "vin")),
    valueOrNull(fieldValue(form, "regoExpiry")),
    valueOrNull(fieldValue(form, "insuranceExpiry")),
    valueOrNull(fieldValue(form, "nextServiceDue")),
    valueOrNull(fieldValue(form, "notes")),
    reminderDaysOrDefault(fieldValue(form, "reminderDaysBefore")),
    nowIso(),
  ];
  if (exists) {
    await run(
      "UPDATE vehicles SET label = ?, make = ?, model = ?, year = ?, colour = ?, license_plate = ?, vin = ?, rego_expiry = ?, insurance_expiry = ?, next_service_due = ?, notes = ?, reminder_days_before = ?, updated_at = ?, version = version + 1 WHERE id = ?",
      [...values, id],
    );
  } else {
    await run(
      "INSERT INTO vehicles (id, label, make, model, year, colour, license_plate, vin, rego_expiry, insurance_expiry, next_service_due, notes, reminder_days_before, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [id, ...values.slice(0, 10), values[10], values[11], values[12], values[12]],
    );
  }
  await maybeStoreFormFile(form, "vehicle", id);
}

async function saveVehicleItem(form) {
  const id = form.dataset.id || localId("vehicle_item");
  const exists = Boolean(form.dataset.id);
  const parentVehicleId = form.dataset.parentId || getRecord("vehicleItems", id)?.vehicle_id;
  if (!parentVehicleId) throw new Error("Vehicle record is missing.");
  const values = [
    parentVehicleId,
    valueOrNull(fieldValue(form, "type")) ?? "OTHER",
    valueOrNull(fieldValue(form, "title")),
    valueOrNull(fieldValue(form, "provider")),
    valueOrNull(fieldValue(form, "date")),
    amountOrNull(form, "cost", getRecord("vehicleItems", id)?.currency),
    valueOrNull(fieldValue(form, "notes")),
    nowIso(),
  ];
  if (exists) {
    await run(
      "UPDATE vehicle_items SET vehicle_id = ?, type = ?, title = ?, provider = ?, date = ?, cost = ?, notes = ?, updated_at = ?, version = version + 1 WHERE id = ?",
      [...values, id],
    );
  } else {
    await run(
      "INSERT INTO vehicle_items (id, vehicle_id, type, title, provider, date, cost, currency, notes, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [id, ...values.slice(0, 6), defaultCurrency(), values[6], values[7], values[7]],
    );
  }
  state.detail = { type: "vehicles", id: parentVehicleId };
}

async function saveProperty(form) {
  const id = form.dataset.id || localId("property");
  const exists = Boolean(form.dataset.id);
  const occupancy = valueOrNull(fieldValue(form, "occupancyStatus")) ?? "OWNER_OCCUPIED";
  const values = [
    valueOrNull(fieldValue(form, "label")),
    valueOrNull(fieldValue(form, "street")),
    valueOrNull(fieldValue(form, "suburb")),
    valueOrNull(fieldValue(form, "state")),
    valueOrNull(fieldValue(form, "postcode")),
    valueOrNull(fieldValue(form, "country")),
    valueOrNull(fieldValue(form, "notes")),
    occupancy === "RENTED" ? 1 : 0,
    occupancy,
    amountOrNull(form, "estimatedValue", getRecord("properties", id)?.currency),
    nowIso(),
  ];
  if (exists) {
    await run("UPDATE properties SET label = ?, street = ?, suburb = ?, state = ?, postcode = ?, country = ?, notes = ?, is_rented = ?, occupancy_status = ?, estimated_value = ?, updated_at = ?, version = version + 1 WHERE id = ?", [...values, id]);
  } else {
    await run("INSERT INTO properties (id, label, street, suburb, state, postcode, country, notes, is_rented, occupancy_status, estimated_value, currency, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)", [id, ...values.slice(0, 10), defaultCurrency(), values[10], values[10]]);
  }
  await maybeStoreFormFile(form, "property", id);
}

async function saveHomeItem(form) {
  const id = form.dataset.id || localId("home_item");
  const exists = Boolean(form.dataset.id);
  const parentId = form.dataset.parentId || getRecord("homeItems", id)?.property_id;
  if (!parentId) throw new Error("Property is missing.");
  const values = [
    parentId,
    valueOrNull(fieldValue(form, "type")) ?? "OTHER",
    valueOrNull(fieldValue(form, "title")),
    valueOrNull(fieldValue(form, "provider")),
    valueOrNull(fieldValue(form, "date")),
    amountOrNull(form, "cost", getRecord("homeItems", id)?.currency),
    fieldValue(form, "isTaxDeductible") === "YES" ? 1 : 0,
    valueOrNull(fieldValue(form, "notes")),
    nowIso(),
  ];
  if (exists) {
    await run("UPDATE home_items SET property_id = ?, type = ?, title = ?, provider = ?, date = ?, cost = ?, is_tax_deductible = ?, notes = ?, updated_at = ?, version = version + 1 WHERE id = ?", [...values, id]);
  } else {
    await run("INSERT INTO home_items (id, property_id, type, title, provider, date, cost, currency, is_tax_deductible, notes, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)", [id, ...values.slice(0, 6), defaultCurrency(), values[6], values[7], values[8], values[8]]);
  }
  state.detail = { type: "properties", id: parentId };
}

async function saveRentalAgreement(form) {
  const id = form.dataset.id || localId("rental_agreement");
  const exists = Boolean(form.dataset.id);
  const parentId = form.dataset.parentId || fieldValue(form, "propertyId") || getRecord("rentalAgreements", id)?.property_id;
  if (!parentId) throw new Error("Property is missing.");
  const reminderDays = reminderDaysOrNull(fieldValue(form, "reminderDaysBefore"));
  if (reminderDays == null && String(fieldValue(form, "reminderDaysBefore") ?? "").trim()) {
    throw new Error("Reminder thresholds must be whole days, comma-separated, e.g. 30,14,7,1.");
  }
  const currency = currencyOrDefault(fieldValue(form, "currency"));
  const values = [
    parentId,
    valueOrNull(fieldValue(form, "contractId")),
    valueOrNull(fieldValue(form, "tenantName")),
    amountOrNull(form, "weeklyRent", currency) ?? 0,
    numberOrNull(fieldValue(form, "managementFeePercent")),
    valueOrNull(fieldValue(form, "leaseStart")),
    valueOrNull(fieldValue(form, "leaseEnd")),
    amountOrNull(form, "bondAmount", currency),
    currency,
    valueOrNull(fieldValue(form, "notes")),
    reminderDays,
    nowIso(),
  ];
  if (exists) {
    await run("UPDATE rental_agreements SET property_id = ?, contract_id = ?, tenant_name = ?, weekly_rent = ?, management_fee_percent = ?, lease_start = ?, lease_end = ?, bond_amount = ?, currency = ?, notes = ?, reminder_days_before = ?, updated_at = ?, version = version + 1 WHERE id = ?", [...values, id]);
  } else {
    await run("INSERT INTO rental_agreements (id, property_id, contract_id, tenant_name, weekly_rent, management_fee_percent, lease_start, lease_end, bond_amount, currency, notes, reminder_days_before, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)", [id, ...values.slice(0, 11), values[11], values[11]]);
  }
  await maybeStoreFormFile(form, "rental_agreement", id);
  state.detail = { type: "properties", id: parentId };
}

async function saveRentalStatement(form) {
  const id = form.dataset.id || localId("rental_statement");
  const exists = Boolean(form.dataset.id);
  const parentId = form.dataset.parentId || fieldValue(form, "propertyId") || getRecord("rentalStatements", id)?.property_id;
  if (!parentId) throw new Error("Property is missing.");
  const currency = currencyOrDefault(fieldValue(form, "currency"));
  const grossRent = amountOrNull(form, "grossRent", currency);
  const managementFee = amountOrNull(form, "managementFee", currency);
  const otherDeductions = amountOrNull(form, "otherDeductions", currency);
  const explicitNetAmount = amountOrNull(form, "netAmount", currency);
  const netAmount = explicitNetAmount ?? (grossRent != null ? capAmount(grossRent - (managementFee ?? 0) - (otherDeductions ?? 0), currency) : null);
  const values = [
    parentId,
    valueOrNull(fieldValue(form, "periodStart")),
    valueOrNull(fieldValue(form, "periodEnd")),
    valueOrNull(fieldValue(form, "statementDate")),
    grossRent,
    managementFee,
    otherDeductions,
    netAmount,
    currency,
    valueOrNull(fieldValue(form, "notes")),
    nowIso(),
  ];
  if (exists) {
    await run("UPDATE rental_statements SET property_id = ?, period_start = ?, period_end = ?, statement_date = ?, gross_rent = ?, management_fee = ?, other_deductions = ?, net_amount = ?, currency = ?, notes = ?, updated_at = ?, version = version + 1 WHERE id = ?", [...values, id]);
  } else {
    await run("INSERT INTO rental_statements (id, property_id, period_start, period_end, statement_date, gross_rent, management_fee, other_deductions, net_amount, currency, notes, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)", [id, ...values.slice(0, 10), values[10], values[10]]);
  }
  await maybeStoreFormFile(form, "rental_statement", id);
  state.detail = { type: "properties", id: parentId };
}

async function saveInventoryItem(form) {
  const id = form.dataset.id || localId("inventory_item");
  const exists = Boolean(form.dataset.id);
  const values = [
    valueOrNull(fieldValue(form, "label")),
    valueOrNull(fieldValue(form, "category")) ?? "OTHER",
    valueOrNull(fieldValue(form, "brand")),
    valueOrNull(fieldValue(form, "model")),
    valueOrNull(fieldValue(form, "serialNumber")),
    valueOrNull(fieldValue(form, "purchaseDate")),
    amountOrNull(form, "purchasePrice", getRecord("inventoryItems", id)?.currency),
    valueOrNull(fieldValue(form, "location")),
    valueOrNull(fieldValue(form, "warrantyProductId")),
    fieldChecked(form, "warrantyRegistered") ? 1 : 0,
    fieldChecked(form, "warrantyExtended") ? 1 : 0,
    valueOrNull(fieldValue(form, "notes")),
    nowIso(),
  ];
  if (exists) {
    await run("UPDATE inventory_items SET label = ?, category = ?, brand = ?, model = ?, serial_number = ?, purchase_date = ?, purchase_price = ?, location = ?, warranty_product_id = ?, warranty_registered = ?, warranty_extended = ?, notes = ?, updated_at = ?, version = version + 1 WHERE id = ?", [...values, id]);
  } else {
    await run("INSERT INTO inventory_items (id, label, category, brand, model, serial_number, purchase_date, purchase_price, currency, location, warranty_product_id, warranty_registered, warranty_extended, notes, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)", [id, ...values.slice(0, 7), defaultCurrency(), values[7], values[8], values[9], values[10], values[11], values[12], values[12]]);
  }
  await maybeStoreFormFile(form, "inventory_item", id);
}

async function saveTrip(form) {
  const id = form.dataset.id || localId("trip");
  const exists = Boolean(form.dataset.id);
  const values = [
    valueOrNull(fieldValue(form, "title")),
    valueOrNull(fieldValue(form, "destination")),
    valueOrNull(fieldValue(form, "startDate")),
    valueOrNull(fieldValue(form, "endDate")),
    valueOrNull(fieldValue(form, "notes")),
    nowIso(),
  ];
  if (exists) {
    await run("UPDATE trips SET title = ?, destination = ?, start_date = ?, end_date = ?, notes = ?, updated_at = ?, version = version + 1 WHERE id = ?", [...values, id]);
  } else {
    await run("INSERT INTO trips (id, title, destination, start_date, end_date, notes, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)", [id, ...values.slice(0, 5), values[5], values[5]]);
  }
  await maybeStoreFormFile(form, "trip", id);
}

async function saveTripSegment(form) {
  const id = form.dataset.id || localId("trip_segment");
  const exists = Boolean(form.dataset.id);
  const parentId = form.dataset.parentId || getRecord("tripSegments", id)?.trip_id;
  if (!parentId) throw new Error("Trip is missing.");
  const values = [
    parentId,
    valueOrNull(fieldValue(form, "type")) ?? "OTHER",
    valueOrNull(fieldValue(form, "title")),
    valueOrNull(fieldValue(form, "provider")),
    valueOrNull(fieldValue(form, "confirmationCode")),
    valueOrNull(fieldValue(form, "startDate")),
    valueOrNull(fieldValue(form, "endDate")),
    valueOrNull(fieldValue(form, "location")),
    amountOrNull(form, "cost", getRecord("tripSegments", id)?.currency),
    valueOrNull(fieldValue(form, "notes")),
    nowIso(),
  ];
  if (exists) {
    await run("UPDATE trip_segments SET trip_id = ?, type = ?, title = ?, provider = ?, confirmation_code = ?, start_date = ?, end_date = ?, location = ?, cost = ?, notes = ?, updated_at = ?, version = version + 1 WHERE id = ?", [...values, id]);
  } else {
    await run("INSERT INTO trip_segments (id, trip_id, type, title, provider, confirmation_code, start_date, end_date, location, cost, currency, notes, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)", [id, ...values.slice(0, 9), defaultCurrency(), values[9], values[10], values[10]]);
  }
  state.detail = { type: "trips", id: parentId };
}

async function savePortfolio(form) {
  const id = form.dataset.id || localId("portfolio");
  const exists = Boolean(form.dataset.id);
  const values = [
    valueOrNull(fieldValue(form, "name")),
    valueOrNull(fieldValue(form, "description")),
    currencyOrDefault(fieldValue(form, "currency")),
    nowIso(),
  ];
  if (exists) {
    await run("UPDATE portfolios SET name = ?, description = ?, currency = ?, updated_at = ?, version = version + 1 WHERE id = ?", [...values, id]);
  } else {
    await run("INSERT INTO portfolios (id, name, description, currency, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, 1)", [id, ...values.slice(0, 3), values[3], values[3]]);
  }
}

async function saveHolding(form) {
  const id = form.dataset.id || localId("holding");
  const exists = Boolean(form.dataset.id);
  const parentId = form.dataset.parentId || getRecord("holdings", id)?.portfolio_id;
  if (!parentId) throw new Error("Portfolio is missing.");
  const values = [
    parentId,
    valueOrNull(fieldValue(form, "ticker")),
    valueOrNull(fieldValue(form, "name")),
    valueOrNull(fieldValue(form, "assetClass")) ?? "SHARE",
    valueOrNull(fieldValue(form, "exchange")),
    numberOrNull(fieldValue(form, "units")),
    numberOrNull(fieldValue(form, "averagePrice")),
    numberOrNull(fieldValue(form, "marketPrice")),
    valueOrNull(fieldValue(form, "notes")),
    nowIso(),
  ];
  if (exists) {
    await run("UPDATE holdings SET portfolio_id = ?, ticker = ?, name = ?, asset_class = ?, exchange = ?, units = ?, average_price = ?, market_price = ?, notes = ?, updated_at = ?, version = version + 1 WHERE id = ?", [...values, id]);
  } else {
    await run("INSERT INTO holdings (id, portfolio_id, ticker, name, asset_class, exchange, units, average_price, market_price, currency, notes, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)", [id, ...values.slice(0, 8), getRecord("portfolios", parentId)?.currency ?? defaultCurrency(), values[8], values[9], values[9]]);
  }
  state.detail = { type: "portfolios", id: parentId };
}

async function saveTrade(form) {
  const id = form.dataset.id || localId("trade");
  const existing = form.dataset.id ? getRecord("trades", id) : null;
  const portfolioId = form.dataset.parentId || existing?.portfolio_id;
  if (!portfolioId) throw new Error("Portfolio is missing.");
  const ticker = normalizeTicker(fieldValue(form, "ticker"));
  if (!ticker) throw new Error("Ticker is required.");
  const holding = await findOrCreateHoldingForTrade(portfolioId, {
    ticker,
    name: valueOrNull(fieldValue(form, "name")),
    assetClass: valueOrNull(fieldValue(form, "assetClass")) ?? "SHARE",
    exchange: valueOrNull(fieldValue(form, "exchange")),
    currency: currencyOrDefault(fieldValue(form, "currency") || getRecord("portfolios", portfolioId)?.currency),
  });
  const values = [
    portfolioId,
    holding.id,
    ticker,
    valueOrNull(fieldValue(form, "type")) ?? "BUY",
    valueOrNull(fieldValue(form, "tradeDate")) ?? dateInputValue(nowIso()),
    numberOrNull(fieldValue(form, "units")) ?? 0,
    numberOrNull(fieldValue(form, "pricePerUnit")) ?? 0,
    numberOrNull(fieldValue(form, "fees")),
    currencyOrDefault(fieldValue(form, "currency") || holding.currency),
    valueOrNull(fieldValue(form, "notes")),
    nowIso(),
  ];
  if (existing) {
    await run(
      "UPDATE trades SET portfolio_id = ?, holding_id = ?, ticker = ?, type = ?, trade_date = ?, units = ?, price_per_unit = ?, fees = ?, currency = ?, notes = ?, updated_at = ?, version = version + 1 WHERE id = ?",
      [...values, id],
    );
    if (existing.holding_id !== holding.id) await recomputeHoldingFromTrades(existing.holding_id);
  } else {
    await run(
      "INSERT INTO trades (id, portfolio_id, holding_id, ticker, type, trade_date, units, price_per_unit, fees, currency, notes, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [id, ...values.slice(0, 10), values[10], values[10]],
    );
  }
  await recomputeHoldingFromTrades(holding.id);
  state.detail = { type: "portfolios", id: portfolioId };
}

async function importTradesFromCsv(portfolioId, file) {
  if (!file || file.size === 0) throw new Error("Choose a CSV file.");
  if (!file.name.toLowerCase().endsWith(".csv") && file.type && file.type !== "text/csv") throw new Error("Only CSV files are supported.");
  const portfolio = getRecord("portfolios", portfolioId);
  if (!portfolio) throw new Error("Portfolio not found.");
  const text = await file.text();
  const rows = parseTradesCsvText(text);
  if (rows.length === 0) throw new Error("No valid BUY or SELL trades found in the CSV.");
  if (rows.length > MAX_IMPORTED_TRADES) throw new Error(`That file has ${rows.length} trades. Import at most ${MAX_IMPORTED_TRADES} at a time.`);

  let imported = 0;
  let skipped = 0;
  const affectedHoldingIds = new Set();
  for (const row of rows) {
    if (!isSupportedImportedTrade(row)) {
      skipped++;
      continue;
    }
    const holding = await findOrCreateHoldingForTrade(portfolioId, {
      ticker: row.ticker,
      name: null,
      assetClass: row.assetClass || "SHARE",
      exchange: inferredExchange(row.ticker),
      currency: row.currency || portfolio.currency || defaultCurrency(),
    });
    const duplicate = await query(
      "SELECT id FROM trades WHERE holding_id = ? AND trade_date = ? AND type = ? AND units = ? AND price_per_unit = ? AND deleted_at IS NULL LIMIT 1",
      [holding.id, row.date, row.type, row.units, row.pricePerUnit],
    );
    if (duplicate.length > 0) {
      skipped++;
      affectedHoldingIds.add(holding.id);
      continue;
    }
    const now = nowIso();
    await run(
      "INSERT INTO trades (id, portfolio_id, holding_id, ticker, type, trade_date, units, price_per_unit, fees, currency, notes, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)",
      [localId("trade"), portfolioId, holding.id, row.ticker, row.type, row.date, row.units, row.pricePerUnit, row.fees || null, row.currency || portfolio.currency || defaultCurrency(), `Imported from ${file.name.slice(0, 120)}`, now, now],
    );
    imported++;
    affectedHoldingIds.add(holding.id);
  }
  for (const holdingId of affectedHoldingIds) await recomputeHoldingFromTrades(holdingId);
  return { imported, skipped };
}

function parseTradesCsvText(text) {
  const records = parseCsv(text);
  if (records.length < 2) return [];
  const headers = records[0].map((header) => header.trim());
  const format = detectTradeCsvFormat(headers);
  return records.slice(1).flatMap((values) => {
    const row = {};
    headers.forEach((header, index) => {
      row[header] = values[index] ?? "";
    });
    const parsed = parseTradeCsvRow(row, format);
    return parsed ? [parsed] : [];
  });
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    const next = text[index + 1];
    if (char === '"' && quoted && next === '"') {
      value += '"';
      index++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      row.push(value.trim());
      value = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && next === "\n") index++;
      row.push(value.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      value = "";
    } else {
      value += char;
    }
  }
  row.push(value.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

function detectTradeCsvFormat(headers) {
  const normalized = headers.map((header) => header.toLowerCase().trim());
  if (normalized.includes("trade date") && normalized.includes("settlement date")) return "commsec";
  if (normalized.includes("transaction date") && normalized.includes("market")) return "selfwealth";
  if (normalized.includes("order_type")) return "stake";
  return "generic";
}

function parseTradeCsvRow(row, format) {
  if (format === "commsec") {
    const type = normalizeImportedTradeType(row["Type"]);
    if (!type) return null;
    return cleanImportedTrade({
      ticker: `${String(row["Symbol"] ?? "").trim().toUpperCase()}.AX`,
      type,
      date: row["Trade Date"],
      units: row["Quantity"],
      pricePerUnit: row["Price ($)"],
      fees: row["Brokerage ($)"],
      currency: "AUD",
    });
  }
  if (format === "selfwealth") {
    const type = normalizeImportedTradeType(row["Transaction Type"] ?? row["Type"]);
    if (!type) return null;
    const market = String(row["Market"] ?? "ASX").trim().toUpperCase();
    const suffix = market === "ASX" ? ".AX" : "";
    return cleanImportedTrade({
      ticker: `${String(row["Code"] ?? "").trim().toUpperCase()}${suffix}`,
      type,
      date: row["Transaction Date"],
      units: row["Quantity"],
      pricePerUnit: row["Price"],
      fees: row["Brokerage"],
      currency: "AUD",
    });
  }
  if (format === "stake") {
    const type = normalizeImportedTradeType(row["order_type"]);
    if (!type) return null;
    return cleanImportedTrade({
      ticker: row["symbol"],
      type,
      date: row["created_at"],
      units: row["quantity"],
      pricePerUnit: row["price"],
      fees: row["commission"],
      currency: "USD",
    });
  }
  const type = normalizeImportedTradeType(row["Type"]);
  if (!type) return null;
  return cleanImportedTrade({
    ticker: row["Ticker"],
    // #440: generic format carries optional Asset Class / Exchange columns;
    // same rule as the web import (CRYPTO in either marks a coin).
    assetClass: inferImportedAssetClass({
      assetClass: row["Asset Class"] ?? row["AssetClass"] ?? null,
      exchange: row["Exchange"] ?? null,
    }),
    type,
    date: row["Date"],
    units: row["Units"],
    pricePerUnit: row["Price"],
    fees: row["Fees"],
    currency: row["Currency"] || defaultCurrency(),
  });
}

function cleanImportedTrade(row) {
  const ticker = normalizeTicker(row.ticker);
  const date = normalizeImportedDate(row.date);
  const units = parseCsvNumber(row.units);
  const pricePerUnit = parseCsvNumber(row.pricePerUnit);
  const fees = parseCsvNumber(row.fees) || 0;
  const currency = String(row.currency || defaultCurrency()).trim().toUpperCase();
  if (!ticker || !date || !row.type || !Number.isFinite(units) || units <= 0 || !Number.isFinite(pricePerUnit) || pricePerUnit < 0 || !currency) return null;
  // assetClass is only set by the generic format's inference (#440); broker
  // exports leave it null and the import treats that as SHARE.
  return { ticker, type: row.type, date, units, pricePerUnit, fees, currency, assetClass: row.assetClass ?? null };
}

function normalizeImportedTradeType(value) {
  const type = String(value ?? "").trim().toUpperCase();
  if (type === "B" || type.includes("BUY")) return "BUY";
  if (type === "S" || type.includes("SELL")) return "SELL";
  return null;
}

function normalizeImportedDate(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const slash = text.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (slash) {
    const day = slash[1].padStart(2, "0");
    const month = slash[2].padStart(2, "0");
    const year = slash[3].length === 2 ? `20${slash[3]}` : slash[3];
    return `${year}-${month}-${day}`;
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function parseCsvNumber(value) {
  const text = String(value ?? "").replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (!text) return 0;
  return Number(text);
}

function isSupportedImportedTrade(row) {
  return ["BUY", "SELL"].includes(row.type) && row.units > 0 && row.pricePerUnit >= 0 && Boolean(row.date && row.ticker);
}

function inferredExchange(ticker) {
  if (ticker.endsWith(".AX")) return "XASX";
  return null;
}

// #440: mirrors the web app's inferImportedAssetClass (src/lib/priceSource.ts).
// A generic-format row is crypto when its Asset Class or Exchange column says
// so; never guessed from the ticker — BTC, ETH and SOL are also listed
// ETFs/shares (#404 review).
function isCryptoLabel(value) {
  return String(value ?? "").trim().toUpperCase() === "CRYPTO";
}

function inferImportedAssetClass(row) {
  return isCryptoLabel(row.assetClass) || isCryptoLabel(row.exchange) ? "CRYPTO" : "SHARE";
}

function normalizeTicker(value) {
  return String(value ?? "").trim().toUpperCase();
}

async function findOrCreateHoldingForTrade(portfolioId, input) {
  const existing = cache.holdings.find((holding) => holding.portfolio_id === portfolioId && String(holding.ticker).toUpperCase() === input.ticker);
  if (existing) {
    await run(
      "UPDATE holdings SET name = COALESCE(?, name), asset_class = COALESCE(?, asset_class), exchange = COALESCE(?, exchange), currency = COALESCE(?, currency), updated_at = ?, version = version + 1 WHERE id = ?",
      [input.name, input.assetClass, input.exchange, input.currency, nowIso(), existing.id],
    );
    return { ...existing, ...input, id: existing.id };
  }
  const stored = (await query("SELECT * FROM holdings WHERE portfolio_id = ? AND ticker = ? AND deleted_at IS NULL LIMIT 1", [portfolioId, input.ticker]))[0];
  if (stored) {
    await run(
      "UPDATE holdings SET name = COALESCE(?, name), asset_class = COALESCE(?, asset_class), exchange = COALESCE(?, exchange), currency = COALESCE(?, currency), updated_at = ?, version = version + 1 WHERE id = ?",
      [input.name, input.assetClass, input.exchange, input.currency, nowIso(), stored.id],
    );
    return { ...stored, ...input, id: stored.id };
  }
  const id = localId("holding");
  const now = nowIso();
  await run(
    "INSERT INTO holdings (id, portfolio_id, ticker, name, asset_class, exchange, units, average_price, market_price, currency, notes, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, NULL, ?, NULL, ?, ?, 1)",
    [id, portfolioId, input.ticker, input.name, input.assetClass, input.exchange, input.currency, now, now],
  );
  return { id, portfolio_id: portfolioId, ticker: input.ticker, name: input.name, asset_class: input.assetClass, exchange: input.exchange, currency: input.currency };
}

async function recomputeHoldingFromTrades(holdingId) {
  if (!holdingId) return;
  const trades = await query("SELECT * FROM trades WHERE holding_id = ? AND deleted_at IS NULL ORDER BY trade_date ASC, created_at ASC", [holdingId]);
  const holding = getRecord("holdings", holdingId) ?? (await query("SELECT * FROM holdings WHERE id = ?", [holdingId]))[0];
  if (!holding) return;
  let units = 0;
  let costBasis = 0;
  let lastPrice = Number(holding.market_price || holding.average_price) || null;
  let currency = holding.currency || defaultCurrency();
  for (const trade of trades) {
    const tradeUnits = Number(trade.units) || 0;
    const price = Number(trade.price_per_unit) || 0;
    const fees = Number(trade.fees) || 0;
    const type = String(trade.type || "BUY");
    currency = trade.currency || currency;
    if (price > 0) lastPrice = price;
    if (type === "BUY" || type === "TRANSFER_IN") {
      units += tradeUnits;
      costBasis += type === "BUY" ? tradeUnits * price + fees : 0;
    } else if (type === "SELL" || type === "TRANSFER_OUT") {
      const averageCost = units > 0 ? costBasis / units : 0;
      const outgoing = Math.min(tradeUnits, Math.max(units, 0));
      units -= tradeUnits;
      costBasis -= outgoing * averageCost;
      if (costBasis < 0 || units <= 0) costBasis = 0;
    }
  }
  const averagePrice = units > 0 && costBasis > 0 ? costBasis / units : null;
  await run(
    "UPDATE holdings SET units = ?, average_price = ?, market_price = COALESCE(market_price, ?), currency = ?, updated_at = ?, version = version + 1 WHERE id = ?",
    [units, averagePrice, lastPrice, currency, nowIso(), holdingId],
  );
}

async function maybeStoreFormFile(form, ownerType, id) {
  const file = formFile(form);
  if (file) await storeFile(ownerType, id, file);
}

async function deleteRecord(type, id) {
  const row = getRecord(type, id);
  if (!row) return;
  const confirmed = await confirmAction({
    title: `Delete "${recordTitle(type, row)}"?`,
    message: `Its documents are kept for ${TRASH_RETENTION_DAYS} days, then their files are deleted.`,
    confirmLabel: "Delete",
    destructive: true,
  });
  if (!confirmed) return;
  await softDeleteRecord(type, id);
  if (state.localRemindersEnabled && REMINDER_RECORD_TYPES.includes(type)) {
    await syncLocalReminders(false).catch((error) => showStandaloneStatus(error.message || "Deleted, but reminders could not be rescheduled."));
  }
  state.route = "records";
  state.detail = null;
  showStandaloneStatus("Deleted.", true);
  hapticSuccess();
  await render();
}

function canArchive(type) {
  return type === "vehicles" || type === "properties" || (itemsOn && type === "products");
}

// #355 — Archive or restore a Vehicle, a Property or, once Items are on, an Item. Not a delete: the record,
// its Documents and its history stay; it just stops being Due, so local
// Reminders are rescheduled without it.
async function setRecordArchived(type, id, archived) {
  if (!canArchive(type)) return;
  const row = getRecord(type, id);
  if (!row || isArchived(row) === archived) return;
  const now = nowIso();
  const table = type === "vehicles" ? "vehicles" : type === "properties" ? "properties" : "items";
  await run(`UPDATE ${table} SET archived_at = ?, updated_at = ?, version = version + 1 WHERE id = ?`, [archived ? now : null, now, id]);
  await loadData();
  if (state.localRemindersEnabled) {
    await syncLocalReminders(false).catch((error) => showStandaloneStatus(error.message || "Saved, but reminders could not be rescheduled."));
  }
  showStandaloneStatus(archived ? "Archived." : "Restored.", true);
  await render();
}

// ─── #458: a Warranty-category Contract moves to an Item ─────────────────────
// The Warranty Contract Category is retired: a warranty is kept on an Item.
// Once Items are on, a Contract still in that Category is flagged, and one
// tap moves it. As the web's warrantyContractMove.ts, with one difference:
// this phone has no way to bring a deleted Contract back, so its Documents
// move to the Item (the web copies them) and the move asks first.

const ITEM_NOTES_MAX = 5000;

// Why a Warranty contract can only be kept, or null when it can be moved.
function warrantyContractStays(row) {
  if (row.status !== "ACTIVE") return "cancelled";
  if (row.billing_frequency != null && row.billing_frequency !== "" && row.billing_frequency !== "ONE_OFF") return "recurring";
  return null;
}

function flaggedWarrantyContract(type, row) {
  return itemsOn && type === "contracts" && row.category === "WARRANTY";
}

function renderWarrantyContractNotice(type, row) {
  if (!flaggedWarrantyContract(type, row)) return "";
  const stays = warrantyContractStays(row);
  const copy =
    stays === "cancelled" ? "This looks like a warranty. A cancelled contract stays a contract: keep it under Other."
    : stays === "recurring" ? "This looks like a warranty. Cover that is billed regularly stays a contract: keep it under Other."
    : "This looks like a warranty. Warranties are kept on items now. Move it and it becomes an item with its documents, and this contract is deleted. Or keep it as a contract under Other.";
  return `
    <section class="record-card" data-warranty-contract-notice>
      <p>${escapeHtml(copy)}</p>
      <div class="actions">
        ${stays ? "" : `<button data-move-warranty-contract="${escapeAttr(row.id)}">Move to items</button>`}
        <button class="secondary" data-keep-warranty-contract="${escapeAttr(row.id)}">Keep as a contract</button>
      </div>
    </section>
  `;
}

// A dashboard row into the Contracts still in the retired Category.
function warrantyContractsRow() {
  const count = itemsOn ? cache.contracts.filter((row) => row.category === "WARRANTY").length : 0;
  if (count === 0) return "";
  return `
    <button class="record-card" data-nav="records" data-record-type="contracts" data-record-filter="warranty-category">
      <h3>${escapeHtml(countLabel(count, "contract"))} in the old warranty category</h3>
      <p class="card-meta">Move each to items, or keep it as a contract</p>
    </button>
  `;
}

// What an Item has no field for goes into its notes. Nothing is cut to make
// room: notes that would run past the limit refuse the move instead.
function movedContractNotes(row) {
  const vehicle = row.vehicle_id ? getRecord("vehicles", row.vehicle_id) : null;
  const contact = [row.contact_name, row.contact_phone, row.contact_email].filter(Boolean).join(", ");
  const notes = [
    row.notes,
    row.contract_number && `Contract number: ${row.contract_number}`,
    contact && `Contact: ${contact}`,
    row.renewal_type === "AUTO_RENEW" && "Renews automatically",
    row.notice_period_days != null && row.notice_period_days !== "" && `Notice period: ${row.notice_period_days} days`,
    Number(row.is_tax_deductible ?? 0) === 1 && "Tax deductible",
    vehicle && `Vehicle: ${recordTitle("vehicles", vehicle)}`,
    // Earlier Terms stay with the Contract, which this phone can't bring back.
    ...contractTerms(row.id).map((term) => `Previous term: ${[term.start_date, term.end_date].filter(Boolean).join(" to ") || "no dates"}${term.cost == null || term.cost === "" ? "" : `, ${costPerPeriod(money(term.cost, term.currency || row.currency), term.billing_frequency)}`}`),
  ].filter(Boolean).join("\n");
  if (notes.length > ITEM_NOTES_MAX) {
    throw new Error(`This contract's notes are too long to move. Shorten them by ${notes.length - ITEM_NOTES_MAX} characters, or keep it as a contract.`);
  }
  return notes || null;
}

// One move at a time: a second tap while the first is still writing would make a second Item.
let movingWarrantyContract = false;
async function moveWarrantyContractToItem(id) {
  if (movingWarrantyContract) return;
  movingWarrantyContract = true;
  try {
    await moveFlaggedWarrantyContract(id);
  } finally {
    movingWarrantyContract = false;
  }
}

async function moveFlaggedWarrantyContract(id) {
  const row = getRecord("contracts", id);
  if (!row || !flaggedWarrantyContract("contracts", row)) return;
  const stays = warrantyContractStays(row);
  if (stays) throw new Error(stays === "cancelled" ? "A cancelled contract can't be moved to items. Keep it as a contract instead." : "Cover that is billed regularly can't be moved to items. Keep it as a contract instead.");
  // The scanned fields waiting to be checked belong to the Contract.
  if (Number(row.extraction_pending ?? 0) === 1) throw new Error("Check this contract's scanned details first, then move it.");
  const notes = movedContractNotes(row);
  const confirmed = await confirmAction({
    title: `Move "${recordTitle("contracts", row)}" to items?`,
    message: "It becomes an item with a warranty and takes its documents with it. The contract is deleted, and this phone can't bring it back.",
    confirmLabel: "Move to items",
  });
  if (!confirmed) return;

  const itemId = localId("product");
  const now = nowIso();
  // A Snooze still running carries on, against the Warranty's end date.
  const snoozed = activeSnoozeUntil(contractDueRecord(row), dueContext()) !== null;
  const property = row.property_id ? getRecord("properties", row.property_id) : null;
  const item = [
    ["id", itemId], ["description", row.title], ["vendor", row.provider], ["purchase_date", row.start_date ?? null], ["price", row.cost ?? null],
    ["currency", row.currency || defaultCurrency()], ["notes", notes], ["property_id", property ? property.id : null],
    ["has_warranty", 1], ["warranty_end_date", row.end_date ?? null], ["reminder_days_before", row.reminder_days_before ?? null],
    ["snoozed_until", snoozed ? row.snoozed_until : null],
    ["snoozed_for", snoozed ? snoozeKey({ kind: "warranty", warrantyEndDate: rowDueDate(row.end_date) }) : null],
    ["extraction_confirmed_at", row.extraction_confirmed_at ?? null], ["created_at", now], ["updated_at", now],
  ];
  // One transaction: the Item, its Documents (Trash and versions included),
  // the Reminders already scheduled for the end date (logged with no field,
  // as a Warranty's are; a Cost review's stay behind), and the Contract's delete.
  await runSet([
    { statement: `INSERT INTO items (${item.map(([column]) => column).join(", ")}, version) VALUES (${item.map(() => "?").join(", ")}, 1)`, values: item.map(([, value]) => value) },
    { statement: "UPDATE documents SET owner_type = ?, owner_id = ?, version = version + 1 WHERE owner_type = ? AND owner_id = ?", values: ["product", itemId, "contract", id] },
    { statement: "UPDATE reminder_delivery_logs SET owner_type = ?, owner_id = ? WHERE owner_type = ? AND owner_id = ? AND field = ?", values: ["PRODUCT", itemId, "CONTRACT", id, ""] },
    // Out of the retired Category too, so a restored backup doesn't flag it again.
    { statement: "UPDATE contracts SET deleted_at = ?, category = ?, updated_at = ?, version = version + 1 WHERE id = ?", values: [now, "OTHER", now, id] },
    ...linksToRecord("contracts").map(([linkTable, column]) => ({ statement: `UPDATE ${linkTable} SET ${column} = NULL, version = version + 1 WHERE ${column} = ?`, values: [id] })),
  ]);
  await loadData();
  let rescheduled = true;
  if (state.localRemindersEnabled) {
    await syncLocalReminders(false).catch((error) => {
      rescheduled = false;
      console.warn("Reminders not rescheduled:", error?.message);
    });
  }
  state.recordType = "products";
  state.recordFilter = "all";
  state.detail = { type: "products", id: itemId };
  state.detailBack = null;
  state.resultsRoute = null;
  state.backTo = "records";
  // The move is done either way; a failed reschedule must not be hidden by it.
  showStandaloneStatus(rescheduled ? "Moved to items." : "Moved to items, but reminders could not be rescheduled.", rescheduled);
  if (rescheduled) hapticSuccess();
  await render();
}

// The other answer: the Contract stays a Contract, under Other.
async function keepWarrantyContract(id) {
  const row = getRecord("contracts", id);
  if (!row || row.category !== "WARRANTY") return;
  const now = nowIso();
  await run("UPDATE contracts SET category = ?, updated_at = ?, version = version + 1 WHERE id = ?", ["OTHER", now, id]);
  await loadData();
  // The list it was opened from is empty once the last one is answered.
  if (state.recordFilter === "warranty-category" && !cache.contracts.some((contract) => contract.category === "WARRANTY")) state.recordFilter = "all";
  showStandaloneStatus("Kept as a contract, under Other.", true);
  await render();
}

// #1038: the links that point at a record, cleared when it is deleted. The
// web clears the same ones (onDelete: SetNull); the shell can't bring a
// deleted record back, so its delete is the point to do it.
const LINKS_TO_RECORD = {
  properties: [["products", "property_id"], ["contracts", "property_id"]],
  vehicles: [["contracts", "vehicle_id"]],
  products: [["inventory_items", "warranty_product_id"]],
  contracts: [["rental_agreements", "contract_id"]],
};

// Once Items are on, a Property's Warranties are its Items, and no Inventory
// item points at a Warranty any more (#380).
function linksToRecord(type) {
  if (!itemsOn) return LINKS_TO_RECORD[type] ?? [];
  if (type === "products") return [];
  return (LINKS_TO_RECORD[type] ?? []).map(([table, column]) => [table === "products" ? "items" : table, column]);
}

async function softDeleteRecord(type, id) {
  const ownerType = ownerTypeForRecordType(type);
  const docs = docsFor(ownerType, id);
  for (const doc of docs) await trashDocument(doc.id);
  const table = {
    contracts: "contracts",
    products: warrantyTable(),
    vehicles: "vehicles",
    vehicleItems: "vehicle_items",
    properties: "properties",
    homeItems: "home_items",
    rentalAgreements: "rental_agreements",
    rentalStatements: "rental_statements",
    inventoryItems: "inventory_items",
    trips: "trips",
    tripSegments: "trip_segments",
    portfolios: "portfolios",
    holdings: "holdings",
    trades: "trades",
  }[type];
  if (!table) throw new Error("Unsupported record type.");
  await run(`UPDATE ${table} SET deleted_at = ?, updated_at = ?, version = version + 1 WHERE id = ?`, [nowIso(), nowIso(), id]);
  for (const [linkTable, column] of linksToRecord(type)) {
    await run(`UPDATE ${linkTable} SET ${column} = NULL, version = version + 1 WHERE ${column} = ?`, [id]);
  }
  if (type === "vehicles") {
    const items = cache.vehicleItems.filter((item) => item.vehicle_id === id);
    for (const item of items) await softDeleteRecord("vehicleItems", item.id);
  }
  if (type === "properties") {
    const items = cache.homeItems.filter((item) => item.property_id === id);
    for (const item of items) await softDeleteRecord("homeItems", item.id);
    const agreements = cache.rentalAgreements.filter((item) => item.property_id === id);
    for (const agreement of agreements) await softDeleteRecord("rentalAgreements", agreement.id);
    const statements = cache.rentalStatements.filter((item) => item.property_id === id);
    for (const statement of statements) await softDeleteRecord("rentalStatements", statement.id);
  }
  if (type === "trips") {
    const items = cache.tripSegments.filter((item) => item.trip_id === id);
    for (const item of items) await softDeleteRecord("tripSegments", item.id);
  }
  if (type === "portfolios") {
    const items = cache.holdings.filter((item) => item.portfolio_id === id);
    for (const item of items) await softDeleteRecord("holdings", item.id);
    // Trades the Holdings above didn't already take with them.
    const trades = cache.trades.filter((item) => item.portfolio_id === id && !items.some((holding) => holding.id === item.holding_id));
    for (const trade of trades) await softDeleteRecord("trades", trade.id);
  }
  if (type === "holdings") {
    const trades = cache.trades.filter((item) => item.holding_id === id);
    for (const trade of trades) await softDeleteRecord("trades", trade.id);
  }
  if (type === "trades") {
    await recomputeHoldingFromTrades(getRecord("trades", id)?.holding_id);
  }
}

const TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_PURGE_PER_LAUNCH = 20;

// Moves a Document to Trash. Its file and row stay until it's purged (#455).
async function trashDocument(id) {
  await run("UPDATE documents SET deleted_at = ?, version = version + 1 WHERE id = ?", [nowIso(), id]);
}

async function deleteDocument(id) {
  const doc = cache.documents.find((item) => item.id === id);
  if (!doc) return;
  await trashDocument(id);
  await syncDocumentHeads(doc.owner_type, doc.owner_id);
  showStandaloneStatus(`"${doc.filename}" deleted.`, true, { run: () => restoreDocument(id) });
  hapticSuccess();
  await render();
}

// Recently deleted (#488): Documents in Trash, newest first. A Document whose
// record was deleted is listed too, as it is kept for the same 30 days, but it
// can't be restored until the record is (restoreDocument refuses). The days
// left are clamped so a clock behind the data can't promise more than 30.
function trashDaysLeft(doc) {
  const expires = Date.parse(doc.deleted_at) + TRASH_RETENTION_DAYS * DAY_MS;
  const days = Math.ceil((expires - Date.now()) / DAY_MS);
  return Number.isFinite(days) ? Math.min(TRASH_RETENTION_DAYS, Math.max(0, days)) : TRASH_RETENTION_DAYS;
}

function renderTrash(trashed) {
  // #1035: a hidden module's Documents aren't listed, as in filteredDocuments.
  const docs = trashed
    .filter((doc) => recordTypeEnabled(recordTypeForOwnerType(doc.owner_type)))
    .sort((a, b) => String(b.deleted_at).localeCompare(String(a.deleted_at)));
  return `
    <section>
      <p class="muted">Deleted documents are kept for ${TRASH_RETENTION_DAYS} days, then deleted for good. One whose record was also deleted can't be restored here, only deleted.</p>
    </section>
    <h2 class="sr-only">Documents</h2>
    <section class="list" aria-label="Recently deleted documents">
      ${docs.length === 0 ? empty("Nothing recently deleted", `Documents you delete are kept here for ${TRASH_RETENTION_DAYS} days.`) : docs.map(renderTrashedDocument).join("")}
    </section>
  `;
}

function renderTrashedDocument(doc) {
  const owner = getRecord(recordTypeForOwnerType(doc.owner_type), doc.owner_id);
  const days = trashDaysLeft(doc);
  const name = escapeAttr(doc.filename);
  // The shell can't bring a deleted record back, so its Documents can only go.
  return `
    <article class="record-card">
      <h3>${escapeHtml(doc.filename)}</h3>
      <p class="card-meta">${owner ? escapeHtml(ownerLabel(doc)) : `${escapeHtml(typeLabel(doc.owner_type))} · Its record was deleted`}</p>
      <p class="card-meta">Deleted ${escapeHtml(readableTimestamp(doc.deleted_at) ?? "")} · ${days === 0 ? "Will be deleted soon" : `${days} day${days === 1 ? "" : "s"} left`}</p>
      <div class="actions actions-wrap">
        ${owner ? `<button class="secondary" data-restore-document="${escapeAttr(doc.id)}" aria-label="Restore ${name}">Restore</button>` : ""}
        <button class="secondary danger" data-purge-document="${escapeAttr(doc.id)}" aria-label="Delete permanently, ${name}">Delete permanently</button>
      </div>
    </article>
  `;
}

// One restore or permanent delete at a time. A Restore tapped while a purge is
// deleting the file would otherwise race it, so taps are ignored and the
// buttons disabled until it finishes.
let trashBusy = false;

function setTrashBusy(busy) {
  trashBusy = busy;
  mobileView.querySelectorAll("[data-restore-document], [data-purge-document]").forEach((button) => {
    button.disabled = busy;
  });
}

async function showStaleTrashRow() {
  hideStandaloneStatus();
  showStandaloneStatus("Already restored or removed.");
  await render();
}

async function purgeTrashedDocument(id) {
  if (trashBusy) return;
  setTrashBusy(true);
  try {
    const [doc] = await query("SELECT owner_type, owner_id, filename FROM documents WHERE id = ? AND deleted_at IS NOT NULL", [id]);
    if (!doc) {
      await showStaleTrashRow();
      return;
    }
    const confirmed = await confirmAction({
      title: `Permanently delete "${doc.filename}"?`,
      message: "This is the only copy of it on this phone. Its file is removed and it can't be undone.",
      confirmLabel: "Delete permanently",
      destructive: true,
    });
    if (!confirmed) return;
    // The same purge the 30-day cleanup uses: file and row together, chain relinked.
    if (!(await purgeDocument(id))) {
      await showStaleTrashRow();
      return;
    }
    await syncDocumentHeads(doc.owner_type, doc.owner_id);
    hideStandaloneStatus();
    showStandaloneStatus("Deleted permanently.", true);
    hapticSuccess();
    await render();
  } finally {
    setTrashBusy(false);
  }
}

// `fromList`: tapped on the Recently deleted screen, not from an Undo toast.
// Then no earlier Undo is left on the result, and a row that's gone says so.
async function restoreDocument(id, fromList = false) {
  if (trashBusy) return;
  setTrashBusy(true);
  try {
    const [doc] = await query("SELECT owner_type, owner_id, filename, storage_key FROM documents WHERE id = ? AND deleted_at IS NOT NULL", [id]);
    if (!doc) {
      if (fromList || state.route === "trash") await showStaleTrashRow();
      return;
    }
    // A live Document under a deleted record would be unreachable. One filed
    // on an Inventory item belongs to the Item made from it (#380).
    const owner = itemDocumentOwner(doc);
    if (!getRecord(recordTypeForOwnerType(owner.owner_type), owner.owner_id)) {
      throw new Error(`Can't restore "${doc.filename}": the record it belonged to was deleted.`);
    }
    // Never bring back a row whose bytes are gone (e.g. the app was killed
    // between a purge deleting the file and deleting the row): it would be a
    // live Document that can't be opened. It stays in Trash and is purged.
    let present;
    try {
      present = await storedFileExists(doc.storage_key);
    } catch (error) {
      throw new Error(`Can't restore "${doc.filename}" yet: ${error.message}`);
    }
    if (!present) {
      throw new Error(`Can't restore "${doc.filename}": its file is no longer on this phone.`);
    }
    await run("UPDATE documents SET deleted_at = NULL, version = version + 1 WHERE id = ?", [id]);
    await syncDocumentHeads(doc.owner_type, doc.owner_id);
    if (fromList) hideStandaloneStatus();
    showStandaloneStatus("Document restored.", true);
    await render();
  } finally {
    setTrashBusy(false);
  }
}

// is_head is kept in step for older builds that still read it; this build
// works the latest version out from the chain.
async function syncDocumentHeads(ownerType, ownerId) {
  await loadData();
  const owned = docsFor(ownerType, ownerId);
  const latestIds = new Set(latestDocuments(owned).map((doc) => doc.id));
  for (const doc of owned) {
    const expected = latestIds.has(doc.id) ? 1 : 0;
    if (Number(doc.is_head ?? 1) !== expected) {
      await run("UPDATE documents SET is_head = ? WHERE id = ?", [expected, doc.id]);
    }
  }
}

// Deletes a stored file. A file that is already gone is fine; any other
// failure throws, so the row is kept and the delete is retried.
async function deleteStoredFile(storageKey) {
  if (!Filesystem) return;
  try {
    await Filesystem.deleteFile({ directory: FILE_DIRECTORY, path: `${FILE_ROOT}/${storageKey}` });
  } catch (error) {
    if (!/not.?found|does not exist|no such file|enoent/i.test(String(error?.message ?? error))) throw error;
  }
}

// Whether a stored file is still there. A definite "not found" means
// missing. Any other stat error can't prove the file is there, so it throws
// and the Restore is refused with a "try again", instead of guessing
// "present" and bringing back a row with no bytes. No stat on this platform
// counts as present.
async function storedFileExists(storageKey) {
  if (!Filesystem?.stat || !storageKey) return true;
  try {
    await Filesystem.stat({ directory: FILE_DIRECTORY, path: `${FILE_ROOT}/${storageKey}` });
    return true;
  } catch (error) {
    if (/not.?found|does not exist|no such file|enoent/i.test(String(error?.message ?? error))) return false;
    throw new Error("Couldn't check that its file is still on this phone. Try again.");
  }
}

// Deletes a Trash entry's file and row together. It re-reads the row, so the
// chain is relinked from what is saved now, not from a list read earlier.
// The check, the file delete and the row delete are one step at the gate: a
// restore can't run in between and bring the entry back (or put a live
// document's file at its key) only for this to delete it (#226 review).
// Order inside it: file first, then the row in one transaction. If the app
// dies in between, the row is still in Trash with no file: Restore refuses it
// (storedFileExists) and the next purge removes it (a missing file is fine).
async function purgeDocument(id) {
  return withExclusiveDb(async () => {
    const [doc] = await query("SELECT * FROM documents WHERE id = ? AND deleted_at IS NOT NULL", [id]);
    if (!doc) return null;
    // A file an Inbox entry or any other Document row (another version, a
    // duplicate import) still points at stays: only this row goes.
    const inbox = await query("SELECT id FROM inbox_documents WHERE storage_key = ? AND deleted_at IS NULL LIMIT 1", [doc.storage_key]);
    const shared = await query("SELECT id FROM documents WHERE storage_key = ? AND id <> ? LIMIT 1", [doc.storage_key, doc.id]);
    if (inbox.length === 0 && shared.length === 0) await deleteStoredFile(doc.storage_key);
    // The next version now follows this one's older version, so the chain stays whole.
    await runSetLocked([
      // Both only act while the row is still in Trash, so a Restore that got
      // in first leaves the live row and its chain alone.
      { statement: "UPDATE documents SET supersedes_id = ?, version = version + 1 WHERE supersedes_id = ? AND EXISTS (SELECT 1 FROM documents WHERE id = ? AND deleted_at IS NOT NULL)", values: [doc.supersedes_id ?? null, doc.id, doc.id] },
      { statement: "DELETE FROM documents WHERE id = ? AND deleted_at IS NOT NULL", values: [doc.id] },
    ]);
    return doc;
  });
}

// Purges Trash entries past TRASH_RETENTION_DAYS, at most
// MAX_PURGE_PER_LAUNCH a launch, newest first. This is irreversible and the
// device clock is all it has, so it distrusts the clock:
// - A clock more than a day behind the newest timestamp in the database is
//   wrong, so nothing is purged.
// - Time is only trusted up to 30 days past the newest timestamp in the
//   database (the cutoff is min(now - 30 days, newest)). A clock that jumps
//   ahead, however far, can't expire anything saved after the newest
//   activity; it purges only what was already older than it.
async function purgeExpiredTrashedDocuments() {
  const stamps = [...await query("SELECT uploaded_at, deleted_at FROM documents"), ...await query("SELECT uploaded_at, deleted_at FROM inbox_documents")]
    .flatMap((row) => [row.uploaded_at, row.deleted_at])
    .map((value) => Date.parse(value))
    .filter((value) => Number.isFinite(value));
  if (stamps.length === 0) return;
  const newest = stamps.reduce((max, value) => Math.max(max, value), 0);
  const now = Date.now();
  if (now < newest - DAY_MS) return;
  const cutoff = new Date(Math.min(now - TRASH_RETENTION_DAYS * DAY_MS, newest)).toISOString();
  const expired = await query("SELECT * FROM documents WHERE deleted_at IS NOT NULL AND deleted_at < ? ORDER BY uploaded_at DESC LIMIT ?", [cutoff, MAX_PURGE_PER_LAUNCH]);
  const owners = new Map();
  try {
    for (const entry of expired) {
      const purged = await purgeDocument(entry.id);
      if (purged) owners.set(`${purged.owner_type}|${purged.owner_id}`, purged);
    }
  } finally {
    await loadData();
    for (const doc of owners.values()) await syncDocumentHeads(doc.owner_type, doc.owner_id);
  }
}

async function deleteInboxDocument(id, rerender = true) {
  const doc = cache.inboxDocuments.find((item) => item.id === id);
  if (!doc) return;
  const confirmed = !rerender || (await confirmAction({ title: `Delete "${doc.filename}" from inbox?`, confirmLabel: "Delete", destructive: true }));
  if (!confirmed) return;
  // Re-checked at the gate, with the file delete and the row update as one
  // step: the entry must still be live, and a file a document now points at
  // (after a restore, say) stays.
  await withExclusiveDb(async () => {
    const [live] = await query("SELECT storage_key FROM inbox_documents WHERE id = ? AND deleted_at IS NULL", [id]);
    if (!live) return;
    const filed = await query("SELECT id FROM documents WHERE storage_key = ? LIMIT 1", [live.storage_key]);
    if (filed.length === 0) await Filesystem?.deleteFile({ directory: FILE_DIRECTORY, path: `${FILE_ROOT}/${live.storage_key}` }).catch(() => undefined);
    await runLocked("UPDATE inbox_documents SET deleted_at = ?, version = version + 1 WHERE id = ?", [nowIso(), id]);
  });
  if (rerender) {
    showStandaloneStatus("Inbox document deleted.", true);
    hapticSuccess();
    await render();
  }
}

async function fileInboxDocument(form) {
  const doc = cache.inboxDocuments.find((item) => item.id === form.dataset.fileInboxId);
  if (!doc) throw new Error("Inbox document not found.");
  const [ownerType, ownerId] = String(fieldValue(form, "target")).split("|");
  if (!ownerType || !ownerId) throw new Error("Choose a record to file this document to.");
  const matchingHead = duplicateMatchesForInbox(doc).find((item) => item.owner_type === ownerType && item.owner_id === ownerId);
  if (matchingHead) {
    await run("UPDATE documents SET is_head = 0, version = version + 1 WHERE id = ?", [matchingHead.id]);
  }
  await run(
    "INSERT INTO documents (id, owner_type, owner_id, filename, storage_key, mime_type, size, kind, extracted_text, sha256, important, supersedes_id, is_head, uploaded_at, version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 1, ?, 1)",
    [localId("document"), ownerType, ownerId, doc.filename, doc.storage_key, doc.mime_type, doc.size, doc.target_type, doc.extracted_text, doc.sha256, matchingHead ? documentChainTipId(matchingHead.id) : null, nowIso()],
  );
  await run("UPDATE inbox_documents SET deleted_at = ?, version = version + 1 WHERE id = ?", [nowIso(), doc.id]);
}

async function keepInboxDocumentSeparate(id) {
  const doc = cache.inboxDocuments.find((item) => item.id === id);
  if (!doc) return;
  await run("UPDATE inbox_documents SET status = 'NEEDS_REVIEW', version = version + 1 WHERE id = ?", [id]);
  showStandaloneStatus(`Kept "${doc.filename}" as a separate inbox document.`, true);
  await render();
}

async function toggleImportantDocument(id) {
  const doc = cache.documents.find((item) => item.id === id);
  if (!doc) return;
  const next = Number(doc.important ?? 0) === 1 ? 0 : 1;
  await run("UPDATE documents SET important = ?, version = version + 1 WHERE id = ?", [next, id]);
  showStandaloneStatus(next ? "Marked important." : "Removed important flag.", true);
  await render();
}

async function toggleStandaloneModule(moduleKey) {
  if (!DEFAULT_STANDALONE_MODULE_KEYS.includes(moduleKey)) return;
  const enabled = moduleEnabled(moduleKey);
  const next = enabled
    ? state.enabledStandaloneModules.filter((key) => key !== moduleKey)
    : [...state.enabledStandaloneModules, moduleKey].filter((key, index, values) => values.indexOf(key) === index);
  state.enabledStandaloneModules = DEFAULT_STANDALONE_MODULE_KEYS.filter((key) => next.includes(key));
  await saveStandaloneModuleSettings();
  if (!recordTypeEnabled(state.recordType)) {
    state.recordType = "contracts";
    state.recordFilter = "all";
  }
  if (state.detail && !recordTypeEnabled(state.detail.type)) {
    state.route = "records";
    state.detail = null;
    state.detailBack = null;
  }
  showStandaloneStatus(`${OPTIONAL_MODULES.find((module) => module.key === moduleKey)?.title ?? "Module"} ${enabled ? "hidden" : "shown"}.`, true);
  await render();
}

function costReviewOptions() {
  const current = state.costReview?.intervalMonths ?? null;
  const months = [...new Set([...COST_REVIEW_CHOICES, ...(current ? [current] : [])])].sort((a, b) => a - b);
  const option = (value, label) => `<option value="${value}"${String(current ?? "off") === String(value) ? " selected" : ""}>${label}</option>`;
  return [option("off", "Off"), ...months.map((count) => option(count, `${count} months`))].join("");
}

// #243 - saves the Cost review setting, as the web's saveCostReviewSetting:
// switching them on, or choosing a shorter interval, counts never-reviewed
// Contracts from today.
async function saveCostReviewSetting(form) {
  const choice = String(fieldValue(form, "costReviewMonths") ?? "");
  const months = Number(choice);
  if (choice !== "off" && !(Number.isInteger(months) && months >= 1 && months <= MAX_COST_REVIEW_MONTHS)) {
    throw new Error("Choose Off, or a whole number of months from 1 to 120.");
  }
  const before = state.costReview;
  await prefSet(COST_REVIEW_MONTHS_KEY, choice);
  if (choice !== "off" && (!before || months < before.intervalMonths)) await prefSet(COST_REVIEW_SINCE_KEY, localTermToday());
  state.costReview = await loadCostReviewSetting();
  await afterCostReviewChange(choice === "off" ? "Cost reviews switched off" : "Cost reviews saved");
}

// Reschedules device reminders after a Cost review write, then says `done`.
async function afterCostReviewChange(done, action = null) {
  let rescheduled = true;
  if (state.localRemindersEnabled) {
    await syncLocalReminders(false).catch((error) => {
      rescheduled = false;
      console.warn("Reminders not rescheduled:", error?.message);
    });
  }
  showStandaloneStatus(rescheduled ? `${done}.` : `${done}, but reminders could not be rescheduled.`, rescheduled, action);
  if (rescheduled) hapticSuccess();
  await render();
}

// #243 - "Still needed": the Contract's next Cost review is the interval from
// today. The toast offers Undo in case of a slip, which puts back the review
// it had (or none).
async function markContractStillNeeded(id) {
  const [row] = await query("SELECT last_cost_review_at, last_cost_review_by, updated_at, version FROM contracts WHERE id = ? AND deleted_at IS NULL", [id]);
  if (!row) throw new Error("That contract no longer exists.");
  const before = { last_cost_review_at: row.last_cost_review_at ?? null, last_cost_review_by: row.last_cost_review_by ?? null, updated_at: row.updated_at, version: row.version };
  const today = localTermToday();
  // An edit here, unlike on the web: the newer version is what lets a Merge
  // restore keep the answer.
  await run("UPDATE contracts SET last_cost_review_at = ?, last_cost_review_by = ?, updated_at = ?, version = version + 1 WHERE id = ?", [today, costReviewer(), nowIso(), id]);
  // Answered again on the same day: there is no earlier answer to go back to.
  const undo = before.last_cost_review_at === today ? null : { run: () => undoContractStillNeeded(id, today, before) };
  await afterCostReviewChange("Marked as still needed", undo);
}

// Who answered: the name on this phone's profile, once one has been set.
function costReviewer() {
  const name = String(cache.profile?.display_name ?? "").trim();
  return name && name !== "Hearth standalone" ? name : null;
}

// Puts the Contract back as it was before the answer, version and all, so a
// slip and its Undo don't count as two edits. Refused once anything else has
// changed it.
async function undoContractStillNeeded(id, answered, before) {
  const [row] = await query("SELECT last_cost_review_at, version FROM contracts WHERE id = ? AND deleted_at IS NULL", [id]);
  if (!row || row.last_cost_review_at !== answered || Number(row.version) !== Number(before.version) + 1) throw new Error("That review can't be undone any more.");
  await run("UPDATE contracts SET last_cost_review_at = ?, last_cost_review_by = ?, updated_at = ?, version = ? WHERE id = ?", [before.last_cost_review_at, before.last_cost_review_by, before.updated_at, before.version, id]);
  await afterCostReviewChange("Cost review is due again");
}

// The other answer to a Cost review: the Contract is no longer needed.
async function cancelContract(id) {
  const row = getRecord("contracts", id);
  if (!row) return;
  const confirmed = await confirmAction({ title: `Mark "${recordTitle("contracts", row)}" as cancelled?`, message: "It stops reminding you and no longer counts toward spending.", confirmLabel: "Mark as cancelled" });
  if (!confirmed) return;
  await run("UPDATE contracts SET status = ?, updated_at = ?, version = version + 1 WHERE id = ?", ["CANCELLED", nowIso(), id]);
  await afterCostReviewChange("Marked as cancelled");
}

// #536 — saves the household default Reminder thresholds and, with device
// reminders on, reschedules them. Blank resets it to 30,14,7,1.
async function saveDefaultReminderDays(form) {
  const text = String(fieldValue(form, "defaultReminderDays") ?? "").trim();
  const days = text === "" ? DEFAULT_REMINDER_DAYS : normaliseDefaultReminderDays(text);
  if (days == null) throw new Error("Default reminder thresholds must be whole numbers of days, comma-separated.");
  await prefSet(DEFAULT_REMINDER_DAYS_KEY, days);
  state.defaultReminderDays = days;
  let rescheduled = true;
  if (state.localRemindersEnabled) {
    await syncLocalReminders(false).catch((error) => {
      rescheduled = false;
      showStandaloneStatus(`Default saved, but reminders could not be rescheduled: ${error?.message || "unknown error"}`);
    });
  }
  if (rescheduled) {
    showStandaloneStatus("Default reminder thresholds saved.", true);
    hapticSuccess();
  }
  await render();
}

async function saveLocalProfile(form) {
  const displayName = valueOrNull(fieldValue(form, "displayName")) ?? "Hearth standalone";
  const currency = currencyOrDefault(fieldValue(form, "defaultCurrency")).slice(0, 6);
  const now = nowIso();
  await run(
    "INSERT OR REPLACE INTO local_profile (id, display_name, default_currency, created_at, updated_at, version) VALUES (?, ?, ?, COALESCE((SELECT created_at FROM local_profile WHERE id = ?), ?), ?, COALESCE((SELECT version FROM local_profile WHERE id = ?), 0) + 1)",
    ["local", displayName, currency, "local", now, now, "local"],
  );
  showStandaloneStatus("Local profile saved.", true);
  hapticSuccess();
  await render();
}

// #353 — Renew, hand-ported from src/lib/contractTerms.ts and
// renewContractCommand (src/lib/commands/contracts.ts): the current Term's
// dates and cost are kept as a contract_terms row and the new Term's are
// written onto the contract, in one transaction. A fixed-term Contract is
// meant to end, a Cancelled one is reactivated first, and one with no end
// date has no Term to continue from, so none of them offers Renew.
function renewalRefusal(row) {
  if (!row) return "Contract not found.";
  if (row.status !== "ACTIVE") return "A cancelled contract can't be renewed. Mark it as active first.";
  if (row.renewal_type === "FIXED_TERM") return "A fixed-term contract ends rather than renews.";
  if (!validTermDay(row.end_date)) return "Set the contract's end date before renewing it.";
  return null;
}

function canRenewContract(row) {
  return renewalRefusal(row) === null;
}

function termDayParts(day) {
  const [year, month, date] = String(day).slice(0, 10).split("-").map(Number);
  return { year, month, date };
}

function termDayString(year, month, date) {
  return `${year}-${String(month).padStart(2, "0")}-${String(date).padStart(2, "0")}`;
}

function termAddDays(day, days) {
  const { year, month, date } = termDayParts(day);
  const moved = new Date(Date.UTC(year, month - 1, date + days));
  return termDayString(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

function termAddMonths(day, months) {
  const { year, month, date } = termDayParts(day);
  const index = year * 12 + (month - 1) + months;
  const newYear = Math.floor(index / 12);
  const newMonth = (index % 12) + 1;
  const lastDay = new Date(Date.UTC(newYear, newMonth, 0)).getUTCDate();
  return termDayString(newYear, newMonth, Math.min(date, lastDay));
}

function validTermDay(value) {
  const text = String(value ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) ? text : null;
}

// Today on this phone, as YYYY-MM-DD (daysUntil counts in the same day).
function localTermToday() {
  const now = new Date();
  return termDayString(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

// The next Term starts the day after the current end date and lasts as long
// as the current one: whole months stay whole months, anything else is kept
// in days, and with no start date a year is assumed. `rollForwardTo` (today,
// for an auto-renewing Contract) skips whole Terms until the end date is on
// or after that day.
function nextTermDates(row, rollForwardTo = null) {
  const end = validTermDay(row?.end_date);
  if (!end) return { startDate: "", endDate: "" };
  const nextStart = termAddDays(end, 1);
  const start = validTermDay(row?.start_date);
  let months = null;
  if (!start || start > end) {
    months = 12;
  } else {
    const from = termDayParts(start);
    const to = termDayParts(nextStart);
    const between = (to.year - from.year) * 12 + (to.month - from.month);
    if (from.date === to.date && between > 0) months = between;
  }
  const lengthDays = start ? Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) : 0;
  const term = (k) => {
    if (months) {
      return { startDate: termAddMonths(nextStart, months * k), endDate: termAddDays(termAddMonths(nextStart, months * (k + 1)), -1) };
    }
    const termStart = termAddDays(nextStart, (lengthDays + 1) * k);
    return { startDate: termStart, endDate: termAddDays(termStart, lengthDays) };
  };
  let k = 0;
  while (rollForwardTo && k < 10000 && term(k).endDate < rollForwardTo) k += 1;
  return term(k);
}

// How much `current` costs against `previous`, as a fraction, or null when
// they can't be compared (a missing or zero cost, another currency, or
// another billing frequency).
function termCostChange(current, previous) {
  if (!current || !previous) return null;
  if (current.cost == null || previous.cost == null || current.cost === "" || previous.cost === "") return null;
  const now = Number(current.cost);
  const before = Number(previous.cost);
  if (!Number.isFinite(now) || !Number.isFinite(before) || before <= 0) return null;
  if ((current.currency || "AUD") !== (previous.currency || "AUD")) return null;
  if ((current.billing_frequency || null) !== (previous.billing_frequency || null)) return null;
  return (now - before) / before;
}

function formatTermCostChange(change) {
  const percent = Math.round(change * 100);
  if (percent === 0) return "Same as prior term";
  return `${percent > 0 ? "+" : "−"}${Math.abs(percent)}% vs prior term`;
}

// Newest first.
function contractTerms(contractId) {
  return cache.contractTerms.filter((term) => term.contract_id === contractId);
}

function contractCostChangeText(row) {
  const change = termCostChange(row, contractTerms(row.id)[0]);
  return change == null ? null : formatTermCostChange(change);
}

// The contract's documents no earlier Term has: what could be the paperwork
// for the Term being kept.
function termDocumentCandidates(contractId) {
  const linked = new Set(contractTerms(contractId).map((term) => term.document_id).filter(Boolean));
  return docsFor("contract", contractId)
    .filter((doc) => !linked.has(doc.id))
    .sort((a, b) => String(b.uploaded_at).localeCompare(String(a.uploaded_at)));
}

// Policies and agreements first, then uncategorised, then the rest; newest
// first within each.
function pickTermDocument(candidates) {
  const rank = (doc) => (["POLICY", "RENTAL_AGREEMENT"].includes(doc.kind) ? 0 : !doc.kind || doc.kind === "OTHER" ? 1 : 2);
  const [best] = [...candidates].sort((a, b) => rank(a) - rank(b) || String(b.uploaded_at).localeCompare(String(a.uploaded_at)));
  return best?.id ?? null;
}

function renderPreviousTerms(contractId) {
  const terms = contractTerms(contractId);
  if (terms.length === 0) return "";
  return `
    <section class="card form-card">
      <div class="section-title">
        <h2>Previous terms</h2>
      </div>
      <div class="list">
        ${terms.map((term, index) => {
          const change = termCostChange(term, terms[index + 1]);
          const doc = term.document_id ? cache.documents.find((item) => item.id === term.document_id) : null;
          const meta = [
            costPerPeriod(money(term.cost, term.currency), term.billing_frequency) ?? "No cost",
            change == null ? null : formatTermCostChange(change),
          ].filter(Boolean).join(" · ");
          return `
            <article class="record-card">
              <h3>${escapeHtml(`${readableDate(term.start_date) ?? "—"} – ${readableDate(term.end_date) ?? "—"}`)}</h3>
              <p class="card-meta">${escapeHtml(meta)}</p>
              ${doc ? `<div class="actions"><button class="secondary" data-open-document="${escapeAttr(doc.id)}">Open ${escapeHtml(doc.filename)}</button></div>` : ""}
            </article>
          `;
        }).join("")}
      </div>
    </section>
  `;
}

function renderContractRenewalForm(row) {
  if (!row) return empty("Record not found", "It may have been removed.");
  const today = localTermToday();
  const next = nextTermDates(row, row.renewal_type === "AUTO_RENEW" ? today : null);
  const candidates = termDocumentCandidates(row.id);
  const picked = pickTermDocument(candidates);
  return `
    <form class="form-card" data-save-type="contractRenewal" data-id="${escapeAttr(row.id)}">
      <h2>Renew ${escapeHtml(recordTitle("contracts", row))}</h2>
      <p class="muted">Current term: ${escapeHtml(readableDate(row.start_date) ?? "—")} – ${escapeHtml(readableDate(row.end_date) ?? "—")}, ${escapeHtml(costPerPeriod(money(row.cost, row.currency), row.billing_frequency) ?? "no cost")}. It's kept under Previous terms once you renew.</p>
      <div class="field-grid">
        <label>New start date<input name="startDate" type="date" value="${escapeAttr(next.startDate)}" /></label>
        <label>New end date<input name="endDate" type="date" value="${escapeAttr(next.endDate)}" data-today="${escapeAttr(today)}" required /></label>
        <p class="muted" data-end-date-passed ${next.endDate && next.endDate < today ? "" : "hidden"}>This date has already passed, so the contract will still need attention after renewing.</p>
        <label>New cost<input name="cost" type="number" min="0" step="${amountStep(row.currency, row.cost)}" data-amount value="${escapeAttr(moneyInputValue(row.cost, row.currency))}" /></label>
        ${candidates.length >= 2 ? `<label>Paperwork for the term being kept<select name="termDocumentId">
          ${candidates.map((doc) => `<option value="${escapeAttr(doc.id)}" ${doc.id === picked ? "selected" : ""}>${escapeHtml(doc.filename)}</option>`).join("")}
          <option value="">None</option>
        </select></label>` : ""}
      </div>
      ${documentFileInput()}
      <div class="actions">
        <button type="submit">Renew</button>
        <button type="button" class="secondary" data-cancel-form>Cancel</button>
      </div>
    </form>
  `;
}

async function renewContract(form) {
  const submit = form.querySelector('button[type="submit"]');
  // A double tap mustn't add two Terms.
  if (submit?.disabled) return;
  if (submit) submit.disabled = true;
  try {
    const id = form.dataset.id;
    // Re-read what's saved now, not the copy the form was drawn from.
    const [row] = await query("SELECT id, status, renewal_type, start_date, end_date, cost, currency, billing_frequency FROM contracts WHERE id = ? AND deleted_at IS NULL", [id]);
    const refusal = renewalRefusal(row);
    if (refusal) throw new Error(refusal);
    const startDate = valueOrNull(fieldValue(form, "startDate"));
    const endDate = valueOrNull(fieldValue(form, "endDate"));
    if (!endDate) throw new Error("Enter the new end date.");
    if (startDate && endDate < startDate) throw new Error("End date can't be before the start date.");
    if (endDate <= validTermDay(row.end_date)) throw new Error("The new end date must be after the current one.");
    const candidates = termDocumentCandidates(id);
    const chosen = form.elements.namedItem("termDocumentId");
    let documentId = pickTermDocument(candidates);
    if (chosen && "value" in chosen) {
      documentId = chosen.value || null;
      if (documentId && !candidates.some((doc) => doc.id === documentId)) throw new Error("That document can't be linked to the term being kept.");
    }
    const now = nowIso();
    await runSet([
      {
        statement: "INSERT INTO contract_terms (id, contract_id, start_date, end_date, cost, currency, billing_frequency, document_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        values: [localId("term"), id, row.start_date ?? null, row.end_date ?? null, row.cost ?? null, row.currency || defaultCurrency(), row.billing_frequency ?? null, documentId, now],
      },
      {
        statement: "UPDATE contracts SET start_date = ?, end_date = ?, cost = ?, updated_at = ?, version = version + 1 WHERE id = ?",
        values: [startDate, endDate, amountOrNull(form, "cost", row.currency), now, id],
      },
    ]);
    await maybeStoreFormFile(form, "contract", id);
  } catch (error) {
    if (submit) submit.disabled = false;
    throw error;
  }
}

function renderSnoozeForm(type, id) {
  const row = getRecord(type, id);
  if (!row) return empty("Record not found", "It may have been removed.");
  const preset = ({ days, label }) => `<button type="button" class="secondary" data-snooze-days="${days}">${escapeHtml(label)}</button>`;
  return `
    <form class="form-card" data-snooze-form="${escapeAttr(type)}" data-id="${escapeAttr(id)}">
      <h2>Snooze ${escapeHtml(recordTitle(type, row))}</h2>
      <p class="muted">It leaves Needs attention and its reminders pause until then. Renewing it or changing its dates ends the snooze.</p>
      <div class="actions">${SNOOZE_PRESETS.map(preset).join("")}</div>
      <div class="field-grid">
        <label>Or until a date<input name="until" type="date" /></label>
      </div>
      <div class="actions">
        <button type="submit">Snooze until date</button>
        <button type="button" class="secondary" data-cancel-form>Cancel</button>
      </div>
    </form>
  `;
}

// Why `until` can't be the day a Snooze ends, as on the web, or null.
function snoozeRefusal(until, today) {
  if (!until) return "Choose a date.";
  const days = dueDaysBetween(today, until);
  if (days < 1) return "Choose a day after today.";
  if (days > MAX_SNOOZE_DAYS) return `A snooze can run for a year at most (until ${readableDate(dueAddDays(today, MAX_SNOOZE_DAYS))}).`;
  return null;
}

// Snoozes the record until that day, or ends its Snooze when `until` is null.
// Not an edit, as on the web: updated_at and version stay as they are.
async function writeSnooze(type, id, until) {
  const table = type === "products" ? warrantyTable() : type;
  const [row] = await query(`SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NULL`, [id]);
  if (!row) throw new Error("That record no longer exists.");
  const key = until ? snoozeKey(dueRecordFor(type, row)) : null;
  await run(`UPDATE ${table} SET snoozed_until = ?, snoozed_for = ? WHERE id = ?`, [until, key, id]);
  if (!state.localRemindersEnabled) return true;
  return syncLocalReminders(false).then(() => true, (error) => {
    console.warn("Reminders not rescheduled:", error?.message);
    return false;
  });
}

async function snoozeFromForm(form, until) {
  const refusal = snoozeRefusal(until, localTermToday());
  if (refusal) throw new Error(refusal);
  const rescheduled = await writeSnooze(form.dataset.snoozeForm, form.dataset.id, until);
  const done = `Snoozed until ${readableDate(until)}`;
  showStandaloneStatus(rescheduled ? `${done}.` : `${done}, but reminders could not be rescheduled.`, rescheduled);
  state.route = state.backTo ?? "dashboard";
  state.form = null;
  await render();
}

async function unsnoozeRecord(type, id) {
  const rescheduled = await writeSnooze(type, id, null);
  showStandaloneStatus(rescheduled ? "Snooze ended." : "Snooze ended, but reminders could not be rescheduled.", rescheduled);
  await render();
}

async function confirmDetails(type, id) {
  const table = type === "contracts" ? "contracts" : type === "products" ? warrantyTable() : null;
  if (!table) return;
  const confirmedAt = nowIso();
  await run(`UPDATE ${table} SET extraction_pending = 0, extraction_confirmed_at = ?, updated_at = ?, version = version + 1 WHERE id = ?`, [confirmedAt, confirmedAt, id]);
  if (state.localRemindersEnabled) {
    await syncLocalReminders(false).catch((error) => showStandaloneStatus(error.message || "Details confirmed, but reminders could not be rescheduled."));
  }
  showStandaloneStatus("Details confirmed.", true);
  await render();
}

async function copyValue(value) {
  forgetBackupPasswordClipboard();
  if (!value) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
    }
  } catch {
    // Some WebView/test contexts expose clipboard but reject writes without a
    // transient permission grant. The visible value is still selectable, so the
    // action should not break the screen.
  }
  showStandaloneStatus("Copied.", true);
}

async function openDocument(id) {
  const doc = cache.documents.find((item) => item.id === id);
  await openStoredDocument(doc);
}

async function openInboxDocument(id) {
  const doc = cache.inboxDocuments.find((item) => item.id === id);
  await openStoredDocument(doc);
}

async function openStoredDocument(doc) {
  if (!doc) return;
  if (!Filesystem) throw new Error("Native file storage bridge unavailable.");
  const result = await Filesystem.readFile({ directory: FILE_DIRECTORY, path: `${FILE_ROOT}/${doc.storage_key}` });
  const blob = base64ToBlob(String(result.data ?? ""), safeDocumentMimeType(doc.mime_type));
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank");
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function base64ToBlob(base64, mimeType) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: mimeType });
}

function goBack() {
  clearPendingBackupPassword();
  if (state.route === "form") {
    state.route = state.backTo ?? "records";
    state.form = null;
  } else if (state.route === "detail") {
    if (state.backTo === "detail" && state.detailBack) {
      state.route = "detail";
      state.detail = state.detailBack;
      state.detailBack = null;
    } else {
      // "detail" here is left over from editing this record or opening one linked from it.
      state.route = state.resultsRoute ?? (state.backTo === "detail" ? "records" : state.backTo) ?? "records";
      state.detail = null;
      state.detailBack = null;
      state.resultsRoute = null;
      state.backTo = null;
    }
  } else if (isSecondaryRoute(state.route)) {
    state.route = state.backTo ?? (state.route === "more" ? "dashboard" : "more");
    state.backTo = null;
  }
  render().catch((error) => showStandaloneStatus(error.message || "Could not go back."));
}

function routeTo(route) {
  const previousRoute = state.route;
  state.route = route;
  state.detail = null;
  state.detailBack = null;
  state.resultsRoute = null;
  state.form = null;
  // Leaving Settings ends the save-your-password step: it is shown only once.
  clearPendingBackupPassword();
  if (route === "trash") hideStandaloneStatus();
  state.backTo = isSecondaryRoute(route) ? (previousRoute === "more" || (route === "trash" && ["documents", "settings"].includes(previousRoute)) ? previousRoute : "dashboard") : null;
  render().catch((error) => showStandaloneStatus(error.message || "Could not open screen."));
}

function openForm(type, id = "", parentId = "", defaultCategory = "") {
  if (!recordTypeEnabled(type)) {
    showStandaloneStatus(`${typeLabel(type)} is hidden. Show it again from Settings first.`);
    return;
  }
  state.form = { type, id: id || null, parentId: parentId || null, defaultCategory: defaultCategory || null };
  state.formDirty = false;
  state.detailBack = null;
  state.backTo = state.route === "detail" ? "detail" : state.route;
  state.route = "form";
  render().catch((error) => showStandaloneStatus(error.message || "Could not open form."));
}

function openSnoozeForm(type, id) {
  openForm("snooze", id);
  state.form.recordType = type;
}

$("choose-standalone").addEventListener("click", async () => {
  try {
    await openStandalone();
  } catch (error) {
    showStandaloneOpenFailure(error);
  }
});

$("currency-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.target.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await saveFirstCurrency();
  } catch (error) {
    showStatus(currencyScreen.hidden ? standaloneStatus : $("currency-status"), error.message || "Could not save the currency.");
  } finally {
    button.disabled = false;
  }
});

$("choose-connected").addEventListener("click", async () => {
  await openConnected();
});

$("paywall-retry-button").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await openStandalone();
  } finally {
    button.disabled = false;
  }
});

$("paywall-buy-button").addEventListener("click", (event) =>
  unlockFromPaywall(event.currentTarget, {
    step: "buy",
    busy: "Processing purchase…",
    locked: "Purchase completed, but standalone mode is still locked. Try Restore purchases.",
    failed: "The purchase didn't finish. Try again, or tap Restore purchases if you were charged.",
    unlock: purchaseStandaloneUnlock,
  }),
);

$("paywall-restore-button").addEventListener("click", (event) =>
  unlockFromPaywall(event.currentTarget, {
    step: "restore",
    busy: "Restoring purchases…",
    locked: "No previous purchase found for this account.",
    failed: "Couldn't restore purchases. Check your internet connection and try again.",
    unlock: restoreStandalonePurchase,
  }),
);

backButton.addEventListener("click", goBack);

// #950: WebKit only applies :active to a touched element when the page
// listens for touches.
document.addEventListener("touchstart", () => undefined, { passive: true });

async function backToModeScreen() {
  await prefRemove(MODE_KEY);
  show("mode");
  await clearDueSummary();
}

document.querySelectorAll("[data-reset-mode]").forEach((button) => {
  button.addEventListener("click", backToModeScreen);
});

// #833: Android's Back button or gesture does what the on-screen Back does,
// and leaves the app from a screen without one. Without a listener the App
// plugin ignores Back here, as these screens add no web history. iOS never
// sends this, and a connected server's pages keep their own history.
AppLifecycle?.addListener?.("backButton", () => {
  if (!httpWarningScreen.hidden) {
    cancelHttpWarning();
  } else if (!connectedScreen.hidden || !paywallScreen.hidden || !currencyScreen.hidden) {
    backToModeScreen().catch(() => undefined);
  } else if (!standaloneScreen.hidden && hasBack(state.route)) {
    goBack();
  } else {
    AppLifecycle.minimizeApp().catch(() => undefined);
  }
});

// #733: the native ServerConfig plugin rejects with exactly "Cancelled" when
// the person turns down one of its dialogs.
function isNativeCancel(error) {
  return String(error?.message ?? "") === "Cancelled";
}

	$("connect-form").addEventListener("submit", async (event) => {
	  event.preventDefault();
	  $("try-http-btn").hidden = true;
	  try {
	    const url = normalizeUrl($("server-url").value);
	    if (await stopForHttpWarning(url)) return;
	    showStatus(connectedStatus, `Connecting to ${url}...`, true);
	    // #781: saving rebuilds the native web view, and the new page connects in
	    // autoConnectIfSaved(). This page must not record an attempt or navigate
	    // too: the new one would take that attempt for a failed load.
	    await ServerConfig.setServerUrl({ url });
	  } catch (error) {
	    // #799: nothing was saved, so the next try asks again.
	    await prefRemove(HTTP_PASS_KEY).catch(() => undefined);
	    // #712 review: turning down the native "Switch Hearth server?" prompt
	    // isn't an error.
	    // #733: both platforms reject a cancel with exactly "Cancelled"; any
	    // other message is a real error, even one that contains the word.
	    if (isNativeCancel(error)) {
	      showStatus(connectedStatus, "Server not changed.", true);
	      return;
	    }
	    showStatus(connectedStatus, error.message || "Could not connect.");
	  }
	});

$("try-http-btn").addEventListener("click", () => {
  const http = httpAlternative(normalizeUrl($("server-url").value));
  if (http) $("server-url").value = http;
  $("connect-form").requestSubmit();
});
// The offer is for the address that failed, not for one typed since.
$("server-url").addEventListener("input", () => {
  $("try-http-btn").hidden = true;
});

$("http-warning-cancel").addEventListener("click", cancelHttpWarning);
$("http-warning-accept").addEventListener("click", () => {
  acceptHttpWarning().catch((error) => {
    show("connected");
    showStatus(connectedStatus, error.message || "Could not connect.");
  });
});

$("import-cert-btn").addEventListener("click", async () => {
  if (!ServerConfig) return;
  try {
    const result = await ServerConfig.importClientCertificate();
    showStatus(connectedStatus, result?.label ? `Imported certificate: ${result.label}` : "Certificate imported.", true);
  } catch (error) {
    if (error?.message && !isNativeCancel(error)) showStatus(connectedStatus, error.message);
  }
});

document.querySelectorAll(".nav-item").forEach((button) => {
  button.addEventListener("click", () => {
    if (button.dataset.recordType) {
      state.recordType = button.dataset.recordType;
      state.recordFilter = "all";
    }
    routeTo(button.dataset.nav);
  });
});

// The backup password field: shown while focused, masked otherwise and
// whenever Hearth goes to the background (before the app-switcher snapshot).
mobileView.addEventListener("focusin", (event) => {
  if (event.target.matches?.("[data-backup-password-value]")) event.target.type = "text";
});
mobileView.addEventListener("focusout", (event) => {
  if (event.target.matches?.("[data-backup-password-value]")) event.target.type = "password";
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") maskBackupPasswordFields();
});
window.addEventListener("blur", maskBackupPasswordFields);
Plugins.App?.addListener?.("appStateChange", ({ isActive }) => {
  if (!isActive) maskBackupPasswordFields();
});

mobileView.addEventListener("click", async (event) => {
  // A tap is when a WebView allows a clipboard write: finish clearing a
  // copied backup password whose minute is up.
  clearBackupPasswordClipboard().catch(() => undefined);
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.scanDocument !== undefined) {
    // One scanner at a time: a second tap while the camera opens is ignored.
    if (button.disabled) return;
    button.disabled = true;
    try {
      await scanIntoForm(button.closest("form")).catch((error) => showStandaloneStatus(error.message || "Could not scan."));
    } finally {
      button.disabled = false;
    }
    return;
  }
  if (button.dataset.useWarrantyEnd) {
    const form = button.closest("form");
    form.elements.namedItem("warrantyEndDate").value = button.dataset.useWarrantyEnd;
    state.formDirty = true;
    updateReminderNotes(form);
    updateWarrantyLength(form);
    return;
  }
  if (button.dataset.readDocumentText) {
    button.disabled = true;
    await readStoredDocumentText(button.dataset.readDocumentText).catch((error) => showStandaloneStatus(error.message || "Could not read text."));
    button.disabled = false;
    return;
  }
  if (button.dataset.nav) {
    if (button.dataset.recordType) {
      state.recordType = button.dataset.recordType;
      state.recordFilter = button.dataset.recordFilter || "all";
    }
    routeTo(button.dataset.nav);
    return;
  }
  if (button.dataset.importInbox !== undefined) {
    state.documentFilter = "inbox";
    routeTo("documents");
    return;
  }
  if (button.dataset.recordType) {
    state.recordType = button.dataset.recordType;
    state.recordFilter = "all";
    await render();
    return;
  }
  if (button.dataset.recordFilter) {
    state.recordFilter = button.dataset.recordFilter;
    await render();
    return;
  }
  if (button.dataset.documentFilter) {
    state.documentFilter = button.dataset.documentFilter;
    await render();
    return;
  }
  if (button.dataset.formType) {
    openForm(button.dataset.formType, button.dataset.id, button.dataset.parentId, button.dataset.defaultCategory);
    return;
  }
  if (button.dataset.openRecord) {
    if (!recordTypeEnabled(button.dataset.openRecord)) {
      showStandaloneStatus(`${typeLabel(button.dataset.openRecord)} is hidden. Show it again from Settings first.`);
      await render();
      return;
    }
    const previous = state.route;
    const previousDetail = state.detail;
    state.route = "detail";
    state.detail = { type: button.dataset.openRecord, id: button.dataset.id };
    state.detailBack = previous === "detail" && previousDetail ? previousDetail : null;
    if (previous !== "detail") state.resultsRoute = ["search", "assistant"].includes(previous) ? previous : null;
    state.backTo = previous === "detail" && previousDetail ? "detail" : "records";
    await render();
    return;
  }
  if (button.dataset.archiveRecord) {
    await setRecordArchived(button.dataset.archiveRecord, button.dataset.id, button.dataset.archived === "1");
    return;
  }
  if (button.dataset.deleteRecord) {
    await deleteRecord(button.dataset.deleteRecord, button.dataset.id).catch((error) => showStandaloneStatus(error.message || "Could not delete it."));
    return;
  }
  if (button.dataset.openDocument) {
    await openDocument(button.dataset.openDocument).catch((error) => showStandaloneStatus(error.message || "Could not open document."));
    return;
  }
  if (button.dataset.openInboxDocument) {
    await openInboxDocument(button.dataset.openInboxDocument).catch((error) => showStandaloneStatus(error.message || "Could not open document."));
    return;
  }
  if (button.dataset.restoreDocument) {
    await restoreDocument(button.dataset.restoreDocument, true).catch((error) => {
      hideStandaloneStatus();
      showStandaloneStatus(error?.message || "Could not restore.");
    });
    return;
  }
  if (button.dataset.purgeDocument) {
    await purgeTrashedDocument(button.dataset.purgeDocument).catch((error) => {
      hideStandaloneStatus();
      showStandaloneStatus(error?.message || "Could not delete.");
    });
    return;
  }
  if (button.dataset.deleteDocument) {
    await deleteDocument(button.dataset.deleteDocument);
    return;
  }
  if (button.dataset.deleteInboxDocument) {
    await deleteInboxDocument(button.dataset.deleteInboxDocument).catch((error) => showStandaloneStatus(error.message || "Could not delete it."));
    return;
  }
  if (button.dataset.toggleImportantDocument) {
    await toggleImportantDocument(button.dataset.toggleImportantDocument);
    return;
  }
  if (button.dataset.keepInboxSeparate) {
    await keepInboxDocumentSeparate(button.dataset.keepInboxSeparate);
    return;
  }
  if (button.dataset.toggleStandaloneModule) {
    await toggleStandaloneModule(button.dataset.toggleStandaloneModule);
    return;
  }
  if (button.dataset.copyValue) {
    await copyValue(button.dataset.copyValue);
    return;
  }
  if (button.dataset.copyBackupPassword !== undefined) {
    try {
      await copyBackupPassword(state.pendingBackupPassword ?? "");
      scheduleBackupPasswordClipboardClear();
      maskBackupPasswordFields();
      showStandaloneStatus("Password copied. Paste it into your password manager; Hearth clears the clipboard after a minute.", true);
    } catch {
      const field = document.querySelector("[data-backup-password-value]");
      if (field) {
        field.type = "text";
        field.select();
      }
      showStandaloneStatus("Couldn't copy automatically: the password is selected, copy it from there.");
    }
    return;
  }
  if (button.dataset.continueBackupExport !== undefined) {
    const password = state.pendingBackupPassword;
    if (!password || state.backupExportRunning) return;
    state.backupExportRunning = true;
    await render();
    let shared = false;
    try {
      shared = await exportAndShareBackup(password, password, state.pendingBackupName ?? undefined);
    } catch (error) {
      showStandaloneStatus(`${error.message || "Could not export the backup."} Try again to make it with the same password.`);
    } finally {
      state.backupExportRunning = false;
    }
    if (shared) clearPendingBackupPassword();
    else if (state.pendingBackupPassword) state.backupExportFailed = true;
    await render();
    return;
  }
  if (button.dataset.cancelBackupExport !== undefined) {
    clearPendingBackupPassword();
    showStandaloneStatus("Backup not made.");
    await render();
    return;
  }
  if (button.dataset.clearUnreadableRestore !== undefined) {
    await handleUnreadableRestoreJournal();
    await render();
    return;
  }
  if (button.dataset.deleteLegacyBackups !== undefined) {
    await deleteLegacyPlaintextBackups().catch((error) => showStandaloneStatus(error.message || "Could not delete the old backups."));
    await render();
    return;
  }
  if (button.dataset.dismissLegacyBackups !== undefined) {
    await dismissLegacyBackupNotice();
    await render();
    return;
  }
  if (button.dataset.startFresh !== undefined) {
    await dismissNewPhoneOffer().catch(() => undefined);
    await render();
    return;
  }
  if (button.dataset.confirmDetails) {
    await confirmDetails(button.dataset.confirmDetails, button.dataset.id);
    return;
  }
  if (button.dataset.stillNeeded) {
    await markContractStillNeeded(button.dataset.stillNeeded).catch((error) => showStandaloneStatus(error.message || "Could not save."));
    return;
  }
  if (button.dataset.cancelContract) {
    await cancelContract(button.dataset.cancelContract).catch((error) => showStandaloneStatus(error.message || "Could not save."));
    return;
  }
  if (button.dataset.snoozeRecord) {
    openSnoozeForm(button.dataset.snoozeRecord, button.dataset.id);
    return;
  }
  if (button.dataset.snoozeDays) {
    const until = dueAddDays(localTermToday(), Number(button.dataset.snoozeDays));
    await snoozeFromForm(button.closest("form"), until).catch((error) => showStandaloneStatus(error.message || "Could not snooze."));
    return;
  }
  if (button.dataset.moveWarrantyContract) {
    await moveWarrantyContractToItem(button.dataset.moveWarrantyContract).catch((error) => showStandaloneStatus(error.message || "Could not move it."));
    return;
  }
  if (button.dataset.keepWarrantyContract) {
    await keepWarrantyContract(button.dataset.keepWarrantyContract).catch((error) => showStandaloneStatus(error.message || "Could not keep it."));
    return;
  }
  if (button.dataset.unsnoozeRecord) {
    await unsnoozeRecord(button.dataset.unsnoozeRecord, button.dataset.id).catch((error) => showStandaloneStatus(error.message || "Could not end the snooze."));
    return;
  }
  if (button.dataset.cancelForm !== undefined) {
    goBack();
    return;
  }
  if (button.dataset.switchRuntimeMode !== undefined) {
    await prefRemove(MODE_KEY);
    show("mode");
    await clearDueSummary();
    return;
  }
  if (button.dataset.toggleAppLock !== undefined) {
    await toggleAppLock(button);
    return;
  }
  if (button.dataset.enableLocalReminders !== undefined) {
    await syncLocalReminders().catch((error) => showStandaloneStatus(error.message || "Could not enable reminders."));
    await render();
    return;
  }
  if (button.dataset.disableLocalReminders !== undefined) {
    await disableLocalReminders().catch((error) => showStandaloneStatus(error.message || "Could not disable reminders."));
    await render();
    return;
  }
  if (button.dataset.clearSearch !== undefined) {
    state.searchQuery = "";
    await render();
    return;
  }
  if (button.dataset.assistantQuestion !== undefined) {
    state.assistantQuery = button.dataset.assistantQuestion;
    await render();
    return;
  }
  if (button.dataset.clearAssistant !== undefined) {
    state.assistantQuery = "";
    await render();
  }
});

function markFormDirty(event) {
  // #941: the warranty length is never saved, so typing one changes nothing to lose.
  if (event.target.dataset?.warrantyMonths !== undefined) return;
  if (event.target.closest?.("form[data-save-type]")) state.formDirty = true;
}
mobileView.addEventListener("change", (event) => {
  markFormDirty(event);
  // #820 — a Contract's number is its Policy number for insurance.
  const numberLabel = event.target.name === "category" && event.target.closest("form")?.querySelector("[data-contract-number-label]");
  if (numberLabel) numberLabel.textContent = contractNumberLabel(event.target.value);
});

// Amount fields take as many decimals as the currency picked beside them.
mobileView.addEventListener("change", (event) => {
  if (event.target.name !== "currency") return;
  for (const input of event.target.form?.querySelectorAll("[data-amount]") ?? []) {
    input.step = amountStep(event.target.value, input.defaultValue);
  }
});

// #941: the warranty length is a calculator, so Enter in it doesn't save the form.
mobileView.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target.dataset?.warrantyMonths !== undefined) event.preventDefault();
  // Results show as you type, so Return only puts away the keyboard covering them.
  if (event.key === "Enter" && ["assistant-query", "global-search", "record-search"].includes(event.target.id)) event.target.blur();
});

mobileView.addEventListener("input", (event) => {
  markFormDirty(event);
  updateReminderNotes(event.target.closest?.("form"));
  updateBillingNote(event.target.closest?.("form"));
  updateWarrantyLength(event.target.closest?.("form"));
  // #353 — the Renew form warns when the new end date has already passed.
  if (event.target.dataset?.today !== undefined) {
    const warning = event.target.closest("form")?.querySelector("[data-end-date-passed]");
    if (warning) warning.hidden = !(event.target.value && event.target.value < event.target.dataset.today);
  }
  if (event.target.id === "record-search") {
    state.recordQuery = event.target.value;
    const target = $("record-results");
    if (target) {
      const rows = filteredRecords();
      target.innerHTML = rows.length === 0 ? empty("No matching records", "Add a record or adjust the search/filter.") : rows.map((row) => renderRecordCard(state.recordType, row)).join("");
    }
  }
  if (event.target.id === "global-search") {
    state.searchQuery = event.target.value;
    const target = $("search-results");
    if (target) {
      const results = searchResults();
      target.innerHTML = state.searchQuery.trim() === "" ? empty("Search Hearth", "Find contracts, products, vehicles, vehicle records and documents stored on this phone.") : results.length === 0 ? empty("Nothing found", "Try another title, provider, serial, plate, filename or note.") : results.map(renderSearchResult).join("");
    }
  }
  if (event.target.id === "assistant-query") {
    state.assistantQuery = event.target.value;
    const target = $("assistant-results");
    if (target) target.innerHTML = renderAssistantResults();
  }
});

// Saving a file can wait on on-device text recognition (up to
// RECOGNIZE_TEXT_TIMEOUT_MS) before anything is written, so say so and keep a
// second tap from storing the document twice.
function guardFileSubmit(form) {
  const file = formFile(form);
  const submit = form.querySelector('button[type="submit"]');
  if (!file || !submit) return () => {};
  submit.disabled = true;
  if (HearthScan && !scannedFileText.has(file) && RECOGNIZABLE_MIME_TYPES.has(file.type)) {
    showStandaloneStatus("Reading text…", true);
  }
  return () => {
    submit.disabled = false;
  };
}

mobileView.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const submit = form.querySelector('button[type="submit"]');
  if (submit?.disabled) return;
  const releaseFileSubmit = guardFileSubmit(form);
  try {
    if (form.dataset.saveType) {
      await saveForm(form);
      return;
    }
    if (form.dataset.snoozeForm) {
      await snoozeFromForm(form, dueDay(fieldValue(form, "until")));
      return;
    }
    if (form.dataset.attachOwnerType) {
      const file = formFile(form);
      if (!file) throw new Error("Choose a file first.");
      await storeFile(form.dataset.attachOwnerType, form.dataset.ownerId, file);
      showStandaloneStatus("Document attached.", true);
      await render();
      return;
    }
    if (form.dataset.saveLocalProfile !== undefined) {
      await saveLocalProfile(form);
      return;
    }
    if (form.dataset.saveDefaultReminderDays !== undefined) {
      await saveDefaultReminderDays(form);
      return;
    }
    if (form.dataset.saveCostReview !== undefined) {
      await saveCostReviewSetting(form);
      return;
    }
    if (form.dataset.importInboxForm !== undefined) {
      const file = formFile(form);
      if (!file) throw new Error("Choose a file first.");
      await storeInboxFile(file);
      state.documentFilter = "inbox";
      showStandaloneStatus("Document imported.", true);
      await render();
      return;
    }
    if (form.dataset.importTradesPortfolioId) {
      const file = formFile(form);
      const { imported, skipped } = await importTradesFromCsv(form.dataset.importTradesPortfolioId, file);
      showStandaloneStatus(`Imported ${imported} trade${imported === 1 ? "" : "s"}${skipped ? `, skipped ${skipped}` : ""}.`, true);
      await render();
      return;
    }
    if (form.dataset.exportStandaloneBackupForm !== undefined) {
      const data = new FormData(form);
      const password = String(data.get("password") ?? "");
      checkNewBackupPassword(password, String(data.get("confirm") ?? ""));
      checkSharingAvailable();
      state.pendingBackupPassword = password;
      state.pendingBackupName = backupFilename();
      state.backupExportFailed = false;
      await render();
      return;
    }
    if (form.dataset.importStandaloneBackupForm !== undefined) {
      await restoreFromFile(form);
      await render();
      return;
    }
    if (form.dataset.newPhoneRestoreForm !== undefined) {
      try {
        await restoreFromFile(form, newPhoneRestoreOptions);
      } catch (error) {
        // The phone has records now: redraw so the offer goes away. Other
        // failures keep the form as it was, to try again.
        if (error?.newPhoneNotEmpty) await render().catch(() => undefined);
        throw error;
      }
      await render();
      return;
    }
    if (form.dataset.fileInboxId) {
      await fileInboxDocument(form);
      state.documentFilter = "all";
      showStandaloneStatus("Document filed.", true);
      await render();
    }
  } catch (error) {
    showStandaloneStatus(error.message || "Could not save.");
  } finally {
    releaseFileSubmit();
  }
});

(async function init() {
  const mode = await prefGet(MODE_KEY);
  if (mode === "standalone") {
    await openStandalone().catch(showStandaloneOpenFailure);
  } else if (mode === "connected") {
    await openConnected();
    await autoConnectIfSaved().catch((error) => showStatus(connectedStatus, error.message || "Stored server address is not usable."));
  } else {
    show("mode");
  }
  // A Siri route that launched the app is opened once the first screen is up.
  intentLaunchHandled = true;
  await handlePendingIntentRoute();
})();
