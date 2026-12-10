import Foundation
import CryptoKit
import ZIPFoundation
import Capacitor

@objc(JarvisBundleUpdaterPlugin)
public class JarvisBundleUpdaterPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "JarvisBundleUpdaterPlugin"
    public let jsName = "JarvisBundleUpdater"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "stageVerifiedBundle", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "confirmBundleHealthy", returnType: CAPPluginReturnPromise)
    ]

    public static let activePathKey = "jarvis_active_bundle_path"
    public static let pendingVerifyKey = "jarvis_pending_bundle_verify"

    public override init() {
        super.init()
    }

    @objc func stageVerifiedBundle(_ call: CAPPluginCall) {
        let version = call.getString("version") ?? ""
        let bundleUrlStr = call.getString("bundleUrl") ?? ""
        let expectedSha = (call.getString("sha256") ?? "").lowercased()

        guard !version.isEmpty,
              bundleUrlStr.hasPrefix("https://"),
              let url = URL(string: bundleUrlStr),
              expectedSha.count == 64 else {
            call.reject("Invalid verified bundle parameters")
            return
        }

        let task = URLSession.shared.downloadTask(with: url) { tempUrl, response, error in
            if let error = error {
                call.reject("Download failed: \(error.localizedDescription)")
                return
            }
            guard let tempUrl = tempUrl,
                  let http = response as? HTTPURLResponse,
                  http.statusCode == 200 else {
                call.reject("Invalid server response")
                return
            }

            do {
                let data = try Data(contentsOf: tempUrl)
                let digest = SHA256.hash(data: data)
                let actualSha = digest.map { String(format: "%02x", $0) }.joined()
                guard actualSha == expectedSha else {
                    call.reject("Bundle SHA-256 checksum mismatch")
                    return
                }

                let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
                let stageDir = appSupport.appendingPathComponent("JarvisWebBundle/\(version)", isDirectory: true)
                try? FileManager.default.removeItem(at: stageDir)
                try FileManager.default.createDirectory(at: stageDir, withIntermediateDirectories: true)
                try FileManager.default.unzipItem(at: tempUrl, to: stageDir)

                let indexHtml = stageDir.appendingPathComponent("index.html")
                guard FileManager.default.fileExists(atPath: indexHtml.path) else {
                    try? FileManager.default.removeItem(at: stageDir)
                    call.reject("Staged bundle missing index.html")
                    return
                }

                let defaults = UserDefaults.standard
                defaults.set(stageDir.path, forKey: JarvisBundleUpdaterPlugin.activePathKey)
                defaults.set(true, forKey: JarvisBundleUpdaterPlugin.pendingVerifyKey)

                call.resolve(["staged": true, "version": version])
            } catch {
                call.reject("Failed to stage bundle: \(error.localizedDescription)")
            }
        }
        task.resume()
    }

    @objc func confirmBundleHealthy(_ call: CAPPluginCall) {
        UserDefaults.standard.set(false, forKey: JarvisBundleUpdaterPlugin.pendingVerifyKey)
        call.resolve()
    }
}
