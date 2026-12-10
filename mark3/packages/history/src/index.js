/**
 * Shared cross-platform Browsing History Manager.
 * Skips private-browsing visits automatically and preserves "jarvis.dashboard.history".
 */

export const HISTORY_STORAGE_KEY = "jarvis.dashboard.history";
const DEFAULT_MAX_ENTRIES = 250;

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeHistoryItem(item) {
  if (!item || !isValidHttpUrl(item.url)) return null;
  return {
    id: item.id || `hist_${item.visitedAt || Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    url: String(item.url).trim(),
    title: String(item.title || "").trim(),
    visitedAt: Number.isFinite(Number(item.visitedAt)) ? Number(item.visitedAt) : Date.now(),
  };
}

export class HistoryManager {
  constructor({ storage, storageKey = HISTORY_STORAGE_KEY, maxEntries = DEFAULT_MAX_ENTRIES } = {}) {
    this.storage = storage;
    this.storageKey = storageKey;
    this.maxEntries = maxEntries;
    this.items = [];
    this.loaded = false;
    this.listeners = new Set();
  }

  subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _notify() {
    const snapshot = this.getAll();
    for (const cb of this.listeners) {
      try {
        cb(snapshot);
      } catch {}
    }
  }

  async load() {
    if (this.loaded) return this.getAll();
    const raw = await this.storage?.get?.(this.storageKey, []);
    const list = Array.isArray(raw) ? raw : [];
    this.items = list.map(normalizeHistoryItem).filter(Boolean).slice(0, this.maxEntries);
    this.loaded = true;
    return this.getAll();
  }

  async _save() {
    await this.storage?.set?.(this.storageKey, this.items);
    this._notify();
  }

  getAll(limit = null) {
    const slice = typeof limit === "number" && limit > 0 ? this.items.slice(0, limit) : this.items;
    return slice.map((item) => ({ ...item }));
  }

  async recordVisit({ url, title = "", isPrivate = false }) {
    if (isPrivate) return null;
    await this.load();
    const entry = normalizeHistoryItem({ url, title, visitedAt: Date.now() });
    if (!entry) return null;

    const latest = this.items[0];
    if (latest && latest.url === entry.url) {
      if (entry.title && !latest.title) {
        latest.title = entry.title;
        await this._save();
      }
      return { ...latest };
    }

    this.items.unshift(entry);
    this.items = this.items.slice(0, this.maxEntries);
    await this._save();
    return { ...entry };
  }

  async search(query, limit = 50) {
    await this.load();
    const q = String(query || "").trim().toLowerCase();
    if (!q) return this.getAll(limit);
    return this.items
      .filter(
        (item) =>
          item.url.toLowerCase().includes(q) || item.title.toLowerCase().includes(q),
      )
      .slice(0, limit)
      .map((item) => ({ ...item }));
  }

  async removeByUrl(url) {
    await this.load();
    const target = String(url || "").trim();
    const before = this.items.length;
    this.items = this.items.filter((item) => item.url !== target);
    if (this.items.length !== before) {
      await this._save();
      return true;
    }
    return false;
  }

  async clear() {
    await this.load();
    this.items = [];
    await this._save();
    return true;
  }
}
