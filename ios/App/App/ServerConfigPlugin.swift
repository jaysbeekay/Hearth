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
        CAPPluginMethod(name: "importClientCertificate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "takeChooserRequest", returnType: CAPPluginReturnPromise)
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
        guard let url = ServerUrlRules.validServerUrl(raw) else {
            call.reject("Address must be https://, or http:// to a local hostname or home network address")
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

    // #1148: the person said yes to "Change server or mode", and the app's own
    // page hasn't been told yet. Main thread only.
    private var chooserAsked = false

    // A server's page only asks: nothing opens without a yes in this alert. It
    // isn't shown over another one, so a page can't stack them.
    private func confirmChooser() {
        guard let viewController = bridge?.viewController, viewController.presentedViewController == nil else { return }
        let alert = UIAlertController(
            title: "Change server or mode?",
            message: "Hearth will leave this server and show its first screen. Your records stay on the server, "
                + "and its address is kept so you can connect again.",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        alert.addAction(UIAlertAction(title: "Continue", style: .default) { [weak self] _ in
            guard let self, let bridge = self.bridge else { return }
            self.chooserAsked = true
            bridge.webView?.load(URLRequest(url: bridge.config.localURL))
        })
        viewController.present(alert, animated: true)
    }

    // Whether the person just asked for the chooser. Says so once, and only to
    // the app's own page.
    @objc func takeChooserRequest(_ call: CAPPluginCall) {
        onBundledPage(call) { [weak self] in
            call.resolve(["asked": self?.chooserAsked ?? false])
            self?.chooserAsked = false
        }
    }

    // Only touched on the main queue (onBundledPage and the alert's actions).
    private var importPromptShowing = false

    static let importConfirmationMessage =
        "Only continue if you chose Import certificate on Hearth's setup screen."

    // Scheme, host and effective port, e.g. "https://a.example:443"; nil
    // without a host. Two URLs with the same origin reach the same server.
    static func normalisedOrigin(_ url: String?) -> String? {
        guard let url,
              let components = URLComponents(string: url.trimmingCharacters(in: .whitespacesAndNewlines)),
              let host = components.host.flatMap({ ServerUrlRules.normalise(host: $0) }),
              let scheme = components.scheme?.lowercased() else {
            return nil
        }
        let port = components.port ?? (scheme == "http" ? 80 : 443)
        return "\(scheme)://\(host):\(port)"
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

    // #799: Capacitor asks this before it opens a page, redirects included. It
    // allows the saved server's host on any port and scheme, but the person was
    // warned about one http address only, so a server can't send the app to
    // another: that ends on the app's own page, as a page that can't load does.
    // Other hosts are left to Capacitor, which opens them in Safari.
    public override func shouldOverrideLoad(_ navigationAction: WKNavigationAction) -> NSNumber? {
        // #1148: the address a server's page uses to ask for the chooser opens nothing itself.
        if let url = navigationAction.request.url, ServerUrlRules.asksForChooser(url) {
            confirmChooser()
            return true
        }
        guard let url = navigationAction.request.url, let host = url.host,
              let config = bridge?.config, config.shouldAllowNavigation(to: host),
              ServerUrlRules.refusesPage(url, isSavedServer: Self.isSavedOrigin(url.absoluteString)) else { return nil }
        if navigationAction.targetFrame?.isMainFrame != false, let errorURL = config.errorPathURL {
            bridge?.webView?.load(URLRequest(url: errorURL))
        }
        return true
    }

    // #712: whether a client-certificate challenge from host:port is the
    // saved Hearth server. A port of 0 means unknown and only the host counts.
    static func isSavedServer(host: String, port: Int) -> Bool {
        // URL, not URLComponents, for the saved host (#728 review): it keeps
        // an internationalised name in the ASCII form the challenge uses, as
        // MainViewController.instanceDescriptor() relies on too.
        guard let saved = UserDefaults.standard.string(forKey: serverUrlDefaultsKey),
              let savedUrl = URL(string: saved.trimmingCharacters(in: .whitespacesAndNewlines)),
              let savedHost = savedUrl.host.flatMap({ ServerUrlRules.normalise(host: $0) }),
              savedHost == ServerUrlRules.normalise(host: host) else {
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
