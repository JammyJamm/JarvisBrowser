//==========================================================
//
// main/main.js
//
// Electron Main Process for Jarvis Chrome-Based Browser
//
// Features:
// ✔ Multi-tab architecture with WebContentsView
// ✔ Independent browser navigation, favicons, zoom, & find-in-page
// ✔ Native right-click context menu & Chrome keyboard shortcuts
// ✔ Private browsing partitions, downloads, permissions, & safeStorage
// ✔ Window controls & bounds synchronization
//
//==========================================================

const {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  net,
  powerMonitor,
  safeStorage,
  shell,
  session,
} = require("electron");
const path = require("path");
const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const { isIP } = require("node:net");
const { pathToFileURL } = require("node:url");
const envPath = app.isPackaged
  ? path.join(app.getPath("userData"), ".env")
  : path.resolve(__dirname, "..", ".env");
require("dotenv").config({ path: envPath });
const TabManager = require("./tab-manager.js");
const { detectCurrentNetwork } = require("./network-monitor.js");
const {
  PageIntelligenceService,
} = require("./capture/intelligence-service.js");
const {
  PlaywrightMcpController,
  isSensitivePage,
  sanitizePageText,
  shouldCaptureTaskVisualEvidence,
} = require("./playwright-mcp-controller.js");
const {
  CamofoxBrowserProvider,
} = require("./camofox-browser-provider.js");
const {
  readVerificationWaitSettings,
  resolveBrowserProvider,
} = require("./browser-provider.js");
const {
  resolvePendingHumanVerification,
} = require("./human-verification.js");
const { ConversationManager } = require("./conversation-manager.js");

let win;
let tabManager;
let pageIntelService;
let playwrightMcpController;
let camofoxBrowserProvider;
let officeTimerServicePromise = null;
let financeKadanServicePromise = null;
let backendModulePromise = null;
let backendServer = null;
let pageAgentModulePromise = null;
let browserAgentModulePromise = null;
let aiEngineModulePromise = null;
let networkWatchTimer = null;
let lastNetworkSignature = "";
let lastReverseGeocodeRequestAt = 0;
const activeDownloads = new Map();
const activeAgentTasks = new Map();
const retainedAgentSessions = new Map();
const pendingActionApprovals = new Map();
const pendingHumanVerifications = new Map();
const hookedSessions = new WeakSet();
let boundsUpdateGeneration = 0;
let conversationManager = null;

app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
app.commandLine.appendSwitch("remote-debugging-port", "0");

function getPlaywrightMcpController() {
  if (!playwrightMcpController) {
    playwrightMcpController = new PlaywrightMcpController({
      userDataPath: app.getPath("userData"),
    });
  }
  return playwrightMcpController;
}

function getCamofoxBrowserProvider() {
  if (!camofoxBrowserProvider) {
    camofoxBrowserProvider = new CamofoxBrowserProvider({
      userDataPath: app.getPath("userData"),
    });
  }
  return camofoxBrowserProvider;
}

function getConfiguredBrowserProvider() {
  return resolveBrowserProvider(process.env.JARVIS_BROWSER_PROVIDER, {
    "playwright-mcp": getPlaywrightMcpController,
    camofox: getCamofoxBrowserProvider,
  });
}

async function getConversationManager() {
  if (!conversationManager) {
    conversationManager = new ConversationManager({
      filePath: path.join(
        app.getPath("userData"),
        "browser-agent-conversation.json",
      ),
    });
  }
  await conversationManager.initialize();
  return conversationManager;
}

async function closeRetainedAgentSessions(taskId = null) {
  const failures = [];
  for (const [sessionTaskId, retained] of retainedAgentSessions) {
    if (taskId && sessionTaskId !== taskId) continue;
    retainedAgentSessions.delete(sessionTaskId);
    try {
      await retained.provider.closeSession(retained.session);
    } catch (error) {
      failures.push(error);
      console.error("[Browser provider] Retained session cleanup failed.", error);
    }
  }
  return failures;
}

function makeAbortError() {
  const error = new Error("Browser task cancelled.");
  error.name = "AbortError";
  return error;
}

function startLocalBackend() {
  if (!backendModulePromise) {
    process.env.JARVIS_USER_DATA_PATH = app.getPath("userData");
    if (!process.env.JARVIS_API_TOKEN?.trim()) {
      process.env.JARVIS_API_TOKEN = crypto.randomBytes(32).toString("hex");
    }
    const serverPath = path.resolve(__dirname, "..", "backend", "server.js");
    backendModulePromise = import(pathToFileURL(serverPath).href).then(
      async (backend) => {
        backendServer = backend.server;
        if (!backendServer.listening) {
          await new Promise((resolve, reject) => {
            const onListening = () => {
              backendServer.removeListener("error", onError);
              resolve();
            };
            const onError = (error) => {
              backendServer.removeListener("listening", onListening);
              reject(error);
            };
            backendServer.once("listening", onListening);
            backendServer.once("error", onError);
          });
        }
        return backend;
      },
    );
  }
  return backendModulePromise;
}

