//==========================================================
//
// main/tab-manager.js
//
// Tab Manager for Chrome-like Agentic Browser
//
// Manages multiple WebContentsView instances, active tab selection,
// private browsing partitions, tab lifecycles, and event forwarding.
//
//==========================================================

const { WebContentsView, session } = require("electron");

const BLOCKED_SCHEMES = ["javascript:", "data:", "vbscript:"];

function isSafeUrl(url) {
  const raw = String(url || "").trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (BLOCKED_SCHEMES.some((s) => lower.startsWith(s))) return false;
  return lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("file://") || lower === "about:blank";
}

class TabManager {
  constructor(mainWindow, options = {}) {
    this.win = mainWindow;
    this.options = {
      defaultUrl: "https://example.com",
      onSessionCreated: null,
      ...options,
    };

    this.tabs = new Map();
    this.activeTabId = null;
    this.tabSequence = 0;
    this.bounds = { x: 0, y: 0, width: 1200, height: 800 };
    this.isVisible = true;
    this.settings = {
      javascriptEnabled: true,
      blockPopups: true,
      httpsOnlyMode: false,
    };
  }

  applySettings(patch = {}) {
    if (typeof patch.javascriptEnabled === "boolean") {
      this.settings.javascriptEnabled = patch.javascriptEnabled;
    }
    if (typeof patch.blockPopups === "boolean") {
      this.settings.blockPopups = patch.blockPopups;
    }
    if (typeof patch.httpsOnlyMode === "boolean") {
      this.settings.httpsOnlyMode = patch.httpsOnlyMode;
    }
  }

  setVisible(visible) {
    this.isVisible = Boolean(visible);
    const activeTab = this.getActiveTabRecord();
    if (!this.win || this.win.isDestroyed() || !activeTab?.view) return;
    try {
      if (this.isVisible) {
        this.win.contentView.addChildView(activeTab.view);
        activeTab.view.setBounds(this.bounds);
      } else {
        this.win.contentView.removeChildView(activeTab.view);
      }
    } catch (err) {
      console.error("[TabManager] setVisible error:", err);
    }
  }

  setBounds(bounds) {
    if (!bounds) return;
    this.bounds = bounds;
    if (!this.isVisible) return;
    const activeTab = this.getActiveTabRecord();
    if (activeTab && activeTab.view && !activeTab.view.webContents.isDestroyed()) {
      try {
        activeTab.view.setBounds(bounds);
      } catch (err) {
        console.error("[TabManager] setBounds error:", err);
      }
    }
  }

  generateTabId() {
    this.tabSequence += 1;
    return `tab_${Date.now()}_${this.tabSequence}`;
  }

