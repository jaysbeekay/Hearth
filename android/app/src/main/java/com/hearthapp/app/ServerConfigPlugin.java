package com.hearthapp.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.text.InputType;
import android.webkit.WebView;
import android.widget.EditText;
import android.widget.LinearLayout;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Android counterpart of the iOS ServerConfigPlugin (ServerConfigPlugin.swift).
 *
 * Stores the server URL in SharedPreferences so it survives restarts and can
 * be read by MainActivity before the Capacitor bridge is built.
 *
 * importClientCertificate:
 *  1. Opens a system file-picker for .p12/.pfx files.
 *  2. Shows a native password dialog.
 *  3. Parses the PKCS12 with the user's password (background thread).
 *  4. Saves it encrypted with an Android Keystore key (ClientCertManager).
 *  5. Returns { label } to JS (matches the iOS API surface).
 *  MtlsWebViewClient.onReceivedClientCertRequest then loads the stored
 *  credential and calls request.proceed(key, chain) automatically.
 */
@CapacitorPlugin(name = "ServerConfig")
public class ServerConfigPlugin extends Plugin {

    static final String PREFS_NAME = "ServerConfig";
    static final String SERVER_URL_KEY = "server_url";
    private static final String CERT_LABEL_KEY = "cert_label";

    // #781: whether a page of the saved server has loaded since getServerUrl
    // was last called. Set by MtlsWebViewClient.
    final AtomicBoolean serverOpened = new AtomicBoolean(false);

    // Only touched on the UI thread (onBundledPage and the dialog's buttons).
    private boolean importPromptShowing = false;

    // #1148: the person said yes to "Change server or mode", and the app's own
    // page hasn't been told yet. Only touched on the UI thread.
    private boolean chooserAsked = false;
    private boolean chooserPromptShowing = false;

    // Plugins load after Capacitor's message handler exists and before the
    // first page does, which is when it can be replaced.
    @Override
    public void load() {
        PageMessageHandler.install(getBridge());
    }

    // ─── Change server or mode (#1148) ───────────────────────────────────────