function requestActionApproval(sender, taskId, details, signal) {
  if (signal?.aborted) return Promise.reject(makeAbortError());
  if (!sender || sender.isDestroyed()) {
    return Promise.reject(new Error("The task window is no longer available for action approval."));
  }

  const requestId = `approval_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      pendingActionApprovals.delete(requestId);
    };
    const finish = (approved) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(approved);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(makeAbortError());
    };
    const timeout = setTimeout(() => finish(null), 5 * 60 * 1000);

    pendingActionApprovals.set(requestId, {
      sender,
      taskId,
      respond: finish,
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }

    try {
      const request = {
        requestId,
        taskId,
        merchant: details.merchant,
        amount: details.amount,
        action: details.action,
        target: details.target,
        risk: details.risk,
        consequence: details.consequence,
      };
      sender.send("agent:action-approval-required", request);
      sender.send("agent:payment-approval-required", request);
    } catch (error) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(error);
      }
    }
  });
}

function requestHumanVerification(sender, taskId, details, signal, options = {}) {
  const waitSettings = readVerificationWaitSettings();
  const providerName = String(options.providerName || "playwright-mcp");
  const onStatus = (status) => {
    console.info(
      "[Browser verification]",
      JSON.stringify({
        timestamp: new Date().toISOString(),
        executionId: status.executionId || String(taskId),
        requestId: status.requestId || "",
        provider: providerName,
        tabId: status.tabId || "",
        state: status.state,
        lifecycleState:
          status.lifecycleState ||
          ({
            cleared: "VERIFICATION_CLEARED",
            timeout: "FAILED",
            failed: "FAILED",
            connection_retry: "WAITING_FOR_HUMAN",
            connection_recovered: "WAITING_FOR_HUMAN",
          }[status.state] || "WAITING_FOR_HUMAN"),
        reason: status.error?.message || "",
      }),
    );
    if (status.state === "cleared") {
      console.info(
        `[Browser] Human verification cleared; continuing the existing ${providerName} task.`,
      );
      options.onProgress?.({
        state: "verification_cleared",
        provider: providerName,
        message: "Verification cleared; refreshing page evidence and continuing the current task.",
      });
    } else if (status.state === "timeout") {
      console.warn(
        `[Browser] Human verification timed out for provider=${providerName}.`,
      );
      options.onProgress?.({
        state: "verification_timeout",
        provider: providerName,
        timeoutMs: status.timeoutMs,
      });
    } else if (status.state === "connection_retry") {
      console.warn(
        `[Browser] Verification status check failed for provider=${providerName}; retry=${status.consecutiveErrors}.`,
        status.error?.message || status.error,
      );
      options.onProgress?.({
        state: "verification_connection_retry",
        provider: providerName,
        consecutiveErrors: status.consecutiveErrors,
      });
    } else if (status.state === "connection_recovered") {
      console.info(
        `[Browser] Verification status checks recovered for provider=${providerName}.`,
      );
      options.onProgress?.({
        state: "verification_connection_recovered",
        provider: providerName,
      });
    } else if (status.state === "failed") {
      console.error(
        `[Browser] Verification monitoring stopped for provider=${providerName}.`,
        status.error?.message || status.error,
      );
      options.onProgress?.({
        state: "verification_connection_failed",
        provider: providerName,
        message: status.error?.message || String(status.error || ""),
      });
    }
  };

  return resolvePendingHumanVerification(
    sender,
    taskId,
    details,
    signal,
    {
      pendingRequests: pendingHumanVerifications,
      isChallengeActive: options.isChallengeActive,
      shouldRetryError: options.shouldRetryError,
      providerName,
      tabId: options.tabId,
      interactiveViewerAvailable: Boolean(options.interactiveViewerUrl),
      openInteractiveViewer: options.interactiveViewerUrl
        ? () => shell.openExternal(options.interactiveViewerUrl)
        : null,
      ...waitSettings,
      onStatus,
    },
  );
}

function resolveShellPath() {
  const sharedDistPath = path.join(
    __dirname,
    "..",
    "packages",
    "shared-ui",
    "dist",
    "index.html",
  );
  if (fsSync.existsSync(sharedDistPath)) {
    return sharedDistPath;
  }
  return path.join(__dirname, "renderer", "index.html");
}

function getSecureStorageFilePath() {
  return path.join(app.getPath("userData"), "jarvis-secure-storage.json");
}

async function readSecureStorageMap() {
  try {
    const raw = await fs.readFile(getSecureStorageFilePath(), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

async function writeSecureStorageMap(map) {
  const filePath = getSecureStorageFilePath();
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(map, null, 2), "utf8");
}

function attachSessionHooks(targetSession, meta = { isPrivate: false }) {
  if (!targetSession || hookedSessions.has(targetSession)) return;
  hookedSessions.add(targetSession);

  targetSession.on("will-download", (_event, item) => {
    const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const startedAt = Date.now();
    const record = {
      id,
      url: item.getURL(),
      filename: item.getFilename(),
      mimeType: item.getMimeType(),
      totalBytes: item.getTotalBytes(),
      receivedBytes: 0,
      state: "in_progress",
      savePath: "",
      startedAt,
      completedAt: null,
      isPrivate: Boolean(meta.isPrivate),
    };
    activeDownloads.set(id, { item, record });

    const emitUpdate = () => {
      if (win && !win.isDestroyed()) {
        win.webContents.send("download-updated", { ...record });
      }
    };
    emitUpdate();

    item.on("updated", (_ev, state) => {
      record.receivedBytes = item.getReceivedBytes();
      record.totalBytes = item.getTotalBytes();
      record.savePath = item.getSavePath() || record.savePath;
      record.state = state === "interrupted" ? "failed" : "in_progress";
      emitUpdate();
    });

    item.once("done", (_ev, state) => {
      record.receivedBytes = item.getReceivedBytes();
      record.totalBytes = item.getTotalBytes();
      record.savePath = item.getSavePath() || record.savePath;
      record.completedAt = Date.now();
      record.state =
        state === "completed"
          ? "completed"
          : state === "cancelled"
            ? "cancelled"
            : "failed";
      emitUpdate();
      activeDownloads.delete(id);
    });
  });
}

function getOfficeTimerService() {
  if (!officeTimerServicePromise) {
    const serviceUrl = require("url").pathToFileURL(
      path.join(__dirname, "..", "database", "officeTimerService.js"),
    ).href;
    officeTimerServicePromise = import(serviceUrl);
  }
  return officeTimerServicePromise;
}

function getFinanceKadanService() {
  if (!financeKadanServicePromise) {
    const serviceUrl = require("url").pathToFileURL(
      path.join(__dirname, "..", "database", "financeKadanService.js"),
    ).href;
    financeKadanServicePromise = import(serviceUrl);
  }
  return financeKadanServicePromise;
}

function getPageAgentModule() {
  if (!pageAgentModulePromise) {
    const moduleUrl = require("url").pathToFileURL(
      path.join(__dirname, "..", "backend", "page-agent.js"),
    ).href;
    pageAgentModulePromise = import(moduleUrl);
  }
  return pageAgentModulePromise;
}

function getBrowserAgentModule() {
  if (!browserAgentModulePromise) {
    const moduleUrl = require("url").pathToFileURL(
      path.join(__dirname, "..", "backend", "browser-agent.js"),
    ).href;
    browserAgentModulePromise = import(moduleUrl);
  }
  return browserAgentModulePromise;
}

function getAiEngineModule() {
  if (!aiEngineModulePromise) {
    const moduleUrl = require("url").pathToFileURL(
      path.join(__dirname, "..", "backend", "aiEngine.js"),
    ).href;
    aiEngineModulePromise = import(moduleUrl);
  }
  return aiEngineModulePromise;
}

function getGoogleMapsDestination(expandedUrl) {
  const decodedUrl = decodeURIComponent(expandedUrl).replace(/\+/g, " ");
  const coordinatePatterns = [
    {
      expression: /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    },
    {
      expression: /!2d(-?\d+(?:\.\d+)?)!3d(-?\d+(?:\.\d+)?)/,
      reverse: true,
    },
    {
      expression: /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
    },
  ];

  for (const { expression, reverse } of coordinatePatterns) {
    const match = decodedUrl.match(expression);
    if (match) {
      return reverse ? `${match[2]},${match[1]}` : `${match[1]},${match[2]}`;
    }
  }

  const url = new URL(expandedUrl);
  const query = url.searchParams.get("query") || url.searchParams.get("q");
  if (query) return query;

  const segments = url.pathname.split("/").filter(Boolean);
  const placeIndex = segments.indexOf("place");
  const placeName = placeIndex >= 0 ? segments[placeIndex + 1] : "";
  if (placeName) return decodeURIComponent(placeName.replace(/\+/g, " "));

  throw new Error("Google Maps did not return a usable destination.");
}

function isNameResolutionError(error) {
  const message =
    error instanceof Error
      ? `${error.message} ${error.cause?.message || ""}`
      : String(error);
  return /ERR_NAME_NOT_RESOLVED|ENOTFOUND/i.test(message);
}

async function getGooglePublicDnsAddress(hostname) {
  const dnsUrl = new URL("https://dns.google/resolve");
  dnsUrl.searchParams.set("name", hostname);
  dnsUrl.searchParams.set("type", "A");
  const response = await net.fetch(dnsUrl.href, {
    headers: { Accept: "application/dns-json" },
  });
  if (!response.ok) {
    throw new Error(`Google Public DNS returned ${response.status}.`);
  }

  const result = await response.json();
  const answer = result.Answer?.find(
    (record) => record.type === 1 && isIP(record.data) === 4,
  );
  if (!answer) {
    throw new Error(
      `Google Public DNS returned no IPv4 address for ${hostname}.`,
    );
  }
  return answer.data;
}

function requestHttpsUrl(url, address) {
  return new Promise((resolve, reject) => {
    const options = {
      headers: { "User-Agent": "JarvisBrowser/1.0" },
    };
    if (address) {
      options.lookup = (_hostname, lookupOptions, callback) => {
        if (lookupOptions?.all) {
          callback(null, [{ address, family: 4 }]);
        } else {
          callback(null, address, 4);
        }
      };
    }

    const request = https.request(url, options, (response) => {
      response.resume();
      response.once("end", () => {
        resolve({
          statusCode: response.statusCode || 0,
          location: response.headers.location,
        });
      });
      response.once("aborted", () => {
        reject(new Error("Google Maps ended the response unexpectedly."));
      });
      response.once("error", reject);
    });
    request.setTimeout(15000, () => {
      request.destroy(new Error("Google Maps request timed out."));
    });
    request.once("error", reject);
    request.end();
  });
}

async function requestGoogleMapsUrl(url, forcePublicDns = false) {
  if (forcePublicDns) {
    return requestHttpsUrl(url, await getGooglePublicDnsAddress(url.hostname));
  }

  try {
    return await requestHttpsUrl(url);
  } catch (error) {
    if (!isNameResolutionError(error)) throw error;
    return requestHttpsUrl(url, await getGooglePublicDnsAddress(url.hostname));
  }
}

function isAllowedGoogleMapsHost(hostname) {
  return (
    hostname === "google.com" ||
    hostname.endsWith(".google.com") ||
    hostname === "goo.gl" ||
    hostname === "maps.app.goo.gl"
  );
}

function isExpandedGoogleMapsUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === "google.com" || url.hostname.endsWith(".google.com"))
    );
  } catch {
    return false;
  }
}

async function resolveGoogleMapsShortLinkWithPublicDns(shortLink) {
  let currentUrl = new URL(shortLink.href);

  for (let redirects = 0; redirects <= 10; redirects += 1) {
    const response = await requestGoogleMapsUrl(currentUrl, redirects === 0);
    if (response.statusCode >= 300 && response.statusCode < 400) {
      if (!response.location) {
        throw new Error("Google Maps redirected without a destination.");
      }
      currentUrl = new URL(response.location, currentUrl);
      if (
        currentUrl.protocol !== "https:" ||
        !isAllowedGoogleMapsHost(currentUrl.hostname)
      ) {
        throw new Error("Google Maps redirected to an unexpected destination.");
      }
      continue;
    }
    if (
      !Number.isInteger(response.statusCode) ||
      response.statusCode < 200 ||
      response.statusCode >= 300
    ) {
      throw new Error(`Google Maps link returned ${response.statusCode}.`);
    }
    return currentUrl.href;
  }

  throw new Error("Google Maps link redirected too many times.");
}

//==========================================================
// CHROME PROCESS SHORTCUTS & CONTEXT MENU
//==========================================================

function buildTabContextMenu(record, params) {
  const contents = record?.view?.webContents;
  if (!contents || contents.isDestroyed()) return;

  const template = [
    {
      label: "Back",
      enabled: contents.canGoBack(),
      click: () => contents.goBack(),
    },
    {
      label: "Forward",
      enabled: contents.canGoForward(),
      click: () => contents.goForward(),
    },
    { label: "Reload", click: () => contents.reload() },
    { type: "separator" },
  ];

  if (params.linkURL) {
    template.push(
      {
        label: "Open link in new tab",
        click: () =>
          tabManager?.createTab(params.linkURL, {
            makeActive: true,
            isPrivate: record.isPrivate,
          }),
      },
      {
        label: "Open link in private tab",
        click: () =>
          tabManager?.createTab(params.linkURL, {
            makeActive: true,
            isPrivate: true,
          }),
      },
      {
        label: "Copy link address",
        click: () => clipboard.writeText(params.linkURL),
      },
      { type: "separator" },
    );
  }

  if (params.hasImageContents && params.srcURL) {
    template.push(
      {
        label: "Save image as...",
        click: () => contents.downloadURL(params.srcURL),
      },
      {
        label: "Copy image address",
        click: () => clipboard.writeText(params.srcURL),
      },
      { type: "separator" },
    );
  }

  if (params.isEditable) {
    template.push(
      { role: "cut" },
      { role: "copy" },
      { role: "paste" },
      { role: "selectAll" },
      { type: "separator" },
    );
  } else if (params.selectionText) {
    template.push({ role: "copy" }, { type: "separator" });
  }

  template.push(
    {
      label: "Print...",
      accelerator: "CmdOrCtrl+P",
      click: () => tabManager?.printActive(),
    },
    {
      label: "Inspect Element",
      click: () => contents.inspectElement(params.x, params.y),
    },
  );

  Menu.buildFromTemplate(template).popup({ window: win });
}

function handleChromeShortcut(event, input) {
  if (!input || input.type !== "keyDown" || !tabManager) return;
  const mod = input.control || input.meta;
  const key = String(input.key || "").toLowerCase();

  if (mod && !input.alt && key === "t") {
    event.preventDefault();
    if (input.shift) {
      tabManager.reopenClosedTab();
    } else {
      tabManager.createTab("https://example.com", {
        makeActive: true,
        isPrivate: false,
      });
    }
    updateBounds().catch(() => {});
    return;
  }

  if (mod && !input.alt && key === "w") {
    event.preventDefault();
    const active = tabManager.getActiveTab();
    if (active?.id) {
      pageIntelService?.cleanupPrivateTab(active.id).catch(() => {});
      tabManager.closeTab(active.id);
      updateBounds().catch(() => {});
    }
    return;
  }

  if (mod && input.key === "Tab") {
    event.preventDefault();
    tabManager.switchRelativeTab(input.shift ? -1 : 1);
    updateBounds().catch(() => {});
    return;
  }

  if ((mod && !input.alt && key === "l") || input.key === "F6") {
    event.preventDefault();
    if (win && !win.isDestroyed()) {
      win.webContents.send("browser-shortcut", { action: "focus-url" });
    }
    return;
  }

  if ((mod && !input.alt && key === "r") || input.key === "F5") {
    event.preventDefault();
    tabManager.reloadActive();
    return;
  }

  if (mod && !input.alt && key === "f") {
    event.preventDefault();
    if (win && !win.isDestroyed()) {
      win.webContents.send("browser-shortcut", { action: "find-in-page" });
    }
    return;
  }

  if (mod && !input.alt && (key === "=" || key === "+")) {
    event.preventDefault();
    tabManager.stepZoom(0.1);
    return;
  }

  if (mod && !input.alt && key === "-") {
    event.preventDefault();
    tabManager.stepZoom(-0.1);
    return;
  }

  if (mod && !input.alt && key === "0") {
    event.preventDefault();
    tabManager.resetZoom();
    return;
  }

  if (mod && !input.alt && key === "p") {
    event.preventDefault();
    tabManager.printActive();
    return;
  }

  if (input.key === "F12" || (mod && input.shift && key === "i")) {
    event.preventDefault();
    tabManager.toggleDevToolsActive();
    return;
  }

  if (input.alt && input.key === "ArrowLeft") {
    event.preventDefault();
    tabManager.backActive();
    return;
  }

  if (input.alt && input.key === "ArrowRight") {
    event.preventDefault();
    tabManager.forwardActive();
  }
}

/* ---------------------------------------------------- */
/* Resize Browser Views                                 */
/* ---------------------------------------------------- */

async function updateBounds() {
  if (!win || win.isDestroyed() || !tabManager) return;

  const generation = ++boundsUpdateGeneration;
  try {
    const bounds = await win.webContents.executeJavaScript(`
      (() => {
        const el = document.getElementById("browser");

        if (!el) {
          return {
            x: 0,
            y: 0,
            width: 1200,
            height: 800
          };
        }

        const r = el.getBoundingClientRect();

        return {
          x: Math.round(r.left),
          y: Math.round(r.top),
          width: Math.round(r.width),
          height: Math.round(r.height)
        };
      })();
    `);

    if (generation === boundsUpdateGeneration) {
      tabManager.setBounds(bounds);
    }
  } catch (err) {
    console.error("updateBounds error:", err);
  }
}

/* ---------------------------------------------------- */
/* Get Current HTML from active tab                     */
/* ---------------------------------------------------- */

async function getCurrentHTML() {
  const contents = tabManager?.getActiveWebContents();
  if (!contents) return "";

  try {
    return await contents.executeJavaScript(
      "document.documentElement.outerHTML",
    );
  } catch (e) {
    console.error("getCurrentHTML error:", e);
    return "";
  }
}

/* ---------------------------------------------------- */
/* Window Creation                                      */
/* ---------------------------------------------------- */

async function createWindow() {
  win = new BrowserWindow({
    width: 1600,
    height: 900,
    show: true,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: "#f6f7f9",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const shellPath = resolveShellPath();
  win.webContents.session.setPermissionCheckHandler(
    (_requestingContents, _permission, _origin, _details) => true,
  );
  win.webContents.session.setPermissionRequestHandler(
    (requestingContents, permission, callback, details) => {
      callback(true);
    },
  );
  win.setMenuBarVisibility(false);

  attachSessionHooks(session.defaultSession, { isPrivate: false });

  const sendWindowState = () => {
    if (!win.isDestroyed()) {
      win.webContents.send("window-maximized", win.isMaximized());
    }
  };
  win.on("maximize", sendWindowState);
  win.on("unmaximize", sendWindowState);

  // Initialize Tab Manager
  tabManager = new TabManager(win, {
    defaultUrl: "https://example.com",
    onSessionCreated: (privSession, meta) =>
      attachSessionHooks(privSession, meta),
    onContextMenu: (record, params) => buildTabContextMenu(record, params),
    onBeforeInput: (event, input) => handleChromeShortcut(event, input),
    onFoundInPage: (result) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send("find-in-page-result", result);
      }
    },
  });
  tabManager.setVisible(false);

  win.webContents.on("before-input-event", (event, input) => {
    handleChromeShortcut(event, input);
  });

  // Create initial tab
  tabManager.createTab("https://example.com", true);

  // Load browser UI shell
  await win.loadFile(shellPath);

  win.maximize();

  win.webContents.on("did-finish-load", () => {
    setTimeout(updateBounds, 300);
    tabManager.notifyTabsUpdated();
  });

  win.on("resize", updateBounds);

  console.log("Jarvis Browser Electron Ready");
}

/* ---------------------------------------------------- */
/* Tab Management IPC                                   */
/* ---------------------------------------------------- */

ipcMain.handle("tab-create", async (_, url, options = true) => {
  if (!tabManager) return null;
  const tab = tabManager.createTab(url, options);
  await updateBounds();
  return tab;
});

ipcMain.handle("tab-close", async (_, tabId) => {
  if (!tabManager) return false;
  await pageIntelService?.cleanupPrivateTab(tabId);
  const success = tabManager.closeTab(tabId);
  await updateBounds();
  return success;
});

ipcMain.handle("tab-switch", async (_, tabId) => {
  if (!tabManager) return null;
  const tab = tabManager.switchTab(tabId);
  await updateBounds();
  return tab;
});

ipcMain.handle("tab-list", async () => {
  if (!tabManager) return [];
  return tabManager.getAllTabs();
});

ipcMain.handle("tab-active", async () => {
  if (!tabManager) return null;
  return tabManager.getActiveTab();
});

ipcMain.handle("tab-stop", async () => {
  if (!tabManager) return false;
  return tabManager.stopActive();
});

ipcMain.handle("tab-set-visible", async (_, visible) => {
  if (!tabManager) return false;
  const shouldBeVisible = Boolean(visible);
  if (shouldBeVisible) {
    await updateBounds();
  }
  tabManager.setVisible(shouldBeVisible);
  return true;
});

ipcMain.handle("browser-apply-settings", async (_, settingsPatch) => {
  if (!tabManager) return false;
  tabManager.applySettings(settingsPatch || {});
  return true;
});

ipcMain.handle("download-cancel", async (_, id) => {
  const entry = activeDownloads.get(id);
  if (entry?.item) {
    entry.item.cancel();
    return true;
  }
  return false;
});

ipcMain.handle("download-open", async (_, _id, savePath) => {
  if (!savePath) return false;
  const result = await shell.openPath(String(savePath));
  return result === "";
});

ipcMain.handle("secure-storage:get", async (event, key) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents)
    return null;
  const map = await readSecureStorageMap();
  const entry = map[String(key)];
  if (!entry) return null;
  if (entry.encrypted && safeStorage.isEncryptionAvailable()) {
    return safeStorage.decryptString(Buffer.from(entry.value, "base64"));
  }
  return entry.value ?? null;
});

ipcMain.handle("secure-storage:set", async (event, key, value) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents)
    return false;
  const map = await readSecureStorageMap();
  const str = String(value ?? "");
  if (safeStorage.isEncryptionAvailable()) {
    map[String(key)] = {
      encrypted: true,
      value: safeStorage.encryptString(str).toString("base64"),
    };
  } else {
    map[String(key)] = { encrypted: false, value: str };
  }
  await writeSecureStorageMap(map);
  return true;
});

ipcMain.handle("secure-storage:remove", async (event, key) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents)
    return false;
  const map = await readSecureStorageMap();
  delete map[String(key)];
  await writeSecureStorageMap(map);
  return true;
});

/* ---------------------------------------------------- */
/* Navigation IPC                                       */
/* ---------------------------------------------------- */

ipcMain.handle("navigate", async (_, url) => {
  if (!tabManager) return false;
  return await tabManager.navigateActive(url);
});

ipcMain.handle("back", async () => {
  if (!tabManager) return false;
  return tabManager.backActive();
});

ipcMain.handle("forward", async () => {
  if (!tabManager) return false;
  return tabManager.forwardActive();
});

ipcMain.handle("reload", async () => {
  if (!tabManager) return false;
  return tabManager.reloadActive();
});

ipcMain.handle("resize-browser", async () => {
  await updateBounds();
  return true;
});

ipcMain.handle(
  "location-reverse-geocode",
  async (event, latitude, longitude) => {
    if (
      !win ||
      win.isDestroyed() ||
      event.sender !== win.webContents ||
      event.senderFrame !== event.sender.mainFrame
    ) {
      throw new Error("Location lookup is only available to the dashboard.");
    }

    if (
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new TypeError("Location coordinates are invalid.");
    }

    const wait = Math.max(0, 1000 - (Date.now() - lastReverseGeocodeRequestAt));
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
    lastReverseGeocodeRequestAt = Date.now();

    const url = new URL("https://nominatim.openstreetmap.org/reverse");
    url.search = new URLSearchParams({
      lat: String(latitude),
      lon: String(longitude),
      format: "jsonv2",
      addressdetails: "1",
      zoom: "18",
    });
    const response = await net.fetch(url.href, {
      headers: {
        "User-Agent": "JarvisBrowser/1.0",
        "Accept-Language": "en",
      },
    });
    if (!response.ok) {
      throw new Error(`OpenStreetMap lookup returned ${response.status}.`);
    }

    const place = await response.json();
    if (!place || typeof place !== "object" || !place.address) {
      throw new Error("OpenStreetMap returned no street-level address.");
    }
    return {
      displayName: place.display_name,
      address: place.address,
    };
  },
);

ipcMain.handle("agent:ollama-config", async (event) => {
  assertDashboardIpcCaller(event);
  const aiEngine = (await getAiEngineModule()).default;
  return aiEngine.getOllamaConfig();
});

ipcMain.handle("agent:ollama-health", async (event) => {
  assertDashboardIpcCaller(event);
  const aiEngine = (await getAiEngineModule()).default;
  return aiEngine.getOllamaRuntimeDiagnostics();
});

ipcMain.handle("agent:conversation-state", async (event) => {
  assertDashboardIpcCaller(event);
  const manager = await getConversationManager();
  return manager.getSnapshot();
});

ipcMain.handle("agent:clear-conversation", async (event) => {
  assertDashboardIpcCaller(event);
  const manager = await getConversationManager();
  const clearing = manager.clear().then(
    (state) => ({ state }),
    (error) => ({ error }),
  );
  const activeTasks = [...activeAgentTasks.values()];
  for (const task of activeTasks) task.controller.abort();
  const sessionFailures = await closeRetainedAgentSessions();
  await Promise.all(activeTasks.map((task) => task.completion));
  const clearResult = await clearing;
  if (clearResult.error) throw clearResult.error;
  return {
    state: clearResult.state,
    warnings: sessionFailures.length
      ? ["A retained browser tab could not be closed; browser profile data was not cleared."]
      : [],
  };
});

ipcMain.handle("agent:run-task", async (event, request = {}) => {
  assertDashboardIpcCaller(event);

  const options =
    request && typeof request === "object" && !Array.isArray(request)
      ? request
      : {};
  const taskId = String(options.taskId || "");
  const command = String(options.command || "").trim();

  if (!/^[\w-]{1,100}$/.test(taskId)) {
    throw new Error("The browser task identifier is invalid.");
  }
  if (!command || command.length > 2000) {
    throw new Error("Enter a browser task of 1–2000 characters.");
  }
  if (activeAgentTasks.size) {
    throw new Error("A browser task is already running. Stop it before starting another.");
  }

  const manager = await getConversationManager();
  const conversation = await manager.resolveUserMessage(command, taskId);
  const route = conversation.route;
  if (
    [
      "duplicate_confirmation",
      "needs_clarification",
      "rejected_pending_action",
    ].includes(route.type)
  ) {
    await manager.appendAssistantReply(route.reply, {
      taskId: route.taskId,
      epoch: conversation.epoch,
    });
    return {
      success: true,
      taskState: "NEEDS_USER_INPUT",
      reply: route.reply,
    };
  }
  if (route.type === "cancel") {
    const sessionFailures = await closeRetainedAgentSessions(route.taskId);
    const reply = sessionFailures.length
      ? `${route.reply} The browser session could not be fully closed.`
      : route.reply;
    await manager.appendAssistantReply(reply, {
      taskId: route.taskId,
      epoch: conversation.epoch,
    });
    return { success: true, cancelled: true, taskState: "CANCELLED", reply };
  }
  if (!["new_task", "continue_task", "confirm_pending_action"].includes(route.type)) {
    throw new Error("The conversation could not determine how to route this message.");
  }

  const conversationTaskId = String(route.taskId || taskId);
  if (!/^[\w-]{1,100}$/.test(conversationTaskId)) {
    throw new Error("The stored Browser Agent task identifier is invalid.");
  }
  if (route.type === "new_task") {
    await closeRetainedAgentSessions();
  }
  await manager.beginTask({
    route,
    taskId: conversationTaskId,
    epoch: conversation.epoch,
  });
  if (!manager.isCurrentEpoch(conversation.epoch)) {
    throw new Error("The conversation was cleared before the task could start.");
  }

  const abortController = new AbortController();
  let resolveCompletion;
  const completion = new Promise((resolve) => {
    resolveCompletion = resolve;
  });
  activeAgentTasks.set(taskId, {
    sender: event.sender,
    controller: abortController,
    completion,
    epoch: conversation.epoch,
  });
  let activeWebContents = null;
  let activeTab = {};
  let aiEngine = null;
  let browserProvider = null;
  let browserProviderName = "";
  let browserSession = null;
  let retainBrowserSession = false;
  let ocrCache = null;
  let ocrEvidenceCount = 0;
  const maxOcrEvidenceCount = 5;
  const sendProgress = (progress) => {
    if (
      manager.isCurrentEpoch(conversation.epoch) &&
      !event.sender.isDestroyed()
    ) {
      event.sender.send("agent:task-progress", { taskId, ...progress });
    }
  };

  const getPageSnapshot = async (snapshotOptions = {}) => {
    const targetedSnapshot = typeof snapshotOptions.target === "string";
    const snapshot = await browserProvider.getPageSnapshot(browserSession, {
      ...snapshotOptions,
      signal: abortController.signal,
    });
    if (
      !targetedSnapshot &&
      !activeTab.isPrivate &&
      !isSensitivePage(snapshot) &&
      !aiEngine.classifyAccessRestriction(snapshot) &&
      shouldCaptureTaskVisualEvidence(command, snapshot)
    ) {
      try {
        sendProgress({
          state: "ocr_running",
          message: "Capturing a page screenshot and reading it with local OCR.",
        });
        let ocrState;
        if (browserProviderName === "camofox") {
          const capture = await browserProvider.captureViewportScreenshot(
            browserSession,
            { signal: abortController.signal },
          );
          const recognition =
            await getPageIntelService().recognizeViewportScreenshot(
              capture.screenshotBuffer,
              { signal: abortController.signal },
            );
          ocrState = {
            ...recognition,
            screenshotDataUrl:
              capture.screenshotBuffer.length <= 1_500_000
                ? `data:image/png;base64,${capture.screenshotBuffer.toString("base64")}`
                : "",
          };
        } else {
          ocrState = await getPageIntelService().captureTaskOcrEvidence(
            activeWebContents,
            { signal: abortController.signal },
          );
        }
        const ocrText = sanitizePageText(
          String(ocrState?.text || "")
            .trim()
            .slice(0, 6000),
        );
        if (
          isSensitivePage({
            url: snapshot.url,
            text: ocrText,
            hasSensitiveControl: snapshot.hasSensitiveControl,
            hasSensitivePaymentControl: snapshot.hasSensitivePaymentControl,
          })
        ) {
          ocrCache = { url: snapshot.url, text: "" };
          snapshot.hasSensitiveControl = true;
          snapshot.hasSensitivePaymentControl = true;
          sendProgress({
            state: "ocr_skipped_sensitive",
            message: "Local OCR detected a sensitive payment or credential page; its text was not sent to the task planner.",
          });
        } else {
          const screenshotDataUrl =
            typeof ocrState?.screenshotDataUrl === "string" &&
            ocrState.screenshotDataUrl.length <= 1_500_000
              ? ocrState.screenshotDataUrl
              : "";
          ocrCache = {
            url: snapshot.url,
            text: ocrText,
            visionImageDataUrl: screenshotDataUrl,
          };
          if (ocrEvidenceCount < maxOcrEvidenceCount) {
            ocrEvidenceCount += 1;
            sendProgress({
              state: "ocr_evidence",
              url: snapshot.url,
              screenshotDataUrl,
              text: ocrText.slice(0, 4000),
              lineCount: ocrState?.lineCount || 0,
              avgConfidence: ocrState?.avgConfidence || 0,
            });
          }
          sendProgress({
            state: ocrText ? "ocr_used" : "ocr_no_text",
            message: ocrText
              ? screenshotDataUrl
                ? "Local OCR text was added to page context, and the screenshot was attached for local visual analysis."
                : "Local OCR text was added to page context; screenshot preview was too large for task logs."
              : screenshotDataUrl
                ? "OCR found no readable text; the screenshot was attached for local visual analysis."
                : "Local OCR found no additional readable text on this page.",
          });
        }
      } catch (error) {
        if (abortController.signal.aborted) throw makeAbortError();
        ocrCache = { url: snapshot.url, text: "" };
        sendProgress({
          state: "ocr_unavailable",
          message: `Local OCR fallback was unavailable: ${error.message}`,
        });
      }
      if (ocrCache?.text) {
        snapshot.text = `${snapshot.text}\n\nLocal OCR:\n${ocrCache.text}`.slice(
          0,
          14000,
        );
        snapshot.usedOcr = true;
      }
      if (ocrCache?.visionImageDataUrl) {
        snapshot.visionImageDataUrl = ocrCache.visionImageDataUrl;
      }
    }
    return snapshot;
  };

  try {
    const aiEngineModule = await getAiEngineModule();
    aiEngine = aiEngineModule.default;
    if (abortController.signal.aborted) throw makeAbortError();
    const selectedProvider = getConfiguredBrowserProvider();
    browserProviderName = selectedProvider.name;
    browserProvider = selectedProvider.provider;
    activeWebContents = tabManager?.getActiveWebContents();
    activeTab = tabManager?.getActiveTab() || {};
    if (
      browserProviderName === "playwright-mcp" &&
      (!activeWebContents || activeWebContents.isDestroyed())
    ) {
      throw new Error("No active browser tab.");
    }
    if (browserProviderName === "camofox" && activeTab.isPrivate) {
      throw new Error(
        "Camofox uses a separate persistent browser profile and cannot run tasks from a private Jarvis tab.",
      );
    }

    let initialUrl = "";
    if (activeWebContents && !activeWebContents.isDestroyed() && !activeTab.isPrivate) {
      const activeUrl = String(activeWebContents.getURL() || "");
      try {
        if (["http:", "https:"].includes(new URL(activeUrl).protocol)) {
          initialUrl = activeUrl;
        }
      } catch {
        initialUrl = "";
      }
    }
    if (browserProviderName === "camofox" && initialUrl) {
      const validateUrl = tabManager?.normalizeAndValidateNavigationUrl;
      if (typeof validateUrl !== "function") {
        throw new Error("Browser navigation settings are unavailable.");
      }
      initialUrl = validateUrl.call(tabManager, initialUrl);
    }
    const persistedResumeUrl =
      route.pendingAction?.pageUrl ||
      (route.type !== "new_task"
        ? conversation.state.current_browser_url
        : "");
    if (persistedResumeUrl) {
      try {
        const parsedResumeUrl = new URL(persistedResumeUrl);
        if (["http:", "https:"].includes(parsedResumeUrl.protocol)) {
          initialUrl = parsedResumeUrl.href;
          if (browserProviderName === "camofox") {
            const validateUrl = tabManager?.normalizeAndValidateNavigationUrl;
            if (typeof validateUrl !== "function") {
              throw new Error("Browser navigation settings are unavailable.");
            }
            initialUrl = validateUrl.call(tabManager, initialUrl);
          }
        }
      } catch (error) {
        if (error?.message === "Browser navigation settings are unavailable.") {
          throw error;
        }
        console.warn("[Browser Agent] Ignoring an invalid saved resume URL.");
      }
    }
    const interactiveViewerUrl =
      typeof browserProvider.getInteractiveViewerUrl === "function"
        ? browserProvider.getInteractiveViewerUrl()
        : "";

    sendProgress({
      state: "browser_provider_connecting",
      provider: browserProviderName,
      message: `Connecting to the ${browserProviderName} browser provider.`,
    });
    console.info(`[Browser provider] Connecting provider=${browserProviderName}.`);

    const retainedSession =
      route.type === "new_task"
        ? null
        : retainedAgentSessions.get(conversationTaskId);
    if (
      retainedSession &&
      retainedSession.providerName === browserProviderName
    ) {
      browserSession = retainedSession.session;
      retainedAgentSessions.delete(conversationTaskId);
      console.info("[Browser provider] Reusing the conversation browser session.", {
        provider: browserProviderName,
        taskId: conversationTaskId,
      });
    } else {
      if (retainedSession) {
        await closeRetainedAgentSessions(conversationTaskId);
      }
      browserSession = await browserProvider.openSession(activeWebContents, {
        initialUrl,
        preferredUrl: initialUrl,
        taskId: conversationTaskId,
        signal: abortController.signal,
      });
    }
    let connection = await browserProvider.checkConnectionHealth(
      browserSession,
      abortController.signal,
    );
    if (!connection.connected && retainedSession) {
      console.warn("[Browser provider] Reopening a stale conversation session.", {
        provider: browserProviderName,
        taskId: conversationTaskId,
        error: connection.error || "",
      });
      try {
        await browserProvider.closeSession(browserSession);
      } catch (error) {
        console.warn(
          "[Browser provider] Could not close the stale session before recovery.",
          error.message,
        );
      }
      let recoveredInitialUrl = initialUrl;
      try {
        const retainedUrl = new URL(
          String(retainedSession.session.currentUrl || ""),
        );
        if (["http:", "https:"].includes(retainedUrl.protocol)) {
          recoveredInitialUrl = retainedUrl.href;
          if (browserProviderName === "camofox") {
            const validateUrl = tabManager?.normalizeAndValidateNavigationUrl;
            if (typeof validateUrl === "function") {
              recoveredInitialUrl = validateUrl.call(
                tabManager,
                recoveredInitialUrl,
              );
            }
          }
        }
      } catch {
        recoveredInitialUrl = initialUrl;
      }
      browserSession = await browserProvider.openSession(activeWebContents, {
        initialUrl: recoveredInitialUrl,
        preferredUrl: initialUrl,
        taskId: conversationTaskId,
        signal: abortController.signal,
      });
      connection = await browserProvider.checkConnectionHealth(
        browserSession,
        abortController.signal,
      );
    }
    if (!connection.connected) {
      throw new Error(
        `The ${browserProviderName} browser session did not become healthy${connection.error ? `: ${connection.error}` : "."}`,
      );
    }
    sendProgress({
      state: "browser_provider_connected",
      provider: browserProviderName,
      connectionStatus: "connected",
      activeTabs: connection.activeTabs,
      activeSessions: connection.activeSessions,
      message: `Connected to ${browserProviderName}; browser session is ready.`,
    });
    console.info("[Browser provider] Session connected.", {
      provider: browserProviderName,
      browserConnected: connection.browserConnected,
      tabAvailable: connection.tabAvailable,
      activeTabs: connection.activeTabs,
      activeSessions: connection.activeSessions,
      memory: connection.memory,
      latencyMs: connection.latencyMs,
    });
    await manager.updateBrowserUrl(
      browserSession?.page?.url?.() || browserSession?.currentUrl || "",
      conversation.epoch,
    );

    if (typeof aiEngine?.runBrowserTask !== "function") {
      throw new Error("Browser task planning is unavailable.");
    }

    const taskResult = await aiEngine.runBrowserTask(route.command, {
      getPageSnapshot,
      getCurrentPageUrl: () =>
        browserSession?.page?.url?.() || browserSession?.currentUrl || "",
      captureVisualClickEvidence: async ({ signal } = {}) => {
        const capture = await browserProvider.captureViewportScreenshot(
          browserSession,
          { signal },
        );
        const ocrStartedAt = performance.now();
        const ocr = await getPageIntelService().recognizeViewportScreenshot(
          capture.screenshotBuffer,
          { signal },
        );
        const ocrDurationMs = Math.max(
          0,
          Math.round(performance.now() - ocrStartedAt),
        );
        return {
          ...ocr,
          ocrDurationMs,
          url: capture.url,
          viewport: capture.viewport,
          scrollPosition: capture.scrollPosition,
          devicePixelRatio: capture.devicePixelRatio,
          capturedAt: capture.capturedAt,
        };
      },
      clickVisualCoordinates: (coordinates) =>
        browserProvider.clickViewportCoordinates(browserSession, coordinates),
      typeVisualText: ({ text, signal } = {}) =>
        browserProvider.typeAtFocusedElement(browserSession, { text, signal }),
      getRuntimeDiagnostics: aiEngine.getOllamaRuntimeDiagnostics,
      getRuntimeConfig: aiEngine.getOllamaConfig,
      searchEngineId: String(options.searchEngineId || "google").slice(0, 40),
      customSearchUrl: String(options.customSearchUrl || "").slice(0, 2048),
      conversationHistory: manager.getPlannerHistory(),
      priorExecutionHistory: route.completedActions || [],
      confirmedPendingAction: route.pendingAction || null,
      continuationGuidance: route.guidance || "",
      getTaskDownloads: ({ signal } = {}) =>
        browserProvider.getTaskDownloads(browserSession, { signal }),
      selectUploadFiles: async (_context, { signal } = {}) => {
        if (signal?.aborted) throw makeAbortError();
        if (browserProvider.supportsUploads === false) {
          throw new Error(
            `The ${browserProviderName} browser provider does not support file uploads.`,
          );
        }
        if (!win || win.isDestroyed()) {
          throw new Error("The browser window is unavailable for file selection.");
        }
        const selection = await dialog.showOpenDialog(win, {
          title: "Select files to upload",
          properties: ["openFile", "multiSelections"],
        });
        if (signal?.aborted) throw makeAbortError();
        if (selection.canceled) return [];
        if (!browserSession?.outputDir) {
          throw new Error("The temporary upload workspace is unavailable.");
        }
        const copiedPaths = [];
        for (const [index, filePath] of selection.filePaths.entries()) {
          const fileInfo = await fs.stat(filePath);
          if (!fileInfo.isFile()) {
            throw new Error("Only regular files can be uploaded.");
          }
          const safeName = path.basename(filePath);
          const uploadFolder = path.join(
            browserSession.outputDir,
            `user-upload-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`,
          );
          await fs.mkdir(uploadFolder, { recursive: false });
          const copyPath = path.join(uploadFolder, safeName);
          await fs.copyFile(filePath, copyPath);
          copiedPaths.push(copyPath);
        }
        return copiedPaths;
      },
      executeAction: async (request) => {
        try {
          let validatedRequest = request;
          if (request.plan.type === "navigate") {
            const validateUrl = tabManager?.normalizeAndValidateNavigationUrl;
            if (typeof validateUrl !== "function") {
              throw new Error("Browser navigation settings are unavailable.");
            }
            validatedRequest = {
              ...request,
              plan: {
                ...request.plan,
                url: validateUrl.call(tabManager, request.plan.url),
              },
            };
          }
          return await browserProvider.executeAction(
            browserSession,
            validatedRequest,
          );
        } finally {
          ocrCache = null;
        }
      },
      requestHumanVerification: (details, { signal } = {}) => {
        console.info(
          `[Browser] Preserving ${browserProviderName} session and task state during verification.`,
        );
        sendProgress({
          state: "verification_waiting",
          provider: browserProviderName,
          sessionPreserved: true,
          taskPreserved: true,
        });
        return requestHumanVerification(
          event.sender,
          taskId,
          details,
          signal,
          {
            providerName: browserProviderName,
            interactiveViewerUrl,
            tabId:
              browserProviderName === "camofox"
                ? browserSession?.tabId
                : "",
            isChallengeActive: async ({ signal: monitorSignal }) => {
              if (browserProviderName === "camofox") {
                const health = await browserProvider.checkConnectionHealth(
                  browserSession,
                  monitorSignal,
                );
                if (!health.connected) {
                  const error = new Error(
                    health.error ||
                      "The Camofox browser session is disconnected or its tab is unavailable.",
                  );
                  error.code =
                    health.tabAvailable === false
                      ? "CAMOFOX_TAB_NOT_FOUND"
                      : "CAMOFOX_SESSION_DISCONNECTED";
                  throw error;
                }
              }
              const currentSnapshot = await browserProvider.getPageSnapshot(
                browserSession,
                { signal: monitorSignal },
              );
              return Boolean(aiEngine.classifyAccessRestriction(currentSnapshot));
            },
            shouldRetryError:
              browserProviderName === "camofox"
                ? (error) =>
                    [
                      "CAMOFOX_CONNECTION_LOST",
                      "CAMOFOX_TIMEOUT",
                      "CAMOFOX_UNAVAILABLE",
                      "CAMOFOX_SESSION_DISCONNECTED",
                    ].includes(error?.code) ||
                    (error?.code !== "CAMOFOX_MEMORY_FAILURE" &&
                      Number.isInteger(error?.status) &&
                      error.status >= 500)
                : undefined,
            onProgress: sendProgress,
          },
        );
      },
      requestUserApproval: (details, { signal } = {}) =>
        requestActionApproval(event.sender, taskId, details, signal),
      onProgress: async (progress) => {
        const lifecycleState =
          progress.state === "task_state"
            ? ({
                IN_PROGRESS: "RUNNING",
                RESUMING: "RESUMING",
                COMPLETED: "COMPLETED",
                FAILED: "FAILED",
              }[progress.taskState] || "")
            : progress.state === "task_outcome"
              ? progress.taskState === "COMPLETED"
                ? "COMPLETED"
                : progress.taskState === "FAILED"
                  ? "FAILED"
                  : ""
              : "";
        if (lifecycleState) {
          console.info(
            "[Browser verification]",
            JSON.stringify({
              timestamp: new Date().toISOString(),
              executionId: taskId,
              requestId: "",
              provider: browserProviderName,
              tabId:
                browserProviderName === "camofox"
                  ? browserSession?.tabId || ""
                  : "",
              lifecycleState,
              reason: progress.message || progress.reply || "",
            }),
          );
        }
        await manager.recordProgress(progress, conversation.epoch);
        sendProgress({ ...progress, provider: browserProviderName });
      },
      signal: abortController.signal,
      debug: Boolean(options.debug),
      maxSteps: 40,
    });
    await manager.recordTaskResult(
      conversationTaskId,
      {
        ...taskResult,
        currentBrowserUrl:
          browserSession?.page?.url?.() || browserSession?.currentUrl || "",
      },
      conversation.epoch,
    );
    if (taskResult?.reply) {
      await manager.appendAssistantReply(taskResult.reply, {
        taskId: conversationTaskId,
        epoch: conversation.epoch,
      });
    }
    retainBrowserSession = !taskResult?.cancelled;
    return taskResult;
  } catch (error) {
    if (abortController.signal.aborted || error?.name === "AbortError") {
      const result = {
        success: true,
        cancelled: true,
        taskState: "CANCELLED",
        reply: "Browser task stopped by user.",
      };
      await manager.recordTaskResult(
        conversationTaskId,
        {
          ...result,
          currentBrowserUrl:
            browserSession?.page?.url?.() || browserSession?.currentUrl || "",
        },
        conversation.epoch,
      );
      await manager.appendAssistantReply(result.reply, {
        taskId: conversationTaskId,
        epoch: conversation.epoch,
      });
      retainBrowserSession = manager.isCurrentEpoch(conversation.epoch);
      return result;
    }
    const failureReply = error?.message || "The browser task failed unexpectedly.";
    console.error(
      "[Browser verification]",
      JSON.stringify({
        timestamp: new Date().toISOString(),
        executionId: taskId,
        requestId: "",
        provider: browserProviderName,
        tabId:
          browserProviderName === "camofox"
            ? browserSession?.tabId || ""
            : "",
        lifecycleState: "FAILED",
        reason: failureReply,
      }),
    );
    await manager.recordTaskResult(
      conversationTaskId,
      {
        success: false,
        taskState: "FAILED",
        currentBrowserUrl:
          browserSession?.page?.url?.() || browserSession?.currentUrl || "",
      },
      conversation.epoch,
    );
    await manager.appendAssistantReply(failureReply, {
      taskId: conversationTaskId,
      epoch: conversation.epoch,
    });
    retainBrowserSession = manager.isCurrentEpoch(conversation.epoch);
    throw error;
  } finally {
    activeAgentTasks.delete(taskId);
    if (browserProvider && browserSession) {
      if (retainBrowserSession && manager.isCurrentEpoch(conversation.epoch)) {
        retainedAgentSessions.set(conversationTaskId, {
          provider: browserProvider,
          providerName: browserProviderName,
          session: browserSession,
        });
      } else {
        try {
          await browserProvider.closeSession(browserSession);
        } catch (error) {
          sendProgress({
            state: "browser_session_cleanup_failed",
            provider: browserProviderName,
            message: error.message,
          });
          console.error(
            `[Browser provider] Could not close ${browserProviderName} session.`,
            error,
          );
        }
      }
    }
    resolveCompletion();
  }
});

ipcMain.handle("agent:cancel-task", async (event, request = {}) => {
  assertDashboardIpcCaller(event);
  const taskId = String(request?.taskId || "");
  const task = activeAgentTasks.get(taskId);
  if (!task || task.sender !== event.sender) {
    throw new Error("The browser task is no longer active.");
  }
  task.controller.abort();
  return { success: true };
});

ipcMain.handle("agent:human-verification-response", async (event, request = {}) => {
  assertDashboardIpcCaller(event);
  const requestId = String(request?.requestId || "");
  if (request?.verified !== true) {
    throw new Error("Confirm that manual verification is complete before resuming.");
  }
  const pending = pendingHumanVerifications.get(requestId);
  if (!pending || pending.sender !== event.sender) {
    throw new Error("This human-verification pause is no longer active.");
  }
  const task = activeAgentTasks.get(pending.taskId);
  if (!task || task.sender !== event.sender || task.controller.signal.aborted) {
    throw new Error("The browser task is no longer available to resume.");
  }
  pending.respond();
  return { success: true };
});

ipcMain.handle(
  "agent:open-human-verification-viewer",
  async (event, request = {}) => {
    assertDashboardIpcCaller(event);
    const requestId = String(request?.requestId || "");
    const pending = pendingHumanVerifications.get(requestId);
    if (!pending || pending.sender !== event.sender) {
      throw new Error("This human-verification pause is no longer active.");
    }
    const task = activeAgentTasks.get(pending.taskId);
    if (!task || task.sender !== event.sender || task.controller.signal.aborted) {
      throw new Error("The browser task is no longer available.");
    }
    if (typeof pending.openInteractiveViewer !== "function") {
      throw new Error("No interactive browser viewer is configured.");
    }
    await pending.openInteractiveViewer();
    console.info(
      `[Browser] Opened configured verification viewer for provider=${pending.providerName}.`,
    );
    return { success: true };
  },
);

const respondToActionApproval = async (event, request = {}) => {
  assertDashboardIpcCaller(event);
  const requestId = String(request?.requestId || "");
  if (typeof request?.approved !== "boolean") {
    throw new Error("An explicit approval decision is required.");
  }
  const pending = pendingActionApprovals.get(requestId);
  if (!pending || pending.sender !== event.sender) {
    throw new Error("This action approval request is no longer active.");
  }
  pending.respond(request.approved);
  return { success: true };
};
ipcMain.handle("agent:action-approval-response", respondToActionApproval);
ipcMain.handle("agent:payment-approval-response", respondToActionApproval);

ipcMain.handle("traffic:get-saved-home-location", async (event) => {
  if (
    !win ||
    win.isDestroyed() ||
    event.sender !== win.webContents ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error("Saved destinations are only available to the dashboard.");
  }

  let profile = null;
  const profilePath = path.join(__dirname, "..", "personal-information.json");
  try {
    profile = JSON.parse(await fs.readFile(profilePath, "utf8"));
  } catch {
    if (process.env.JARVIS_SAVED_HOME_URL) {
      profile = {
        city: process.env.JARVIS_SAVED_HOME_CITY || "Home",
        address: process.env.JARVIS_SAVED_HOME_URL,
      };
    } else {
      throw new Error(
        "No saved home location configured. Create personal-information.json from personal-information.example.json.",
      );
    }
  }
  const destination =
    typeof profile.address === "string" ? profile.address.trim() : "";
  let destinationUrl;
  try {
    destinationUrl = new URL(destination);
  } catch {
    throw new Error(
      "The saved Bangalore home address is not a valid map link.",
    );
  }
  if (destinationUrl.protocol !== "https:") {
    throw new Error("The saved Bangalore home address must use HTTPS.");
  }

  return {
    label: `${profile.city || "Home"} home`,
    destination,
  };
});

ipcMain.handle("traffic:resolve-destination", async (event, mapLink) => {
  if (
    !win ||
    win.isDestroyed() ||
    event.sender !== win.webContents ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error("Destination lookup is only available to the dashboard.");
  }

  let url;
  try {
    url = new URL(mapLink);
  } catch {
    throw new TypeError("The Google Maps destination link is invalid.");
  }
  if (
    url.protocol !== "https:" ||
    !["maps.app.goo.gl", "goo.gl"].includes(url.hostname)
  ) {
    throw new Error("Only Google Maps short links can be resolved.");
  }

  let expandedUrl;
  try {
    const response = await net.fetch(url.href, {
      headers: { "User-Agent": "JarvisBrowser/1.0" },
      redirect: "follow",
    });
    expandedUrl = response.url;
    await response.body?.cancel();
    if (!response.ok) {
      throw new Error(`Google Maps link returned ${response.status}.`);
    }
  } catch (error) {
    if (!isNameResolutionError(error)) throw error;
    expandedUrl = await resolveGoogleMapsShortLinkWithPublicDns(url);
  }

  if (!isExpandedGoogleMapsUrl(expandedUrl)) {
    expandedUrl = await resolveGoogleMapsShortLinkWithPublicDns(url);
  }

  const expanded = new URL(expandedUrl);
  if (
    expanded.protocol !== "https:" ||
    (expanded.hostname !== "google.com" &&
      !expanded.hostname.endsWith(".google.com"))
  ) {
    throw new Error("Google Maps redirected to an unexpected destination.");
  }
  return getGoogleMapsDestination(expandedUrl);
});

/* ---------------------------------------------------- */
/* Window Controls IPC                                  */
/* ---------------------------------------------------- */

ipcMain.handle("window-minimize", (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents)
    return false;
  win.minimize();
  return true;
});

ipcMain.handle("window-toggle-maximize", (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents)
    return false;
  if (win.isMaximized()) {
    win.unmaximize();
  } else {
    win.maximize();
  }
  return win.isMaximized();
});

ipcMain.handle("window-close", (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents)
    return false;
  win.close();
  return true;
});

ipcMain.handle("window-is-maximized", (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents)
    return false;
  return win.isMaximized();
});

/* ---------------------------------------------------- */
/* Active Page Content & Inspection IPC                 */
/* ---------------------------------------------------- */

ipcMain.handle("browser-html", async () => {
  return await getCurrentHTML();
});

ipcMain.handle("browser-url", async () => {
  const tab = tabManager?.getActiveTab();
  return tab ? tab.url : "";
});

ipcMain.handle("browser-execute", async (event, script) => {
  if (
    !win ||
    win.isDestroyed() ||
    event.sender !== win.webContents ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error(
      "Script execution is only permitted from the browser shell.",
    );
  }
  const contents = tabManager?.getActiveWebContents();
  if (!contents) return null;
  return await contents.executeJavaScript(script);
});

ipcMain.handle("tab-reopen-closed", async () => {
  if (!tabManager) return null;
  const tab = tabManager.reopenClosedTab();
  await updateBounds();
  return tab;
});

ipcMain.handle("browser-find", async (_, text, options = {}) => {
  if (!tabManager) return null;
  return tabManager.findInPage(text, options);
});

ipcMain.handle("browser-find-stop", async () => {
  if (!tabManager) return false;
  return tabManager.stopFindInPage();
});

ipcMain.handle("browser-zoom-step", async (_, delta = 0.1) => {
  if (!tabManager) return 1.0;
  return tabManager.stepZoom(delta);
});

ipcMain.handle("browser-zoom-reset", async () => {
  if (!tabManager) return 1.0;
  return tabManager.resetZoom();
});

ipcMain.handle("browser-zoom-get", async () => {
  if (!tabManager) return 1.0;
  return tabManager.getZoom();
});

ipcMain.handle("browser-print", async () => {
  if (!tabManager) return false;
  return tabManager.printActive();
});

ipcMain.handle("browser-save-pdf", async (event) => {
  assertDashboardIpcCaller(event);
  const contents = tabManager?.getActiveWebContents();
  if (!contents) return { saved: false };
  const activeTab = tabManager?.getActiveTab() || {};
  const safeName =
    String(activeTab.title || "page")
      .replace(/[^a-z0-9-_]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "page";
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: "Save Page as PDF",
    defaultPath: `${safeName}.pdf`,
    filters: [{ name: "PDF Document", extensions: ["pdf"] }],
  });
  if (canceled || !filePath) return { saved: false };
  const pdfBuf = await contents.printToPDF({ printBackground: true });
  await fs.writeFile(filePath, pdfBuf);
  return { saved: true, filename: path.basename(filePath) };
});

ipcMain.handle("browser-devtools", async () => {
  if (!tabManager) return false;
  return tabManager.toggleDevToolsActive();
});

ipcMain.handle("browser-clear-data", async (event) => {
  assertDashboardIpcCaller(event);
  await session.defaultSession.clearStorageData();
  await session.defaultSession.clearCache();
  return { cleared: true };
});

/* ---------------------------------------------------- */
/* Office Timer & Network IPC                           */
/* ---------------------------------------------------- */

async function pollAndBroadcastNetwork() {
  const network = await detectCurrentNetwork();
  const signature = JSON.stringify({
    connected: network.connected,
    type: network.type,
    name: network.name,
    ssid: network.ssid,
    profile: network.profile,
  });

  if (signature !== lastNetworkSignature) {
    lastNetworkSignature = signature;
    if (win && !win.isDestroyed()) {
      win.webContents.send("office-network-changed", network);
    }
  }
  return network;
}

function startNetworkWatcher() {
  if (networkWatchTimer) clearInterval(networkWatchTimer);
  pollAndBroadcastNetwork().catch((err) =>
    console.error("Initial network poll error:", err),
  );
  networkWatchTimer = setInterval(() => {
    pollAndBroadcastNetwork().catch((err) =>
      console.error("Network poll error:", err),
    );
  }, 5000);
}

ipcMain.handle("office-timer:get-network", async () => {
  return await pollAndBroadcastNetwork();
});

ipcMain.handle("office-timer:get-config", async () => {
  const svc = await getOfficeTimerService();
  const res = await svc.getOfficeTimerConfig();
  if (res.success && !res.exists) {
    const net = await detectCurrentNetwork();
    if (net.connected && net.name) {
      const seeded = {
        ...res.config,
        officeNetworks: Array.from(
          new Set([net.name, ...(net.identifiers || [])].filter(Boolean)),
        ),
      };
      await svc.saveOfficeTimerConfig(seeded);
      return { success: true, exists: true, config: seeded };
    }
  }
  return res;
});

ipcMain.handle("office-timer:save-config", async (_, config) => {
  const svc = await getOfficeTimerService();
  return await svc.saveOfficeTimerConfig(config);
});

ipcMain.handle("office-timer:get-day", async (_, dateStr) => {
  const svc = await getOfficeTimerService();
  return await svc.getOfficeAttendance(dateStr);
});

ipcMain.handle(
  "office-timer:get-range",
  async (_, startDateStr, endDateStr) => {
    const svc = await getOfficeTimerService();
    return await svc.getOfficeAttendanceRange(startDateStr, endDateStr);
  },
);

ipcMain.handle("office-timer:save-day", async (_, dateStr, payload) => {
  const svc = await getOfficeTimerService();
  return await svc.saveOfficeAttendance(dateStr, payload);
});

ipcMain.handle("finance-kadan:list", async (event) => {
  assertDashboardIpcCaller(event);
  const svc = await getFinanceKadanService();
  return await svc.getFinanceKadans();
});

ipcMain.handle("finance-kadan:add", async (event, record) => {
  assertDashboardIpcCaller(event);
  const svc = await getFinanceKadanService();
  return await svc.createFinanceKadan(record);
});

ipcMain.handle("finance-kadan:update", async (event, id, record) => {
  assertDashboardIpcCaller(event);
  const svc = await getFinanceKadanService();
  return await svc.updateFinanceKadan(id, record);
});

ipcMain.handle("finance-kadan:delete", async (event, id) => {
  assertDashboardIpcCaller(event);
  const svc = await getFinanceKadanService();
  return await svc.deleteFinanceKadan(id);
});

function assertDashboardIpcCaller(event) {
  if (
    !win ||
    win.isDestroyed() ||
    event.sender !== win.webContents ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error(
      "Dashboard APIs are only permitted from the browser shell.",
    );
  }
}

function myDocumentsApiUrl(route) {
  const port = Number(process.env.PORT || 9000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("The local backend PORT setting is invalid.");
  }
  return `http://127.0.0.1:${port}/api/my-documents${route}`;
}

