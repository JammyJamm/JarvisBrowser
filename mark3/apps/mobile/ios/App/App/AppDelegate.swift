import UIKit
import Capacitor
import JarvisNativePlugins

@objc(JarvisViewController)
class JarvisViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(JarvisBrowserEnginePlugin())
        bridge?.registerPluginInstance(JarvisSecureStoragePlugin())
        bridge?.registerPluginInstance(JarvisNetworkPlugin())
        bridge?.registerPluginInstance(JarvisBundleUpdaterPlugin())

        let defaults = UserDefaults.standard
        if let activePath = defaults.string(forKey: JarvisBundleUpdaterPlugin.activePathKey) {
            let pending = defaults.bool(forKey: JarvisBundleUpdaterPlugin.pendingVerifyKey)
            let indexHtml = (activePath as NSString).appendingPathComponent("index.html")
            if FileManager.default.fileExists(atPath: indexHtml) {
                if pending {
                    defaults.removeObject(forKey: JarvisBundleUpdaterPlugin.activePathKey)
                    defaults.set(false, forKey: JarvisBundleUpdaterPlugin.pendingVerifyKey)
                } else {
                    setServerBasePath(path: activePath)
                }
            }
        }
    }
}

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        return true
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

}
