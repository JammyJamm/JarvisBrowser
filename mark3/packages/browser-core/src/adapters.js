/**
 * Platform adapter contracts and default browser/web fallbacks.
 */

export function createMemoryStorageAdapter(initial = {}) {
  const map = new Map(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    async get(key, fallback = null) {
      if (!map.has(key)) return fallback;
      try {
        return JSON.parse(map.get(key));
      } catch {
        return fallback;
      }
    },
    async set(key, value) {
      map.set(key, JSON.stringify(value));
      return true;
    },
    async remove(key) {
      map.delete(key);
      return true;
    },
  };
}

export function createWebStorageAdapter(storage = typeof localStorage !== "undefined" ? localStorage : null) {
  if (!storage) return createMemoryStorageAdapter();
  return {
    async get(key, fallback = null) {
      try {
        const raw = storage.getItem(key);
        return raw === null ? fallback : JSON.parse(raw);
      } catch {
        return fallback;
      }
    },
    async set(key, value) {
      try {
        storage.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    },
    async remove(key) {
      try {
        storage.removeItem(key);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export function createNoopBrowserEngineAdapter() {
  const tabs = new Map();
  let activeTabId = null;
  let seq = 0;
  const listeners = new Map();

  const emit = (event, payload) => {
    const set = listeners.get(event);
    if (!set) return;
    for (const cb of set) {
      try {
        cb(payload);
      } catch {}
    }
  };

  const serialize = (t) => ({
    id: t.id,
    url: t.url,
    title: t.title,
    isLoading: t.isLoading,
    canGoBack: t.historyIndex > 0,
    canGoForward: t.historyIndex < t.history.length - 1,
    isPrivate: Boolean(t.isPrivate),
    isActive: t.id === activeTabId,
  });

  const emitTabs = () => {
    emit("tabs-updated", {
      tabs: Array.from(tabs.values()).map(serialize),
      activeTabId,
    });
  };

  return {
    capabilities: {
      multiTab: true,
      privateMode: true,
      downloads: false,
      scriptExecution: false,
    },
    async createTab(url = "https://example.com", options = {}) {
      seq += 1;
      const id = `tab_${Date.now()}_${seq}`;
      const record = {
        id,
        url,
        title: url,
        isLoading: false,
        isPrivate: Boolean(options.isPrivate),
        history: [url],
        historyIndex: 0,
      };
      tabs.set(id, record);
      if (options.makeActive !== false || !activeTabId) {
        activeTabId = id;
      }
      emitTabs();
      return serialize(record);
    },
    async closeTab(tabId) {
      if (!tabs.has(tabId)) return false;
      const wasActive = activeTabId === tabId;
      tabs.delete(tabId);
      if (tabs.size === 0) {
        activeTabId = null;
        await this.createTab("https://example.com", { makeActive: true });
        return true;
      }
      if (wasActive) {
        const remaining = Array.from(tabs.keys());
        activeTabId = remaining[remaining.length - 1];
      }
      emitTabs();
      return true;
    },
    async switchTab(tabId) {
      if (!tabs.has(tabId)) return null;
      activeTabId = tabId;
      const tab = tabs.get(tabId);
      emitTabs();
      emit("url-changed", { url: tab.url, title: tab.title, tabId, isPrivate: tab.isPrivate });
      return serialize(tab);
    },
    async getTabs() {
      return Array.from(tabs.values()).map(serialize);
    },
    async getActiveTab() {
      const t = activeTabId ? tabs.get(activeTabId) : null;
      return t ? serialize(t) : null;
    },
    async navigate(url) {
      const t = activeTabId ? tabs.get(activeTabId) : null;
      if (!t) return false;
      t.url = url;
      t.title = url;
      t.history = t.history.slice(0, t.historyIndex + 1);
      t.history.push(url);
      t.historyIndex = t.history.length - 1;
      emitTabs();
      emit("url-changed", { url, title: t.title, tabId: t.id, isPrivate: t.isPrivate });
      return true;
    },
    async back() {
      const t = activeTabId ? tabs.get(activeTabId) : null;
      if (!t || t.historyIndex <= 0) return false;
      t.historyIndex -= 1;
      t.url = t.history[t.historyIndex];
      emitTabs();
      emit("url-changed", { url: t.url, title: t.title, tabId: t.id, isPrivate: t.isPrivate });
      return true;
    },
    async forward() {
      const t = activeTabId ? tabs.get(activeTabId) : null;
      if (!t || t.historyIndex >= t.history.length - 1) return false;
      t.historyIndex += 1;
      t.url = t.history[t.historyIndex];
      emitTabs();
      emit("url-changed", { url: t.url, title: t.title, tabId: t.id, isPrivate: t.isPrivate });
      return true;
    },
    async reload() {
      return Boolean(activeTabId);
    },
    async stop() {
      return Boolean(activeTabId);
    },
    async setBounds() {
      return true;
    },
    async setVisible() {
      return true;
    },
    async executeScript() {
      return null;
    },
    on(event, callback) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(callback);
      return () => listeners.get(event)?.delete(callback);
    },
  };
}