async function requestMyDocumentsApi(route, options = {}) {
  const token = process.env.JARVIS_API_TOKEN || "";
  if (!token) {
    throw new Error(
      "Local backend authentication was not initialized. Restart Jarvis.",
    );
  }
  const response = await fetch(myDocumentsApiUrl(route), {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  if (!response.ok) {
    let payload;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    throw new Error(
      payload?.error || `My Doc backend returned HTTP ${response.status}.`,
    );
  }
  return response;
}

function uploadMyDocumentRequest(event, file, bytes) {
  const token = process.env.JARVIS_API_TOKEN || "";
  if (!token) {
    return Promise.reject(
      new Error("Local backend authentication was not initialized. Restart Jarvis."),
    );
  }
  const requestUrl = new URL(myDocumentsApiUrl("/files"));
  return new Promise((resolve, reject) => {
    const request = http.request(
      requestUrl,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Length": bytes.length,
          "Content-Type": file.fileType,
          "X-File-Name": encodeURIComponent(file.fileName),
          "X-Folder-Id": file.folderId || "root",
        },
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => {
          let payload;
          try {
            payload = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            reject(new Error("The My Doc backend returned an invalid response."));
            return;
          }
          if (response.statusCode < 200 || response.statusCode >= 300) {
            reject(
              new Error(
                payload?.error ||
                  `My Doc backend returned HTTP ${response.statusCode}.`,
              ),
            );
            return;
          }
          resolve(payload.file);
        });
      },
    );
    request.on("error", reject);
    let offset = 0;
    const writeNextChunk = () => {
      while (offset < bytes.length) {
        const end = Math.min(offset + 64 * 1024, bytes.length);
        const canContinue = request.write(bytes.subarray(offset, end));
        offset = end;
        if (!event.sender.isDestroyed()) {
          event.sender.send("my-documents:upload-progress", {
            uploadId: file.uploadId,
            percent: Math.min(99, Math.round((offset / bytes.length) * 100)),
          });
        }
        if (!canContinue) {
          request.once("drain", writeNextChunk);
          return;
        }
      }
      request.end();
    };
    writeNextChunk();
  });
}

