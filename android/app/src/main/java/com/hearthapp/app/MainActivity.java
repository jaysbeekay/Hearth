package com.hearthapp.app;

import android.content.SharedPreferences;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.CapConfig;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Register before super.onCreate() calls load()
        registerPlugin(SecureClipboardPlugin.class);
        registerPlugin(ServerConfigPlugin.class);
        registerPlugin(HearthScanPlugin.class);
        registerPlugin(AppLockPlugin.class);

        // Read the stored server URL and inject its hostname into the bridge config
        // so Capacitor keeps in-app navigation rather than handing off to the browser.
        // On first launch (no URL stored) we fall through to the default config from
        // assets, which just shows the local bootstrap page.
        SharedPreferences prefs = getSharedPreferences(ServerConfigPlugin.PREFS_NAME, MODE_PRIVATE);
        String serverUrl = prefs.getString(ServerConfigPlugin.SERVER_URL_KEY, null);
        // Null for a malformed URL — fall back to default config from assets
        String[] allowed = ServerUrlRules.allowedNavigation(serverUrl);
        if (allowed != null) {
            config = new CapConfig.Builder(this)
                    .setAndroidScheme("https")
                    .setErrorPath("index.html")
                    .setAllowNavigation(allowed)
                    .create();
        }

        super.onCreate(savedInstanceState);

        // Replace Capacitor's default BridgeWebViewClient with our mTLS-aware one.
        // This must run after super.onCreate() has created the bridge.
        // MtlsWebViewClient delegates all non-cert behaviour to BridgeWebViewClient
        // and overrides onReceivedClientCertRequest to supply the stored client cert.
        if (bridge != null) {
            bridge.setWebViewClient(new MtlsWebViewClient(bridge));
        }
    }
}
