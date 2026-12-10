import {
  createBrowserCore,
  createNoopBrowserEngineAdapter,
  createWebStorageAdapter,
} from "@jarvis/browser-core";
import { BookmarksManager } from "@jarvis/bookmarks";
import { HistoryManager } from "@jarvis/history";
import { SettingsManager } from "@jarvis/settings";
import { DownloadsManager } from "@jarvis/downloads";
import { createElectronPlatformAdapters } from "./electron-adapter.js";
import { createCapacitorPlatformAdapters } from "./capacitor-adapter.js";
import { checkForCompatibleWebUpdate, confirmWebBundleHealthy } from "./ota-updater.js";

function isCapacitorRuntime() {
  return Boolean(
    typeof window !== "undefined" &&
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === "function" &&
      window.Capacitor.isNativePlatform(),
  );
}

function isElectronRuntime() {
  return Boolean(typeof window !== "undefined" && window.browserAPI && window.electronAPI);
}

function createWebFallbackAdapters() {
  const storage = createWebStorageAdapter();
  return {
    platform: "web",
    os: "web",
    isMobile: typeof window !== "undefined" && window.innerWidth <= 760,
    engine: createNoopBrowserEngineAdapter(),
    storage,
    secureStorage: storage,
    downloads: null,
    files: {
      async saveText({ filename = "jarvis-export.txt", content = "", mimeType = "text/plain;charset=utf-8" } = {}) {
        const blob = new Blob([String(content || "")], { type: mimeType });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return { saved: true, filename };
      },
      async saveDataUrl({ filename = "jarvis-capture.jpg", dataUrl = "" } = {}) {
        if (!dataUrl) throw new Error("No image data available to export.");
        const link = document.createElement("a");
        link.href = dataUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        return { saved: true, filename };
      },
    },
    notifications: {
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
    },
  };
}

let initPromise = null;

/**
 * Bootstraps the shared Jarvis browser runtime on Desktop (Electron), Mobile (Capacitor), or Web.
 */
export function initJarvisPlatform() {
  if (!initPromise) {
    initPromise = bootstrapJarvisPlatform().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

async function bootstrapJarvisPlatform() {
  const adapters = isElectronRuntime()
    ? createElectronPlatformAdapters()
    : isCapacitorRuntime()
      ? createCapacitorPlatformAdapters()
      : createWebFallbackAdapters();

  document.body.dataset.platform = adapters.platform;
  document.body.dataset.os = adapters.os;

  const settings = new SettingsManager({
    storage: adapters.storage,
    secureStorage: adapters.secureStorage,
  });
  await settings.load();

  const bookmarks = new BookmarksManager({ storage: adapters.storage });
  await bookmarks.load();

  const history = new HistoryManager({ storage: adapters.storage });
  await history.load();

  const downloads = new DownloadsManager({
    storage: adapters.storage,
    adapter: adapters.downloads,
  });
  await downloads.load();

  let promptHandler = null;
  if (typeof window !== "undefined") {
    promptHandler = async ({ origin, permission, isPrivate }) => {
      const label = isPrivate ? `Private tab (${origin})` : origin;
      return window.confirm(`Allow ${label} to use ${permission}?`);
    };
  }

  const { tabStore, permissions } = createBrowserCore({
    engine: adapters.engine,
    storage: adapters.storage,
    settings,
    history,
    promptHandler,
  });
  await permissions.load();
  await tabStore.sync();

  // Apply saved settings to native/electron engine
  if (typeof adapters.engine.setSettings === "function") {
    adapters.engine.setSettings(settings.getAllSync()).catch(() => {});
  }

  // Forward native permission prompts through shared PermissionManager
  adapters.engine.on("permission-requested", async (req) => {
    if (!req?.origin || !req?.permission) return;
    const granted = await permissions.requestPermission(req.origin, req.permission, {
      isPrivate: Boolean(req.isPrivate),
    });
    if (typeof window.browserAPI?.respondPermission === "function" && req.requestId) {
      await window.browserAPI.respondPermission(req.requestId, granted);
    }
  });

  // Expose unified runtime
  const runtime = {
    adapters,
    settings,
    bookmarks,
    history,
    downloads,
    permissions,
    tabStore,
    isElectron: adapters.platform === "desktop",
    isCapacitor: adapters.platform === "capacitor",
  };

  window.jarvisCore = runtime;

  // On Capacitor/Web, provide window.browserAPI shim backed by TabStore so all existing UI hooks work uniformly
  if (!window.browserAPI) {
    window.browserAPI = {
      navigate: (url) => tabStore.navigate(url).then((r) => r.ok),
      back: () => tabStore.back(),
      forward: () => tabStore.forward(),
      reload: () => tabStore.reload(),
      stop: () => tabStore.stop(),
      createTab: (url, opts) => tabStore.createTab(url, opts),
      closeTab: (tabId) => tabStore.closeTab(tabId),
      switchTab: (tabId) => tabStore.switchTab(tabId),
      getTabs: () => Promise.resolve(tabStore.getTabs()),
      getActiveTab: () => Promise.resolve(tabStore.getActiveTab()),
      executeScript: (script) => adapters.engine.executeScript(script),
      dismissPopup: async () => ({ dismissed: false, count: 0 }),
      onURLChanged: (cb) =>
        tabStore.subscribe((ev) => {
          if (ev.type === "url-changed") cb(ev.url, ev);
        }),
      onTabsUpdated: (cb) =>
        tabStore.subscribe((ev) => {
          if (ev.type === "tabs-updated") cb({ tabs: ev.tabs, activeTabId: ev.activeTabId });
        }),
      onTabLoadingState: (cb) =>
        tabStore.subscribe((ev) => {
          if (ev.type === "tab-loading-state") cb(ev);
        }),
    };
  }

  if (adapters.updater) {
    confirmWebBundleHealthy(adapters.updater);
    if (settings.getAllSync().autoCheckWebUpdates !== false) {
      const manifestUrl = settings.getAllSync().webBundleManifestUrl;
      checkForCompatibleWebUpdate({
        manifestUrl,
        currentWebVersion: "3.0.0",
        currentNativeVersion: "3.0.0",
        nativeUpdater: adapters.updater,
      })
        .then((res) => {
          if (res?.requiresReload) {
            window.dispatchEvent(new CustomEvent("jarvis:web-update-ready", { detail: res }));
          }
        })
        .catch(() => {});
    }
  }

  // Ensure a clean initial tab exists on mobile/web if native pool started empty
  if (tabStore.getTabs().length === 0) {
    const homepage = (await settings.get("homepage")) || "https://example.com";
    await tabStore.createTab(homepage, { makeActive: true });
  }

  window.dispatchEvent(new CustomEvent("jarvis:ready", { detail: runtime }));
  return runtime;
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      initJarvisPlatform().catch((err) => console.error("[JarvisPlatform] init failed:", err));
    });
  } else {
    initJarvisPlatform().catch((err) => console.error("[JarvisPlatform] init failed:", err));
  }
}