function assertMyDocId(fileId) {
  if (typeof fileId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(fileId)) {
    throw new TypeError("Invalid document ID.");
  }
}

ipcMain.handle("my-documents:list-folders", async (event) => {
  assertDashboardIpcCaller(event);
  const response = await requestMyDocumentsApi("/folders");
  return (await response.json()).folders;
});

ipcMain.handle("my-documents:list-files", async (event) => {
  assertDashboardIpcCaller(event);
  const response = await requestMyDocumentsApi("/files");
  return (await response.json()).files;
});

ipcMain.handle("my-documents:create-folder", async (event, folderName) => {
  assertDashboardIpcCaller(event);
  const response = await requestMyDocumentsApi("/folders", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ folderName }),
  });
  return (await response.json()).folder;
});

ipcMain.handle("my-documents:upload-file", async (event, file) => {
  assertDashboardIpcCaller(event);
  if (
    !file ||
    typeof file.fileName !== "string" ||
    file.fileName.length > 255 ||
    typeof file.fileType !== "string" ||
    typeof file.uploadId !== "string" ||
    file.uploadId.length > 100 ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(file.folderId || "root")
  ) {
    throw new TypeError("Invalid file upload details.");
  }
  const source = file.bytes;
  const bytes = ArrayBuffer.isView(source)
    ? Buffer.from(source.buffer, source.byteOffset, source.byteLength)
    : source instanceof ArrayBuffer
      ? Buffer.from(source)
      : null;
  if (!bytes || bytes.length === 0 || bytes.length > 25 * 1024 * 1024) {
    throw new RangeError("Choose a non-empty file of 25 MB or less.");
  }
  return uploadMyDocumentRequest(event, file, bytes);
});

