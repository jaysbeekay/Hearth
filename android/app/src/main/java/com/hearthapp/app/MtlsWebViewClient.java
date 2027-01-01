package com.hearthapp.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.webkit.ClientCertRequest;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import com.getcapacitor.PluginHandle;
import java.io.ByteArrayInputStream;
import java.util.Collections;

/**
 * Extends Capacitor's BridgeWebViewClient to handle TLS client-certificate
 * challenges from the user's self-hosted server (mTLS), and to refuse http to
 * addresses that aren't local, or that the person wasn't warned about (#799).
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

    private String savedServerUrl() {
        return context.getSharedPreferences(ServerConfigPlugin.PREFS_NAME, Context.MODE_PRIVATE)
                .getString(ServerConfigPlugin.SERVER_URL_KEY, null);
    }

    // #799: every page, image, script and request a page asks for comes here
    // first, except a WebSocket and a redirect of a resource.
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        if (ServerUrlRules.refusesLoad(request.getUrl().toString(), savedServerUrl())) {
            return new WebResourceResponse("text/plain", "utf-8", 403, "Refused", Collections.emptyMap(),
                    new ByteArrayInputStream(new byte[0]));
        }
        // On a WebView too old for document-start scripts, Capacitor would fetch
        // the page itself and follow redirects to any address, unseen by
        // shouldOverrideUrlLoading. Let the WebView load http pages instead.
        // Those pages get no native features there, but Hearth's own pages need
        // Chrome 111 or later, which has document-start scripts.
        if ("http".equalsIgnoreCase(request.getUrl().getScheme())) return null;
        return super.shouldInterceptRequest(view, request);
    }

    // #799: and a page the server redirects to comes here. Capacitor hands
    // other sites to the browser; one it would open in the app ends on the
    // app's own page instead, as any page that can't load does.
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
        if (super.shouldOverrideUrlLoading(view, request)) return true;
        if (!ServerUrlRules.refusesLoad(request.getUrl().toString(), savedServerUrl())) return false;
        if (request.isForMainFrame()) view.loadUrl(bridge.getErrorUrl());
        return true;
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
        String savedUrl = savedServerUrl();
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
        String savedUrl = savedServerUrl();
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
            // #757: it works, but its old copy couldn't be moved to the Keystore.
            if (ClientCertManager.needsMove(context)) view.post(this::showNotMovedNotice);
        } else {
            request.cancel();
            // #757: there is a certificate, but it can't be used.
            if (ClientCertManager.hasCredential(context)) view.post(this::showReimportNotice);
        }
    }

    // One notice per screen: a page load can ask for the certificate many times.
    private boolean reimportNoticeShown = false;
    // Once per launch: changing the server makes a new screen in the same launch.
    private static boolean notMovedNoticeShown = false;

    private void showReimportNotice() {
        if (reimportNoticeShown) return;
        reimportNoticeShown = showNotice("Import your client certificate again",
                "Hearth can't use the client certificate saved on this phone, so your server may "
                        + "refuse to connect. On the Connect screen, tap \"Import client certificate (.p12)\" "
                        + "and choose the file again.");
    }

    private void showNotMovedNotice() {
        if (notMovedNoticeShown) return;
        notMovedNoticeShown = showNotice("Client certificate not moved yet",
                "Your client certificate still works, but Hearth couldn't move it to this phone's secure "
                        + "storage. Hearth will try again next time you open the app. If you keep seeing this, "
                        + "check that the phone has free space.");
    }

    private boolean showNotice(String title, String message) {
        Activity activity = (Activity) context; // the bridge's context is its activity
        if (activity.isFinishing() || activity.isDestroyed()) return false;
        new AlertDialog.Builder(activity)
                .setTitle(title)
                .setMessage(message)
                .setPositiveButton("OK", null)
                .show();
        return true;
    }
}
