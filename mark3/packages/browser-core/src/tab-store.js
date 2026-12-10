import { formatNavigationTarget, isSafeNavigationUrl } from "./search-engines.js";

/**
 * Unified cross-platform tab controller wrapping a BrowserEngineAdapter.
 * Coordinates tabs, private mode state, search-engine URL formatting, and events.
 */
export class TabStore {
  constructor({ engine, settings = null, history = null } = {}) {
    if (!engine) {
      throw new Error("TabStore requires a BrowserEngineAdapter instance.");
    }
    this.engine = engine;
    this.settings = settings;
    this.history = history;
    this.tabs = [];
    this.activeTabId = null;
    this.listeners = new Set();
    this._unsubs = [];

    this._bindEngineEvents();
  }

  _bindEngineEvents() {
    if (typeof this.engine.on !== "function") return;

    this._unsubs.push(
      this.engine.on("tabs-updated", (payload) => {
        if (payload && Array.isArray(payload.tabs)) {
          this.tabs = payload.tabs;
          this.activeTabId = payload.activeTabId || this.tabs.find((t) => t.isActive)?.id || null;
          this._notify({ type: "tabs-updated", tabs: this.tabs, activeTabId: this.activeTabId });
        }
      }),
    );

    this._unsubs.push(
      this.engine.on("tab-loading-state", (payload) => {
        if (!payload?.tabId) return;
        const tab = this.tabs.find((t) => t.id === payload.tabId);
        if (tab) tab.isLoading = Boolean(payload.isLoading);
        this._notify({ type: "tab-loading-state", ...payload, tabs: this.tabs, activeTabId: this.activeTabId });
      }),
    );

    this._unsubs.push(
      this.engine.on("url-changed", async (payload) => {
        const url = typeof payload === "string" ? payload : payload?.url;
        const tabId = typeof payload === "object" ? payload?.tabId : this.activeTabId;
        const tab = this.tabs.find((t) => t.id === tabId) || this.getActiveTab();
        const isPrivate = Boolean(payload?.isPrivate ?? tab?.isPrivate);

        if (tab && url) {
          tab.url = url;
          if (payload?.title) tab.title = payload.title;
        }

        if (url && !isPrivate && this.history) {
          await this.history.recordVisit({ url, title: payload?.title || tab?.title || "" });
        }

        this._notify({
          type: "url-changed",
          url: url || "",
          title: payload?.title || tab?.title || "",
          tabId: tabId || this.activeTabId,
          isPrivate,
        });
      }),
    );
  }

  subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _notify(event) {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch (err) {
        console.error("[TabStore] listener error:", err);
      }
    }
  }

  async sync() {
    const tabs = await this.engine.getTabs();
    if (Array.isArray(tabs)) {
      this.tabs = tabs;
      this.activeTabId = tabs.find((t) => t.isActive)?.id || tabs[0]?.id || null;
    }
    this._notify({ type: "tabs-updated", tabs: this.tabs, activeTabId: this.activeTabId });
    return this.tabs;
  }

  getTabs() {
    return this.tabs;
  }

  getActiveTab() {
    return this.tabs.find((t) => t.id === this.activeTabId) || this.tabs.find((t) => t.isActive) || null;
  }

  async createTab(url = null, { isPrivate = false, makeActive = true } = {}) {
    const defaultUrl = (await this.settings?.get?.("homepage")) || "https://example.com";
    const target = url ? await this.resolveTarget(url) : defaultUrl;
    const created = await this.engine.createTab(target, { isPrivate, makeActive });
    await this.sync();
    return created;
  }

  async closeTab(tabId) {
    const ok = await this.engine.closeTab(tabId);
    await this.sync();
    return ok;
  }

  async switchTab(tabId) {
    const tab = await this.engine.switchTab(tabId);
    await this.sync();
    return tab;
  }

  async resolveTarget(rawInput) {
    const engineId = (await this.settings?.get?.("defaultSearchEngine")) || "google";
    const customSearchUrl = (await this.settings?.get?.("customSearchUrl")) || "";
    const defaultUrl = (await this.settings?.get?.("homepage")) || "https://example.com";
    const target = formatNavigationTarget(rawInput, {
      engineId,
      customSearchUrl,
      defaultUrl,
      allowFile: false,
    });
    if (!isSafeNavigationUrl(target)) {
      throw new Error(`Unsafe navigation target blocked: ${target}`);
    }
    return target;
  }

  async navigate(rawInput) {
    const target = await this.resolveTarget(rawInput);
    const ok = await this.engine.navigate(target);
    await this.sync();
    return { ok, url: target };
  }

  async back() {
    return Boolean(await this.engine.back());
  }

  async forward() {
    return Boolean(await this.engine.forward());
  }

  async reload() {
    return Boolean(await this.engine.reload());
  }

  async stop() {
    return Boolean(await this.engine.stop());
  }

  async setViewportBounds(bounds) {
    if (typeof this.engine.setBounds === "function") {
      return await this.engine.setBounds(bounds);
    }
    return false;
  }

  async setVisible(visible) {
    if (typeof this.engine.setVisible === "function") {
      return await this.engine.setVisible(Boolean(visible));
    }
    return true;
  }

  dispose() {
    for (const unsub of this._unsubs) {
      if (typeof unsub === "function") unsub();
    }
    this._unsubs = [];
    this.listeners.clear();
  }
}
