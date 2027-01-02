import Foundation

// Runs tests/fixtures/server-address-cases.json (#799) against the iPhone app's
// copy of the rules. Like DueSummaryChecks.swift, it compiles together with the
// file it checks, and runs from the repository's root:
//   swiftc -parse-as-library ios/App/App/ServerUrlRules.swift tests/ios/ServerUrlRulesChecks.swift -o /tmp/server-url-checks && /tmp/server-url-checks
struct Cases: Decodable {
    let allowed: [String]
    let refused: [String]
}

@main
struct ServerUrlRulesChecks {
    static func main() throws {
        let file = URL(fileURLWithPath: "tests/fixtures/server-address-cases.json")
        let cases = try JSONDecoder().decode(Cases.self, from: Data(contentsOf: file))
        var failures = 0
        func expect(_ actual: String?, _ expected: String?, _ name: String) {
            if actual == expected { return }
            failures += 1
            print("FAILED: \(name)\n  expected \(expected ?? "nil")\n  got      \(actual ?? "nil")")
        }

        for url in cases.allowed { expect(ServerUrlRules.validServerUrl(url), url, "allows \(url)") }
        for url in cases.refused + [#"http://example.com\.local"#, #"http://192.168.1.20\@example.com"#] {
            expect(ServerUrlRules.validServerUrl(url), nil, "refuses \(url)")
            expect(ServerUrlRules.cleartextOrigin(url), nil, "doesn't trust \(url)")
        }
        // https stays allowed for any address.
        for url in ["https://8.8.8.8", "https://169.254.1.1:3000", "https://hearth.example.com", "https://[fe80::1]"] {
            expect(ServerUrlRules.validServerUrl(url), url, "allows \(url)")
        }
        // The one http origin the app trusts is the saved server's, port included.
        expect(ServerUrlRules.cleartextOrigin("http://192.168.1.20:3000/hearth?x=1"), "http://192.168.1.20:3000", "origin of an IPv4 address")
        expect(ServerUrlRules.cleartextOrigin("http://[fd00::1]:3000/hearth"), "http://[fd00::1]:3000", "origin of an IPv6 address")
        expect(ServerUrlRules.cleartextOrigin("https://192.168.1.20:3000"), nil, "origin of an https address")

        // Pages: http at a home network address only as the saved server, and never at a public one.
        let home = ["http://192.168.1.20:3000/login", "http://me@10.0.0.5/", "HTTP://172.16.0.1/", "http://[fd00::1]:3000/"]
        let other = ["http://172.32.0.1/", "http://8.8.8.8/", "http://hearth.example.com/", "http://192.168.1.20.example.com/", "http://[fe80::1]/"]
        let fine = ["https://192.168.1.20/", "https://8.8.8.8/", "http://hearth.local/", "http://localhost:3000/", "http://[::1]:3000/", "capacitor://localhost/index.html"]
        for (urls, asSaved, asOther) in [(home, false, true), (other, true, true), (fine, false, false)] {
            for url in urls {
                expect(String(ServerUrlRules.refusesPage(URL(string: url)!, isSavedServer: true)), String(asSaved), "the saved server's page \(url)")
                expect(String(ServerUrlRules.refusesPage(URL(string: url)!, isSavedServer: false)), String(asOther), "another server's page \(url)")
            }
        }

        // #1148: only the one address asks for the choice of server and mode.
        expect(String(ServerUrlRules.asksForChooser(URL(string: "hearth-app://choose-server")!)), "true", "asks for the chooser")
        for url in ["hearth-app://choose-server/?url=https://evil.example", "hearth-app://other", "https://choose-server", "capacitor://localhost/"] {
            expect(String(ServerUrlRules.asksForChooser(URL(string: url)!)), "false", "\(url) doesn't ask for the chooser")
        }

        print("\(cases.allowed.count) allowed and \(cases.refused.count) refused addresses checked, \(failures) failures")
        if cases.allowed.isEmpty || cases.refused.isEmpty || failures > 0 { exit(1) }
    }
}
