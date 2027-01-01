package com.hearthapp.app;

import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;
import com.getcapacitor.plugin.WebView;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Register before super.onCreate() calls load()
        registerPlugin(SecureClipboardPlugin.class);
        registerPlugin(ServerConfigPlugin.class);
        registerPlugin(HearthScanPlugin.class);
        registerPlugin(AppLockPlugin.class);
        registerPlugin(HearthSharePlugin.class);

        // Read the stored server URL and inject its hostname into the bridge config
        // so Capacitor keeps in-app navigation rather than handing off to the browser.
        // On first launch (no URL stored) we fall through to the default config from
        // assets, which just shows the local bootstrap page.
        SharedPreferences prefs = getSharedPreferences(ServerConfigPlugin.PREFS_NAME, MODE_PRIVATE);
        String serverUrl = prefs.getString(ServerConfigPlugin.SERVER_URL_KEY, null);
        // Null for a malformed URL — fall back to default config from assets
        String[] allowed = ServerUrlRules.allowedNavigation(serverUrl);
        if (allowed != null) {
            // The builder logs in release builds too, unlike the config from
            // assets, and Capacitor's log includes the records plugins return.
            boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
            config = new CapConfig.Builder(this)
                    .setAndroidScheme("https")
                    .setErrorPath("index.html")
                    .setAllowNavigation(allowed)
                    .setLoggingEnabled(debuggable)
                    .create();
        }

        // #787 review: Capacitor would start, on every later launch, from other
        // files that a page it trusts once named. Hearth never uses that, and a
        // server's page mustn't, so forget any such path before the bridge reads
        // it. Capacitor 8 took this from the DisableDeploy preference; Capacitor 9
        // only reads that when a Cordova plugin is installed.
        getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, MODE_PRIVATE).edit().remove(WebView.CAP_SERVER_PATH).apply();

        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);

        // Replace Capacitor's default BridgeWebViewClient with our mTLS-aware one.
        // This must run after super.onCreate() has created the bridge.
        // MtlsWebViewClient delegates all non-cert behaviour to BridgeWebViewClient
        // and overrides onReceivedClientCertRequest to supply the stored client cert.
        if (bridge != null) {
            bridge.setWebViewClient(new MtlsWebViewClient(bridge));
        }
    }
}