    /**
     * Capacitor asks this, on the UI thread, before it opens a page. The
     * address a server's page uses to ask for the chooser opens nothing itself.
     */
    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        if (!ServerUrlRules.asksForChooser(url.toString())) return null;
        confirmChooser();
        return true;
    }

    /** One prompt at a time, so a page can't stack them. */
    private void confirmChooser() {
        if (chooserPromptShowing) return;
        chooserPromptShowing = true;
        new AlertDialog.Builder(getActivity())
                .setTitle("Change server or mode?")
                .setMessage(ServerUrlRules.CHOOSER_CONFIRMATION_MESSAGE)
                .setPositiveButton("Continue", (dialog, which) -> {
                    chooserAsked = true;
                    getBridge().getWebView().loadUrl(getBridge().getLocalUrl());
                })
                .setNegativeButton("Cancel", null)
                .setOnDismissListener(dialog -> chooserPromptShowing = false)
                .show();
    }

    /** Whether the person just asked for the chooser. Says so once, and only to the app's own page. */
    @PluginMethod
    public void takeChooserRequest(PluginCall call) {
        onBundledPage(getBridge(), call, () -> {
            JSObject result = new JSObject();
            result.put("asked", chooserAsked);
            chooserAsked = false;
            call.resolve(result);
        });
    }

    // ─── Server URL ──────────────────────────────────────────────────────────

    @PluginMethod
    public void getServerUrl(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
        JSObject result = new JSObject();
        result.put("url", prefs.getString(SERVER_URL_KEY, ""));
        result.put("opened", serverOpened.getAndSet(false));
        call.resolve(result);
    }

    @PluginMethod
    public void setServerUrl(PluginCall call) {
        String raw = call.getString("url");
        if (raw == null || raw.trim().isEmpty()) {
            call.reject("Missing url");
            return;
        }
        // #712: the JS shell checks the address too, but the bridge is also
        // reachable from the server's own pages, so check it here as well.
        String url = ServerUrlRules.validServerUrl(raw);
        if (url == null) {
            call.reject("Address must be https://, or http:// to a local hostname or home network address");
            return;
        }
        onBundledPage(getBridge(), call, () -> {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE);
            Runnable save = () -> {
                prefs.edit().putString(SERVER_URL_KEY, url).apply();
                call.resolve();
                // Recreate so MainActivity.onCreate() rebuilds the bridge config with
                // the new hostname in allowNavigation — mirrors iOS reloadForUpdatedServerUrl().
                getActivity().recreate();
            };
            // #712 review: the page check runs when the call is handled, not when
            // it was sent, so a server page could race it by navigating to the
            // bundled page. Moving to a different server therefore also needs
            // the person's yes in a native dialog no page can answer.
            if (!ServerUrlRules.changesServer(prefs.getString(SERVER_URL_KEY, null), url)) {
                save.run();
                return;
            }
            new AlertDialog.Builder(getActivity())
                    .setTitle("Switch Hearth server?")
                    .setMessage("Connect this app to " + ServerUrlRules.originOf(url) + " instead of "
                            + ServerUrlRules.originOf(prefs.getString(SERVER_URL_KEY, null)) + "?")
                    .setPositiveButton("Switch", (dialog, which) -> {
                        // #1112: a file sent to Hearth was meant for the server it left.
                        SharedInbox.clear(getContext());
                        save.run();
                    })
                    .setNegativeButton("Cancel", (dialog, which) -> call.reject("Cancelled"))
                    .setCancelable(false)
                    .show();
        });
    }

    /**
     * #712: runs `action` on the UI thread only when the page calling the
     * plugin is one of the app's bundled pages. In connected mode the
     * remote server's pages can reach this plugin too, and must not be able
     * to repoint the app, swap its certificate or use the app lock (#841).
     */
    static void onBundledPage(Bridge bridge, PluginCall call, Runnable action) {
        bridge.getActivity().runOnUiThread(() -> {
            String page = bridge.getWebView().getUrl();
            if (!ServerUrlRules.isBundledPage(page, bridge.getLocalUrl())) {
                call.reject("Only Hearth's own setup screen can change this.");
                return;
            }
            action.run();
        });
    }

    // ─── Client certificate (mTLS) ───────────────────────────────────────────

    /**
     * Step 1: launch file picker for .p12 / .pfx files.
     * The result is handled by handleCertFileResult().
     */
    @PluginMethod
    public void importClientCertificate(PluginCall call) {
        // #732: like a server switch, the page check can be raced, so the
        // import also needs a yes in a native dialog no page can answer.
        // One prompt at a time, so a page can't stack them.
        onBundledPage(getBridge(), call, () -> {
            if (importPromptShowing) {
                call.reject("A certificate import is already waiting for an answer.");
                return;
            }
            importPromptShowing = true;
            new AlertDialog.Builder(getActivity())
                    .setTitle("Import a client certificate?")
                    .setMessage(ServerUrlRules.IMPORT_CONFIRMATION_MESSAGE)
                    .setPositiveButton("Choose file", (dialog, which) -> {
                        importPromptShowing = false;
                        pickCertificateFile(call);
                    })
                    .setNegativeButton("Cancel", (dialog, which) -> {
                        importPromptShowing = false;
                        call.reject("Cancelled");
                    })
                    .setCancelable(false)
                    .show();
        });
    }

    private void pickCertificateFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.setType("*/*");
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        // Hint the picker — not all file managers honour EXTRA_MIME_TYPES
        intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                "application/x-pkcs12",
                "application/pkcs12",
                "application/octet-stream"
        });
        startActivityForResult(call, intent, "handleCertFileResult");
    }

    /**
     * Step 2: file selected — show a password dialog on the main thread.
     */
    @ActivityCallback
    private void handleCertFileResult(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK
                || result.getData() == null
                || result.getData().getData() == null) {
            call.reject("Cancelled");
            return;
        }
        Uri fileUri = result.getData().getData();
        getActivity().runOnUiThread(() -> showPasswordDialog(call, fileUri));
    }

    /**
     * Step 3: native AlertDialog asking for the PKCS12 password.
     */
    private void showPasswordDialog(PluginCall call, Uri fileUri) {
        EditText passwordInput = new EditText(getActivity());
        passwordInput.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        passwordInput.setHint("Certificate password");

        // Add some padding so the EditText isn't flush against the dialog edges
        LinearLayout container = new LinearLayout(getActivity());
        container.setPadding(48, 16, 48, 8);
        container.addView(passwordInput);

        new AlertDialog.Builder(getActivity())
                .setTitle("Import client certificate")
                .setView(container)
                .setPositiveButton("Import", (dialog, which) -> {
                    String password = passwordInput.getText().toString();
                    importInBackground(call, fileUri, password);
                })
                .setNegativeButton("Cancel", (dialog, which) -> call.reject("Cancelled"))
                .setCancelable(false)
                .show();
    }

    /**
     * Step 4: parse PKCS12 + store on a background thread (file I/O).
     */
    private void importInBackground(PluginCall call, Uri fileUri, String password) {
        new Thread(() -> {
            try {
                // Read the file bytes
                byte[] bytes;
                try (InputStream is = getContext().getContentResolver().openInputStream(fileUri)) {
                    if (is == null) throw new Exception("Could not read the selected file");
                    ByteArrayOutputStream buf = new ByteArrayOutputStream();
                    byte[] chunk = new byte[8192];
                    int n;
                    while ((n = is.read(chunk)) != -1) buf.write(chunk, 0, n);
                    bytes = buf.toByteArray();
                }

                // Parse and re-store
                String label = ClientCertManager.importPkcs12(getContext(), bytes, password);

                // Persist the display label
                getContext().getSharedPreferences(PREFS_NAME, Activity.MODE_PRIVATE)
                        .edit().putString(CERT_LABEL_KEY, label).apply();

                JSObject result = new JSObject();
                result.put("label", label);
                // #757: WebView remembers a refused certificate request until
                // the app restarts, so the new certificate would go unused.
                getActivity().runOnUiThread(() ->
                        WebView.clearClientCertPreferences(() -> call.resolve(result)));

            } catch (Exception e) {
                String msg = e.getMessage();
                // Wrong password shows as a generic "keystore tampered" or "mac verify failure"
                if (msg != null && (msg.contains("mac") || msg.contains("tampered") || msg.contains("password"))) {
                    call.reject("Wrong password or invalid certificate file");
                } else {
                    call.reject(msg != null ? msg : "Import failed");
                }
            }
        }).start();
    }
}
