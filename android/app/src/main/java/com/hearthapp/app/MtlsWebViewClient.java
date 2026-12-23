package com.hearthapp.app;

import android.content.Context;
import android.webkit.ClientCertRequest;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.PluginHandle;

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
    private final Bridge bridge;

    // #781: the page whose load failed. Android reports it as finished too.
    private String failedUrl;

    public MtlsWebViewClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
        this.context = bridge.getContext();
    }

    @Override
    public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
        if (request.isForMainFrame()) failedUrl = request.getUrl().toString();
        super.onReceivedError(view, request, error);
    }

    @Override
    public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
        if (request.isForMainFrame()) failedUrl = request.getUrl().toString();
        super.onReceivedHttpError(view, request, errorResponse);
    }

    // #781: tells the app's own page that the server did open, so that a page
    // failing later isn't taken for a server that can't be reached.
    @Override
    public void onPageFinished(WebView view, String url) {
        super.onPageFinished(view, url);
        boolean failed = url.equals(failedUrl);
        failedUrl = null;
        if (failed) return;
        String savedUrl = context.getSharedPreferences(ServerConfigPlugin.PREFS_NAME, Context.MODE_PRIVATE)
                .getString(ServerConfigPlugin.SERVER_URL_KEY, null);
        String origin = ServerUrlRules.originOf(url);
        PluginHandle handle = bridge.getPlugin("ServerConfig");
        if (origin != null && origin.equals(ServerUrlRules.originOf(savedUrl)) && handle != null) {
            ((ServerConfigPlugin) handle.getInstance()).serverOpened.set(true);
        }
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
        }
    }
}
