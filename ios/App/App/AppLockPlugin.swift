import Capacitor
import LocalAuthentication
import UIKit

/// App lock for standalone mode (#841). app.js shows the lock screen and
/// decides when to lock. This keeps the setting, runs the phone's own check
/// and covers the app while it is in the background. The cover stays until
/// app.js calls uncover(), so nothing shows if the page doesn't answer.
/// The Android copy is AppLockPlugin.java.
@objc(AppLockPlugin)
public class AppLockPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "AppLockPlugin"
    public let jsName = "AppLock"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setEnabled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "unlock", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setActive", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "uncover", returnType: CAPPluginReturnPromise)
    ]

    private enum CheckResult { case passed, noPasscode, cancelled, failed }

    private static let enabledKey = "app_lock_enabled"
    /// As saved; DueSummary.appLockIsOn() says what it means.
    static var setting: Any? { UserDefaults.standard.object(forKey: enabledKey) }
    static var isOn: Bool { DueSummary.appLockIsOn(setting) }

    // All of this is only touched on the main queue.
    /// Whether standalone mode, or its lock screen, is showing.
    private var active = false
    /// Held for as long as a check is open.
    private var check: LAContext?
    private var cover: UIView?
    /// This clock keeps going while the phone sleeps, and changing the
    /// phone's time doesn't move it.
    private var leftAt: ContinuousClock.Instant?

    private var window: UIWindow? { bridge?.viewController?.view.window }

    public override func load() {
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(willDeactivate), name: UIScene.willDeactivateNotification, object: nil)
        center.addObserver(self, selector: #selector(didEnterBackground), name: UIScene.didEnterBackgroundNotification, object: nil)
        center.addObserver(self, selector: #selector(returned), name: UIScene.didActivateNotification, object: nil)
    }

    // MARK: Called by app.js

    @objc func getStatus(_ call: CAPPluginCall) {
        onBundledPage(call) {
            call.resolve(["enabled": Self.isOn, "hasPasscode": Self.problem(with: LAContext()) != .noPasscode])
        }
    }

    /// Turning it on or off needs the check. Without a passcode there is
    /// nothing to check, so it can then only be turned off.
    @objc func setEnabled(_ call: CAPPluginCall) {
        guard let enabled = call.getBool("enabled") else {
            call.reject("Missing value")
            return
        }
        onBundledPage(call) {
            self.runCheck(enabled ? "Turn on app lock." : "Turn off app lock.") { result in
                guard result == .passed || (result == .noPasscode && !enabled) else {
                    call.reject(result == .cancelled ? "Cancelled" : "Failed")
                    return
                }
                UserDefaults.standard.set(enabled, forKey: Self.enabledKey)
                // Siri's answers name records, so they go as the lock comes on.
                // It never reads them while it is on, but none may be left behind.
                if enabled, (try? DueSummary.clear(in: DueSummary.appFolder)) == nil {
                    UserDefaults.standard.set(false, forKey: Self.enabledKey)
                    call.reject("Failed")
                    return
                }
                call.resolve()
            }
        }
    }

    @objc func unlock(_ call: CAPPluginCall) {
        onBundledPage(call) {
            self.runCheck("Unlock Hearth.") { result in
                switch result {
                case .passed: call.resolve(["result": "unlocked"])
                case .noPasscode: call.resolve(["result": "noPasscode"])
                case .cancelled: call.reject("Cancelled")
                case .failed: call.reject("Failed")
                }
            }
        }
    }

    @objc func setActive(_ call: CAPPluginCall) {
        onBundledPage(call) {
            self.active = call.getBool("active") ?? false
            if !self.active { self.removeCover() }
            call.resolve()
        }
    }

    @objc func uncover(_ call: CAPPluginCall) {
        onBundledPage(call) {
            // Already leaving again: keep the cover, and ask again on return.
            if self.isInFront { self.removeCover() }
            call.resolve()
        }
    }

    // MARK: The check

    /// Why this phone can't run the check, or nil if it can.
    private static func problem(with context: LAContext) -> CheckResult? {
        var error: NSError?
        if context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) { return nil }
        return (error as? LAError)?.code == .passcodeNotSet ? .noPasscode : .failed
    }

    /// Face ID or Touch ID, then the passcode if that fails or isn't set up.
    private func runCheck(_ reason: String, done: @escaping (CheckResult) -> Void) {
        guard check == nil else {
            done(.failed)
            return
        }
        let context = LAContext()
        if let problem = Self.problem(with: context) {
            done(problem)
            return
        }
        check = context
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { passed, error in
            DispatchQueue.main.async {
                self.check = nil
                if passed {
                    self.leftAt = nil
                    done(.passed)
                } else {
                    let code = (error as? LAError)?.code
                    done(code == .userCancel || code == .systemCancel || code == .appCancel ? .cancelled : .failed)
                }
                self.returned()
            }
        }
    }

    // MARK: The cover

    private var isInFront: Bool { window?.windowScene?.activationState == .foregroundActive }

    // The app switcher shows the app from here on, before it is in the background.
    @objc private func willDeactivate() {
        guard Self.isOn, active, cover == nil, let window else { return }
        let view = UIView(frame: window.bounds)
        view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.backgroundColor = .systemBackground
        view.accessibilityViewIsModal = true
        window.addSubview(view)
        cover = view
    }

    @objc private func didEnterBackground() {
        if Self.isOn, active, leftAt == nil { leftAt = .now }
    }

    /// Back in front. Behind a check, this waits for the check to end.
    @objc private func returned() {
        guard check == nil, isInFront else { return }
        guard let leftAt else {
            // Only a glance away, such as at Control Center.
            removeCover()
            return
        }
        notifyListeners("returned", data: ["awayMs": leftAt.duration(to: .now) / .milliseconds(1)])
    }

    private func removeCover() {
        leftAt = nil
        cover?.removeFromSuperview()
        cover = nil
    }
}
