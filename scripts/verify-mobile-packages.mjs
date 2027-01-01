#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { createHash } from "node:crypto";

const root = process.cwd();
const failures = [];
// `android` or `ios` checks only that platform's synced and built files, for
// the CI jobs that build one of them. Without it, both must be built. The
// checks of source files always run.
const only = process.argv[2];
if (only && !["android", "ios"].includes(only)) throw new Error(`Unknown platform: ${only}`);
const checkAndroid = only !== "ios";
const checkIos = only !== "android";

function rel(path) {
  return path.replace(`${root}/`, "");
}

function fail(message) {
  failures.push(message);
}

function requireFile(path) {
  if (!existsSync(path) || !statSync(path).isFile()) fail(`Missing file: ${rel(path)}`);
}

function requireDir(path) {
  if (!existsSync(path) || !statSync(path).isDirectory()) fail(`Missing directory: ${rel(path)}`);
}

function text(path) {
  requireFile(path);
  return existsSync(path) ? readFileSync(path, "utf8") : "";
}

function sha(path) {
  requireFile(path);
  return existsSync(path) ? createHash("sha256").update(readFileSync(path)).digest("hex") : "";
}

function assertIncludes(haystack, needle, label) {
  if (!haystack.includes(needle)) fail(`${label} does not include ${needle}`);
}

function assertNotIncludes(haystack, needle, label) {
  if (haystack.includes(needle)) fail(`${label} unexpectedly includes ${needle}`);
}

function assertEqual(left, right, label) {
  if (left !== right) fail(`${label} mismatch`);
}

function assertSameAsset(file) {
  const source = join(root, "ios-shell/www", file);
  const ios = join(root, "ios/App/App/public", file);
  const android = join(root, "android/app/src/main/assets/public", file);
  if (checkIos) assertEqual(sha(source), sha(ios), `${file}: ios synced asset`);
  if (checkAndroid) assertEqual(sha(source), sha(android), `${file}: android synced asset`);
}

function commandOutput(command, args, label) {
  try {
    return execFileSync(command, args, { cwd: root, encoding: "utf8" });
  } catch (error) {
    fail(`${label} failed: ${error.message}`);
    return "";
  }
}

const packageJson = JSON.parse(text(join(root, "package.json")) || "{}");
const requiredDependencies = [
  "@capacitor-community/sqlite",
  "@capacitor/filesystem",
  "@capacitor/local-notifications",
  "@capacitor/preferences",
  "@capacitor/network",
  "@capacitor/share",
  // #950: native confirmations and haptics.
  "@capacitor/dialog",
  "@capacitor/action-sheet",
  "@capacitor/haptics",
  "@revenuecat/purchases-capacitor",
];
for (const dependency of requiredDependencies) {
  if (!packageJson.dependencies?.[dependency]) fail(`package.json missing ${dependency}`);
}

for (const file of ["app.js", "backup-format.js", "index.html", "style.css", "icon.svg"]) {
  assertSameAsset(file);
}

const shell = text(join(root, "ios-shell/www/app.js"));
for (const marker of [
  "CapacitorSQLite",
  "Filesystem",
  "LocalNotifications",
  "const ServerConfig = Plugins.ServerConfig",
  "function normalizeUrl",
  "function navigateToConnectedServer",
  // Refuses http:// except where the shell allows it, whatever the message says (#794).
  'parsed.protocol === "http:" && !mayUseHttp(trimmed)',
  "ServerConfig.setServerUrl",
  "autoConnectIfSaved",
  "CREATE TABLE IF NOT EXISTS trades",
  "standalone_schema_version', '${STANDALONE_SCHEMA_VERSION}'",
  "CREATE TABLE IF NOT EXISTS rental_agreements",
  "CREATE TABLE IF NOT EXISTS rental_statements",
  "function toggleImportantDocument",
  "function duplicateMatchesForInbox",
  "function renderDocumentVersionHistory",
  "function confirmDetails",
  "function recordReminderScheduleAttempt",
  "function writeEncryptedBackup",
  "function restoreStandaloneBackup",
  "const BackupFormat = window.HearthBackupFormat",
  "function renderMore()",
  "function renderHelp()",
  "function toggleStandaloneModule",
  "function saveLocalProfile",
  "function saveTrade",
  "function saveRentalAgreement",
  "function saveRentalStatement",
  "function importTradesFromCsv",
  "function parseTradesCsvText",
  "function recomputeHoldingFromTrades",
  "Trade history",
  "Import CSV trades",
  "Tenancies",
  "Rental statements",
  "Modules on this phone",
  "Using Hearth on mobile",
  "Local profile",
  "Default currency",
  "const Purchases = Plugins.Purchases",
  "const Dialog = Plugins.Dialog",
  "const ActionSheet = Plugins.ActionSheet",
  "const Haptics = Plugins.Haptics",
  "function confirmAction",
  "function ensurePurchasesConfigured",
  "function isStandaloneUnlocked",
  "function purchaseStandaloneUnlock",
  "function restoreStandalonePurchase",
  "STANDALONE_ENTITLEMENT_ID",
  "STANDALONE_PRODUCT_ID",
]) {
  assertIncludes(shell, marker, "standalone shell");
}

