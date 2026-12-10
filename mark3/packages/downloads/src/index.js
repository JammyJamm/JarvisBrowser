/**
 * Shared cross-platform Downloads Manager.
 * Coordinates download progress/history with platform-specific DownloadAdapter.
 */

export const DOWNLOADS_STORAGE_KEY = "jarvis.browser.downloads";

function normalizeDownload(item) {
  if (!item || !item.id) return null;
  return {
    id: String(item.id),
    url: String(item.url || ""),
    filename: String(item.filename || "download"),
    mimeType: String(item.mimeType || "application/octet-stream"),
    totalBytes: Math.max(0, Number(item.totalBytes) || 0),
    receivedBytes: Math.max(0, Number(item.receivedBytes) || 0),
    state: ["in_progress", "completed", "failed", "cancelled"].includes(item.state)
      ? item.state
      : "in_progress",
    savePath: String(item.savePath || ""),
    error: item.error ? String(item.error) : "",
    startedAt: Number(item.startedAt) || Date.now(),
    completedAt: item.completedAt ? Number(item.completedAt) : null,
    isPrivate: Boolean(item.isPrivate),
  };
}

export class DownloadsManager {
  constructor({ storage, adapter = null, storageKey = DOWNLOADS_STORAGE_KEY } = {}) {
    this.storage = storage;
    this.adapter = adapter;
    this.storageKey = storageKey;
    this.items = [];
    this.loaded = false;
    this.listeners = new Set();
    this._unsub = null;

    if (this.adapter && typeof this.adapter.onDownloadUpdated === "function") {
      this._unsub = this.adapter.onDownloadUpdated((entry) => {
        this.upsert(entry).catch((err) => console.error("[DownloadsManager] update error:", err));
      });
    }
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
    this.items = list.map(normalizeDownload).filter((d) => d && !d.isPrivate);
    this.loaded = true;
    return this.getAll();
  }

  async _save() {
    const persistable = this.items.filter((item) => !item.isPrivate).slice(0, 100);
    await this.storage?.set?.(this.storageKey, persistable);
    this._notify();
  }

  getAll() {
    return this.items.map((item) => ({ ...item }));
  }

  async upsert(rawEntry) {
    await this.load();
    const normalized = normalizeDownload(rawEntry);
    if (!normalized) return null;

    const index = this.items.findIndex((item) => item.id === normalized.id);
    if (index >= 0) {
      this.items[index] = { ...this.items[index], ...normalized };
    } else {
      this.items.unshift(normalized);
    }
    await this._save();
    return { ...normalized };
  }

  async cancel(downloadId) {
    if (this.adapter && typeof this.adapter.cancelDownload === "function") {
      await this.adapter.cancelDownload(downloadId);
    }
    const existing = this.items.find((d) => d.id === downloadId);
    if (existing) {
      existing.state = "cancelled";
      await this._save();
    }
  }

  async open(downloadId) {
    const existing = this.items.find((d) => d.id === downloadId);
    if (!existing || !this.adapter || typeof this.adapter.openDownload !== "function") {
      return false;
    }
    return Boolean(await this.adapter.openDownload(existing));
  }

  async clearCompleted() {
    await this.load();
    this.items = this.items.filter((item) => item.state === "in_progress");
    await this._save();
  }

  dispose() {
    if (typeof this._unsub === "function") {
      this._unsub();
      this._unsub = null;
    }
    this.listeners.clear();
  }
}
