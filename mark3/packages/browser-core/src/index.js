export * from "./search-engines.js";
export * from "./adapters.js";
export * from "./tab-store.js";
export * from "./permissions.js";

import { createWebStorageAdapter, createNoopBrowserEngineAdapter } from "./adapters.js";
import { TabStore } from "./tab-store.js";
import { PermissionManager } from "./permissions.js";

/**
 * Convenience factory to assemble browser core services with platform adapters.
 */
export function createBrowserCore({
  engine = createNoopBrowserEngineAdapter(),
  storage = createWebStorageAdapter(),
  settings = null,
  history = null,
  promptHandler = null,
} = {}) {
  const permissions = new PermissionManager({ storage, promptHandler });
  const tabStore = new TabStore({ engine, settings, history });
  return {
    engine,
    storage,
    permissions,
    tabStore,
  };
}
