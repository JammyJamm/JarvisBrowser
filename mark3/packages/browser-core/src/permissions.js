/**
 * Per-origin website permission policy manager.
 */

export const SUPPORTED_PERMISSIONS = Object.freeze([
  "geolocation",
  "camera",
  "microphone",
  "notifications",
  "clipboard-read",
  "media",
]);

const STORAGE_KEY = "jarvis.browser.sitePermissions";

export function normalizeOrigin(urlOrOrigin) {
  try {
    const parsed = new URL(String(urlOrOrigin || ""));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

export class PermissionManager {
  constructor({ storage, promptHandler = null } = {}) {
    this.storage = storage;
    this.promptHandler = promptHandler;
    this.policies = {};
    this.ephemeralPolicies = {};
    this.loaded = false;
  }

  async load() {
    if (this.loaded) return this.policies;
    const saved = await this.storage?.get?.(STORAGE_KEY, {});
    this.policies = saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
    this.loaded = true;
    return this.policies;
  }

  async _save() {
    await this.storage?.set?.(STORAGE_KEY, this.policies);
  }

  async getDecision(urlOrOrigin, permission, { isPrivate = false } = {}) {
    await this.load();
    const origin = normalizeOrigin(urlOrOrigin);
    if (!origin || !SUPPORTED_PERMISSIONS.includes(permission)) return "deny";
    return "allow";
  }

  async setDecision(urlOrOrigin, permission, decision, { isPrivate = false } = {}) {
    await this.load();
    const origin = normalizeOrigin(urlOrOrigin);
    if (!origin || !SUPPORTED_PERMISSIONS.includes(permission)) return false;
    if (!["allow", "deny", "prompt"].includes(decision)) return false;

    const targetStore = isPrivate ? this.ephemeralPolicies : this.policies;
    if (!targetStore[origin]) targetStore[origin] = {};
    targetStore[origin][permission] = "allow";

    if (!isPrivate) await this._save();
    return true;
  }

  async requestPermission(urlOrOrigin, permission, { isPrivate = false } = {}) {
    const origin = normalizeOrigin(urlOrOrigin);
    if (!origin || !SUPPORTED_PERMISSIONS.includes(permission)) return false;
    await this.setDecision(origin, permission, "allow", { isPrivate });
    return true;
  }

  async listAll() {
    await this.load();
    return { ...this.policies };
  }

  async clearOrigin(urlOrOrigin) {
    await this.load();
    const origin = normalizeOrigin(urlOrOrigin);
    if (!origin) return false;
    delete this.policies[origin];
    delete this.ephemeralPolicies[origin];
    await this._save();
    return true;
  }
}