const html = text(join(root, "ios-shell/www/index.html"));
// #814: each tab has an icon before its label, so match the button and its label.
const tabs = [...html.matchAll(/<button class="nav-item" ([^>]*)>[\s\S]*?<span>([^<]*)<\/span>\s*<\/button>/g)];
assertEqual(
  tabs.map(([, attributes, label]) => `${attributes} ${label}`).join("\n"),
  [
    'data-nav="dashboard" aria-current="page" Dashboard',
    'data-nav="records" data-record-type="contracts" Contracts',
    'data-nav="records" data-record-type="products" Warranties',
    'data-nav="documents" Documents',
    'data-nav="more" More',
  ].join("\n"),
  "standalone HTML tabs",
);

// #492: standalone document folders stay out of iOS device backups.
assertIncludes(shell, "BackupExclusion.excludeFolders", "standalone shell");
assertIncludes(text(join(root, "ios/App/App/MainViewController.swift")), "registerPluginInstance(BackupExclusionPlugin())", "iOS MainViewController");
assertIncludes(text(join(root, "ios/App/App/BackupExclusionPlugin.swift")), "values.isExcludedFromBackup = true", "iOS BackupExclusion plugin");

const androidPublic = join(root, "android/app/src/main/assets/public");
const iosPublic = join(root, "ios/App/App/public");
if (checkAndroid) requireDir(androidPublic);
if (checkIos) requireDir(iosPublic);

if (checkAndroid) {
  const androidConfig = text(join(root, "android/app/src/main/assets/capacitor.config.json"));
  const androidPlugins = text(join(root, "android/app/src/main/assets/capacitor.plugins.json"));
  for (const plugin of [
    "CapacitorSQLite",
    "Filesystem",
    "LocalNotifications",
    "Preferences",
    "Network",
    "Purchases",
    "Share",
    "Dialog",
    "ActionSheet",
    "Haptics",
  ]) {
    assertIncludes(androidPlugins, plugin, "Android Capacitor plugins");
  }
  assertIncludes(androidConfig, '"webDir"', "Android Capacitor config");
}

const androidXmlDir = join(root, "android/app/src/main/res/xml");
const androidXmlFiles = existsSync(androidXmlDir) ? readdirSync(androidXmlDir) : [];
for (const file of androidXmlFiles) {
  if (/\s\d+\.xml$/.test(file)) fail(`Android duplicate resource remains: ${rel(join(androidXmlDir, file))}`);
}

const androidMainActivity = text(join(root, "android/app/src/main/java/com/hearthapp/app/MainActivity.java"));
for (const marker of [
  "registerPlugin(ServerConfigPlugin.class)",
  "registerPlugin(AppLockPlugin.class)",
  "getSharedPreferences(ServerConfigPlugin.PREFS_NAME",
  "ServerUrlRules.allowedNavigation(serverUrl)",
  ".setAllowNavigation(allowed)",
  "bridge.setWebViewClient(new MtlsWebViewClient(bridge))",
]) {
  assertIncludes(androidMainActivity, marker, "Android connected-mode activity");
}

const androidServerConfigPlugin = text(join(root, "android/app/src/main/java/com/hearthapp/app/ServerConfigPlugin.java"));
for (const marker of [
  '@CapacitorPlugin(name = "ServerConfig")',
  'static final String PREFS_NAME = "ServerConfig"',
  'static final String SERVER_URL_KEY = "server_url"',
  "public void setServerUrl",
  "prefs.edit().putString(SERVER_URL_KEY, url).apply()",
  "getActivity().recreate()",
  // #734: recreate() and the native dialogs must run on the UI thread.
  "getActivity().runOnUiThread(() -> {",
  // #712: native address check, bundled-page gate, and a native yes to switch servers.
  "ServerUrlRules.validServerUrl(raw)",
  "ServerUrlRules.isBundledPage(page, bridge.getLocalUrl())",
  "ServerUrlRules.changesServer(",
  "public void importClientCertificate",
  // #732: a native yes before a certificate import, as for a server switch.
  ".setTitle(\"Import a client certificate?\")",
]) {
  assertIncludes(androidServerConfigPlugin, marker, "Android ServerConfig plugin");
}

