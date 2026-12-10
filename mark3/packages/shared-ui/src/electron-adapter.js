import { createWebStorageAdapter } from "@jarvis/browser-core";

/**
 * Wraps Electron preload bridges (window.browserAPI, window.electronAPI, window.officeTimerAPI)
 * into the cross-platform adapter contract.
 */
export function createElectronPlatformAdapters() {
  const browserAPI = window.browserAPI;
  const electronAPI = window.electronAPI;
  const officeAPI = window.officeTimerAPI;
  const webStorage = createWebStorageAdapter();

  const engine = {
    capabilities: {
      multiTab: true,
      privateMode: true,
      downloads: true,
      scriptExecution: true,
      nativeBounds: true,
    },
    async createTab(url, options = {}) {
      return await browserAPI.createTab(url, options);
    },
    async closeTab(tabId) {
      return await browserAPI.closeTab(tabId);
    },
    async switchTab(tabId) {
      return await browserAPI.switchTab(tabId);
    },
    async getTabs() {
      return await browserAPI.getTabs();
    },
    async getActiveTab() {
      return await browserAPI.getActiveTab();
    },
    async navigate(url) {
      return await browserAPI.navigate(url);
    },
    async back() {
      return await browserAPI.back();
    },
    async forward() {
      return await browserAPI.forward();
    },
    async reload() {
      return await browserAPI.reload();
    },
    async stop() {
      return await browserAPI.stop();
    },
    async setBounds() {
      if (typeof electronAPI?.resizeBrowser === "function") {
        return await electronAPI.resizeBrowser();
      }
      return true;
    },
    async setVisible(visible) {
      if (typeof browserAPI?.setViewVisible === "function") {
        return await browserAPI.setViewVisible(Boolean(visible));
      }
      return true;
    },
    async executeScript(script) {
      return await browserAPI.executeScript(script);
    },
    async setSettings(settingsPatch) {
      if (typeof browserAPI?.applySettings === "function") {
        return await browserAPI.applySettings(settingsPatch);
      }
      return true;
    },
    on(event, callback) {
      if (event === "tabs-updated" && typeof browserAPI?.onTabsUpdated === "function") {
        return browserAPI.onTabsUpdated(callback);
      }
      if (event === "tab-loading-state" && typeof browserAPI?.onTabLoadingState === "function") {
        return browserAPI.onTabLoadingState(callback);
      }
      if (event === "url-changed" && typeof browserAPI?.onURLChanged === "function") {
        return browserAPI.onURLChanged((url, details) => {
          callback({ ...(details || {}), url });
        });
      }
      if (event === "permission-requested" && typeof browserAPI?.onPermissionRequested === "function") {
        return browserAPI.onPermissionRequested(callback);
      }
      return () => {};
    },
  };

  const secureStorage = {
    async get(key, fallback = "") {
      if (typeof electronAPI?.secureStorageGet === "function") {
        const val = await electronAPI.secureStorageGet(key);
        return val === null || val === undefined ? fallback : val;
      }
      return await webStorage.get(key, fallback);
    },
    async set(key, value) {
      if (typeof electronAPI?.secureStorageSet === "function") {
        return await electronAPI.secureStorageSet(key, String(value ?? ""));
      }
      return await webStorage.set(key, value);
    },
    async remove(key) {
      if (typeof electronAPI?.secureStorageRemove === "function") {
        return await electronAPI.secureStorageRemove(key);
      }
      return await webStorage.remove(key);
    },
  };

  const downloads = {
    async cancelDownload(id) {
      if (typeof browserAPI?.cancelDownload === "function") {
        return await browserAPI.cancelDownload(id);
      }
      return false;
    },
    async openDownload(item) {
      if (typeof browserAPI?.openDownload === "function") {
        return await browserAPI.openDownload(item.id, item.savePath);
      }
      return false;
    },
    onDownloadUpdated(callback) {
      if (typeof browserAPI?.onDownloadUpdated === "function") {
        return browserAPI.onDownloadUpdated(callback);
      }
      return () => {};
    },
  };

  const notifications = {
    async requestPermission() {
      if (!("Notification" in window)) return "denied";
      return Notification.permission === "default"
        ? await Notification.requestPermission()
        : Notification.permission;
    },
    getPermission() {
      return "Notification" in window ? Notification.permission : "denied";
    },
    async notify(title, body) {
      if ("Notification" in window && Notification.permission === "granted") {
        new Notification(title, { body });
        return true;
      }
      return false;
    },
  };

  return {
    platform: "desktop",
    os: navigator.platform || "desktop",
    isMobile: false,
    engine,
    storage: webStorage,
    secureStorage,
    downloads,
    notifications,
    electronAPI,
    officeAPI,
  };
}
