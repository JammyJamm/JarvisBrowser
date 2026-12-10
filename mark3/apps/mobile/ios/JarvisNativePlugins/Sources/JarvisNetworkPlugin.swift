import Foundation
import Network
import NetworkExtension
import Capacitor

@objc(JarvisNetworkPlugin)
public class JarvisNetworkPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "JarvisNetworkPlugin"
    public let jsName = "JarvisNetwork"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getCurrentNetwork", returnType: CAPPluginReturnPromise)
    ]

    public override init() {
        super.init()
    }

    @objc func getCurrentNetwork(_ call: CAPPluginCall) {
        let monitor = NWPathMonitor()
        let queue = DispatchQueue(label: "com.jarvis.browser.network")
        monitor.pathUpdateHandler = { path in
            monitor.cancel()
            let connected = path.status == .satisfied
            let isWifi = path.usesInterfaceType(.wifi)
            let isCell = path.usesInterfaceType(.cellular)
            let type = !connected ? "none" : (isWifi ? "wifi" : (isCell ? "cellular" : "other"))

            if isWifi, #available(iOS 14.0, *) {
                NEHotspotNetwork.fetchCurrent { hotspot in
                    let ssid = hotspot?.ssid ?? ""
                    let name = !ssid.isEmpty ? ssid : "WIFI"
                    var identifiers: [String] = []
                    if !ssid.isEmpty { identifiers.append(ssid) }
                    identifiers.append(type)
                    call.resolve([
                        "connected": connected,
                        "type": type,
                        "name": name,
                        "ssid": ssid,
                        "profile": ssid,
                        "identifiers": identifiers,
                        "detectedAt": Int(Date().timeIntervalSince1970 * 1000)
                    ])
                }
            } else {
                call.resolve([
                    "connected": connected,
                    "type": type,
                    "name": connected ? type.uppercased() : "",
                    "ssid": "",
                    "profile": "",
                    "identifiers": connected ? [type] : [],
                    "detectedAt": Int(Date().timeIntervalSince1970 * 1000)
                ])
            }
        }
        monitor.start(queue: queue)
    }
}
