package com.hearthapp.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.webkit.ClientCertRequest;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;

/**
 * Extends Capacitor's BridgeWebViewClient to handle TLS client-certificate
 * challenges from the user's self-hosted server (mTLS).
 *
 * onReceivedClientCertRequest is called on a background thread, so synchronous
 * file I/O in ClientCertManager.loadCredential() is safe here.
 *
 * Android equivalent of the handleWKWebViewURLAuthenticationChallenge override
 * in ios/App/App/ServerConfigPlugin.swift.
 */
public class MtlsWebViewClient extends BridgeWebViewClient {
    private final Context context;
    private final Activity activity;
    // One notice per screen: a page load can ask for the certificate many times.
    private boolean reimportNoticeShown = false;

    public MtlsWebViewClient(Bridge bridge) {
        super(bridge);
        this.context = bridge.getContext();
        this.activity = bridge.getActivity();
    }

    @Override
    public void onReceivedClientCertRequest(WebView view, ClientCertRequest request) {
        // #712: only the saved Hearth server gets the certificate, not any
        // other host a page loads from that asks for one.
        String savedUrl = context.getSharedPreferences(ServerConfigPlugin.PREFS_NAME, Context.MODE_PRIVATE)
                .getString(ServerConfigPlugin.SERVER_URL_KEY, null);
        if (!ServerUrlRules.isSavedServer(request.getHost(), request.getPort(), savedUrl)) {
            // ignore(), not cancel(): WebView remembers a cancel for that
            // host and port, so a server refused here would stay refused
            // after it was saved as the Hearth server (#728 review).
            request.ignore();
            return;
        }
        ClientCertManager.Credential cred = ClientCertManager.loadCredential(context);
        if (cred != null) {
            request.proceed(cred.privateKey, cred.chain);
        } else {
            request.cancel();
            // #757: there is a certificate, but it can't be used.
            if (ClientCertManager.hasCredential(context)) activity.runOnUiThread(this::showReimportNotice);
        }
    }

    private void showReimportNotice() {
        if (reimportNoticeShown || activity.isFinishing() || activity.isDestroyed()) return;
        reimportNoticeShown = true;
        new AlertDialog.Builder(activity)
                .setTitle("Import your client certificate again")
                .setMessage("Hearth can't use the client certificate saved on this phone, so your server may "
                        + "refuse to connect. On the Connect screen, tap \"Import client certificate (.p12)\" "
                        + "and choose the file again.")
                .setPositiveButton("OK", null)
                .show();
    }
}
