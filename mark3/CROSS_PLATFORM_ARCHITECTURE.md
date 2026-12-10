# Jarvis Browser — Cross-Platform Architecture & CI/CD Guide

## 1. Monorepo Architecture

Jarvis Browser runs across **Windows, macOS, Linux (Electron)**, **Android (Capacitor + Android WebView)**, and **iOS (Capacitor + WKWebView)** from a single repository:

- **`packages/browser-core/`** (`@jarvis/browser-core`): Shared `TabStore`, `PermissionManager`, search-engine URL formatter, safe URL scheme checks, and platform adapter contracts.
- **`packages/bookmarks/`** (`@jarvis/bookmarks`): Cross-platform bookmarks CRUD, search, and JSON import/export.
- **`packages/history/`** (`@jarvis/history`): Cross-platform browsing history with automatic private-browsing exclusion.
- **`packages/settings/`** (`@jarvis/settings`): Shared preferences (theme, search engine, homepage, JavaScript, popups, HTTPS-Only, safe browsing, AI backend URL) with sensitive values routed to OS secure storage.
- **`packages/downloads/`** (`@jarvis/downloads`): Shared download state and history coordinator.
- **`packages/shared-ui/`** (`@jarvis/shared-ui`): Bundles `main/renderer/` + `@jarvis/*` packages via Vite (`npm run build:ui`) and provides:
  - `src/platform-bridge.js` — runtime detector & `window.jarvisCore` bootstrap
  - `src/electron-adapter.js` — Electron IPC + `safeStorage` adapter
  - `src/capacitor-adapter.js` — Capacitor plugins + native WebView/WKWebView bridge
  - `src/ota-updater.js` — SHA-256 verified compatible web-bundle updater
- **`main/`**: Existing Electron desktop host (`main.js`, `preload.js`, `tab-manager.js`, `network-monitor.js`) enhanced with private partitions, `will-download` tracking, per-origin permission prompts, and `safeStorage`.
- **`apps/mobile/`**: Capacitor 7 host project:
  - `android/` — `JarvisBrowserEnginePlugin`, `JarvisSecureStoragePlugin` (`EncryptedSharedPreferences`), `JarvisNetworkPlugin`, `JarvisBundleUpdaterPlugin`.
  - `ios/` — Local CocoaPod `JarvisNativePlugins` (`WKWebView` tab pool + `WKWebsiteDataStore.nonPersistent()` private tabs + `WKDownloadDelegate`, Keychain storage, `NWPathMonitor`/`NEHotspotNetwork`, CryptoKit SHA-256 bundle staging).
- **`backend/`**: Local Express + Playwright MCP + Ollama server, with optional `JARVIS_API_TOKEN` bearer-auth protection for remote HTTPS mobile access.

## 2. Running Locally

```bash
# 1. Install workspace dependencies
npm install

# 2. Build shared UI bundle and run Electron desktop browser
npm run desktop:start

# 3. Start local AI backend (separate terminal)
npm run backend

# 4. Run full test suite
npm test

# 5. Build UI and sync into Capacitor Android & iOS projects
npm run mobile:sync
```

## 3. GitHub Actions Workflows & Required Secrets

Workflows live in [`.github/workflows/`](.github/workflows):

- `ci.yml`: Runs `npm run build:ui` and `node tests/run-all-tests.js` on every push/PR.
- `desktop.yml`: Builds Electron installers for Windows (`.exe`/`.zip`), macOS (`.dmg`/`.zip`), and Linux (`.AppImage`/`.deb`).
- `android.yml`: Builds debug `.apk` + release `.apk`/`.aab` on `ubuntu-latest`.
  - Optional signing secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
- `ios.yml`: Builds iOS app on `macos-latest` (simulator build by default; signed `.xcarchive` when Apple signing secrets are configured).
  - Optional signing secrets: `APPLE_CERTIFICATE_BASE64`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_PROVISIONING_PROFILE_BASE64`.
- `web-bundle.yml`: Packages `packages/shared-ui/dist` into a SHA-256 verified zip + `web-bundle-manifest.json` on GitHub Releases (`web-latest`) when only web/shared code changes.

## 4. Security & Git Hygiene Notes

- `personal-information.json` and `backend/auth/credentials.json*` are ignored in `.gitignore`; use `personal-information.example.json` as a template.
- If `personal-information.json` or `backend/auth/credentials.json.enc` were previously committed, untrack them from Git with:
  ```bash
  git rm --cached personal-information.json backend/auth/credentials.json.enc
  ```
- Set `JARVIS_CREDENTIAL_SECRET` (>= 16 chars) and `JARVIS_API_TOKEN` in production environments.