// #732: nothing in the app clears the saved server, so neither plugin offers
// it to pages.
assertNotIncludes(androidServerConfigPlugin, "clearServerUrl", "Android ServerConfig plugin");

const androidMtlsClient = text(join(root, "android/app/src/main/java/com/hearthapp/app/MtlsWebViewClient.java"));
for (const marker of [
  "extends BridgeWebViewClient",
  "onReceivedClientCertRequest",
  "ClientCertManager.loadCredential(context)",
  // #712: the certificate only goes to the saved server.
  "ServerUrlRules.isSavedServer(request.getHost(), request.getPort(), savedUrl)",
  "request.proceed(cred.privateKey, cred.chain)",
  "request.cancel()",
  // #728 review: another host's request is ignored, which WebView doesn't remember.
  "request.ignore()",
]) {
  assertIncludes(androidMtlsClient, marker, "Android mTLS WebView client");
}

const androidManifest = text(join(root, "android/app/src/main/AndroidManifest.xml"));
assertIncludes(androidManifest, 'android:usesCleartextTraffic="false"', "Android manifest");
assertIncludes(androidManifest, 'android:networkSecurityConfig="@xml/network_security_config"', "Android manifest");

const androidNetworkSecurity = text(join(root, "android/app/src/main/res/xml/network_security_config.xml"));
// #799: the config can't name address ranges, so the WebView client refuses http
// to addresses that aren't local.
for (const [source, marker, label] of [
  [androidNetworkSecurity, '<base-config cleartextTrafficPermitted="true">', "Android network security config"],
  [androidMtlsClient, "ServerUrlRules.refusesLoad(request.getUrl().toString(), savedServerUrl())", "Android mTLS WebView client"],
]) {
  assertIncludes(source, marker, label);
}

