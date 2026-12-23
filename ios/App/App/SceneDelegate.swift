import UIKit
import Capacitor

// Built with the iOS 27 SDK, an app without scenes quits at launch (#823).
// UIKit makes the window from Main.storyboard, named in Info.plist's scene
// manifest, so MainViewController is already in place here. Unlike Capacitor's
// template, don't make another one: that would run two bridges.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    // The App plugin needs these two calls to report opened URLs.
    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

}
