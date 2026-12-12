import Foundation
import Capacitor

@objc(ServerConfigPlugin)
public class ServerConfigPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ServerConfigPlugin"
    public let jsName = "ServerConfig"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getServerUrl", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setServerUrl", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearServerUrl", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "importClientCertificate", returnType: CAPPluginReturnPromise)
    ]

    // Shared with Settings.bundle (root.plist) so the server address can also
    // be changed from iOS Settings > Hearth, not just the in-app form.
    static let serverUrlDefaultsKey = "server_url"

    @objc func getServerUrl(_ call: CAPPluginCall) {
        call.resolve(["url": UserDefaults.standard.string(forKey: Self.serverUrlDefaultsKey) ?? ""])
    }

    @objc func setServerUrl(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), !raw.isEmpty else {
            call.reject("Missing url")
            return
        }
        // #712: the JS shell checks the address too, but the bridge is also
        // reachable from the server's own pages, so check it here as well.
        guard let url = Self.validServerUrl(raw) else {
            call.reject("Address must be https://, or http:// to a local hostname")
            return
        }
        onBundledPage(call) {
            UserDefaults.standard.set(url, forKey: Self.serverUrlDefaultsKey)
            call.resolve()
            // Restart so the new host is added to the bridge's
            // allowedNavigationHostnames — see MainViewController.instanceDescriptor().
            // Without this, navigating the WebView straight to `url` would get
            // bounced out to Safari instead of loading in-app.
            MainViewController.reloadForUpdatedServerUrl()
        }
    }

    @objc func clearServerUrl(_ call: CAPPluginCall) {
        onBundledPage(call) {
            UserDefaults.standard.removeObject(forKey: Self.serverUrlDefaultsKey)
            call.resolve()
            MainViewController.reloadForUpdatedServerUrl()
        }
    }

    @objc func importClientCertificate(_ call: CAPPluginCall) {
        onBundledPage(call) { [weak self] in
            guard let viewController = self?.bridge?.viewController else {
                call.reject("No view controller available")
                return
            }
            ClientCertManager.shared.presentImportFlow(from: viewController) { result in
                switch result {
                case .success(let label):
                    call.resolve(["label": label])
                case .failure(let error):
                    call.reject(error.localizedDescription)
                }
            }
        }
    }

    // #712: runs `action` on the main queue only when the page calling the
    // plugin is one of the app's bundled pages. In connected mode the remote
    // server's pages can reach this plugin too, and must not be able to
    // repoint the app or swap its certificate.
    private func onBundledPage(_ call: CAPPluginCall, _ action: @escaping () -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let bridge = self?.bridge,
                  let page = bridge.webView?.url,
                  page.scheme?.lowercased() == bridge.config.localURL.scheme?.lowercased(),
                  page.host?.lowercased() == bridge.config.localURL.host?.lowercased(),
                  page.port == bridge.config.localURL.port else {
                call.reject("Only Hearth's own setup screen can change this.")
                return
            }
            action()
        }
    }

    // #712: mirrors normalizeUrl/allowsCleartext in ios-shell/www/app.js and
    // ServerUrlRules.java: https, or http to a local hostname, with a host and
    // no user info.
    static func validServerUrl(_ raw: String) -> String? {
        var trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while trimmed.hasSuffix("/") { trimmed.removeLast() }
        guard let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              let host = components.host, !host.isEmpty,
              components.user == nil, components.password == nil else {
            return nil
        }
        if scheme == "https" { return trimmed }
        if scheme == "http" && allowsCleartext(host) { return trimmed }
        return nil
    }

    static func allowsCleartext(_ hostname: String) -> Bool {
        let host = hostname.lowercased()
        return ["localhost", "127.0.0.1", "::1", "[::1]"].contains(host)
            || host.hasSuffix(".local") || host.hasSuffix(".home.arpa")
    }

    // #712: whether a client-certificate challenge from `host` is from the
    // saved Hearth server.
    static func isSavedServerHost(_ host: String) -> Bool {
        guard let saved = UserDefaults.standard.string(forKey: serverUrlDefaultsKey),
              let savedHost = URLComponents(string: saved.trimmingCharacters(in: .whitespacesAndNewlines))?.host?.lowercased(),
              !savedHost.isEmpty else {
            return false
        }
        return savedHost == host.lowercased()
    }

    // Capacitor calls this for every registered plugin when the WKWebView
    // hits an HTTP auth challenge (see WebViewDelegationHandler in
    // @capacitor/ios). Returning false defers to the default disposition
    // (.rejectProtectionSpace), which is what mTLS-protected servers need
    // when no client certificate has been imported yet.
    public override func handleWKWebViewURLAuthenticationChallenge(
        _ challenge: URLAuthenticationChallenge,
        completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void
    ) -> Bool {
        // #712: only the saved Hearth server gets the certificate, not any
        // other host a page loads from that asks for one.
        guard challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodClientCertificate,
              Self.isSavedServerHost(challenge.protectionSpace.host),
              let (identity, certificates) = ClientCertManager.shared.storedIdentity() else {
            return false
        }
        let credential = URLCredential(identity: identity, certificates: certificates, persistence: .forSession)
        completionHandler(.useCredential, credential)
        return true
    }
}
