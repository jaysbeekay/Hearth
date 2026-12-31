package com.hearthapp.app;

import android.content.Context;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Bridge;
import com.getcapacitor.JSObject;
import com.getcapacitor.Logger;
import com.getcapacitor.MessageHandler;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginResult;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Takes the place of Capacitor's MessageHandler, which lets every page it
 * trusts call every plugin. A Hearth server's pages get only the plugins they
 * use; see ServerUrlRules.mayCallPlugin.
 *
 * The origin comes with each message, so a page can't get past the check by
 * navigating while its call is waiting. Answers go back to the page that asked,
 * or nowhere once it is gone. An old WebView (see postMessage) can't promise
 * either, as with Capacitor's own handler.
 */
final class PageMessageHandler extends MessageHandler {
    private static final String JS_NAME = "androidBridge";

    private final Bridge bridge;
    private final WebView webView;
    private final Map<String, JavaScriptReplyProxy> replies = new ConcurrentHashMap<>();
    private static volatile boolean fallback = false;

    /** Must run before the first page loads: a plugin's load() does. */
    static void install(Bridge bridge) {
        removeListener(bridge.getWebView());
        new PageMessageHandler(bridge).listen();
    }

    private PageMessageHandler(Bridge bridge) {
        super(bridge, bridge.getWebView());
        this.bridge = bridge;
        this.webView = bridge.getWebView();
    }

    /**
     * The saved server, for the plugin only it may call. An old WebView can't
     * say which frame or page sent a message, so there it has none.
     */
    private static String savedServer(Bridge bridge) {
        if (fallback) return null;
        return bridge.getContext()
                .getSharedPreferences(ServerConfigPlugin.PREFS_NAME, Context.MODE_PRIVATE)
                .getString(ServerConfigPlugin.SERVER_URL_KEY, null);
    }

    /** Whether `page` may take a file sent to Hearth (#1112). */
    static boolean mayTake(Bridge bridge, String page) {
        return ServerUrlRules.mayCallPlugin("HearthShare", page, bridge.getLocalUrl(), savedServer(bridge));
    }

    private static void removeListener(WebView webView) {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.removeWebMessageListener(webView, JS_NAME);
        }
        webView.removeJavascriptInterface(JS_NAME);
    }

    private void listen() {
        // The super constructor has just added its own.
        removeListener(webView);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            try {
                WebViewCompat.addWebMessageListener(
                        webView,
                        JS_NAME,
                        bridge.getAllowedOriginRules(),
                        (view, message, sourceOrigin, isMainFrame, reply) -> {
                            if (isMainFrame) handle(message.getData(), sourceOrigin.toString(), reply);
                        });
                return;
            } catch (IllegalArgumentException e) {
                Logger.warn("Page messages: an origin rule was refused, using the fallback");
            }
        }
        fallback = true;
        webView.addJavascriptInterface(this, JS_NAME);
    }

    /** Only for an old WebView, which doesn't say who sent the message: this goes by the page showing now. */
    @Override
    @JavascriptInterface
    public void postMessage(String json) {
        webView.post(() -> handle(json, webView.getUrl(), null));
    }

    private void handle(String json, String page, JavaScriptReplyProxy reply) {
        try {
            JSObject message = new JSObject(json);
            String type = message.getString("type");
            if ("js.error".equals(type)) {
                Logger.error("JavaScript Error: " + json);
                return;
            }
            // Hearth has no Cordova plugins.
            if ("cordova".equals(type)) return;

            String pluginId = message.getString("pluginId");
            String methodName = message.getString("methodName");
            String callbackId = message.getString("callbackId");
            PluginCall call =
                    new PluginCall(this, pluginId, callbackId, methodName, message.getJSObject("options", new JSObject()));
            if (reply != null && callbackId != null) {
                // Each page has its own reply channel, so any other one belongs to a page that is gone.
                replies.values().removeIf(other -> other != reply);
                replies.put(callbackId, reply);
            }
            if (!ServerUrlRules.mayCallPlugin(pluginId, page, bridge.getLocalUrl(), savedServer(bridge))) {
                Logger.warn("Refused a server page's call to " + pluginId);
                call.reject("Not available to a server's pages.");
                return;
            }
            bridge.callPluginMethod(pluginId, methodName, call);
        } catch (Exception e) {
            Logger.error("Post message error:", e);
        }
    }

    @Override
    public void sendResponseMessage(PluginCall call, PluginResult success, PluginResult error) {
        String callbackId = call.getCallbackId();
        JavaScriptReplyProxy reply = callbackId == null ? null : replies.get(callbackId);
        if (fallback || PluginCall.CALLBACK_ID_DANGLING.equals(callbackId)) {
            super.sendResponseMessage(call, success, error);
            return;
        }
        if (reply == null) {
            if (!call.isKeptAlive()) call.release(bridge);
            return;
        }
        PluginResult data = new PluginResult();
        data.put("save", call.isKeptAlive());
        data.put("callbackId", callbackId);
        data.put("pluginId", call.getPluginId());
        data.put("methodName", call.getMethodName());
        data.put("success", error == null);
        if (error != null) data.put("error", error);
        else if (success != null) data.put("data", success);
        reply.postMessage(data.toString());
        if (!call.isKeptAlive()) {
            replies.remove(callbackId);
            call.release(bridge);
        }
    }
}
