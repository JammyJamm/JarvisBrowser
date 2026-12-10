//==========================================================
//
// main/main.js
//
// Electron Main Process for Chrome-like Agentic Browser
//
// Features:
// ✔ Multi-tab architecture with WebContentsView
// ✔ Independent browser navigation and tab lifecycle
// ✔ Chrome DevTools Protocol enabled for Playwright
// ✔ Page-only sandboxed interaction APIs
// ✔ Window controls & bounds synchronization
//
//==========================================================

const { app, BrowserWindow, dialog, ipcMain, Menu, net, powerMonitor, safeStorage, shell, session } = require("electron");
const path = require("path");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const https = require("node:https");
const { isIP } = require("node:net");
const TabManager = require("./tab-manager.js");
const { detectCurrentNetwork } = require("./network-monitor.js");
const { PageIntelligenceService } = require("./capture/intelligence-service.js");

let win;
let tabManager;
let pageIntelService;
let officeTimerServicePromise = null;
let networkWatchTimer = null;
let lastNetworkSignature = "";
let lastReverseGeocodeRequestAt = 0;
const activeDownloads = new Map();
const pendingPermissions = new Map();
const hookedSessions = new WeakSet();

function resolveShellPath() {
  const sharedDistPath = path.join(__dirname, "..", "packages", "shared-ui", "dist", "index.html");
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
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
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
        state === "completed" ? "completed" : state === "cancelled" ? "cancelled" : "failed";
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
    throw new Error(`Google Public DNS returned no IPv4 address for ${hostname}.`);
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
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw new Error(`Google Maps link returned ${response.statusCode}.`);
    }
    return currentUrl.href;
  }

  throw new Error("Google Maps link redirected too many times.");
}

// Enable Chrome DevTools Protocol
app.commandLine.appendSwitch("remote-debugging-port", "9222");

/* ---------------------------------------------------- */
/* Resize Browser Views                                 */
/* ---------------------------------------------------- */

