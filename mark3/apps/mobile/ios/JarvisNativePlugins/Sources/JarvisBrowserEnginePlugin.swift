import Foundation
import UIKit
import WebKit
import Capacitor

private class JarvisTabRecord {
    let id: String
    let webView: WKWebView
    let isPrivate: Bool
    var url: String
    var title: String
    var isLoading: Bool = true
    var canGoBack: Bool = false
    var canGoForward: Bool = false

    init(id: String, webView: WKWebView, url: String, isPrivate: Bool) {
        self.id = id
        self.webView = webView
        self.isPrivate = isPrivate
        self.url = url
        self.title = isPrivate ? "Private Tab" : "New Tab"
    }

    func toJSObject(activeId: String?) -> JSObject {
        return [
            "id": id,
            "url": url,
            "title": title,
            "isLoading": isLoading,
            "isPrivate": isPrivate,
            "canGoBack": canGoBack,
            "canGoForward": canGoForward,
            "isActive": id == activeId
        ]
    }
}

@objc(JarvisBrowserEnginePlugin)
public class JarvisBrowserEnginePlugin: CAPPlugin, CAPBridgedPlugin, WKNavigationDelegate, WKUIDelegate {
    public let identifier = "JarvisBrowserEnginePlugin"
    public let jsName = "JarvisBrowserEngine"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "createTab", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "closeTab", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "switchTab", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getTabs", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getActiveTab", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navigate", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "goBack", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "goForward", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setViewportBounds", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setVisible", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "executeScript", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "applySettings", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "cancelDownload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openDownload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "captureSnapshot", returnType: CAPPluginReturnPromise)
    ]

    private var tabs: [String: JarvisTabRecord] = [:]
    private var tabOrder: [String] = []
    private var activeTabId: String?
    private var tabSequence = 0
    private var hostView: UIView?
    private var isVisible = false
    private var viewportFrame = CGRect.zero

    private var javascriptEnabled = true
    private var blockPopups = true
    private var httpsOnlyMode = false

    private var activeDownloadDelegates: [String: DownloadDelegateProxy] = [:]

    public override init() {
        super.init()
    }

    public override func load() {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let parentView = self.bridge?.viewController?.view else { return }
            let container = UIView(frame: .zero)
            container.isHidden = true
            container.clipsToBounds = true
            parentView.addSubview(container)
            self.hostView = container
        }
    }

    private func isSafeWebUrl(_ raw: String?) -> Bool {
        guard let raw = raw?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() else { return false }
        return raw.hasPrefix("https://") || raw.hasPrefix("http://") || raw == "about:blank"
    }

    private func applyHttpsUpgrade(_ raw: String) -> String {
        if httpsOnlyMode && raw.hasPrefix("http://")
            && !raw.hasPrefix("http://localhost") && !raw.hasPrefix("http://127.0.0.1") {
            return "https://" + raw.dropFirst("http://".count)
        }
        return raw
    }

    private func buildWebView(isPrivate: Bool) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = isPrivate ? .nonPersistent() : .default()
        config.allowsInlineMediaPlayback = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = !blockPopups
        if #available(iOS 14.0, *) {
            config.defaultWebpagePreferences.allowsContentJavaScript = javascriptEnabled
        }
        let webView = WKWebView(frame: hostView?.bounds ?? .zero, configuration: config)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.allowsBackForwardNavigationGestures = true
        webView.navigationDelegate = self
        webView.uiDelegate = self
        return webView
    }

    private func applyLayout() {
        guard let host = hostView else { return }
        host.frame = viewportFrame
        host.isHidden = !isVisible || viewportFrame.width <= 0 || viewportFrame.height <= 0
        for id in tabOrder {
            tabs[id]?.webView.isHidden = (id != activeTabId)
        }
    }

    private func emitTabsUpdated() {
        var list: [JSObject] = []
        for id in tabOrder {
            if let rec = tabs[id] {
                list.append(rec.toJSObject(activeId: activeTabId))
            }
        }
        notifyListeners("tabsUpdated", data: [
            "tabs": list,
            "activeTabId": activeTabId ?? ""
        ])
    }

    private func emitUrlChanged(_ rec: JarvisTabRecord) {
        notifyListeners("urlChanged", data: [
            "url": rec.url,
            "title": rec.title,
            "tabId": rec.id,
            "isPrivate": rec.isPrivate
        ])
    }

    private func findTab(for webView: WKWebView) -> JarvisTabRecord? {
        return tabs.values.first { $0.webView === webView }
    }

    @objc func createTab(_ call: CAPPluginCall) {
        let rawUrl = call.getString("url") ?? "https://example.com"
        let isPrivate = call.getBool("isPrivate") ?? false
        let makeActive = call.getBool("makeActive") ?? true
        let safe = isSafeWebUrl(rawUrl) ? rawUrl : "https://example.com"
        let targetUrl = applyHttpsUpgrade(safe)

        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.tabSequence += 1
            let tabId = "tab_\(Int(Date().timeIntervalSince1970 * 1000))_\(self.tabSequence)"
            let webView = self.buildWebView(isPrivate: isPrivate)
            let record = JarvisTabRecord(id: tabId, webView: webView, url: targetUrl, isPrivate: isPrivate)

            self.tabs[tabId] = record
            self.tabOrder.append(tabId)
            self.hostView?.addSubview(webView)
            if makeActive || self.activeTabId == nil {
                self.activeTabId = tabId
            }
            self.applyLayout()

            if let url = URL(string: targetUrl) {
                webView.load(URLRequest(url: url))
            }
            self.emitTabsUpdated()
            call.resolve(record.toJSObject(activeId: self.activeTabId))
        }
    }

    @objc func closeTab(_ call: CAPPluginCall) {
        let tabId = call.getString("tabId") ?? ""
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let closing = self.tabs.removeValue(forKey: tabId) else {
                call.resolve(["success": false])
                return
            }
            self.tabOrder.removeAll { $0 == tabId }
            closing.webView.stopLoading()
            closing.webView.removeFromSuperview()
            if closing.isPrivate {
                closing.webView.configuration.websiteDataStore.removeData(
                    ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(),
                    modifiedSince: .distantPast
                ) {}
            }

            if self.tabOrder.isEmpty {
                self.activeTabId = nil
                self.tabSequence += 1
                let fallbackId = "tab_\(Int(Date().timeIntervalSince1970 * 1000))_\(self.tabSequence)"
                let wv = self.buildWebView(isPrivate: false)
                let rec = JarvisTabRecord(id: fallbackId, webView: wv, url: "https://example.com", isPrivate: false)
                self.tabs[fallbackId] = rec
                self.tabOrder.append(fallbackId)
                self.hostView?.addSubview(wv)
                self.activeTabId = fallbackId
                if let url = URL(string: "https://example.com") {
                    wv.load(URLRequest(url: url))
                }
            } else if self.activeTabId == tabId {
                self.activeTabId = self.tabOrder.last
            }

            self.applyLayout()
            self.emitTabsUpdated()
            call.resolve(["success": true])
        }
    }

    @objc func switchTab(_ call: CAPPluginCall) {
        let tabId = call.getString("tabId") ?? ""
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let rec = self.tabs[tabId] else {
                call.reject("Tab not found")
                return
            }
            self.activeTabId = tabId
            self.applyLayout()
            self.emitTabsUpdated()
            self.emitUrlChanged(rec)
            call.resolve(rec.toJSObject(activeId: self.activeTabId))
        }
    }

    @objc func getTabs(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let list = self.tabOrder.compactMap { self.tabs[$0]?.toJSObject(activeId: self.activeTabId) }
            call.resolve(["tabs": list])
        }
    }

    @objc func getActiveTab(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let id = self.activeTabId, let rec = self.tabs[id] else {
                call.resolve([:])
                return
            }
            call.resolve(["tab": rec.toJSObject(activeId: self.activeTabId)])
        }
    }

    @objc func navigate(_ call: CAPPluginCall) {
        let rawUrl = call.getString("url") ?? ""
        guard isSafeWebUrl(rawUrl), let url = URL(string: applyHttpsUpgrade(rawUrl)) else {
            call.reject("Blocked unsafe URL")
            return
        }
        DispatchQueue.main.async { [weak self] in
            guard let self = self, let id = self.activeTabId, let rec = self.tabs[id] else {
                call.resolve(["success": false])
                return
            }
            rec.webView.load(URLRequest(url: url))
            call.resolve(["success": true])
        }
    }

    @objc func goBack(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let id = self?.activeTabId, let rec = self?.tabs[id], rec.webView.canGoBack else {
                call.resolve(["success": false])
                return
            }
            rec.webView.goBack()
            call.resolve(["success": true])
        }
    }

    @objc func goForward(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let id = self?.activeTabId, let rec = self?.tabs[id], rec.webView.canGoForward else {
                call.resolve(["success": false])
                return
            }
            rec.webView.goForward()
            call.resolve(["success": true])
        }
    }

    @objc func reload(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let id = self?.activeTabId, let rec = self?.tabs[id] else {
                call.resolve(["success": false])
                return
            }
            rec.webView.reload()
            call.resolve(["success": true])
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let id = self?.activeTabId, let rec = self?.tabs[id] else {
                call.resolve(["success": false])
                return
            }
            rec.webView.stopLoading()
            call.resolve(["success": true])
        }
    }

    @objc func setViewportBounds(_ call: CAPPluginCall) {
        let x = CGFloat(call.getInt("x") ?? 0)
        let y = CGFloat(call.getInt("y") ?? 0)
        let width = CGFloat(call.getInt("width") ?? 0)
        let height = CGFloat(call.getInt("height") ?? 0)
        DispatchQueue.main.async { [weak self] in
            self?.viewportFrame = CGRect(x: x, y: y, width: max(0, width), height: max(0, height))
            self?.applyLayout()
            call.resolve()
        }
    }

    @objc func setVisible(_ call: CAPPluginCall) {
        let visible = call.getBool("visible") ?? false
        DispatchQueue.main.async { [weak self] in
            self?.isVisible = visible
            self?.applyLayout()
            call.resolve()
        }
    }

    @objc func executeScript(_ call: CAPPluginCall) {
        let script = call.getString("script") ?? ""
        DispatchQueue.main.async { [weak self] in
            guard let id = self?.activeTabId, let rec = self?.tabs[id] else {
                call.resolve([:])
                return
            }
            rec.webView.evaluateJavaScript(script) { value, _ in
                call.resolve(["result": value ?? NSNull()])
            }
        }
    }

    @objc func applySettings(_ call: CAPPluginCall) {
        javascriptEnabled = call.getBool("javascriptEnabled") ?? true
        blockPopups = call.getBool("blockPopups") ?? true
        httpsOnlyMode = call.getBool("httpsOnlyMode") ?? false
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            for rec in self.tabs.values {
                rec.webView.configuration.preferences.javaScriptCanOpenWindowsAutomatically = !self.blockPopups
                if #available(iOS 14.0, *) {
                    rec.webView.configuration.defaultWebpagePreferences.allowsContentJavaScript = self.javascriptEnabled
                }
            }
            call.resolve()
        }
    }

    @objc func cancelDownload(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        if #available(iOS 14.5, *), let proxy = activeDownloadDelegates.removeValue(forKey: id) {
            proxy.cancel()
            call.resolve(["success": true])
            return
        }
        call.resolve(["success": false])
    }

    @objc func openDownload(_ call: CAPPluginCall) {
        let savePath = call.getString("savePath") ?? ""
        guard !savePath.isEmpty else {
            call.resolve(["success": false])
            return
        }
        let fileURL = URL(fileURLWithPath: savePath)
        DispatchQueue.main.async { [weak self] in
            guard let vc = self?.bridge?.viewController else {
                call.resolve(["success": false])
                return
            }
            let activity = UIActivityViewController(activityItems: [fileURL], applicationActivities: nil)
            vc.present(activity, animated: true)
            call.resolve(["success": true])
        }
    }

    @objc func captureSnapshot(_ call: CAPPluginCall) {
        let quality = CGFloat(min(0.95, max(0.3, (call.getDouble("quality") ?? 80.0) / 100.0)))
        let maxWidth = CGFloat(max(320, call.getInt("maxWidth") ?? 1200))
        DispatchQueue.main.async { [weak self] in
            guard let id = self?.activeTabId, let rec = self?.tabs[id] else {
                call.reject("No active tab available for capture.")
                return
            }
            let config = WKSnapshotConfiguration()
            config.afterScreenUpdates = true
            if rec.webView.bounds.width > maxWidth && rec.webView.bounds.width > 0 {
                config.snapshotWidth = NSNumber(value: Double(maxWidth))
            }
            rec.webView.takeSnapshot(with: config) { image, error in
                if let error = error {
                    call.reject("Snapshot failed: \(error.localizedDescription)")
                    return
                }
                guard let img = image, let data = img.jpegData(compressionQuality: quality) else {
                    call.reject("Unable to encode webpage snapshot.")
                    return
                }
                let base64 = data.base64EncodedString()
                call.resolve([
                    "success": true,
                    "width": Int(img.size.width * img.scale),
                    "height": Int(img.size.height * img.scale),
                    "mimeType": "image/jpeg",
                    "fileSize": data.count,
                    "dataUrl": "data:image/jpeg;base64,\(base64)"
                ])
            }
        }
    }

    // MARK: - WKNavigationDelegate

    public func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url?.absoluteString, isSafeWebUrl(url) else {
            decisionHandler(.cancel)
            return
        }
        if #available(iOS 14.5, *), navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    public func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if #available(iOS 14.5, *), !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    public func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard let rec = findTab(for: webView) else { return }
        rec.isLoading = true
        rec.url = webView.url?.absoluteString ?? rec.url
        rec.canGoBack = webView.canGoBack
        rec.canGoForward = webView.canGoForward
        notifyListeners("tabLoadingState", data: ["tabId": rec.id, "isLoading": true])
        emitTabsUpdated()
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let rec = findTab(for: webView) else { return }
        rec.isLoading = false
        rec.url = webView.url?.absoluteString ?? rec.url
        if let title = webView.title, !title.isEmpty {
            rec.title = title
        }
        rec.canGoBack = webView.canGoBack
        rec.canGoForward = webView.canGoForward
        notifyListeners("tabLoadingState", data: ["tabId": rec.id, "isLoading": false])
        emitTabsUpdated()
        if rec.id == activeTabId {
            emitUrlChanged(rec)
        }
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        guard let rec = findTab(for: webView) else { return }
        rec.isLoading = false
        notifyListeners("tabLoadingState", data: ["tabId": rec.id, "isLoading": false])
        emitTabsUpdated()
    }

    @available(iOS 14.5, *)
    public func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        let isPrivate = findTab(for: webView)?.isPrivate ?? false
        let id = "dl_\(Int(Date().timeIntervalSince1970 * 1000))"
        let proxy = DownloadDelegateProxy(id: id, isPrivate: isPrivate, plugin: self, download: download)
        activeDownloadDelegates[id] = proxy
        download.delegate = proxy
    }

    @available(iOS 14.5, *)
    public func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        let isPrivate = findTab(for: webView)?.isPrivate ?? false
        let id = "dl_\(Int(Date().timeIntervalSince1970 * 1000))"
        let proxy = DownloadDelegateProxy(id: id, isPrivate: isPrivate, plugin: self, download: download)
        activeDownloadDelegates[id] = proxy
        download.delegate = proxy
    }

    // MARK: - WKUIDelegate

    public func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if navigationAction.targetFrame == nil, let url = navigationAction.request.url, isSafeWebUrl(url.absoluteString) {
            webView.load(URLRequest(url: url))
        }
        return nil
    }

    @available(iOS 15.0, *)
    public func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.prompt)
    }

    public func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let vc = self?.bridge?.viewController else {
                completionHandler()
                return
            }
            let alert = UIAlertController(title: frame.securityOrigin.host, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
            vc.present(alert, animated: true)
        }
    }

    public func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        DispatchQueue.main.async { [weak self] in
            guard let vc = self?.bridge?.viewController else {
                completionHandler(false)
                return
            }
            let alert = UIAlertController(title: frame.securityOrigin.host, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
            vc.present(alert, animated: true)
        }
    }

    @available(iOS 14.5, *)
    fileprivate func handleDownloadEvent(id: String, data: JSObject, finished: Bool) {
        notifyListeners("downloadUpdated", data: data)
        if finished {
            activeDownloadDelegates.removeValue(forKey: id)
        }
    }
}

