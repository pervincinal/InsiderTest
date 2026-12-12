import UIKit
import WebKit
import Capacitor

/// MM-25: Capacitor's bridge view controller with one WebView preference changed, no game logic.
/// On iOS WKWebView's `javaScriptCanOpenWindowsAutomatically` defaults to false, so WebKit's popup
/// blocker may drop a `window.open` it does not count as a user gesture (the game's taps are canvas
/// `pointerup` events) without telling the page. With it true every `window.open` reaches Capacitor's
/// `WebViewDelegationHandler.webView(_:createWebViewWith:...)`, which hands the URL to the system
/// browser (Safari) and opens no second web view, so the game page stays. Android's Capacitor bridge
/// already sets the same flag (`Bridge.java` `setJavaScriptCanOpenWindowsAutomatically(true)`).
/// Used by Settings → About → Licences (QA-57-1). docs/MOBILE.md §4.2 "MM-25 re-check".
class TowerClashBridgeViewController: CAPBridgeViewController {
    override func webViewConfiguration(for instanceConfiguration: InstanceConfiguration) -> WKWebViewConfiguration {
        let configuration = super.webViewConfiguration(for: instanceConfiguration)
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = true
        return configuration
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = TowerClashBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
