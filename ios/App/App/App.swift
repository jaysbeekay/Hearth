import SwiftUI
import Capacitor

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            BridgeView()
                .ignoresSafeArea()
                .onOpenURL { url in
                    // #1112: a file opened with Hearth is kept for the page
                    // to take. Hearth has no URL scheme of its own.
                    if url.isFileURL {
                        SharedInbox.receive(url)
                    } else {
                        SceneDelegateProxy.shared.handle(openURL: url)
                    }
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
