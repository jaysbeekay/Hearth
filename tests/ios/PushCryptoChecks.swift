import CryptoKit
import Foundation

// Checks for ios/App/App/PushCrypto.swift (#1082), run on a Mac by the iOS
// check workflow, the same way as DueSummaryChecks.swift:
//   swiftc -parse-as-library ios/App/App/PushCrypto.swift tests/ios/PushCryptoChecks.swift -o /tmp/push-crypto-checks && /tmp/push-crypto-checks
//
// The message below was encrypted by the server's own library (web-push
// 3.6.7, aes128gcm) to the fixed key here, so this proves the phone reads
// what a Hearth server sends.
@main
struct PushCryptoChecks {
    static var failures = 0

    static func expect<T: Equatable>(_ actual: T, _ expected: T, _ name: String) {
        if actual == expected {
            print("ok: \(name)")
        } else {
            failures += 1
            print("FAILED: \(name)\n  expected \(expected)\n  got      \(actual)")
        }
    }

    static let privateKeyText = "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"
    static let publicKeyText = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"
    static let message = "CaZtt1gdlIu0yyDlKUtlSAAAEABBBBs668CJNmIVwQpafX6uqvnvG_7dp2iyWUf6mN0DfdeGu-hnTt48iziPAWx7XAxOCogrQxmCUXWzYUQO3uzozbO7hE6VROsa0gQ76CWcO8y2xgxjielKrvIbOS0eJooEKXDZ6wQPZR1R_XtKdBz8AnlNVJBVLzrQlCjUYyO8EicJBxTXlMzIQovhyseBcfM5ymNbLGYX82vGG1Y3Yf6AYuYT4M6TtvVmg3GhXGuPqDNFa5ayu3qF5PSa6TTVfa5CrbJs-v8h"

    static func main() throws {
        let key = try P256.KeyAgreement.PrivateKey(rawRepresentation: PushCrypto.data(base64url: privateKeyText)!)
        let auth = Data((0..<16).map { UInt8($0) })
        let body = PushCrypto.data(base64url: message)!

        expect(PushCrypto.base64url(key.publicKey.x963Representation), publicKeyText, "the public key is the uncompressed point, base64url")
        expect(PushCrypto.base64url(body), message, "base64url round trip")

        let plaintext = try PushCrypto.decrypt(body, privateKey: key, auth: auth)
        expect(
            PushCrypto.reminder(from: plaintext),
            PushCrypto.Reminder(title: "Car insurance renews in 7 days", body: "Renews 6 Jan 2027", url: "/contracts/c1", userId: "u1"),
            "decrypts a Reminder the server's library encrypted"
        )

        expect(PushCrypto.tappedUrl(ciphertext: message, privateKey: key, auth: auth, userId: "u1"), "/contracts/c1", "a tap opens the member's own Reminder")
        expect(PushCrypto.tappedUrl(ciphertext: message, privateKey: key, auth: auth, userId: "u2"), nil, "a tap opens nothing for another member")
        expect(PushCrypto.tappedUrl(ciphertext: "not base64 !", privateKey: key, auth: auth, userId: "u1"), nil, "a tap on something unreadable opens nothing")

        // Refused, not crashed on: another phone's key, another auth secret,
        // a changed byte, and a message cut short.
        let otherKey = P256.KeyAgreement.PrivateKey()
        expect((try? PushCrypto.decrypt(body, privateKey: otherKey, auth: auth)) == nil, true, "another key can't read it")
        expect((try? PushCrypto.decrypt(body, privateKey: key, auth: Data(repeating: 9, count: 16))) == nil, true, "another auth secret can't read it")
        var changed = body
        changed[changed.count - 20] ^= 1
        expect((try? PushCrypto.decrypt(changed, privateKey: key, auth: auth)) == nil, true, "a changed message is refused")
        for length in [0, 16, 21, 86, 100] {
            expect((try? PushCrypto.decrypt(body.prefix(length), privateKey: key, auth: auth)) == nil, true, "a message cut to \(length) bytes is refused")
        }

        expect(PushCrypto.reminder(from: Data("[]".utf8)), nil, "a push that isn't a Reminder is nothing")
        expect(PushCrypto.reminder(from: Data(#"{"body":"x"}"#.utf8)), nil, "a Reminder needs a title")

        expect(
            PushCrypto.endpoint(relay: "https://push.example/", token: Data([0xA1, 0x0B, 0xFF])),
            "https://push.example/push/ios/a10bff",
            "the endpoint is the relay, the platform and the token in lower-case hex"
        )

        if failures > 0 {
            print("\(failures) check(s) failed")
            exit(1)
        }
        print("all push crypto checks passed")
    }
}
