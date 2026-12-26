import type { CapacitorConfig } from "@capacitor/cli";

// This shell does not bundle the Next.js app. ios-shell/www is a small
// bootstrap page that asks the user for the address of their own
// self-hosted server, then hands the WebView off to it — see
// ios-shell/www/app.js and README-ios.md.
const config: CapacitorConfig = {
  appId: "com.hearthapp.app",
  appName: "Hearth",
  webDir: "ios-shell/www",
  server: {
    iosScheme: "capacitor",
    // #787: https, not "capacitor". Android's WebView refuses a custom scheme
    // with a host as an allowed origin. Capacitor then falls back to a bridge
    // that any page can call, and that doesn't tell a server on its own port
    // which plugins the app has. MainActivity repeats this for a saved server.
    androidScheme: "https",
    // On a load failure (e.g. unreachable self-hosted server), Capacitor's
    // WebViewDelegationHandler reloads the WebView to this local file instead
    // of showing a blank WKWebView error page. app.js detects the bounce-back
    // via a localStorage debounce flag (no query params are passed here).
    errorPath: "index.html",
  },
  plugins: {
    // Android's notification icon and its tint (the web accent), for reminders
    // in both modes. The icon is android/app/src/main/res/drawable/ic_stat_hearth.xml.
    LocalNotifications: {
      smallIcon: "ic_stat_hearth",
      iconColor: "#1E5BB6",
    },
    CapacitorSQLite: {
      iosDatabaseLocation: "Library/CapacitorDatabase",
      iosIsEncryption: true,
      // The database stays out of iCloud and computer backups, as it did
      // before version 9 of the plugin made that a setting. Its key is in the
      // Keychain, so a restored copy without that key couldn't be opened.
      iosExcludeFromBackup: true,
      iosKeychainPrefix: "hearth-standalone",
      androidIsEncryption: true,
      biometricAuth: false,
      iosBiometric: {
        biometricAuth: false,
        biometricTitle: "Unlock Hearth standalone storage",
      },
      androidBiometric: {
        biometricAuth: false,
        biometricTitle: "Unlock Hearth standalone storage",
        biometricSubTitle: "Use your device credential",
      },
    },
  },
};

export default config;