async function updateBounds() {
  if (!win || win.isDestroyed() || !tabManager) return;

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

    tabManager.setBounds(bounds);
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
    return await contents.executeJavaScript("document.documentElement.outerHTML");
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
  const dashboardUrl = require("url").pathToFileURL(shellPath).href;
  const isDashboardFrame = (requestingContents, details) =>
    requestingContents === win.webContents &&
    requestingContents.getURL() === dashboardUrl &&
    details.isMainFrame === true &&
    details.requestingUrl === dashboardUrl;
  win.webContents.session.setPermissionCheckHandler(
    (requestingContents, permission, _origin, details) =>
      permission === "geolocation" &&
      isDashboardFrame(requestingContents, details),
  );
  win.webContents.session.setPermissionRequestHandler(
    (requestingContents, permission, callback, details) => {
      if (permission === "geolocation" && isDashboardFrame(requestingContents, details)) {
        callback(true);
        return;
      }
      if (requestingContents === win.webContents) {
        callback(false);
        return;
      }
      const allowedWebPermissions = new Set([
        "geolocation",
        "media",
        "notifications",
        "clipboard-read",
        "fullscreen",
      ]);
      if (!allowedWebPermissions.has(permission) || !win || win.isDestroyed()) {
        callback(false);
        return;
      }
      let origin = "";
      try {
        origin = new URL(details.requestingUrl || requestingContents.getURL()).origin;
      } catch {
        callback(false);
        return;
      }
      const requestId = `perm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const timer = setTimeout(() => {
        if (pendingPermissions.has(requestId)) {
          pendingPermissions.delete(requestId);
          callback(false);
        }
      }, 20000);
      pendingPermissions.set(requestId, (granted) => {
        clearTimeout(timer);
        callback(Boolean(granted));
      });
      const activeTab = tabManager?.getActiveTab();
      win.webContents.send("permission-requested", {
        requestId,
        origin,
        permission,
        isPrivate: Boolean(activeTab?.isPrivate),
      });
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
    onSessionCreated: (privSession, meta) => attachSessionHooks(privSession, meta),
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
  tabManager.setVisible(Boolean(visible));
  if (visible) await updateBounds();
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

ipcMain.handle("permission-respond", async (_, requestId, granted) => {
  const resolver = pendingPermissions.get(requestId);
  if (!resolver) return false;
  pendingPermissions.delete(requestId);
  resolver(Boolean(granted));
  return true;
});

ipcMain.handle("secure-storage:get", async (event, key) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return null;
  const map = await readSecureStorageMap();
  const entry = map[String(key)];
  if (!entry) return null;
  if (entry.encrypted && safeStorage.isEncryptionAvailable()) {
    return safeStorage.decryptString(Buffer.from(entry.value, "base64"));
  }
  return entry.value ?? null;
});

ipcMain.handle("secure-storage:set", async (event, key, value) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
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
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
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

    const wait = Math.max(
      0,
      1000 - (Date.now() - lastReverseGeocodeRequestAt),
    );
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
    throw new Error("The saved Bangalore home address is not a valid map link.");
  }
  if (destinationUrl.protocol !== "https:") {
    throw new Error("The saved Bangalore home address must use HTTPS.");
  }

  return {
    label: `${profile.city || "Home"} home`,
    destination,
  };
});

ipcMain.handle(
  "traffic:resolve-destination",
  async (event, mapLink) => {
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
  },
);

/* ---------------------------------------------------- */
/* Window Controls IPC                                  */
/* ---------------------------------------------------- */

ipcMain.handle("window-minimize", (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
  win.minimize();
  return true;
});

ipcMain.handle("window-toggle-maximize", (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
  if (win.isMaximized()) {
    win.unmaximize();
  } else {
    win.maximize();
  }
  return win.isMaximized();
});

ipcMain.handle("window-close", (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
  win.close();
  return true;
});

ipcMain.handle("window-is-maximized", (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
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
    throw new Error("Script execution is only permitted from the browser shell.");
  }
  const contents = tabManager?.getActiveWebContents();
  if (!contents) return null;
  return await contents.executeJavaScript(script);
});

ipcMain.handle("browser-svg", async (_, options = {}) => {
  const contents = tabManager?.getActiveWebContents();
  if (!contents) return [];
  try {
    const script = `
      (() => {
        function extractSVGsFromDoc(doc, frameInfo = {}) {
          if (!doc) return [];
          const svgs = Array.from(doc.querySelectorAll("svg"));
          return svgs.map((el, i) => {
            const rect = el.getBoundingClientRect();
            const paths = Array.from(el.querySelectorAll("path")).map(p => ({
              d: p.getAttribute("d") || "",
              fill: p.getAttribute("fill") || undefined,
              stroke: p.getAttribute("stroke") || undefined,
              id: p.id || undefined,
              className: p.getAttribute("class") || undefined,
            }));
            const texts = Array.from(el.querySelectorAll("text, tspan")).map(t => (t.textContent || "").trim()).filter(Boolean);
            return {
              index: i,
              id: el.id || undefined,
              className: el.getAttribute("class") || undefined,
              viewBox: el.getAttribute("viewBox") || undefined,
              width: el.getAttribute("width") || Math.round(rect.width) || undefined,
              height: el.getAttribute("height") || Math.round(rect.height) || undefined,
              boundingBox: {
                x: Math.round(rect.x),
                y: Math.round(rect.y),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              },
              text: texts.join(" ") || (el.textContent || "").trim() || undefined,
              pathCount: paths.length,
              paths,
              outerHTML: el.outerHTML,
              ...frameInfo
            };
          });
        }

        const allResults = [];
        allResults.push(...extractSVGsFromDoc(document, { isIframe: false, frameUrl: window.location.href }));

        const iframes = Array.from(document.querySelectorAll("iframe"));
        iframes.forEach((iframe, idx) => {
          try {
            const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
            if (iframeDoc) {
              const iframeSVGs = extractSVGsFromDoc(iframeDoc, {
                isIframe: true,
                iframeIndex: idx,
                frameUrl: iframe.src || iframe.contentWindow?.location?.href || "",
                frameName: iframe.name || iframe.id || "",
              });
              allResults.push(...iframeSVGs);
            }
          } catch (e) {}
        });

        return allResults;
      })();
    `;
    return await contents.executeJavaScript(script);
  } catch (err) {
    console.error("browser-svg error:", err);
    return [];
  }
});

ipcMain.handle("browser-container-data", async (_, selectorOrClass) => {
  const contents = tabManager?.getActiveWebContents();
  if (!contents) return [];
  try {
    const script = `
      (() => {
        const query = ${JSON.stringify(String(selectorOrClass || "").trim())};
        if (!query) return [];

        function extractSVGNode(sEl, sIdx) {
          const sRect = sEl.getBoundingClientRect();
          const paths = Array.from(sEl.querySelectorAll("path")).map((p, pIdx) => ({
            index: pIdx,
            d: p.getAttribute("d") || "",
            fill: p.getAttribute("fill") || p.style?.fill || undefined,
            stroke: p.getAttribute("stroke") || p.style?.stroke || undefined,
            id: p.id || undefined,
            className: p.getAttribute("class") || undefined,
          }));

          const texts = Array.from(sEl.querySelectorAll("text, tspan, title, desc")).map((t) => ({
            tagName: t.tagName.toLowerCase(),
            text: (t.textContent || "").trim(),
          })).filter((t) => t.text);

          return {
            index: sIdx,
            id: sEl.id || undefined,
            className: sEl.getAttribute("class") || undefined,
            width: Math.round(sRect.width) || undefined,
            height: Math.round(sRect.height) || undefined,
            text: texts.map((t) => t.text).join(" ") || (sEl.textContent || "").trim() || undefined,
            pathCount: paths.length,
            paths,
          };
        }

        function extractContainerFromDoc(doc, frameInfo = {}) {
          if (!doc) return [];
          const found = [];
          try {
            const direct = doc.querySelectorAll(query);
            if (direct.length) found.push(...direct);
          } catch {}

          const cleanQuery = query.replace(/^[.#]/, "");
          if (cleanQuery) {
            try {
              const byClass = doc.querySelectorAll(\`.\${cleanQuery}, [class~="\${cleanQuery}"], [class*="\${cleanQuery}"]\`);
              for (const el of byClass) {
                if (!found.includes(el)) found.push(el);
              }
            } catch {}
          }

          return found.map((el, i) => {
            const rect = el.getBoundingClientRect();
            const svgs = Array.from(el.querySelectorAll("svg")).map(extractSVGNode);
            const buttons = Array.from(el.querySelectorAll("button, [role='button']")).map((b) => ({
              text: (b.innerText || b.textContent || "").trim(),
              id: b.id || undefined,
              className: b.getAttribute("class") || undefined,
            }));

            return {
              index: i,
              tagName: el.tagName.toLowerCase(),
              id: el.id || undefined,
              className: el.getAttribute("class") || undefined,
              text: (el.innerText || el.textContent || "").trim(),
              svgCount: svgs.length,
              svgs,
              buttons: buttons.length ? buttons : undefined,
              boundingBox: {
                x: Math.round(rect.x),
                y: Math.round(rect.y),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
              },
              ...frameInfo
            };
          });
        }

        const allResults = [];
        allResults.push(...extractContainerFromDoc(document, { isIframe: false, frameUrl: window.location.href }));

        const iframes = Array.from(document.querySelectorAll("iframe"));
        iframes.forEach((iframe, idx) => {
          try {
            const iframeDoc = iframe.contentDocument || iframe.contentWindow?.document;
            if (iframeDoc) {
              const iframeContainers = extractContainerFromDoc(iframeDoc, {
                isIframe: true,
                iframeIndex: idx,
                frameUrl: iframe.src || iframe.contentWindow?.location?.href || "",
                frameName: iframe.name || iframe.id || "",
              });
              allResults.push(...iframeContainers);
            }
          } catch (e) {}
        });

        return allResults;
      })();
    `;
    return await contents.executeJavaScript(script);
  } catch (err) {
    console.error("browser-container-data error:", err);
    return [];
  }
});

ipcMain.handle("browser-dismiss-popup", async () => {
  const contents = tabManager?.getActiveWebContents();
  if (!contents) return { dismissed: false, count: 0 };
  try {
    const script = `
      (() => {
        let count = 0;
        function scanDoc(doc) {
          if (!doc) return 0;
          let c = 0;
          const buttons = Array.from(
            doc.querySelectorAll('button, [role="button"], .btn, input[type="button"]')
          );
          for (const btn of buttons) {
            try {
              const style = window.getComputedStyle(btn);
              if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") continue;
              const rawText = (btn.innerText || btn.textContent || btn.value || "").trim().toLowerCase();
              if (/^(?:ok|okay|continue|resume|got it|close|dismiss|i'm here)$/i.test(rawText)) {
                btn.click();
                c++;
                if (c >= 2) break;
              }
            } catch (e) {}
          }
          return c;
        }
        return scanDoc(document);
      })();
    `;
    const count = await contents.executeJavaScript(script);
    return { dismissed: count > 0, count };
  } catch (err) {
    return { dismissed: false, count: 0, error: err.message };
  }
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

ipcMain.handle("office-timer:get-range", async (_, startDateStr, endDateStr) => {
  const svc = await getOfficeTimerService();
  return await svc.getOfficeAttendanceRange(startDateStr, endDateStr);
});

ipcMain.handle("office-timer:save-day", async (_, dateStr, payload) => {
  const svc = await getOfficeTimerService();
  return await svc.saveOfficeAttendance(dateStr, payload);
});

function assertDashboardIpcCaller(event) {
  if (
    !win ||
    win.isDestroyed() ||
    event.sender !== win.webContents ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error("Capture and OCR APIs are only permitted from the browser shell.");
  }
}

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

ipcMain.handle("capture:full-page", async (event, options = {}) => {
  assertDashboardIpcCaller(event);
  const contents = tabManager?.getActiveWebContents();
  const activeTab = tabManager?.getActiveTab() || {};
  return await getPageIntelService().captureFullPage(contents, activeTab, options || {});
});

ipcMain.handle("capture:extract-page", async (event, options = {}) => {
  assertDashboardIpcCaller(event);
  const contents = tabManager?.getActiveWebContents();
  const activeTab = tabManager?.getActiveTab() || {};
  return await getPageIntelService().extractPage(contents, activeTab, options || {});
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

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
  startNetworkWatcher();

  powerMonitor.on("suspend", () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send("office-power-event", { type: "suspend", at: Date.now() });
    }
  });
  powerMonitor.on("resume", () => {
    if (win && !win.isDestroyed()) {
      win.webContents.send("office-power-event", { type: "resume", at: Date.now() });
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
});