@available(iOS 14.5, *)
private class DownloadDelegateProxy: NSObject, WKDownloadDelegate {
    let id: String
    let isPrivate: Bool
    weak var plugin: JarvisBrowserEnginePlugin?
    weak var download: WKDownload?
    var destinationURL: URL?

    init(id: String, isPrivate: Bool, plugin: JarvisBrowserEnginePlugin, download: WKDownload) {
        self.id = id
        self.isPrivate = isPrivate
        self.plugin = plugin
        self.download = download
    }

    func cancel() {
        download?.cancel(nil)
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
        let dir = docs.appendingPathComponent("Downloads", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent(suggestedFilename)
        try? FileManager.default.removeItem(at: dest)
        self.destinationURL = dest

        plugin?.handleDownloadEvent(id: id, data: [
            "id": id,
            "url": response.url?.absoluteString ?? "",
            "filename": suggestedFilename,
            "mimeType": response.mimeType ?? "application/octet-stream",
            "totalBytes": max(0, response.expectedContentLength),
            "receivedBytes": 0,
            "state": "in_progress",
            "isPrivate": isPrivate,
            "startedAt": Int(Date().timeIntervalSince1970 * 1000)
        ], finished: false)

        completionHandler(dest)
    }

    func downloadDidFinish(_ download: WKDownload) {
        let path = destinationURL?.path ?? ""
        let size = (try? FileManager.default.attributesOfItem(atPath: path)[.size] as? Int64) ?? 0
        plugin?.handleDownloadEvent(id: id, data: [
            "id": id,
            "filename": destinationURL?.lastPathComponent ?? "download",
            "savePath": path,
            "totalBytes": size,
            "receivedBytes": size,
            "state": "completed",
            "isPrivate": isPrivate,
            "completedAt": Int(Date().timeIntervalSince1970 * 1000)
        ], finished: true)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        plugin?.handleDownloadEvent(id: id, data: [
            "id": id,
            "filename": destinationURL?.lastPathComponent ?? "download",
            "state": "failed",
            "error": error.localizedDescription,
            "isPrivate": isPrivate
        ], finished: true)
    }
}
