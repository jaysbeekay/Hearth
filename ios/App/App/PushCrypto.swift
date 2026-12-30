import CryptoKit
import Foundation

// #1082: what the phone does with a pushed Reminder. Its server encrypts each
// one to this phone's keys as Web Push does (RFC 8291, aes128gcm), and the
// relay and Apple pass the ciphertext on without being able to read it.
//
// Only Foundation and CryptoKit, so the iOS check workflow can compile this
// file with tests/ios/PushCryptoChecks.swift and run it on a Mac.
enum PushCrypto {
    enum Failure: Error {
        case malformed
    }

    static func base64url(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    static func data(base64url text: String) -> Data? {
        var base64 = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while base64.count % 4 != 0 { base64 += "=" }
        return Data(base64Encoded: base64)
    }

    // What the server is told to send to: the relay, the platform, and the
    // APNs token in the one spelling the relay limits it by.
    static func endpoint(relay: String, token: Data) -> String {
        let base = relay.hasSuffix("/") ? String(relay.dropLast()) : relay
        return "\(base)/push/ios/\(token.map { String(format: "%02x", $0) }.joined())"
    }

    // The plaintext of one aes128gcm message (RFC 8188 header, one record).
    static func decrypt(_ message: Data, privateKey: P256.KeyAgreement.PrivateKey, auth: Data) throws -> Data {
        let body = [UInt8](message)
        // salt (16), record size (4), key id length (1), then the sender's key.
        guard body.count > 21 else { throw Failure.malformed }
        let keyLength = Int(body[20])
        guard keyLength == 65, body.count > 21 + keyLength + 16 else { throw Failure.malformed }
        let salt = Data(body[0..<16])
        let senderKey = Data(body[21..<(21 + keyLength)])
        let sealed = Data(body[(21 + keyLength)...])

        let sender = try P256.KeyAgreement.PublicKey(x963Representation: senderKey)
        let shared = try privateKey.sharedSecretFromKeyAgreement(with: sender)
        var keyInfo = Data("WebPush: info\0".utf8)
        keyInfo.append(privateKey.publicKey.x963Representation)
        keyInfo.append(senderKey)
        let secret = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: auth, sharedInfo: keyInfo, outputByteCount: 32)
        let key = HKDF<SHA256>.deriveKey(inputKeyMaterial: secret, salt: salt, info: Data("Content-Encoding: aes128gcm\0".utf8), outputByteCount: 16)
        let nonce = HKDF<SHA256>.deriveKey(inputKeyMaterial: secret, salt: salt, info: Data("Content-Encoding: nonce\0".utf8), outputByteCount: 12)

        let box = try AES.GCM.SealedBox(
            nonce: AES.GCM.Nonce(data: nonce.withUnsafeBytes { Data($0) }),
            ciphertext: Data(sealed.dropLast(16)),
            tag: Data(sealed.suffix(16))
        )
        var plain = [UInt8](try AES.GCM.open(box, using: key))
        // The record ends with a 2 (last record) and then any padding zeros.
        while plain.last == 0 { plain.removeLast() }
        guard plain.last == 2 else { throw Failure.malformed }
        plain.removeLast()
        return Data(plain)
    }

    struct Reminder: Equatable {
        let title: String
        let body: String
        let url: String?
        let userId: String?
    }

    // The Reminder in a decrypted push, or nil when it isn't one.
    static func reminder(from plaintext: Data) -> Reminder? {
        guard let json = try? JSONSerialization.jsonObject(with: plaintext) as? [String: Any],
              let title = json["title"] as? String, !title.isEmpty else { return nil }
        return Reminder(
            title: title,
            body: json["body"] as? String ?? "",
            url: json["url"] as? String,
            userId: json["userId"] as? String
        )
    }

    // The record a tapped push opens, only for the member push was turned on
    // for: a phone that changed hands in the household shows nothing of the
    // other member's.
    static func tappedUrl(ciphertext: String, privateKey: P256.KeyAgreement.PrivateKey, auth: Data, userId: String) -> String? {
        guard let message = data(base64url: ciphertext),
              let plaintext = try? decrypt(message, privateKey: privateKey, auth: auth),
              let reminder = reminder(from: plaintext),
              reminder.userId == userId else { return nil }
        return reminder.url
    }
}
