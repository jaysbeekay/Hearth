import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    // Capacitor's template makes a plain CAPBridgeViewController. Hearth's
    // subclass registers the app's own plugins and guards the bridge.
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        MainViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

// A new generation makes BridgeView throw away CapacitorView and build a new
// one, and with it a new MainViewController and bridge.
final class BridgeReload: ObservableObject {
    static let shared = BridgeReload()
    @Published var generation = 0
}

struct BridgeView: View {
    @ObservedObject private var bridgeReload = BridgeReload.shared

    var body: some View {
        CapacitorView().id(bridgeReload.generation)
    }
}
