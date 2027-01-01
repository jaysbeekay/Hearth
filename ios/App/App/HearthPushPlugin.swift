import Capacitor
import CryptoKit
import UIKit
import UserNotifications

// #1082: true push for the connected app. "Notify this phone" on the server's
// pages calls register(), and the phone is saved on the server as an ordinary
// push device: its address is the app's relay plus this phone's APNs token,
// and its keys are made here. The private key never leaves the Keychain, so
// neither the relay nor Apple can read a Reminder.
//
// Registered only in a build that names a relay (HearthPushRelayURL in
// Info.plist). Without one the pages keep scheduling Reminders on the phone.
//
// Until the app has a notification extension, a Reminder that arrives while
// the app is closed shows the relay's plain text ("Hearth reminder"), and its
// record opens when it is tapped: the app decrypts it then.
@objc(HearthPushPlugin)
public class HearthPushPlugin: CAPPlugin, CAPBridgedPlugin, NotificationHandlerProtocol {
    public let identifier = "HearthPushPlugin"
    public let jsName = "HearthPush"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "register", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "current", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unregister", returnType: CAPPluginReturnPromise)
    ]

    // The relay this build sends through, or nil when it names none.
    static var relayURL: String? {
        guard let value = Bundle.main.object(forInfoDictionaryKey: "HearthPushRelayURL") as? String,
              value.hasPrefix("https://"), URL(string: value)?.host != nil else { return nil }
        return value
    }

    // What the phone keeps while push is on, in one Keychain item.
    struct Registration: Codable {
        var endpoint: String
        var previousEndpoint: String?
        var userId: String
        var privateKey: Data
        var auth: Data

        var key: P256.KeyAgreement.PrivateKey? { try? P256.KeyAgreement.PrivateKey(rawRepresentation: privateKey) }
    }

    private static let keychainQuery: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "com.cjak.hearth.push",
        kSecAttrAccount as String: "registration"
    ]

    private static let installedKey = "hearthPushInstalled"

    private func stored() -> Registration? {
        var query = Self.keychainQuery
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(Registration.self, from: data)
    }

    private func store(_ registration: Registration?) -> Bool {
        let removed = SecItemDelete(Self.keychainQuery as CFDictionary)
        guard let registration else { return removed == errSecSuccess || removed == errSecItemNotFound }
        guard let data = try? JSONEncoder().encode(registration) else { return false }
        var item = Self.keychainQuery
        item[kSecValueData as String] = data
        // Readable while the phone is locked (a tap can come from the lock
        // screen), never in a backup or on another device.
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    // Calls waiting for Apple's answer to registerForRemoteNotifications().
    // Only touched on the main queue.
    private var waiting: [(Result<Data, Error>) -> Void] = []
    private var observers: [NSObjectProtocol] = []

    public override func load() {
        bridge?.notificationRouter.pushNotificationHandler = self
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: .capacitorDidRegisterForRemoteNotifications, object: nil, queue: .main) { [weak self] note in
            guard let token = note.object as? Data else { return }
            self?.tokenArrived(.success(token))
        })
        observers.append(center.addObserver(forName: .capacitorDidFailToRegisterForRemoteNotifications, object: nil, queue: .main) { [weak self] note in
            self?.tokenArrived(.failure(note.object as? Error ?? PushError.noToken))
        })
        // The Keychain outlives the app. A registration from before a
        // reinstall goes, so push isn't turned back on without being asked.
        let defaults = UserDefaults.standard
        if !defaults.bool(forKey: Self.installedKey) {
            _ = store(nil)
            defaults.set(true, forKey: Self.installedKey)
        }
        // Apple can change the token (a restore, a reinstall). Asking again at
        // each start is how the app hears of it; current() then reports the
        // old address so the server's row can follow.
        if stored() != nil {
            DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
        }
    }

    deinit {
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
    }

    enum PushError: LocalizedError {
        case noToken, notAllowed, noRelay, storage

        var errorDescription: String? {
            switch self {
            case .noToken: return "This phone couldn't register for push notifications. Check its connection, then try again."
            case .notAllowed: return "Notifications are off for Hearth. Turn them on in the phone's Settings, then try again."
            case .noRelay: return "This build of the Hearth app has no push relay."
            case .storage: return "The phone couldn't save its push keys."
            }
        }
    }

    private func tokenArrived(_ result: Result<Data, Error>) {
        if case .success(let token) = result, let relay = Self.relayURL, var registration = stored() {
            let endpoint = PushCrypto.endpoint(relay: relay, token: token)
            if endpoint != registration.endpoint {
                registration.previousEndpoint = registration.previousEndpoint ?? registration.endpoint
                registration.endpoint = endpoint
                _ = store(registration)
            }
        }
        let calls = waiting
        waiting = []
        calls.forEach { $0(result) }
    }

    // The APNs token, asked for now. Gives up after 15 seconds: Apple answers
    // neither way when the phone is offline.
    private func token(_ done: @escaping (Result<Data, Error>) -> Void) {
        DispatchQueue.main.async {
            var settled = false
            let finish: (Result<Data, Error>) -> Void = { result in
                guard !settled else { return }
                settled = true
                done(result)
            }
            self.waiting.append(finish)
            UIApplication.shared.registerForRemoteNotifications()
            DispatchQueue.main.asyncAfter(deadline: .now() + 15) { finish(.failure(PushError.noToken)) }
        }
    }

    @objc func register(_ call: CAPPluginCall) {
        guard let userId = call.getString("userId"), !userId.isEmpty else {
            call.reject("Missing userId")
            return
        }
        guard let relay = Self.relayURL else {
            call.reject(PushError.noRelay.localizedDescription)
            return
        }
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { allowed, _ in
            guard allowed else {
                call.reject(PushError.notAllowed.localizedDescription)
                return
            }
            self.token { result in
                guard case .success(let token) = result else {
                    call.reject(PushError.noToken.localizedDescription)
                    return
                }
                // New keys each time it is turned on, so a member never
                // inherits the keys of whoever had the phone before.
                let key = P256.KeyAgreement.PrivateKey()
                var auth = Data(count: 16)
                let filled = auth.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, 16, $0.baseAddress!) }
                let registration = Registration(
                    endpoint: PushCrypto.endpoint(relay: relay, token: token),
                    previousEndpoint: nil,
                    userId: userId,
                    privateKey: key.rawRepresentation,
                    auth: auth
                )
                guard filled == errSecSuccess, self.store(registration) else {
                    call.reject(PushError.storage.localizedDescription)
                    return
                }
                call.resolve([
                    "endpoint": registration.endpoint,
                    "keys": [
                        "p256dh": PushCrypto.base64url(key.publicKey.x963Representation),
                        "auth": PushCrypto.base64url(auth)
                    ]
                ])
            }
        }
    }

    @objc func current(_ call: CAPPluginCall) {
        guard let registration = stored(), let key = registration.key else {
            call.resolve([:])
            return
        }
        var state: [String: Any] = [
            "endpoint": registration.endpoint,
            "userId": registration.userId,
            "keys": [
                "p256dh": PushCrypto.base64url(key.publicKey.x963Representation),
                "auth": PushCrypto.base64url(registration.auth)
            ]
        ]
        if let previous = registration.previousEndpoint { state["previousEndpoint"] = previous }
        call.resolve(state)
    }

    @objc func unregister(_ call: CAPPluginCall) {
        guard store(nil) else {
            call.reject(PushError.storage.localizedDescription)
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.unregisterForRemoteNotifications()
            call.resolve()
        }
    }

    // A push that arrives while Hearth is open is shown like any other.
    public func willPresent(notification: UNNotification) -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    // A tapped push: its record opens, for the member push was turned on for.
    // Kept until the page is listening, since a tap can be what starts the app.
    public func didReceive(response: UNNotificationResponse) {
        guard response.actionIdentifier == UNNotificationDefaultActionIdentifier,
              let ciphertext = response.notification.request.content.userInfo["hearth"] as? String,
              let registration = stored(), let key = registration.key,
              let url = PushCrypto.tappedUrl(ciphertext: ciphertext, privateKey: key, auth: registration.auth, userId: registration.userId)
        else { return }
        notifyListeners("reminderTapped", data: ["url": url], retainUntilConsumed: true)
    }
}
