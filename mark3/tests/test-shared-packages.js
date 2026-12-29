//==========================================================
//
// tests/test-shared-packages.js
//
// Unit tests for shared cross-platform packages:
// - @jarvis/browser-core
// - @jarvis/bookmarks
// - @jarvis/history
// - @jarvis/settings
// - @jarvis/downloads
//
//==========================================================

import assert from "assert";
import {
  createMemoryStorageAdapter,
  createNoopBrowserEngineAdapter,
  createBrowserCore,
  formatNavigationTarget,
  isSafeNavigationUrl,
  PermissionManager,
} from "../packages/browser-core/src/index.js";
import { BookmarksManager } from "../packages/bookmarks/src/index.js";
import { HistoryManager } from "../packages/history/src/index.js";
import { SettingsManager } from "../packages/settings/src/index.js";
import { DownloadsManager } from "../packages/downloads/src/index.js";
import { checkForCompatibleWebUpdate } from "../packages/shared-ui/src/ota-updater.js";

globalThis.__jarvisValidationMarkInitialized?.();

async function runTests() {
  console.log("--- Starting Shared Packages Unit Tests ---");

  // 1. Search engine & URL formatting
  assert.strictEqual(
    formatNavigationTarget("openai docs", { engineId: "duckduckgo" }),
    "https://duckduckgo.com/?q=openai%20docs",
  );
  assert.strictEqual(formatNavigationTarget("github.com"), "https://github.com");
  assert.strictEqual(formatNavigationTarget("http://localhost:9000/status"), "http://localhost:9000/status");
  assert.throws(() => formatNavigationTarget("javascript:alert(1)"));
  assert.strictEqual(isSafeNavigationUrl("https://example.com"), true);
  assert.strictEqual(isSafeNavigationUrl("javascript:alert(1)"), false);
  console.log("  PASSED search-engines & URL safety");

  // 2. Settings + SecureStorage separation
  const defaultThemeSettings = new SettingsManager({
    storage: createMemoryStorageAdapter(),
  });
  assert.strictEqual(await defaultThemeSettings.get("theme"), "dark");

  const legacyLightThemeStorage = createMemoryStorageAdapter();
  await legacyLightThemeStorage.set("jarvis.dashboard.theme", "light");
  const legacyLightThemeSettings = new SettingsManager({
    storage: legacyLightThemeStorage,
  });
  assert.strictEqual(await legacyLightThemeSettings.get("theme"), "light");

  const regularStorage = createMemoryStorageAdapter();
  const secureStorage = createMemoryStorageAdapter();
  const settings = new SettingsManager({ storage: regularStorage, secureStorage });
  await settings.update({
    theme: "dark",
    defaultSearchEngine: "duckduckgo",
    aiAuthToken: "secret-token-123",
  });
  assert.strictEqual(await settings.get("theme"), "dark");
  assert.strictEqual(await settings.get("defaultSearchEngine"), "duckduckgo");
  assert.strictEqual(await settings.get("aiAuthToken"), "secret-token-123");
  const rawRegular = await regularStorage.get("jarvis.browser.settings", {});
  assert.strictEqual(rawRegular.aiAuthToken, undefined, "Sensitive token must not be in regular storage");
  console.log("  PASSED SettingsManager & SecureStorage isolation");

  // 3. Bookmarks CRUD + import/export
  const bookmarks = new BookmarksManager({ storage: regularStorage });
  const t1 = await bookmarks.toggle({ url: "https://example.com", title: "Example" });
  assert.strictEqual(t1.saved, true);
  assert.strictEqual(bookmarks.isBookmarked("https://example.com"), true);
  const searchHits = await bookmarks.search("example");
  assert.strictEqual(searchHits.length, 1);
  const exported = await bookmarks.exportJSON();
  await bookmarks.remove("https://example.com");
  assert.strictEqual(bookmarks.isBookmarked("https://example.com"), false);
  const importedCount = await bookmarks.importJSON(exported);
  assert.strictEqual(importedCount, 1);
  console.log("  PASSED BookmarksManager CRUD & import/export");

  // 4. History recording & private-mode exclusion
  const history = new HistoryManager({ storage: regularStorage, maxEntries: 5 });
  await history.recordVisit({ url: "https://news.ycombinator.com", title: "HN" });
  await history.recordVisit({ url: "https://secret.example.com", title: "Secret", isPrivate: true });
  const histItems = history.getAll();
  assert.strictEqual(histItems.length, 1);
  assert.strictEqual(histItems[0].url, "https://news.ycombinator.com");
  console.log("  PASSED HistoryManager & private-browsing exclusion");

  // 5. TabStore + BrowserEngineAdapter
  const engine = createNoopBrowserEngineAdapter();
  const { tabStore, permissions } = createBrowserCore({
    engine,
    storage: regularStorage,
    settings,
    history,
    promptHandler: async ({ permission }) => permission === "geolocation",
  });

  const normalTab = await tabStore.createTab("https://example.com");
  assert.strictEqual(normalTab.isPrivate, false);
  const navRes = await tabStore.navigate("playwright dev");
  assert.strictEqual(navRes.url, "https://duckduckgo.com/?q=playwright%20dev");
  const privateTab = await tabStore.createTab("https://private.example.com", { isPrivate: true });
  assert.strictEqual(privateTab.isPrivate, true);
  assert.strictEqual(tabStore.getTabs().length, 2);
  // Private tab navigation must not pollute history
  await tabStore.navigate("https://private-search.example.com");
  assert.strictEqual(
    history.getAll().some((h) => h.url.includes("private")),
    false,
  );
  console.log("  PASSED TabStore multi-tab + private mode + search engine integration");

  // 6. Permissions Manager
  assert.strictEqual(await permissions.requestPermission("https://maps.example.com", "geolocation"), true);
  assert.strictEqual(await permissions.getDecision("https://maps.example.com", "geolocation"), "allow");
  assert.strictEqual(await permissions.requestPermission("https://maps.example.com", "camera"), true);
  assert.strictEqual(
    await permissions.requestPermission("https://maps.example.com", "geolocation", { isPrivate: true }),
    true,
  );
  console.log("  PASSED PermissionManager per-origin + private isolation");

  // 7. Downloads Manager
  let openedId = null;
  const downloads = new DownloadsManager({
    storage: regularStorage,
    adapter: {
      onDownloadUpdated: () => () => {},
      openDownload: async (d) => {
        openedId = d.id;
        return true;
      },
    },
  });
  await downloads.upsert({
    id: "dl_1",
    url: "https://example.com/file.pdf",
    filename: "file.pdf",
    totalBytes: 1024,
    receivedBytes: 1024,
    state: "completed",
    savePath: "/tmp/file.pdf",
  });
  await downloads.upsert({
    id: "dl_private",
    url: "https://example.com/secret.pdf",
    filename: "secret.pdf",
    state: "completed",
    isPrivate: true,
  });
  assert.strictEqual(await downloads.open("dl_1"), true);
  assert.strictEqual(openedId, "dl_1");
  const persistedDownloads = await regularStorage.get("jarvis.browser.downloads", []);
  assert.strictEqual(persistedDownloads.length, 1, "Private downloads must not persist");
  console.log("  PASSED DownloadsManager");

  // 8. OTA Web Bundle Updater compatibility & SHA-256 gating
  const insecureRes = await checkForCompatibleWebUpdate({
    manifestUrl: "http://example.com/manifest.json",
  });
  assert.strictEqual(insecureRes.updated, false);
  assert.strictEqual(insecureRes.reason, "missing_or_insecure_manifest_url");

  const originalFetch = globalThis.fetch;
  try {
    let stagedCall = null;
    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        version: "3.1.0",
        minNativeVersion: "4.0.0",
        sha256: "a".repeat(64),
        bundleUrl: "https://github.com/JammyJamm/JarvisBrowser/releases/download/web-latest/bundle.zip",
      }),
    });
    const blockedNative = await checkForCompatibleWebUpdate({
      manifestUrl: "https://github.com/JammyJamm/JarvisBrowser/releases/download/web-latest/manifest.json",
      currentWebVersion: "3.0.0",
      currentNativeVersion: "3.0.0",
      nativeUpdater: { stageVerifiedBundle: async (p) => { stagedCall = p; return { staged: true }; } },
    });
    assert.strictEqual(blockedNative.updated, false);
    assert.strictEqual(blockedNative.reason, "native_update_required");
    assert.strictEqual(stagedCall, null);

    globalThis.fetch = async () => ({
      ok: true,
      json: async () => ({
        version: "3.0.5",
        minNativeVersion: "3.0.0",
        sha256: "b".repeat(64),
        bundleUrl: "https://github.com/JammyJamm/JarvisBrowser/releases/download/web-latest/bundle.zip",
      }),
    });
    const allowedUpdate = await checkForCompatibleWebUpdate({
      manifestUrl: "https://github.com/JammyJamm/JarvisBrowser/releases/download/web-latest/manifest.json",
      currentWebVersion: "3.0.0",
      currentNativeVersion: "3.0.0",
      nativeUpdater: { stageVerifiedBundle: async (p) => { stagedCall = p; return { staged: true }; } },
    });
    assert.strictEqual(allowedUpdate.updated, true);
    assert.strictEqual(allowedUpdate.requiresReload, true);
    assert.strictEqual(stagedCall.version, "3.0.5");
  } finally {
    globalThis.fetch = originalFetch;
  }
  console.log("  PASSED OTA Web Bundle Updater compatibility & SHA-256 checks");

  console.log("=== All Shared Packages Unit Tests Passed ===");
}

runTests().catch((err) => {
  console.error("Shared packages test failed:", err);
  process.exit(1);
});