  createTab(url = null, makeActiveOrOptions = true) {
    const opts =
      typeof makeActiveOrOptions === "object" && makeActiveOrOptions !== null
        ? makeActiveOrOptions
        : { makeActive: makeActiveOrOptions !== false, isPrivate: false };

    const makeActive = opts.makeActive !== false;
    const isPrivate = Boolean(opts.isPrivate);
    const tabId = this.generateTabId();
    const targetUrl =
      url && String(url).trim() ? String(url).trim() : this.options.defaultUrl;

    const partition = isPrivate ? `private:jarvis_${tabId}` : undefined;
    if (partition && session?.fromPartition && typeof this.options.onSessionCreated === "function") {
      try {
        const privSession = session.fromPartition(partition, { cache: false });
        this.options.onSessionCreated(privSession, { isPrivate: true, tabId });
      } catch (err) {
        console.warn("[TabManager] private partition hook error:", err.message);
      }
    }

    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: this.settings.javascriptEnabled,
        ...(partition ? { partition } : {}),
      },
    });

    const record = {
      id: tabId,
      view,
      url: targetUrl,
      title: isPrivate ? "Private Tab" : "New Tab",
      isLoading: true,
      isPrivate,
      partition: partition || null,
      canGoBack: false,
      canGoForward: false,
      createdAt: Date.now(),
    };

    this.tabs.set(tabId, record);
    this.attachViewEvents(record);

    if (isSafeUrl(targetUrl)) {
      view.webContents.loadURL(targetUrl).catch((err) => {
        console.warn(`[TabManager] Error loading ${targetUrl} in tab ${tabId}:`, err.message);
      });
    }

    if (makeActive || !this.activeTabId) {
      this.switchTab(tabId);
    } else {
      this.notifyTabsUpdated();
    }

    return this.serializeTab(record);
  }

  attachViewEvents(record) {
    const { view, id, isPrivate } = record;
    const contents = view.webContents;

    if (typeof contents.setWindowOpenHandler === "function") {
      contents.setWindowOpenHandler(({ url }) => {
        if (!isSafeUrl(url)) return { action: "deny" };
        if (!this.settings.blockPopups) {
          this.createTab(url, { makeActive: true, isPrivate });
        } else {
          contents.loadURL(url).catch(() => {});
        }
        return { action: "deny" };
      });
    }

    contents.on("did-start-loading", () => {
      record.isLoading = true;
      this.notifyTabLoading(id, true);
      this.notifyTabsUpdated();
    });

    contents.on("did-stop-loading", () => {
      record.isLoading = false;
      try {
        record.canGoBack = contents.canGoBack();
        record.canGoForward = contents.canGoForward();
        record.url = contents.getURL() || record.url;
        const currentTitle = contents.getTitle();
        if (currentTitle) record.title = currentTitle;
      } catch (err) {}

      if (typeof contents.executeJavaScript === "function") {
        contents.executeJavaScript(`window.__JARVIS_TAB_ID__ = "${id}";`).catch(() => {});
      }

      this.notifyTabLoading(id, false);
      this.notifyTabsUpdated();

      if (id === this.activeTabId) {
        this.notifyUrlChanged(record.url, record.title, id, isPrivate);
      }
    });

    contents.on("page-title-updated", (_, title) => {
      record.title = title || "Untitled";
      this.notifyTabsUpdated();
    });

    contents.on("did-navigate", (_, url) => {
      record.url = url;
      try {
        record.canGoBack = contents.canGoBack();
        record.canGoForward = contents.canGoForward();
      } catch (err) {}
      if (typeof contents.executeJavaScript === "function") {
        contents.executeJavaScript(`window.__JARVIS_TAB_ID__ = "${id}";`).catch(() => {});
      }
      this.notifyTabsUpdated();
      if (id === this.activeTabId) {
        this.notifyUrlChanged(url, record.title, id, isPrivate);
      }
    });

    contents.on("did-navigate-in-page", (_, url) => {
      record.url = url;
      try {
        record.canGoBack = contents.canGoBack();
        record.canGoForward = contents.canGoForward();
      } catch (err) {}
      if (typeof contents.executeJavaScript === "function") {
        contents.executeJavaScript(`window.__JARVIS_TAB_ID__ = "${id}";`).catch(() => {});
      }
      this.notifyTabsUpdated();
      if (id === this.activeTabId) {
        this.notifyUrlChanged(url, record.title, id, isPrivate);
      }
    });

    contents.on("did-fail-load", (_, errorCode) => {
      if (errorCode === -3) return;
      record.isLoading = false;
      this.notifyTabLoading(id, false);
      this.notifyTabsUpdated();
    });
  }

  switchTab(tabId) {
    if (!this.tabs.has(tabId)) {
      console.warn(`[TabManager] Tab not found: ${tabId}`);
      return null;
    }

    const previousActive = this.getActiveTabRecord();
    if (previousActive && previousActive.id !== tabId) {
      try {
        if (this.win && !this.win.isDestroyed() && previousActive.view) {
          this.win.contentView.removeChildView(previousActive.view);
        }
      } catch (err) {
        console.error("[TabManager] removeChildView error:", err);
      }
    }

    this.activeTabId = tabId;
    const currentTab = this.tabs.get(tabId);

    if (this.isVisible) {
      try {
        if (this.win && !this.win.isDestroyed() && currentTab.view) {
          this.win.contentView.addChildView(currentTab.view);
          currentTab.view.setBounds(this.bounds);
        }
      } catch (err) {
        console.error("[TabManager] addChildView error:", err);
      }
    }

    this.notifyTabsUpdated();
    if (typeof currentTab.view?.webContents?.executeJavaScript === "function") {
      currentTab.view.webContents.executeJavaScript(`window.__JARVIS_TAB_ID__ = "${tabId}";`).catch(() => {});
    }
    this.notifyUrlChanged(currentTab.url, currentTab.title, currentTab.id, currentTab.isPrivate);

    return this.serializeTab(currentTab);
  }

  closeTab(tabId) {
    if (!this.tabs.has(tabId)) return false;

    const closingTab = this.tabs.get(tabId);
    const wasActive = this.activeTabId === tabId;

    try {
      if (this.win && !this.win.isDestroyed() && closingTab.view) {
        this.win.contentView.removeChildView(closingTab.view);
      }
    } catch (err) {}

    try {
      if (closingTab.view && !closingTab.view.webContents.isDestroyed()) {
        closingTab.view.webContents.close();
      }
    } catch (err) {}

    if (closingTab.isPrivate && closingTab.partition && session?.fromPartition) {
      try {
        const privSession = session.fromPartition(closingTab.partition, { cache: false });
        privSession.clearStorageData().catch(() => {});
      } catch {}
    }

    this.tabs.delete(tabId);

    if (this.tabs.size === 0) {
      this.activeTabId = null;
      this.createTab(this.options.defaultUrl, { makeActive: true, isPrivate: false });
      return true;
    }

    if (wasActive) {
      const remainingTabIds = Array.from(this.tabs.keys());
      const nextTabId = remainingTabIds[remainingTabIds.length - 1];
      this.switchTab(nextTabId);
    } else {
      this.notifyTabsUpdated();
    }

    return true;
  }

  getActiveTabRecord() {
    if (!this.activeTabId) return null;
    return this.tabs.get(this.activeTabId) || null;
  }

  getActiveTab() {
    const record = this.getActiveTabRecord();
    return record ? this.serializeTab(record) : null;
  }

  getActiveView() {
    const record = this.getActiveTabRecord();
    return record ? record.view : null;
  }

  getActiveWebContents() {
    const view = this.getActiveView();
    return view && !view.webContents.isDestroyed() ? view.webContents : null;
  }

  getAllTabs() {
    const list = [];
    for (const record of this.tabs.values()) {
      list.push(this.serializeTab(record));
    }
    return list;
  }

  serializeTab(record) {
    return {
      id: record.id,
      url: record.url,
      title: record.title,
      isLoading: record.isLoading,
      isPrivate: Boolean(record.isPrivate),
      canGoBack: record.canGoBack,
      canGoForward: record.canGoForward,
      isActive: record.id === this.activeTabId,
    };
  }

  async navigateActive(url) {
    const contents = this.getActiveWebContents();
    if (!contents) throw new Error("No active web page available");
    let target = String(url || "").trim();
    if (!target) return false;
    if (!target.startsWith("http://") && !target.startsWith("https://") && !target.startsWith("file://")) {
      if (target.includes(".") && !target.includes(" ")) {
        target = "https://" + target;
      } else {
        target = "https://www.google.com/search?q=" + encodeURIComponent(target);
      }
    }
    if (this.settings.httpsOnlyMode && target.startsWith("http://") && !target.startsWith("http://localhost") && !target.startsWith("http://127.0.0.1")) {
      target = "https://" + target.slice("http://".length);
    }
    if (!isSafeUrl(target)) {
      throw new Error(`Blocked unsafe navigation URL: ${target}`);
    }
    await contents.loadURL(target);
    return true;
  }

  backActive() {
    const contents = this.getActiveWebContents();
    if (contents && contents.canGoBack()) {
      contents.goBack();
      return true;
    }
    return false;
  }

  forwardActive() {
    const contents = this.getActiveWebContents();
    if (contents && contents.canGoForward()) {
      contents.goForward();
      return true;
    }
    return false;
  }

  reloadActive() {
    const contents = this.getActiveWebContents();
    if (contents) {
      contents.reload();
      return true;
    }
    return false;
  }

  stopActive() {
    const contents = this.getActiveWebContents();
    if (contents) {
      contents.stop();
      return true;
    }
    return false;
  }

  notifyTabsUpdated() {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.webContents.send("tabs-updated", {
      tabs: this.getAllTabs(),
      activeTabId: this.activeTabId,
    });
  }

  notifyTabLoading(tabId, isLoading) {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.webContents.send("tab-loading-state", { tabId, isLoading });
  }

  notifyUrlChanged(url, title = "", tabId = null, isPrivate = false) {
    if (!this.win || this.win.isDestroyed()) return;
    this.win.webContents.send("url-changed", {
      url,
      title,
      tabId: tabId || this.activeTabId,
      isPrivate: Boolean(isPrivate),
    });
  }
}

module.exports = TabManager;
