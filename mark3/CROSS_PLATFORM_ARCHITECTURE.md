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
- **`backend/`**: Express + Playwright MCP + a configurable local or remote Ollama server, with optional `JARVIS_API_TOKEN` bearer-auth protection for remote HTTPS mobile access.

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

# Build the UI once, then run all suites with timing output
npm run validate

# 5. Build UI and sync into Capacitor Android & iOS projects
npm run mobile:sync
```

`npm run validate` reports build and suite durations, test initialization,
browser/MCP timings, and planner/verification stages. Independent suites run
with a default concurrency of 4; set `VALIDATION_CONCURRENCY` to an integer
from 1 to 4 to adjust it. Percentiles are shown only when an operation has at
least five samples.

Playwright MCP timeouts and retry delays can be tuned without changing source:

```powershell
$env:PLAYWRIGHT_MCP_ACTION_TIMEOUT_MS = "30000"
$env:PLAYWRIGHT_MCP_NAVIGATION_TIMEOUT_MS = "60000"
$env:PLAYWRIGHT_MCP_SNAPSHOT_TIMEOUT_MS = "20000"
$env:PLAYWRIGHT_MCP_HEALTH_TIMEOUT_MS = "3000"
$env:PLAYWRIGHT_MCP_CDP_TIMEOUT_MS = "10000"
$env:PLAYWRIGHT_MCP_PAGE_READY_TIMEOUT_MS = "10000"
$env:PLAYWRIGHT_MCP_DOWNLOAD_TIMEOUT_MS = "8000"
$env:PLAYWRIGHT_MCP_RECONNECT_ATTEMPTS = "3"
$env:PLAYWRIGHT_MCP_RECONNECT_BASE_DELAY_MS = "200"
$env:PLAYWRIGHT_MCP_RECONNECT_MAX_DELAY_MS = "2000"
```

Timed-out clicks, submissions, uploads, and other browser actions are not
replayed. The agent checks connection/page health, reconnects if needed, then
observes the page before deciding what to do next.

### Configure a remote Ollama server

Set these variables in the same shell that starts Jarvis. `OLLAMA_BASE_URL` is
the server base URL (not an `/api/generate` URL); omitting it keeps the local
default. Existing `AI_MODEL` and `OLLAMA_ENDPOINT` settings remain supported.

```powershell
$env:OLLAMA_BASE_URL = "https://ollama.internal.example"
$env:OLLAMA_MODEL = "qwen3.5:4b"
$env:OLLAMA_KEEP_ALIVE = "10m"
$env:OLLAMA_TIMEOUT = "120000"
# Optional authenticated reverse proxy:
$env:OLLAMA_API_KEY = "set-this-outside-source-control"
npm run dev
```

Alternatively, use `OLLAMA_USERNAME` and `OLLAMA_PASSWORD` for HTTP Basic
authentication. The Browser Agent displays a **Check connection** control with
the masked server URL, model availability, latency, and last health-check
result. The task UI also checks connectivity before planner inference.

Keep Ollama on a private network or VPN, or put it behind an authenticated
HTTPS reverse proxy. Do not expose Ollama directly to the public internet or
commit credentials.

## 3. GitHub Actions Workflows & Required Secrets

Workflows live in [`.github/workflows/`](.github/workflows):

- `ci.yml`: Runs `npm run validate` on every push/PR (one UI build followed by the full test suite).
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