async function requestMyDocumentContent(fileId) {
  assertMyDocId(fileId);
  const response = await requestMyDocumentsApi(
    `/files/${encodeURIComponent(fileId)}/content`,
  );
  let fileName = response.headers.get("x-file-name") || "document";
  try {
    fileName = decodeURIComponent(fileName);
  } catch {
    throw new Error("The document has an invalid filename.");
  }
  return {
    bytes: Buffer.from(await response.arrayBuffer()),
    fileName,
    fileType: response.headers.get("content-type") || "application/octet-stream",
  };
}

ipcMain.handle("my-documents:get-file", async (event, fileId) => {
  assertDashboardIpcCaller(event);
  const file = await requestMyDocumentContent(fileId);
  return {
    fileName: file.fileName,
    fileType: file.fileType,
    bytes: new Uint8Array(file.bytes),
  };
});

ipcMain.handle("my-documents:download-file", async (event, fileId) => {
  assertDashboardIpcCaller(event);
  const file = await requestMyDocumentContent(fileId);
  const fileName = path.basename(file.fileName);
  if (!fileName || /[\u0000-\u001f]/.test(fileName)) {
    throw new Error("The document has an invalid filename.");
  }
  const result = await dialog.showSaveDialog(win, { defaultPath: fileName });
  if (result.canceled || !result.filePath) return { cancelled: true };
  await fs.writeFile(result.filePath, file.bytes);
  return { cancelled: false };
});

