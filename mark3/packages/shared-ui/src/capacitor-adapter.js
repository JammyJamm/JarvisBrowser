import { Capacitor, registerPlugin } from "@capacitor/core";
import { App } from "@capacitor/app";
import { Filesystem, Directory, Encoding } from "@capacitor/filesystem";
import { Geolocation } from "@capacitor/geolocation";
import { LocalNotifications } from "@capacitor/local-notifications";
import { Network } from "@capacitor/network";
import { Preferences } from "@capacitor/preferences";
import { Share } from "@capacitor/share";

const JarvisBrowserEngine = registerPlugin("JarvisBrowserEngine");
const JarvisSecureStorage = registerPlugin("JarvisSecureStorage");
const JarvisNetwork = registerPlugin("JarvisNetwork");
const JarvisBundleUpdater = registerPlugin("JarvisBundleUpdater");

/**
 * Capacitor mobile platform adapters (Android WebView + iOS WKWebView).
 */
export function createCapacitorPlatformAdapters() {
  const storage = {
    async get(key, fallback = null) {
      try {
        const { value } = await Preferences.get({ key });
        if (value === null || value === undefined) {
          const legacy = typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
          return legacy === null ? fallback : JSON.parse(legacy);
        }
        return JSON.parse(value);
      } catch {
        return fallback;
      }
    },
    async set(key, value) {
      try {
        await Preferences.set({ key, value: JSON.stringify(value) });
        if (typeof localStorage !== "undefined") {
          try {
            localStorage.setItem(key, JSON.stringify(value));
          } catch {}
        }
        return true;
      } catch {
        return false;
      }
    },
    async remove(key) {
      try {
        await Preferences.remove({ key });
        if (typeof localStorage !== "undefined") localStorage.removeItem(key);
        return true;
      } catch {
        return false;
      }
    },
  };

  const secureStorage = {
    async get(key, fallback = "") {
      try {
        const res = await JarvisSecureStorage.get({ key });
        return res?.value ?? fallback;
      } catch {
        return fallback;
      }
    },
    async set(key, value) {
      try {
        await JarvisSecureStorage.set({ key, value: String(value ?? "") });
        return true;
      } catch {
        return false;
      }
    },
    async remove(key) {
      try {
        await JarvisSecureStorage.remove({ key });
        return true;
      } catch {
        return false;
      }
    },
  };

  const engine = {
    capabilities: {
      multiTab: true,
      privateMode: true,
      downloads: true,
      scriptExecution: true,
      nativeBounds: true,
    },
    async createTab(url, options = {}) {
      return await JarvisBrowserEngine.createTab({
        url: url || "https://example.com",
        isPrivate: Boolean(options.isPrivate),
        makeActive: options.makeActive !== false,
      });
    },
    async closeTab(tabId) {
      const res = await JarvisBrowserEngine.closeTab({ tabId });
      return Boolean(res?.success);
    },
    async switchTab(tabId) {
      return await JarvisBrowserEngine.switchTab({ tabId });
    },
    async getTabs() {
      const res = await JarvisBrowserEngine.getTabs();
      return Array.isArray(res?.tabs) ? res.tabs : [];
    },
    async getActiveTab() {
      const res = await JarvisBrowserEngine.getActiveTab();
      return res?.tab || null;
    },
    async navigate(url) {
      const res = await JarvisBrowserEngine.navigate({ url });
      return Boolean(res?.success);
    },
    async back() {
      const res = await JarvisBrowserEngine.goBack();
      return Boolean(res?.success);
    },
    async forward() {
      const res = await JarvisBrowserEngine.goForward();
      return Boolean(res?.success);
    },
    async reload() {
      const res = await JarvisBrowserEngine.reload();
      return Boolean(res?.success);
    },
    async stop() {
      const res = await JarvisBrowserEngine.stop();
      return Boolean(res?.success);
    },
    async setBounds(bounds) {
      if (!bounds) return false;
      await JarvisBrowserEngine.setViewportBounds({
        x: Math.round(bounds.x || 0),
        y: Math.round(bounds.y || 0),
        width: Math.max(0, Math.round(bounds.width || 0)),
        height: Math.max(0, Math.round(bounds.height || 0)),
        devicePixelRatio: window.devicePixelRatio || 1,
      });
      return true;
    },
    async setVisible(visible) {
      await JarvisBrowserEngine.setVisible({ visible: Boolean(visible) });
      return true;
    },
    async executeScript(script) {
      const res = await JarvisBrowserEngine.executeScript({ script: String(script || "") });
      const raw = res?.result ?? null;
      if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (!trimmed || trimmed === "null" || trimmed === "undefined") return null;
        try {
          return JSON.parse(trimmed);
        } catch {
          return raw;
        }
      }
      return raw;
    },
    async captureSnapshot(options = {}) {
      return await JarvisBrowserEngine.captureSnapshot({
        quality: options.quality ?? 80,
        maxWidth: options.maxWidth ?? 1200,
      });
    },
    async setSettings(settingsPatch) {
      await JarvisBrowserEngine.applySettings({
        javascriptEnabled: settingsPatch.javascriptEnabled !== false,
        blockPopups: settingsPatch.blockPopups !== false,
        httpsOnlyMode: Boolean(settingsPatch.httpsOnlyMode),
      });
      return true;
    },
    on(event, callback) {
      const nativeEventMap = {
        "tabs-updated": "tabsUpdated",
        "tab-loading-state": "tabLoadingState",
        "url-changed": "urlChanged",
        "permission-requested": "permissionRequested",
      };
      const nativeName = nativeEventMap[event];
      if (!nativeName) return () => {};
      const handlePromise = JarvisBrowserEngine.addListener(nativeName, callback);
      return () => {
        handlePromise.then((h) => h.remove()).catch(() => {});
      };
    },
  };

  const downloads = {
    async cancelDownload(id) {
      const res = await JarvisBrowserEngine.cancelDownload({ id });
      return Boolean(res?.success);
    },
    async openDownload(item) {
      const res = await JarvisBrowserEngine.openDownload({
        id: item.id,
        savePath: item.savePath || "",
      });
      return Boolean(res?.success);
    },
    onDownloadUpdated(callback) {
      const handlePromise = JarvisBrowserEngine.addListener("downloadUpdated", callback);
      return () => {
        handlePromise.then((h) => h.remove()).catch(() => {});
      };
    },
  };

  const notifications = {
    async requestPermission() {
      const res = await LocalNotifications.requestPermissions();
      return res.display === "granted" ? "granted" : "denied";
    },
    getPermission() {
      return "default";
    },
    async notify(title, body) {
      try {
        await LocalNotifications.schedule({
          notifications: [
            {
              id: Math.floor(Date.now() % 2147483647),
              title,
              body,
              schedule: { at: new Date(Date.now() + 250) },
            },
          ],
        });
        return true;
      } catch {
        return false;
      }
    },
  };

  const geolocation = {
    async getCurrentPosition() {
      const perm = await Geolocation.requestPermissions();
      if (perm.location !== "granted" && perm.coarseLocation !== "granted") {
        throw new Error("Location permission denied on device.");
      }
      const pos = await Geolocation.getCurrentPosition({
        enableHighAccuracy: false,
        timeout: 12000,
      });
      return {
        coords: {
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        },
      };
    },
    async reverseGeocode(latitude, longitude) {
      const url = new URL("https://nominatim.openstreetmap.org/reverse");
      url.search = new URLSearchParams({
        lat: String(latitude),
        lon: String(longitude),
        format: "jsonv2",
        addressdetails: "1",
        zoom: "18",
      });
      const response = await fetch(url.href, {
        headers: {
          "Accept-Language": "en",
        },
      });
      if (!response.ok) {
        throw new Error(`OpenStreetMap lookup returned ${response.status}.`);
      }
      const place = await response.json();
      return {
        displayName: place.display_name,
        address: place.address,
      };
    },
  };

  const network = {
    async getCurrentNetwork() {
      try {
        const nativeNet = await JarvisNetwork.getCurrentNetwork();
        if (nativeNet && typeof nativeNet.connected === "boolean") {
          return nativeNet;
        }
      } catch {}
      const status = await Network.getStatus();
      return {
        connected: status.connected,
        type: status.connectionType || "unknown",
        name: status.connected ? status.connectionType.toUpperCase() : "",
        ssid: "",
        profile: "",
        identifiers: status.connected ? [status.connectionType] : [],
        detectedAt: Date.now(),
      };
    },
    onNetworkChanged(callback) {
      const handlePromise = Network.addListener("networkStatusChange", async () => {
        const current = await network.getCurrentNetwork();
        callback(current);
      });
      return () => {
        handlePromise.then((h) => h.remove()).catch(() => {});
      };
    },
  };

  const share = {
    async sharePage({ title, url }) {
      await Share.share({ title, url, dialogTitle: "Share page" });
    },
  };

  const files = {
    async saveText({ filename = "jarvis-export.txt", content = "" } = {}) {
      const safeName = String(filename || "jarvis-export.txt").replace(/[^a-z0-9._-]+/gi, "-");
      const written = await Filesystem.writeFile({
        path: safeName,
        data: String(content || ""),
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: safeName,
        url: written.uri,
        dialogTitle: `Export ${safeName}`,
      });
      return { saved: true, filename: safeName };
    },
    async saveDataUrl({ filename = "jarvis-capture.jpg", dataUrl = "" } = {}) {
      const safeName = String(filename || "jarvis-capture.jpg").replace(/[^a-z0-9._-]+/gi, "-");
      const base64 = String(dataUrl || "").replace(/^data:[^;]+;base64,/, "");
      if (!base64) {
        throw new Error("No image data available to export.");
      }
      const written = await Filesystem.writeFile({
        path: safeName,
        data: base64,
        directory: Directory.Cache,
      });
      await Share.share({
        title: safeName,
        url: written.uri,
        dialogTitle: `Save ${safeName}`,
      });
      return { saved: true, filename: safeName };
    },
  };

  const lifecycle = {
    onBackButton(handler) {
      const handlePromise = App.addListener("backButton", handler);
      return () => {
        handlePromise.then((h) => h.remove()).catch(() => {});
      };
    },
    onAppStateChange(handler) {
      const handlePromise = App.addListener("appStateChange", handler);
      return () => {
        handlePromise.then((h) => h.remove()).catch(() => {});
      };
    },
  };

  return {
    platform: "capacitor",
    os: Capacitor.getPlatform(),
    isMobile: true,
    engine,
    storage,
    secureStorage,
    downloads,
    notifications,
    geolocation,
    network,
    share,
    files,
    lifecycle,
    updater: JarvisBundleUpdater,
  };
}
