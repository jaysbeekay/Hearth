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
        bridge?.registerPluginInstance(IntentsPlugin())

        // instanceDescriptor() names a plain-http server as the bridge's
        // serverURL only so that its pages are trusted. Undo what else that
        // does: the app still starts on its own bundled page, and the server's
        // pages may not fetch the app's files. They can still use the native
        // plugins, as an https server's pages can.
        if let bridge = bridge as? CapacitorBridge {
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
        if let origin = ServerConfigPlugin.cleartextOrigin(saved) {
            descriptor.serverURL = origin
        }
        return descriptor
    }

    // allowedNavigationHostnames is read once into the bridge's (readonly)
    // configuration when this view controller's loadView() runs, so it can't
    // be updated for an already-running bridge. Saving a new server URL
    // therefore needs a fresh MainViewController — instanceDescriptor() above
    // will then pick up the new host — rather than just navigating the
    // existing WebView.
    static func reloadForUpdatedServerUrl() {
        guard let window = (UIApplication.shared.delegate as? AppDelegate)?.window else { return }
        window.rootViewController = MainViewController()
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