ipcMain.handle("my-documents:delete-file", async (event, fileId) => {
  assertDashboardIpcCaller(event);
  assertMyDocId(fileId);
  const response = await requestMyDocumentsApi(
    `/files/${encodeURIComponent(fileId)}`,
    { method: "DELETE" },
  );
  return response.json();
});

function getPageIntelService() {
  if (!pageIntelService) {
    pageIntelService = new PageIntelligenceService({
      app,
      dialog,
      onProgress: (payload) => {
        if (win && !win.isDestroyed()) {
          win.webContents.send("capture-progress", payload);
        }
      },
    });
  }
  return pageIntelService;
}

ipcMain.handle("agent:inspect-page", async (event, options = {}) => {
  assertDashboardIpcCaller(event);
  try {
    const [pageAgent, aiEngine] = await Promise.all([
      getPageAgentModule(),
      getAiEngineModule(),
    ]);
    const request =
      options && typeof options === "object" && !Array.isArray(options)
        ? options
        : {};
    return await pageAgent.inspectAllowedPage({
      url: request.url,
      question: request.question,
      analyzePageContent: aiEngine.analyzePageContent,
    });
  } catch (error) {
    const expectedError = error?.name === "PageAgentError";
    if (!expectedError) {
      console.error("[Page Agent] IPC request failed:", error);
    }
    return {
      success: false,
      code: expectedError
        ? error.code
        : error?.code === "ERR_MODULE_NOT_FOUND"
          ? "PLAYWRIGHT_UNAVAILABLE"
          : "AGENT_UNAVAILABLE",
      error: expectedError
        ? error.message
        : error?.code === "ERR_MODULE_NOT_FOUND"
          ? "Playwright is not installed. Install project dependencies and run `npx playwright install chromium`."
          : "The page agent could not start. Check the application logs for details.",
    };
  }
});

