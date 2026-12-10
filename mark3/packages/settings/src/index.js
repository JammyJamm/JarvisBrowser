/**
 * Shared cross-platform Browser Settings & Preferences Manager.
 * Separates regular preferences from sensitive secrets (stored via SecureStorageAdapter).
 */

export const SETTINGS_STORAGE_KEY = "jarvis.browser.settings";
export const LEGACY_THEME_KEY = "jarvis.dashboard.theme";
export const SENSITIVE_SETTINGS_KEYS = new Set(["aiAuthToken"]);

export const DEFAULT_SETTINGS = Object.freeze({
  theme: "light",
  defaultSearchEngine: "google",
  customSearchUrl: "",
  homepage: "https://example.com",
  javascriptEnabled: true,
  blockPopups: true,
  safeBrowsingEnabled: true,
  httpsOnlyMode: false,
  clearPrivateDataOnClose: true,
  aiBackendUrl: "http://localhost:9000",
  aiAuthToken: "",
  webBundleManifestUrl:
    "https://github.com/JammyJamm/JarvisBrowser/releases/download/web-latest/web-bundle-manifest.json",
  autoCheckWebUpdates: true,
});

export class SettingsManager {
  constructor({ storage, secureStorage = null, storageKey = SETTINGS_STORAGE_KEY } = {}) {
    this.storage = storage;
    this.secureStorage = secureStorage || storage;
    this.storageKey = storageKey;
    this.values = { ...DEFAULT_SETTINGS };
    this.loaded = false;
    this.listeners = new Set();
  }

  subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  _notify() {
    const snapshot = this.getAllSync();
    for (const cb of this.listeners) {
      try {
        cb(snapshot);
      } catch {}
    }
  }

  async load() {
    if (this.loaded) return this.getAllSync();
    const saved = await this.storage?.get?.(this.storageKey, {});
    const legacyTheme = await this.storage?.get?.(LEGACY_THEME_KEY, null);

    this.values = {
      ...DEFAULT_SETTINGS,
      ...(saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {}),
    };

    if ((legacyTheme === "light" || legacyTheme === "dark") && !saved?.theme) {
      this.values.theme = legacyTheme;
    }

    for (const key of SENSITIVE_SETTINGS_KEYS) {
      const secretVal = await this.secureStorage?.get?.(`${this.storageKey}.${key}`, "");
      if (typeof secretVal === "string" && secretVal) {
        this.values[key] = secretVal;
      }
    }

    this.loaded = true;
    return this.getAllSync();
  }

  getAllSync() {
    return { ...this.values };
  }

  async getAll() {
    await this.load();
    return this.getAllSync();
  }

  async get(key) {
    await this.load();
    return this.values[key];
  }

  async set(key, value) {
    await this.load();
    if (!(key in DEFAULT_SETTINGS)) {
      throw new Error(`Unknown setting key: ${key}`);
    }

    if (SENSITIVE_SETTINGS_KEYS.has(key)) {
      this.values[key] = String(value || "");
      await this.secureStorage?.set?.(`${this.storageKey}.${key}`, this.values[key]);
      this._notify();
      return this.values[key];
    }

    this.values[key] = value;
    if (key === "theme") {
      await this.storage?.set?.(LEGACY_THEME_KEY, value);
    }
    await this._persistRegular();
    this._notify();
    return this.values[key];
  }

  async update(patch = {}) {
    await this.load();
    for (const [key, value] of Object.entries(patch)) {
      if (!(key in DEFAULT_SETTINGS)) continue;
      if (SENSITIVE_SETTINGS_KEYS.has(key)) {
        this.values[key] = String(value || "");
        await this.secureStorage?.set?.(`${this.storageKey}.${key}`, this.values[key]);
      } else {
        this.values[key] = value;
        if (key === "theme") {
          await this.storage?.set?.(LEGACY_THEME_KEY, value);
        }
      }
    }
    await this._persistRegular();
    this._notify();
    return this.getAllSync();
  }

  async _persistRegular() {
    const publicValues = {};
    for (const [k, v] of Object.entries(this.values)) {
      if (!SENSITIVE_SETTINGS_KEYS.has(k)) {
        publicValues[k] = v;
      }
    }
    await this.storage?.set?.(this.storageKey, publicValues);
  }
}
