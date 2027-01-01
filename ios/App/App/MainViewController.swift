import Capacitor
import UIKit
import WebKit

// ServerConfigPlugin and IntentsPlugin are local to the app target (not npm
// packages), so they aren't in capacitor.config.json's auto-registered
// packageClassList — they have to be registered manually. capacitorDidLoad()
// is Capacitor's documented hook for this: it runs after `bridge` exists but
// before the webview loads its first URL.
class MainViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(SecureClipboardPlugin())
        bridge?.registerPluginInstance(ServerConfigPlugin())
        bridge?.registerPluginInstance(HearthScanPlugin())
        bridge?.registerPluginInstance(BackupExclusionPlugin())
        bridge?.registerPluginInstance(IntentsPlugin())
        bridge?.registerPluginInstance(AppLockPlugin())
        // #1082: only a build that names a push relay offers true push. In
        // any other, the pages see no HearthPush plugin and keep scheduling
        // Reminders on the phone.
        if HearthPushPlugin.relayURL != nil {
            bridge?.registerPluginInstance(HearthPushPlugin())
        }
        bridge?.registerPluginInstance(HearthSharePlugin())

        // instanceDescriptor() names a plain-http server as the bridge's
        // serverURL only so that its pages are trusted. Undo what else that
        // does: the app still starts on its own bundled page, and the server's
        // pages may not fetch the app's files.
        if let bridge = bridge as? CapacitorBridge {
            PageMessageHandler.install(on: bridge)
            (webView as? BundledStartWebView)?.startURL = bridge.config.localURL
            bridge.webViewAssetHandler.setServerUrl(bridge.config.localURL)
        }
    }

    override func webView(with frame: CGRect, configuration: WKWebViewConfiguration) -> WKWebView {
        BundledStartWebView(frame: frame, configuration: configuration)
    }

    // By default Capacitor opens any toplevel navigation to an external host
    // in Safari instead of the WebView (WebViewDelegationHandler.decidePolicyFor),
    // unless that host is in allowedNavigationHostnames — see
    // CAPInstanceConfiguration.shouldAllowNavigation. That list is static
    // config baked in at bridge-creation time, but our server address is only
    // known at runtime, so we inject it here rather than allow-listing "*"
    // (which would let any site the WebView ever loads call native plugins —
    // including certificate import — not just the user's own server).
    override func instanceDescriptor() -> InstanceDescriptor {
        let descriptor = super.instanceDescriptor()
        let saved = UserDefaults.standard.string(forKey: ServerConfigPlugin.serverUrlDefaultsKey)
        if let saved, let host = URL(string: saved)?.host {
            descriptor.allowedNavigationHostnames += [host]
        }
        // #787: Capacitor takes native calls from an allowed host only over
        // https, and drops the rest without answering. Its serverURL is the
        // one http origin it accepts, matched on scheme, host and port. See
        // capacitorDidLoad() for the parts of serverURL that are undone.
        if let origin = ServerUrlRules.cleartextOrigin(saved) {
            descriptor.serverURL = origin
        }
        return descriptor
    }

    // allowedNavigationHostnames is read once into the bridge's (readonly)
    // configuration when this view controller's loadView() runs, so it can't
    // be updated for an already-running bridge. Saving a new server URL
    // therefore needs a fresh MainViewController — instanceDescriptor() above
    // will then pick up the new host — rather than just navigating the
    // existing WebView. SwiftUI owns the window, so BridgeView builds it.
    // Must be called on the main thread.
    static func reloadForUpdatedServerUrl() {
        BridgeReload.shared.generation += 1
    }

    // #787 review: Capacitor would start, on every later launch, from other
    // files that a page it trusts once named. Hearth never uses that, and a
    // server's page mustn't. Capacitor 8 took this from the DisableDeploy
    // preference; Capacitor 9 only reads that when a Cordova plugin is installed.
    override func updateAppLocationIfNeeded() {}
}

// Stands in front of Capacitor's own message handler, which lets every page it
// trusts call every plugin. A Hearth server's pages get only the plugins they
// use; the rest reach data kept on the phone. The origin comes with each
// message, so a page can't get past the check by navigating while its call is
// waiting. The Android copy is PageMessageHandler.java.
final class PageMessageHandler: NSObject, WKScriptMessageHandler {
    // What the web app uses (src/lib/nativeReminders.ts, nativePush.ts,
    // nativeShare.ts and useOnlineStatus.ts), and Capacitor's own console
    // logging. HearthShare holds only the file the member sent to Hearth, for
    // the server to take (#1112).
    static let serverPagePlugins: Set<String> = ["LocalNotifications", "HearthPush", "Network", "Console", "HearthShare"]
    private static let handlerName = "bridge"

    private weak var bridge: CapacitorBridge?

    private init(bridge: CapacitorBridge) {
        self.bridge = bridge
    }

    static func install(on bridge: CapacitorBridge) {
        let controller = bridge.webViewDelegationHandler.contentController
        controller.removeScriptMessageHandler(forName: handlerName)
        controller.add(PageMessageHandler(bridge: bridge), name: handlerName)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let bridge else { return }
        let body = message.body as? [String: Any] ?? [:]
        let type = body["type"] as? String ?? ""
        let plugin = body["pluginId"] as? String ?? ""
        if type == "js.error" || isBundled(message.frameInfo.securityOrigin, bridge.config.localURL)
            || (type == "message" && Self.serverPagePlugins.contains(plugin)
                && (plugin != "HearthShare" || isSavedServer(message.frameInfo))) {
            bridge.webViewDelegationHandler.userContentController(controller, didReceive: message)
            return
        }
        CAPLog.print("Refused a server page's call to \(plugin)")
        // Capacitor takes no calls from an embedded frame, so it gets no answer.
        if message.frameInfo.isMainFrame { refuse(body, in: message.webView) }
    }

    // #1112: HearthShare hands over a document, so its caller must be the
    // saved server itself. The web view lets the same host open on another
    // port or scheme, which can be a different service.
    private func isSavedServer(_ frame: WKFrameInfo) -> Bool {
        let origin = frame.securityOrigin
        let host = origin.host.contains(":") && !origin.host.hasPrefix("[") ? "[\(origin.host)]" : origin.host
        let page = origin.port == 0 ? "\(origin.protocol)://\(host)" : "\(origin.protocol)://\(host):\(origin.port)"
        return frame.isMainFrame && ServerConfigPlugin.isSavedOrigin(page)
    }

    private func isBundled(_ origin: WKSecurityOrigin, _ local: URL) -> Bool {
        origin.protocol.lowercased() == local.scheme?.lowercased()
            && origin.host.lowercased() == local.host?.lowercased()
            && origin.port == (local.port ?? 0)
    }

    private func refuse(_ body: [String: Any], in webView: WKWebView?) {
        let result: [String: Any] = [
            "callbackId": body["callbackId"] as? String ?? "",
            "pluginId": body["pluginId"] as? String ?? "",
            "methodName": body["methodName"] as? String ?? "",
            "success": false,
            "error": ["message": "Not available to a server's pages."]
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: result),
              let json = String(data: data, encoding: .utf8) else { return }
        webView?.evaluateJavaScript("window.Capacitor.fromNative(\(json))")
    }
}

// Capacitor's first load goes to its serverURL; this sends that one load to
// the app's bundled page instead, which decides where to go next.
private final class BundledStartWebView: WKWebView {
    var startURL: URL?

    override func load(_ request: URLRequest) -> WKNavigation? {
        guard let url = startURL else { return super.load(request) }
        startURL = nil
        return super.load(URLRequest(url: url))
    }
}
