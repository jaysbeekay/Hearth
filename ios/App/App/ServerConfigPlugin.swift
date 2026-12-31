import Foundation
import UIKit
import Capacitor
import WebKit

@objc(ServerConfigPlugin)
public class ServerConfigPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ServerConfigPlugin"
    public let jsName = "ServerConfig"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getServerUrl", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setServerUrl", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "importClientCertificate", returnType: CAPPluginReturnPromise)
    ]

    // Shared with Settings.bundle (root.plist) so the server address can also
    // be changed from iOS Settings > Hearth, not just the in-app form.
    static let serverUrlDefaultsKey = "server_url"

    // #781: whether a page of the saved server has loaded since getServerUrl
    // was last called. Main thread only.
    private var serverOpened = false

    // Reports each loaded page from an isolated script world, which the pages
    // themselves can't reach. A page that fails part way never gets there.
    public override func load() {
        guard let content = bridge?.webView?.configuration.userContentController else { return }
        content.add(self, contentWorld: .defaultClient, name: Self.pageLoadedHandler)
        content.addUserScript(WKUserScript(
            source: "addEventListener('load', () => webkit.messageHandlers.\(Self.pageLoadedHandler).postMessage(null))",
            injectionTime: .atDocumentStart, forMainFrameOnly: true, in: .defaultClient))
    }

    private static let pageLoadedHandler = "hearthPageLoaded"

    @objc func getServerUrl(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let opened = self.serverOpened
            self.serverOpened = false
            call.resolve([
                "url": UserDefaults.standard.string(forKey: Self.serverUrlDefaultsKey) ?? "",
                "opened": opened
            ])
        }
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
        onBundledPage(call) { [weak self] in
            let save = {
                UserDefaults.standard.set(url, forKey: ServerConfigPlugin.serverUrlDefaultsKey)
                call.resolve()
                // Restart so the new host is added to the bridge's
                // allowedNavigationHostnames — see MainViewController.instanceDescriptor().
                // Without this, navigating the WebView straight to `url` would get
                // bounced out to Safari instead of loading in-app.
                MainViewController.reloadForUpdatedServerUrl()
            }
            // #712 review: the page check runs when the call is handled, not
            // when it was sent, so a server page could race it by navigating
            // to the bundled page. Moving to a different server therefore also
            // needs the person's yes in a native alert no page can answer.
            // A same-host port or scheme change is another server too.
            let savedOrigin = ServerConfigPlugin.normalisedOrigin(
                UserDefaults.standard.string(forKey: ServerConfigPlugin.serverUrlDefaultsKey))
            let newOrigin = ServerConfigPlugin.normalisedOrigin(url)
            guard let savedOrigin, savedOrigin != newOrigin else {
                save()
                return
            }
            guard let viewController = self?.bridge?.viewController else {
                call.reject("No view controller available")
                return
            }
            let alert = UIAlertController(
                title: "Switch Hearth server?",
                message: "Connect this app to \(newOrigin ?? url) instead of \(savedOrigin)?",
                preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in call.reject("Cancelled") })
            alert.addAction(UIAlertAction(title: "Switch", style: .default) { _ in
                // #1112: a file sent to Hearth was meant for the server it left.
                SharedInbox.clear(id: nil) { DispatchQueue.main.async { save() } }
            })
            viewController.present(alert, animated: true)
        }
    }

    @objc func importClientCertificate(_ call: CAPPluginCall) {
        onBundledPage(call) { [weak self] in
            guard let viewController = self?.bridge?.viewController else {
                call.reject("No view controller available")
                return
            }
            // #732: like a server switch, the page check can be raced, so
            // the import also needs a yes in a native alert no page can answer.
            // One prompt at a time, so a page can't stack them.
            guard let self, !self.importPromptShowing else {
                call.reject("A certificate import is already waiting for an answer.")
                return
            }
            self.importPromptShowing = true
            let alert = UIAlertController(
                title: "Import a client certificate?",
                message: ServerConfigPlugin.importConfirmationMessage,
                preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { [weak self] _ in
                self?.importPromptShowing = false
                call.reject("Cancelled")
            })
            alert.addAction(UIAlertAction(title: "Choose file", style: .default) { [weak self] _ in
                self?.importPromptShowing = false
                ClientCertManager.shared.presentImportFlow(from: viewController) { result in
                    switch result {
                    case .success(let label):
                        call.resolve(["label": label])
                    case .failure(let error):
                        call.reject(error.localizedDescription)
                    }
                }
            })
            viewController.present(alert, animated: true)
        }
    }

    // Only touched on the main queue (onBundledPage and the alert's actions).
    private var importPromptShowing = false

    static let importConfirmationMessage =
        "Only continue if you chose Import certificate on Hearth's setup screen."

    // #712: follows normalizeUrl/allowsCleartext in ios-shell/www/app.js and
    // ServerUrlRules.java: https, or http to a local hostname, with a host.
    // Stricter than app.js on user info, which a server address never needs.
    static func validServerUrl(_ raw: String) -> String? {
        var trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        while trimmed.hasSuffix("/") { trimmed.removeLast() }
        guard let components = URLComponents(string: trimmed),
              let scheme = components.scheme?.lowercased(),
              let host = components.host, isValidHost(of: trimmed),
              components.user == nil, components.password == nil else {
            return nil
        }
        if scheme == "https" { return trimmed }
        if scheme == "http" && allowsCleartext(host) { return trimmed }
        return nil
    }

    // #733: the host as URL (not URLComponents) gives it, the ASCII form the
    // WebView and MainViewController use, so an internationalised name is
    // checked as xn-- labels, as Android does. Dot-separated labels of
    // letters, digits, underscores and inner hyphens, 1 to 63 characters
    // each, or an IPv6 literal that inet_pton accepts.
    static func isValidHost(of url: String) -> Bool {
        guard let raw = URL(string: url)?.host, let h = normalise(host: raw) else { return false }
        if h.contains(":") {
            var address = in6_addr()
            return h.withCString { inet_pton(AF_INET6, $0, &address) } == 1
        }
        guard h.count <= 253 else { return false }
        return h.split(separator: ".", omittingEmptySubsequences: false).allSatisfy { label in
            (1...63).contains(label.count)
                && label.first != "-" && label.last != "-"
                && label.allSatisfy { ($0.isASCII && ($0.isLetter || $0.isNumber)) || $0 == "-" || $0 == "_" }
        }
    }

    static func allowsCleartext(_ hostname: String) -> Bool {
        let host = hostname.lowercased()
        return ["localhost", "127.0.0.1", "::1", "[::1]"].contains(host)
            || host.hasSuffix(".local") || host.hasSuffix(".home.arpa")
    }

    // Scheme, host and effective port, e.g. "https://a.example:443"; nil
    // without a host. Two URLs with the same origin reach the same server.
    static func normalisedOrigin(_ url: String?) -> String? {
        guard let url,
              let components = URLComponents(string: url.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = components.host.flatMap({ normalise(host: $0) }),
              let scheme = components.scheme?.lowercased() else {
            return nil
        }
        let port = components.port ?? (scheme == "http" ? 80 : 443)
        return "\(scheme)://\(host):\(port)"
    }

    // #787: the scheme, host and port of the saved server when it is plain
    // http to a local host, for MainViewController to make the bridge trust;
    // nil otherwise. The saved address is checked again because it can also be
    // typed in iOS Settings, which checks nothing.
    static func cleartextOrigin(_ saved: String?) -> String? {
        guard let saved, let valid = validServerUrl(saved),
              let url = URL(string: valid), url.scheme?.lowercased() == "http",
              var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else {
            return nil
        }
        components.path = ""
        components.query = nil
        components.fragment = nil
        return components.string
    }

    // #1112: whether `page` is on the saved server's own origin. The web view
    // reports an international name in its xn-- form, which URL(string:)
    // gives too, so the saved address is tried as typed and in that form.
    static func isSavedOrigin(_ page: String?) -> Bool {
        guard let page = normalisedOrigin(page),
              let saved = UserDefaults.standard.string(forKey: serverUrlDefaultsKey)?
                .trimmingCharacters(in: .whitespacesAndNewlines) else { return false }
        return page == normalisedOrigin(saved) || page == normalisedOrigin(URL(string: saved)?.absoluteString)
    }

    static func normalise(host: String) -> String? {
        var h = host.lowercased()
        if h.hasPrefix("[") && h.hasSuffix("]") { h = String(h.dropFirst().dropLast()) }
        if h.hasSuffix(".") { h = String(h.dropLast()) }
        return h.isEmpty ? nil : h
    }

    // #712: whether a client-certificate challenge from host:port is the
    // saved Hearth server. A port of 0 means unknown and only the host counts.
    static func isSavedServer(host: String, port: Int) -> Bool {
        // URL, not URLComponents, for the saved host (#728 review): it keeps
        // an internationalised name in the ASCII form the challenge uses, as
        // MainViewController.instanceDescriptor() relies on too.
        guard let saved = UserDefaults.standard.string(forKey: serverUrlDefaultsKey),
              let savedUrl = URL(string: saved.trimmingCharacters(in: .whitespacesAndNewlines)),
              let savedHost = savedUrl.host.flatMap({ normalise(host: $0) }),
              savedHost == normalise(host: host) else {
            return false
        }
        let savedPort = savedUrl.port ?? (savedUrl.scheme?.lowercased() == "http" ? 80 : 443)
        return port == 0 || port == savedPort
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
              Self.isSavedServer(host: challenge.protectionSpace.host, port: challenge.protectionSpace.port),
              let (identity, certificates) = ClientCertManager.shared.storedIdentity() else {
            return false
        }
        let credential = URLCredential(identity: identity, certificates: certificates, persistence: .forSession)
        completionHandler(.useCredential, credential)
        return true
    }
}

extension ServerConfigPlugin: WKScriptMessageHandler {
    // #781: tells the app's own page that the server did open, so that a page
    // failing later isn't taken for a server that can't be reached.
    public func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let saved = Self.normalisedOrigin(UserDefaults.standard.string(forKey: Self.serverUrlDefaultsKey))
        if let saved, Self.normalisedOrigin(message.frameInfo.request.url?.absoluteString) == saved {
            serverOpened = true
        }
    }
}

extension CAPPlugin {
    // #712: runs `action` on the main queue only when the page calling the
    // plugin is one of the app's bundled pages. In connected mode the remote
    // server's pages can reach this plugin too, and must not be able to
    // repoint the app, swap its certificate, choose what Siri says (#542) or
    // use the app lock (#841).
    func onBundledPage(_ call: CAPPluginCall, _ action: @escaping () -> Void) {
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
}