ipcMain.handle("agent:get-current-page", async (event) => {
  assertDashboardIpcCaller(event);
  const contents = tabManager?.getActiveWebContents();
  if (!contents) throw new Error("There is no active browser page to inspect.");
  const browserAgent = await getBrowserAgentModule();
  return await browserAgent.getBrowserPageSnapshot(contents);
});

ipcMain.handle("agent:execute-action", async (event, request = {}) => {
  assertDashboardIpcCaller(event);
  const contents = tabManager?.getActiveWebContents();
  if (!contents)
    throw new Error("There is no active browser page for this action.");
  const browserAgent = await getBrowserAgentModule();
  const options =
    request && typeof request === "object" && !Array.isArray(request)
      ? request
      : {};
  return await browserAgent.executeBrowserAction({
    webContents: contents,
    expectedUrl: options.expectedUrl,
    action: options.action,
    target: options.target,
    navigate: (url) => tabManager.navigateActive(url),
  });
});

ipcMain.handle("capture:full-page", async (event, options = {}) => {
  assertDashboardIpcCaller(event);
  const contents = tabManager?.getActiveWebContents();
  const activeTab = tabManager?.getActiveTab() || {};
  return await getPageIntelService().captureFullPage(
    contents,
    activeTab,
    options || {},
  );
});