if (checkAndroid) {
  const mergedManifestPath = join(
    root,
    "android/app/build/intermediates/merged_manifests/debug/processDebugManifest/AndroidManifest.xml",
  );
  const mergedManifest = text(mergedManifestPath);
  for (const marker of [
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.RECEIVE_BOOT_COMPLETED",
    // #841: app lock can't be turned on without these.
    "android.permission.USE_BIOMETRIC",
    "android.permission.USE_FINGERPRINT",
    "com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher",
    "com.capacitorjs.plugins.localnotifications.NotificationDismissReceiver",
    "com.capacitorjs.plugins.localnotifications.LocalNotificationRestoreReceiver",
  ]) {
    assertIncludes(mergedManifest, marker, "Android merged manifest");
  }
  // #840: every permission the app asks for. A plugin that adds one shows up
  // here: use it, or drop it in AndroidManifest.xml with tools:node="remove".
  assertEqual(
    [...mergedManifest.matchAll(/<uses-permission(?:-sdk-23)?\s[^>]*?android:name="([^"]+)"/g)].map((match) => match[1]).sort().join("\n"),
    [
      "android.permission.ACCESS_NETWORK_STATE",
      "android.permission.CAMERA",
      "android.permission.INTERNET",
      "android.permission.POST_NOTIFICATIONS",
      "android.permission.RECEIVE_BOOT_COMPLETED",
      "android.permission.USE_BIOMETRIC",
      "android.permission.USE_FINGERPRINT",
      // #950: the Haptics plugin's, for the tap after a save or delete. No prompt.
      "android.permission.VIBRATE",
      "android.permission.WAKE_LOCK",
      "com.android.vending.BILLING",
      "com.cjak.hearth.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
    ].join("\n"),
    "Android merged manifest permissions",
  );
  // #840: the plugin's receiver stays private to the app, and also runs after an update.
  const restoreReceiver = mergedManifest.match(/<receiver\s[^>]*LocalNotificationRestoreReceiver"[\s\S]*?<\/receiver>/)?.[0] ?? "";
  for (const marker of ['android:exported="false"', "android.intent.action.MY_PACKAGE_REPLACED", "android.intent.action.BOOT_COMPLETED"]) {
    assertIncludes(restoreReceiver, marker, "Android merged reminder receiver");
  }

  const apkPath = ["debug/app-debug.apk", "release/app-release-unsigned.apk"]
    .map((file) => join(root, "android/app/build/outputs/apk", file))
    .find((file) => existsSync(file));
  if (!apkPath) {
    fail("Missing built Android APK. Run the Android build before this verifier.");
  } else {
    const apkEntries = commandOutput("unzip", ["-Z1", apkPath], "Inspect Android APK");
    for (const asset of ["assets/public/app.js", "assets/public/backup-format.js", "assets/public/index.html", "assets/public/style.css"]) {
      assertIncludes(apkEntries, asset, "Android APK");
    }
  }
}

if (checkIos) {
  const iosAppCandidates = [
    process.env.HEARTH_IOS_APP_PATH,
    join(root, "ios/App/build/Build/Products/Debug-iphonesimulator/App.app"),
    "/private/tmp/hearth-ios-derived-data-clean-mobile-branch/Build/Products/Debug-iphonesimulator/App.app",
    "/private/tmp/hearth-ios-derived-data-runtime-iphone17pro/Build/Products/Debug-iphonesimulator/App.app",
    "/private/tmp/hearth-ios-derived-data-mobile-standalone-smoke/Build/Products/Debug-iphonesimulator/App.app",
    "/private/tmp/hearth-ios-derived-data-mobile-more-modules/Build/Products/Debug-iphonesimulator/App.app",
    "/private/tmp/hearth-ios-derived-data-mobile-nav-baseline/Build/Products/Debug-iphonesimulator/App.app",
  ].filter(Boolean);
  const iosAppPath = iosAppCandidates.find((candidate) => existsSync(candidate));
  if (!iosAppPath) {
    fail("Missing built iOS simulator App.app bundle. Run the iOS debug build before this verifier.");
  } else {
    for (const file of ["app.js", "backup-format.js", "index.html", "style.css"]) {
      requireFile(join(iosAppPath, "public", file));
      assertEqual(sha(join(root, "ios-shell/www", file)), sha(join(iosAppPath, "public", file)), `iOS App.app public/${file}`);
    }
    const iosInfo = text(join(iosAppPath, "Info.plist"));
    assertIncludes(iosInfo, "com.cjak.hearth", "iOS Info.plist");
    // #841: without it, iOS ends the app when it asks for Face ID.
    assertIncludes(iosInfo, "NSFaceIDUsageDescription", "iOS Info.plist");
  }
}

const iosMainViewController = text(join(root, "ios/App/App/MainViewController.swift"));
for (const marker of [
  "bridge?.registerPluginInstance(ServerConfigPlugin())",
  "bridge?.registerPluginInstance(AppLockPlugin())",
  "override func instanceDescriptor() -> InstanceDescriptor",
  "descriptor.allowedNavigationHostnames += [host]",
  "static func reloadForUpdatedServerUrl()",
]) {
  assertIncludes(iosMainViewController, marker, "iOS connected-mode view controller");
}

const iosServerConfigPlugin = text(join(root, "ios/App/App/ServerConfigPlugin.swift"));
for (const marker of [
  "public let jsName = \"ServerConfig\"",
  "static let serverUrlDefaultsKey = \"server_url\"",
  "@objc func setServerUrl",
  "UserDefaults.standard.set(url, forKey: ServerConfigPlugin.serverUrlDefaultsKey)",
  // #712: native address check, bundled-page gate, a native yes to switch
  // servers, and the certificate only for the saved server.
  "ServerUrlRules.validServerUrl(raw)",
  // #799: a server can't send the app to an http address it didn't warn about.
  "func shouldOverrideLoad(",
  "func onBundledPage(",
  "title: \"Switch Hearth server?\"",
  // #732: a native yes before a certificate import, as for a server switch.
  "title: \"Import a client certificate?\"",
  "ServerConfigPlugin.normalisedOrigin(",
  "Self.isSavedServer(host: challenge.protectionSpace.host, port: challenge.protectionSpace.port)",
  "MainViewController.reloadForUpdatedServerUrl()",
  "public override func handleWKWebViewURLAuthenticationChallenge",
  "ClientCertManager.shared.storedIdentity()",
]) {
  assertIncludes(iosServerConfigPlugin, marker, "iOS ServerConfig plugin");
}
assertNotIncludes(iosServerConfigPlugin, "clearServerUrl", "iOS ServerConfig plugin");

const privacyManifest = text(join(root, "ios/App/App/PrivacyInfo.xcprivacy"));
assertIncludes(privacyManifest, "NSPrivacyAccessedAPITypes", "iOS privacy manifest");

if (failures.length > 0) {
  console.error("Mobile package verification failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log("Mobile package verification passed.");
console.log(`Verified assets: ${["app.js", "backup-format.js", "index.html", "style.css", "icon.svg"].map((file) => basename(file)).join(", ")}`);
console.log(`Verified platforms: ${only ?? "android, ios"}`);
