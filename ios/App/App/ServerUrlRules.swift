import Foundation

// The checks ServerConfigPlugin and MainViewController apply to the server's
// address. Foundation only, so tests/ios/ServerUrlRulesChecks.swift can run them.
enum ServerUrlRules {
    // #1148: the link "Change server or mode" on a server's page. It only asks:
    // ServerConfigPlugin confirms with the person before anything opens. The
    // same address is in src/components/ChangeServerLink.tsx.
    static func asksForChooser(_ url: URL) -> Bool {
        url.absoluteString == "hearth-app://choose-server"
    }

    // #799: home network IP addresses (10/8, 172.16/12, 192.168/16 and
    // fc00::/7), in their usual spelling only. The same pattern is in the other
    // two copies; tests/fixtures/server-address-cases.json covers all three.
    private static let homeNetworkAddress = #"(?:10(?:\.(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){3}|"#
        + #"(?:172\.(?:1[6-9]|2[0-9]|3[01])|192\.168)(?:\.(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])){2}|\[f[cd][0-9a-f]{2}:[0-9a-f:]*\])"#

    // #712: follows normalizeUrl/allowsCleartext in ios-shell/www/app.js and
    // ServerUrlRules.java: https, or http to a local host, with a host.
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
        if scheme == "http" && (allowsCleartext(host) || isHomeNetworkUrl(trimmed)) { return trimmed }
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

    // Reads the address as typed: Foundation rewrites some other spellings,
    // which the other two copies refuse.
    private static func isHomeNetworkUrl(_ url: String) -> Bool {
        url.range(of: "^http://\(homeNetworkAddress)(?::[0-9]*)?(?:[/?#]|$)",
                  options: [.regularExpression, .caseInsensitive]) != nil
    }

    // Whether the app must not open a page the web view asks for: http to an
    // address that isn't local, or to a home network IP address that isn't the
    // saved server. As refusesLoad in ServerUrlRules.java. The web view may
    // leave an IPv6 address without its brackets.
    static func refusesPage(_ url: URL, isSavedServer: Bool) -> Bool {
        guard url.scheme?.lowercased() == "http", let raw = url.host else { return false }
        if allowsCleartext(raw) { return false }
        let host = raw.contains(":") && !raw.hasPrefix("[") ? "[\(raw)]" : raw
        let isHomeNetwork = host.range(of: "^\(homeNetworkAddress)$", options: [.regularExpression, .caseInsensitive]) != nil
        return !(isHomeNetwork && isSavedServer)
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

    static func normalise(host: String) -> String? {
        var h = host.lowercased()
        if h.hasPrefix("[") && h.hasSuffix("]") { h = String(h.dropFirst().dropLast()) }
        if h.hasSuffix(".") { h = String(h.dropLast()) }
        return h.isEmpty ? nil : h
    }
}
