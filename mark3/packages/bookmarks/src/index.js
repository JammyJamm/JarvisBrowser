/**
 * Shared cross-platform Bookmarks Manager.
 * Uses StorageAdapter and preserves the existing "jarvis.dashboard.bookmarks" schema.
 */

export const BOOKMARKS_STORAGE_KEY = "jarvis.dashboard.bookmarks";

function isValidHttpUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeBookmark(item) {
  if (!item || !isValidHttpUrl(item.url)) return null;
  const url = String(item.url).trim();
  return {
    id: item.id || `bm_${url}`,
    url,
    title: String(item.title || "").trim(),
    folder: String(item.folder || "General").trim() || "General",
    savedAt: Number.isFinite(Number(item.savedAt)) ? Number(item.savedAt) : Date.now(),
  };
}

export class BookmarksManager {
  constructor({ storage, storageKey = BOOKMARKS_STORAGE_KEY } = {}) {
    this.storage = storage;
    this.storageKey = storageKey;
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
    this.items = list.map(normalizeBookmark).filter(Boolean);
    this.loaded = true;
    return this.getAll();
  }

  async _save() {
    await this.storage?.set?.(this.storageKey, this.items);
    this._notify();
  }

  getAll() {
    return this.items.map((item) => ({ ...item }));
  }

  isBookmarked(url) {
    const normalized = String(url || "").trim();
    return this.items.some((item) => item.url === normalized);
  }

  async add({ url, title = "", folder = "General" }) {
    await this.load();
    const entry = normalizeBookmark({ url, title, folder, savedAt: Date.now() });
    if (!entry) return null;

    this.items = this.items.filter((item) => item.url !== entry.url);
    this.items.unshift(entry);
    await this._save();
    return { ...entry };
  }

  async remove(url) {
    await this.load();
    const normalized = String(url || "").trim();
    const before = this.items.length;
    this.items = this.items.filter((item) => item.url !== normalized);
    if (this.items.length !== before) {
      await this._save();
      return true;
    }
    return false;
  }

  async toggle({ url, title = "", folder = "General" }) {
    await this.load();
    if (this.isBookmarked(url)) {
      await this.remove(url);
      return { saved: false, item: null };
    }
    const item = await this.add({ url, title, folder });
    return { saved: Boolean(item), item };
  }

  async search(query) {
    await this.load();
    const q = String(query || "").trim().toLowerCase();
    if (!q) return this.getAll();
    return this.items
      .filter(
        (item) =>
          item.url.toLowerCase().includes(q) ||
          item.title.toLowerCase().includes(q) ||
          item.folder.toLowerCase().includes(q),
      )
      .map((item) => ({ ...item }));
  }

  async exportJSON() {
    await this.load();
    return JSON.stringify({ version: 1, exportedAt: Date.now(), bookmarks: this.items }, null, 2);
  }

  async importJSON(jsonText) {
    await this.load();
    const parsed = JSON.parse(String(jsonText || "{}"));
    const incoming = Array.isArray(parsed) ? parsed : parsed.bookmarks;
    if (!Array.isArray(incoming)) throw new Error("Invalid bookmarks export format.");

    const byUrl = new Map(this.items.map((item) => [item.url, item]));
    let added = 0;
    for (const raw of incoming) {
      const normalized = normalizeBookmark(raw);
      if (normalized && !byUrl.has(normalized.url)) {
        byUrl.set(normalized.url, normalized);
        added += 1;
      }
    }
    this.items = Array.from(byUrl.values()).sort((a, b) => b.savedAt - a.savedAt);
    await this._save();
    return added;
  }
}