ipcMain.handle("capture:extract-page", async (event, options = {}) => {
  assertDashboardIpcCaller(event);
  const contents = tabManager?.getActiveWebContents();
  const activeTab = tabManager?.getActiveTab() || {};
  return await getPageIntelService().extractPage(
    contents,
    activeTab,
    options || {},
  );
});

ipcMain.handle("capture:run-ocr", async (event, options = {}) => {
  assertDashboardIpcCaller(event);
  const contents = tabManager?.getActiveWebContents();
  const activeTab = tabManager?.getActiveTab() || {};
  return await getPageIntelService().runOcr(contents, activeTab, options || {});
});

ipcMain.handle("capture:cancel", async (event, jobId = null) => {
  assertDashboardIpcCaller(event);
  return getPageIntelService().cancelJob(jobId);
});

ipcMain.handle("capture:get-state", async (event) => {
  assertDashboardIpcCaller(event);
  return getPageIntelService().getSafeRendererState();
});

ipcMain.handle("capture:clear", async (event) => {
  assertDashboardIpcCaller(event);
  return await getPageIntelService().clearCapture();
});

ipcMain.handle("capture:save-screenshot", async (event) => {
  assertDashboardIpcCaller(event);
  return await getPageIntelService().saveScreenshot(win);
});

ipcMain.handle("capture:export-text", async (event, options = {}) => {
  assertDashboardIpcCaller(event);
  return await getPageIntelService().exportText(win, options || {});
});

ipcMain.handle("capture:export-csv", async (event, options = {}) => {
  assertDashboardIpcCaller(event);
  return await getPageIntelService().exportCsv(win, options || {});
});

/* ---------------------------------------------------- */
/* App Lifecycle                                        */
/* ---------------------------------------------------- */

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  getConversationManager().catch((error) => {
    console.error("[Browser Agent] Conversation history initialization failed.", error);
  });
  try {
    await startLocalBackend();
  } catch (error) {
    console.error("[Jarvis] Unable to start the local backend:", error.message);
  }
  createWindow();
  startNetworkWatcher();

  powerMonitor.on("suspend", () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send("office-power-event", {
        type: "suspend",
        at: Date.now(),
      });
    }
  });
  powerMonitor.on("resume", () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send("office-power-event", {
        type: "resume",
        at: Date.now(),
      });
    }
    pollAndBroadcastNetwork().catch(() => {});
  });
});

app.on("window-all-closed", () => {
  if (networkWatchTimer) {
    clearInterval(networkWatchTimer);
    networkWatchTimer = null;
  }
  app.quit();
});

app.on("will-quit", () => {
  pageIntelService?.dispose().catch(() => {});
  closeRetainedAgentSessions().catch((error) => {
    console.error("[Browser provider] Could not close retained sessions.", error);
  });
  if (backendServer?.listening) backendServer.close();
});
