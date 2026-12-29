import AppIntents
import Foundation

// Siri and Shortcuts entry points (#533, #542). CheckWhatsDueIntent answers
// from the summary in DueSummary.swift; the others only open the app on a
// screen and never read or write household data. They are compiled into the
// app and run in its process, so no SiriKit entitlement, App Group or URL
// scheme is involved. The phrases are listed in HearthShortcuts below and
// show up in the Shortcuts app without any setup.

/// The screens Siri can open. A fixed list, so nothing free-text from Siri
/// ever reaches the WebView.
enum HearthRoute: String {
    case addContract
    case addProduct
    case whatsDue

    /// Path on the user's own Hearth server, used in connected mode.
    var serverPath: String {
        switch self {
        case .addContract: return "/contracts/new"
        case .addProduct: return "/products/new"
        case .whatsDue: return "/dashboard"
        }
    }
}

struct AddContractIntent: AppIntent {
    static let title: LocalizedStringResource = "Add a contract"
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        PendingRoute.set(.addContract)
        return .result()
    }
}

struct AddProductIntent: AppIntent {
    static let title: LocalizedStringResource = "Add a product"
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        PendingRoute.set(.addProduct)
        return .result()
    }
}

/// Says what's due without opening the app (#542). The answer names household
/// records, so this phone must be unlocked.
struct CheckWhatsDueIntent: AppIntent {
    static let title: LocalizedStringResource = "What's due"
    static let openAppWhenRun = false
    static let authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

    func perform() async throws -> some IntentResult & ProvidesDialog {
        let answer = DueSummary.answer(in: DueSummary.appFolder, now: Date(), timeZone: .current, lockSetting: AppLockPlugin.setting)
        return .result(dialog: "\(answer)")
    }
}

struct WhatsDueIntent: AppIntent {
    static let title: LocalizedStringResource = "Show what's due"
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        PendingRoute.set(.whatsDue)
        return .result()
    }
}

struct HearthShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: AddContractIntent(),
            phrases: ["Add a contract in \(.applicationName)"],
            shortTitle: "Add a contract",
            systemImageName: "doc.badge.plus"
        )
        AppShortcut(
            intent: AddProductIntent(),
            phrases: ["Add a product in \(.applicationName)"],
            shortTitle: "Add a product",
            systemImageName: "shippingbox"
        )
        AppShortcut(
            intent: CheckWhatsDueIntent(),
            phrases: ["What's due in \(.applicationName)"],
            shortTitle: "What's due",
            systemImageName: "text.bubble"
        )
        AppShortcut(
            intent: WhatsDueIntent(),
            phrases: ["Show what's due in \(.applicationName)"],
            shortTitle: "Show what's due",
            systemImageName: "calendar.badge.clock"
        )
    }
}
