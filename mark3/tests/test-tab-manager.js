//==========================================================
//
// tests/test-tab-manager.js
//
// Unit tests for TabManager (Chrome-like Tab Controller)
//
//==========================================================

const assert = require("assert");
globalThis.__jarvisValidationMarkInitialized?.();

// Mock Electron WebContentsView & Window
class MockWebContents {
  constructor() {
    this._url = "about:blank";
    this._title = "New Tab";
    this._destroyed = false;
    this._history = [];
    this._historyIndex = -1;
  }
  async loadURL(url) {
    this._url = url;
    this._history.push(url);
    this._historyIndex++;
    return true;
  }
  getURL() { return this._url; }
  getTitle() { return this._title; }
  isDestroyed() { return this._destroyed; }
  canGoBack() { return this._historyIndex > 0; }
  canGoForward() { return this._historyIndex < this._history.length - 1; }
  goBack() { if (this.canGoBack()) this._historyIndex--; }
  goForward() { if (this.canGoForward()) this._historyIndex++; }
  reload() {}
  stop() {}
  close() { this._destroyed = true; }
  on() {}
}

class MockWebContentsView {
  constructor() {
    this.webContents = new MockWebContents();
    this.bounds = { x: 0, y: 0, width: 0, height: 0 };
  }
  setBounds(bounds) { this.bounds = bounds; }
}

const mockElectron = {
  WebContentsView: MockWebContentsView,
};

// Mock require cache for electron
require.cache[require.resolve("electron")] = {
  exports: mockElectron,
};

const TabManager = require("../main/tab-manager.js");

function runTabManagerTests() {
  console.log("--- Starting TabManager Unit Tests ---");

  const mockWin = {
    isDestroyed: () => false,
    contentView: {
      addChildView: () => {},
      removeChildView: () => {},
    },
    webContents: {
      send: () => {},
    },
  };

  const manager = new TabManager(mockWin, { defaultUrl: "https://example.com" });

  // Test 1: Create Initial Tab
  console.log("Test 1: Create Tab");
  const tab1 = manager.createTab("https://example.com", true);
  assert.strictEqual(tab1.url, "https://example.com");
  assert.strictEqual(tab1.isActive, true);
  assert.strictEqual(manager.getAllTabs().length, 1);
  console.log("  PASSED");

  // Test 2: Create Second Tab & Switch
  console.log("Test 2: Create Second Tab & Switch");
  const tab2 = manager.createTab("https://github.com", true);
  assert.strictEqual(tab2.url, "https://github.com");
  assert.strictEqual(manager.activeTabId, tab2.id);
  assert.strictEqual(manager.getAllTabs().length, 2);
  console.log("  PASSED");

  // Test 3: Switch back to Tab 1
  console.log("Test 3: Switch Tab");
  const switched = manager.switchTab(tab1.id);
  assert.strictEqual(switched.id, tab1.id);
  assert.strictEqual(switched.isActive, true);
  assert.strictEqual(manager.getActiveTab().id, tab1.id);
  console.log("  PASSED");

  // Test 4: Close Tab 1, active tab falls back to Tab 2
  console.log("Test 4: Close Tab with Fallback");
  manager.closeTab(tab1.id);
  assert.strictEqual(manager.getAllTabs().length, 1);
  assert.strictEqual(manager.activeTabId, tab2.id);
  console.log("  PASSED");

  // Test 5: Bounds update
  console.log("Test 5: Bounds Management");
  manager.setBounds({ x: 0, y: 40, width: 1400, height: 800 });
  assert.strictEqual(manager.bounds.width, 1400);
  console.log("  PASSED");

  // Test 6: Private tab & visibility toggle
  console.log("Test 6: Private Tab & Visibility");
  const privTab = manager.createTab("https://private.example.com", { makeActive: true, isPrivate: true });
  assert.strictEqual(privTab.isPrivate, true);
  manager.setVisible(false);
  assert.strictEqual(manager.isVisible, false);
  manager.setVisible(true);
  assert.strictEqual(manager.isVisible, true);
  manager.applySettings({ httpsOnlyMode: true, blockPopups: true });
  assert.strictEqual(manager.settings.httpsOnlyMode, true);
  console.log("  PASSED");

  // A hidden startup tab must be attached only after its real viewport is known.
  console.log("Test 7: Hidden startup view bounds");
  const attachedViews = [];
  const startupManager = new TabManager({
    isDestroyed: () => false,
    contentView: {
      addChildView: (view) => attachedViews.push(view),
      removeChildView: () => {},
    },
    webContents: { send: () => {} },
  });
  startupManager.setVisible(false);
  startupManager.createTab("https://example.com", true);
  assert.strictEqual(attachedViews.length, 0);
  const startupBounds = { x: 200, y: 100, width: 900, height: 500 };
  startupManager.setBounds(startupBounds);
  startupManager.setVisible(true);
  assert.strictEqual(attachedViews.length, 1);
  assert.deepStrictEqual(attachedViews[0].bounds, startupBounds);
  console.log("  PASSED");

  // Test 7: Reopen closed tab (non-private only), zoom, & relative tab switching
  console.log("Test 8: Reopen Closed Tab, Zoom, & Safe Browsing");
  manager.closeTab(privTab.id); // Private tab must NOT be recorded in closedTabs
  assert.strictEqual(
    manager.closedTabs.some((t) => t.url === "https://private.example.com"),
    false,
  );
  const reopened = manager.reopenClosedTab(); // Reopens tab1 ("https://example.com")
  assert(reopened && reopened.url === "https://example.com");
  assert.strictEqual(manager.reopenClosedTab(), null);
  const z1 = manager.stepZoom(0.25);
  assert.strictEqual(z1, 1.25);
  assert.strictEqual(manager.resetZoom(), 1.0);
  const switchedRel = manager.switchRelativeTab(1);
  assert(switchedRel && switchedRel.id !== reopened.id);
  console.log("  PASSED");

  console.log("=== All TabManager Unit Tests Passed Successfully ===");
}

async function runAsyncChecks() {
  const mockWin = {
    isDestroyed: () => false,
    contentView: { addChildView: () => {}, removeChildView: () => {} },
    webContents: { send: () => {} },
  };
  const manager = new TabManager(mockWin, { defaultUrl: "https://example.com" });
  manager.createTab("https://example.com", true);
  manager.applySettings({ httpsOnlyMode: true });
  assert.strictEqual(
    manager.normalizeAndValidateNavigationUrl("http://example.test"),
    "https://example.test",
  );
  assert.throws(
    () =>
      manager.normalizeAndValidateNavigationUrl(
        "https://testsafebrowsing.appspot.com/s/phishing.html",
      ),
    /Safe Browsing/i,
  );
  let blocked = false;
  try {
    await manager.navigateActive("https://testsafebrowsing.appspot.com/s/phishing.html");
  } catch (err) {
    blocked = /Safe Browsing/i.test(err.message);
  }
  assert.strictEqual(blocked, true, "Expected Safe Browsing host to be blocked");
}

try {
  runTabManagerTests();
  runAsyncChecks().catch((err) => {
    console.error("TabManager async test failed:", err);
    process.exit(1);
  });
} catch (err) {
  console.error("TabManager test failed:", err);
  process.exit(1);
}
