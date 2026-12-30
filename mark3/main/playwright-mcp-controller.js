"use strict";

const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");
const { createConnection } = require("@playwright/mcp");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = require("@modelcontextprotocol/sdk/inMemory.js");

const SENSITIVE_CONTROL_PATTERN =
  /\b(password|passcode|one[\s-]?time code|otp|verification code|card number|credit card|debit card|cvv|cvc|security code|bank account|upi id)\b/i;
const PAYMENT_CONTROL_PATTERN =
  /\b(card number|credit card|debit card|cvv|cvc|security code|bank account|upi id)\b/i;
const SENSITIVE_CONTEXT_PATTERN =
  /\b(password|passcode|one[\s-]?time code|otp|verification code|card number|credit card|debit card|cvv|cvc|security code|bank account|upi id|payment method|payment details|order total|place order)\b/i;
const SENSITIVE_URL_PATTERN =
  /\/(?:login|sign-in|signin|pay|payment|payments|checkout)(?:[/?#]|$)/i;
const REF_PATTERN = /\[ref=(e\d+)\]/;
const DEFAULT_RECONNECT_ATTEMPTS = 3;
const DEFAULT_RECONNECT_BASE_DELAY_MS = 200;
const ACCESSIBLE_ROLE_BY_KIND = Object.freeze({
  button: "button",
  checkbox: "checkbox",
  combobox: "combobox",
  input: "textbox",
  link: "link",
  menuitem: "menuitem",
  option: "option",
  radio: "radio",
  searchbox: "searchbox",
  select: "combobox",
  switch: "switch",
  tab: "tab",
  textbox: "textbox",
  textarea: "textbox",
});

function accessibleRolesForTarget(target) {
  const kind = String(target?.kind || "").toLowerCase();
  const role = ACCESSIBLE_ROLE_BY_KIND[kind];
  if (!role) return [];
  return role === "textbox" ? ["textbox", "searchbox"] : [role];
}

function isSensitiveInputMetadata(metadata) {
  return (
    ["password", "tel"].includes(
      String(metadata?.inputType || "").toLowerCase(),
    ) ||
    /\b(?:current-password|new-password|one-time-code|cc-number|cc-exp|cc-csc|cc-name)\b/i.test(
      String(metadata?.autocomplete || ""),
    )
  );
}

function readPositiveInteger(name, fallback, maximum = 300000) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > maximum) {
    console.warn(
      `[Playwright MCP] Ignoring invalid ${name}; expected an integer from 1 to ${maximum}.`,
    );
    return fallback;
  }
  return value;
}

function readToolTimeouts() {
  return {
    action: readPositiveInteger("PLAYWRIGHT_MCP_ACTION_TIMEOUT_MS", 30000),
    navigation: readPositiveInteger(
      "PLAYWRIGHT_MCP_NAVIGATION_TIMEOUT_MS",
      60000,
    ),
    snapshot: readPositiveInteger("PLAYWRIGHT_MCP_SNAPSHOT_TIMEOUT_MS", 20000),
    health: readPositiveInteger("PLAYWRIGHT_MCP_HEALTH_TIMEOUT_MS", 3000),
    cdp: readPositiveInteger("PLAYWRIGHT_MCP_CDP_TIMEOUT_MS", 10000),
    download: readPositiveInteger(
      "PLAYWRIGHT_MCP_DOWNLOAD_TIMEOUT_MS",
      8000,
    ),
    pageReady: readPositiveInteger(
      "PLAYWRIGHT_MCP_PAGE_READY_TIMEOUT_MS",
      10000,
    ),
  };
}

function throwIfAborted(signal) {
  if (!signal?.aborted) return;
  const error = new Error("The browser operation was cancelled.");
  error.name = "AbortError";
  throw error;
}

function createBrowserToolTimeout(name, timeoutMs, cause) {
  const error = new Error(
    `Playwright MCP tool ${name} timed out after ${timeoutMs} ms; the browser may have completed the action. The page will be re-observed before any retry.`,
    { cause },
  );
  error.name = "TimeoutError";
  error.code = "BROWSER_TOOL_TIMEOUT";
  error.mayHaveCompleted = true;
  return error;
}

function createUncertainBrowserAction(name, cause, recoveryError = null) {
  const error = new Error(
    `Playwright MCP lost its transport while running ${name}; the browser action may have completed and will not be replayed.`,
    { cause },
  );
  error.name = "BrowserActionUncertainError";
  error.code = "BROWSER_ACTION_UNCERTAIN";
  error.mayHaveCompleted = true;
  if (recoveryError) error.recoveryError = recoveryError.message;
  return error;
}

function isTimeoutError(error) {
  return (
    error?.code === "BROWSER_TOOL_TIMEOUT" ||
    error?.code === "RequestTimeout" ||
    error?.name === "TimeoutError" ||
    /timed?\s*out|request timeout/i.test(String(error?.message || ""))
  );
}

function isTransportError(error) {
  if (error?.code === "MCP_TOOL_ERROR") return false;
  return (
    error?.code === "MCP_DISCONNECTED" ||
    ["ECONNRESET", "ECONNREFUSED", "EPIPE", "ERR_STREAM_PREMATURE_CLOSE"].includes(
      error?.code,
    ) ||
    /transport.*(?:closed|disconnect|error)|connection.*(?:closed|lost|reset)|socket.*(?:closed|hang up)|websocket.*(?:closed|not open)/i.test(
      String(error?.message || ""),
    )
  );
}

function waitForRetry(delayMs, signal) {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    const onAbort = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      const error = new Error("The browser operation was cancelled.");
      error.name = "AbortError";
      reject(error);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function emitValidationMetric(name, startedAt, details = {}) {
  const recordMetric = globalThis.__jarvisValidationMetric;
  if (typeof recordMetric === "function") {
    recordMetric(name, performance.now() - startedAt, details);
  }
}

function decodeAccessibleName(value) {
  try {
    return JSON.parse(`"${value}"`);
  } catch {
    return value.replace(/\\"/g, '"').replace(/\\\\/g, "\\");
  }
}

function parsePlaywrightSnapshot(snapshotText) {
  const elements = [];
  let hasSensitiveControl = false;
  let hasSensitivePaymentControl = false;
  const roleMap = {
    link: "link",
    button: "button",
    textbox: "input",
    searchbox: "input",
    combobox: "select",
  };

  for (const line of String(snapshotText || "").split(/\r?\n/)) {
    const match = line.match(
      /^\s*-\s*(link|button|textbox|searchbox|combobox)\b(.*)$/,
    );
    if (!match) continue;

    const ref = match[2].match(REF_PATTERN)?.[1];
    if (!ref || /\[disabled\]/i.test(match[2])) continue;

    const labelMatch = match[2].match(/"((?:\\.|[^"\\])*)"/);
    const label = labelMatch ? decodeAccessibleName(labelMatch[1]) : "";
    if (SENSITIVE_CONTROL_PATTERN.test(`${label} ${match[2]}`)) {
      hasSensitiveControl = true;
      if (PAYMENT_CONTROL_PATTERN.test(`${label} ${match[2]}`)) {
        hasSensitivePaymentControl = true;
      }
      continue;
    }

    const urlMatch = match[2].match(/\[url=(.*?)\]/);
    elements.push({
      id: elements.length,
      ref,
      kind: roleMap[match[1]],
      label: label.slice(0, 180),
      href: urlMatch ? urlMatch[1].slice(0, 2048) : "",
      placeholder: "",
    });
    if (elements.length >= 100) break;
  }

  return {
    elements,
    hasSensitiveControl,
    hasSensitivePaymentControl,
  };
}

function isSensitivePage(snapshot) {
  const url = String(snapshot?.url || "");
  const text = String(snapshot?.text || "");
  return (
    SENSITIVE_URL_PATTERN.test(url) ||
    SENSITIVE_CONTEXT_PATTERN.test(text) ||
    Boolean(snapshot?.hasSensitiveControl || snapshot?.hasSensitivePaymentControl)
  );
}

function isSensitiveTarget(label) {
  return SENSITIVE_CONTROL_PATTERN.test(String(label || ""));
}

function shouldCaptureTaskVisualEvidence(command, snapshot) {
  const task = String(command || "");
  if (
    /\b(?:screenshot|visual|image|photo|picture|chart|graph|diagram|on[- ]screen|what(?:'s| is) visible|what do you see|read the text in)\b/i.test(
      task,
    )
  ) {
    return true;
  }
  const textLength = String(snapshot?.text || "")
    .replace(/\s+/g, " ")
    .trim().length;
  const elementCount = Array.isArray(snapshot?.elements)
    ? snapshot.elements.length
    : 0;
  return textLength < 120 && elementCount === 0;
}

function sanitizePageText(value) {
  return String(value || "")
    .replace(
      /\b((?:credit|debit) card number|card number|cvv|cvc|security code|password|passcode|otp|one[\s-]?time code|verification code|bank account|upi id)\s*[:：-]\s*[^\r\n]*/gi,
      "$1: [redacted]",
    )
    .replace(/\b(?:\d[ -]?){13,19}\b/g, "[redacted card number]");
}

function getToolText(result, toolName) {
  if (!result || result.isError) {
    const message = result?.content
      ?.filter((item) => item?.type === "text")
      .map((item) => item.text)
      .join("\n");
    const error = new Error(
      message || `Playwright MCP tool ${toolName} failed.`,
    );
    error.code = "MCP_TOOL_ERROR";
    throw error;
  }
  return (result.content || [])
    .filter((item) => item?.type === "text")
    .map((item) => item.text)
    .join("\n");
}

async function readCdpEndpoint(userDataPath, timeoutMs = 10000) {
  const activePortPath = path.join(
    userDataPath,
    "DevToolsActivePort",
  );
  const deadline = Date.now() + timeoutMs;
  let lastError = null;

  while (Date.now() < deadline) {
    let activePort;
    try {
      activePort = await fs.readFile(activePortPath, "utf8");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
      continue;
    }

    const port = Number(activePort.split(/\r?\n/, 1)[0]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error("Electron wrote an invalid local DevTools port file.");
    }

    try {
      const requestController = new AbortController();
      const requestTimeout = setTimeout(() => requestController.abort(), 750);
      let response;
      try {
        response = await fetch(`http://127.0.0.1:${port}/json/version`, {
          signal: requestController.signal,
        });
      } finally {
        clearTimeout(requestTimeout);
      }
      if (!response.ok) {
        throw new Error(`DevTools returned HTTP ${response.status}.`);
      }
      const version = await response.json();
      if (typeof version.webSocketDebuggerUrl !== "string") {
        throw new Error("DevTools did not provide a WebSocket endpoint.");
      }
      return `http://127.0.0.1:${port}`;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  throw new Error(
    `Electron's local DevTools endpoint did not become available${lastError ? `: ${lastError.message}` : "."}`,
  );
}

class PlaywrightMcpController {
  constructor({
    userDataPath,
    connectBrowser = (endpoint) => chromium.connectOverCDP(endpoint),
    resolveCdpEndpoint = readCdpEndpoint,
    createMcpConnection = createConnection,
    createMcpClient = (name, version) =>
      new Client({ name, version }),
    createTransportPair = () => InMemoryTransport.createLinkedPair(),
    timeouts = {},
    reconnectAttempts = readPositiveInteger(
      "PLAYWRIGHT_MCP_RECONNECT_ATTEMPTS",
      DEFAULT_RECONNECT_ATTEMPTS,
      10,
    ),
    reconnectBaseDelayMs = readPositiveInteger(
      "PLAYWRIGHT_MCP_RECONNECT_BASE_DELAY_MS",
      DEFAULT_RECONNECT_BASE_DELAY_MS,
      30000,
    ),
    reconnectMaxDelayMs = readPositiveInteger(
      "PLAYWRIGHT_MCP_RECONNECT_MAX_DELAY_MS",
      2000,
      30000,
    ),
  } = {}) {
    this.userDataPath = userDataPath;
    this.connectBrowser = connectBrowser;
    this.resolveCdpEndpoint = resolveCdpEndpoint;
    this.createMcpConnection = createMcpConnection;
    this.createMcpClient = createMcpClient;
    this.createTransportPair = createTransportPair;
    this.timeouts = { ...readToolTimeouts(), ...timeouts };
    this.reconnectAttempts = reconnectAttempts;
    this.reconnectBaseDelayMs = reconnectBaseDelayMs;
    this.reconnectMaxDelayMs = reconnectMaxDelayMs;
    this.browser = null;
    this.endpoint = null;
    this.browserConnectionPromise = null;
    this.connectionState = "disconnected";
  }

  async ensureBrowser() {
    if (this.browser?.isConnected()) return this.browser;
    if (!this.userDataPath) {
      throw new Error("The Electron user-data directory is unavailable.");
    }
    if (this.browserConnectionPromise) return this.browserConnectionPromise;

    const startedAt = performance.now();
    this.browserConnectionPromise = (async () => {
      try {
        this.endpoint = await this.resolveCdpEndpoint(
          this.userDataPath,
          this.timeouts.cdp,
        );
        const browser = await this.connectBrowser(this.endpoint);
        this.browser = browser;
        browser.on("disconnected", () => {
          if (this.browser !== browser) return;
          this.browser = null;
          this.endpoint = null;
          this.connectionState = "disconnected";
        });
        return browser;
      } finally {
        emitValidationMetric("browser_cdp_connection", startedAt);
      }
    })();

    try {
      return await this.browserConnectionPromise;
    } finally {
      this.browserConnectionPromise = null;
    }
  }

  setConnectionState(session, state, details = {}) {
    if (session) session.connectionState = state;
    this.connectionState = state;
    if (session && session.lastConnectionState !== state) {
      session.lastConnectionState = state;
      console.info(`[Playwright MCP] connection state=${state}`, details);
    }
  }

  async openSession(webContents, options = {}) {
    const readinessStartedAt = performance.now();
    if (!webContents || webContents.isDestroyed()) {
      throw new Error("No active browser tab is available to Playwright MCP.");
    }

    const targetUrl = options.preferredUrl || webContents.getURL();
    const targetTitle =
      options.preferredTitle ||
      (targetUrl === webContents.getURL() ? webContents.getTitle() : "");
    const browser = await this.ensureBrowser();
    const candidates = [];

    for (const context of browser.contexts()) {
      for (const page of context.pages()) {
        if (page.isClosed() || page.url() !== targetUrl) continue;
        let title = "";
        try {
          title = await page.title();
        } catch {
          // A page may be navigating while its active tab is being resolved.
        }
        candidates.push({ context, page, title });
      }
    }

    let matches = candidates.filter(
      (candidate) => candidate.title === targetTitle,
    );
    if (matches.length !== 1) {
      matches = candidates;
    }
    if (matches.length > 1) {
      const focused = [];
      for (const candidate of matches) {
        try {
          if (await candidate.page.evaluate(() => document.hasFocus())) {
            focused.push(candidate);
          }
        } catch {
          // A cross-process navigation can make focus checks unavailable.
        }
      }
      if (focused.length === 1) matches = focused;
    }
    if (matches.length !== 1) {
      throw new Error(
        matches.length
          ? "Playwright MCP could not uniquely identify the active Electron tab."
          : "Playwright MCP could not find the active Electron tab. Private or restricted tabs may not be exposed through the local DevTools connection.",
      );
    }
    emitValidationMetric("webcontents_readiness", readinessStartedAt);

    const { context, page } = matches[0];
    const pageIndex = context.pages().indexOf(page);
    if (pageIndex < 0) {
      throw new Error("The active Electron tab changed while Playwright MCP connected.");
    }

    const session = options.session || {};
    const outputDir =
      session.outputDir ||
      (await fs.mkdtemp(
        path.join(os.tmpdir(), "jarvis-playwright-mcp-"),
      ));
    Object.assign(session, {
      webContents,
      server: null,
      client: null,
      context,
      page,
      outputDir,
      downloads: session.downloads || [],
      pendingPage: null,
      parentPages: new WeakMap(),
      knownPages: new Set(context.pages()),
      pageListeners: [],
      mainFrameHttpStatus: new WeakMap(),
      pendingRequests: new Map(),
      requestSequence: session.requestSequence || 0,
      connectionState: "connecting",
      closed: false,
      reconnectPromise: session.reconnectPromise || null,
      connectionGeneration: (session.connectionGeneration || 0) + 1,
      closing: false,
    });
    let server = null;
    let client = null;
    const connectionStartedAt = performance.now();

    try {
      server = await this.createMcpConnection(
        { outputDir, snapshot: { mode: "none" } },
        async () => context,
      );
      client = this.createMcpClient("jarvis-browser-agent", "3.0.0");
      const [clientTransport, serverTransport] = this.createTransportPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      Object.assign(session, { server, client });
      this.monitorConnection(session);
      const watchPage = (watchedPage) => {
        const onDownload = (download) => {
          const record = {
            url: download.url(),
            filename: download.suggestedFilename(),
            state: "in_progress",
            startedAt: Date.now(),
          };
          const entry = { record, completion: null };
          entry.completion = download.failure().then((failure) => {
            record.state = failure ? "failed" : "completed";
            record.error = failure || "";
            record.completedAt = Date.now();
          });
          session.downloads.push(entry);
        };
        const onPopup = (popup) => {
          session.parentPages.set(popup, watchedPage);
          session.knownPages.add(popup);
          session.pendingPage = popup;
          watchPage(popup);
        };
        const onResponse = (response) => {
          const request = response.request();
          if (!request.isNavigationRequest()) return;
          try {
            if (request.frame() === watchedPage.mainFrame()) {
              session.mainFrameHttpStatus.set(watchedPage, {
                url: response.url(),
                status: response.status(),
              });
            }
          } catch (error) {
            console.debug(
              "[Playwright MCP] Skipped a detached navigation response:",
              error.message,
            );
          }
        };
        watchedPage.on("download", onDownload);
        watchedPage.on("popup", onPopup);
        watchedPage.on("response", onResponse);
        session.pageListeners.push(
          { page: watchedPage, event: "download", listener: onDownload },
          { page: watchedPage, event: "popup", listener: onPopup },
          { page: watchedPage, event: "response", listener: onResponse },
        );
      };
      session.watchPage = watchPage;
      watchPage(page);
      await this.callTool(
        session,
        "browser_tabs",
        { action: "list" },
        { retrySafe: false },
      );
      await this.callTool(session, "browser_tabs", {
        action: "select",
        index: pageIndex,
      }, { retrySafe: false });
      this.setConnectionState(session, "connected");
      emitValidationMetric("mcp_connection", connectionStartedAt);
      return session;
    } catch (error) {
      emitValidationMetric("mcp_connection", connectionStartedAt, {
        outcome: "failed",
      });
      Object.assign(session, { server, client });
      if (options.session) {
        await this.closeMcpConnection(session);
      } else {
        await this.closeSession(session);
      }
      throw error;
    }
  }

  monitorConnection(session) {
    const generation = session.connectionGeneration;
    const onClose = () => {
      if (
        session.closed ||
        session.closing ||
        session.connectionGeneration !== generation
      ) {
        return;
      }
      this.setConnectionState(session, "disconnected");
    };
    const onError = (error) => {
      if (session.connectionGeneration !== generation || session.closing) return;
      this.setConnectionState(session, "degraded", {
        error: String(error?.message || error).slice(0, 180),
      });
    };

    for (const connection of [session.client, session.server]) {
      connection.onclose = onClose;
      connection.onerror = onError;
    }

    const browser = this.browser;
    if (browser?.on) {
      const onBrowserDisconnected = () => {
        if (session.connectionGeneration === generation) {
          this.setConnectionState(session, "disconnected", {
            reason: "Browser process disconnected.",
          });
        }
      };
      browser.on("disconnected", onBrowserDisconnected);
      session.browserDisconnectListener = {
        browser,
        listener: onBrowserDisconnected,
      };
    }
  }

  async requestTool(session, name, args, { signal, timeoutMs }) {
    throwIfAborted(signal);
    if (!session.client || session.closed) {
      const error = new Error("The Playwright MCP session is not connected.");
      error.code = "MCP_DISCONNECTED";
      throw error;
    }

    const requestId = ++session.requestSequence;
    const controller = new AbortController();
    const pending = { controller, name };
    session.pendingRequests.set(requestId, pending);
    let timedOut = false;
    let timeout;
    let abortListener;
    const request = session.client.callTool(
      { name, arguments: args },
      undefined,
      { signal: controller.signal },
    );
    request.catch(() => {});
    try {
      const timeoutPromise = new Promise((_, reject) => {
        timeout = setTimeout(() => {
          timedOut = true;
          controller.abort();
          reject(createBrowserToolTimeout(name, timeoutMs));
        }, timeoutMs);
      });
      const cancellationPromise = signal
        ? new Promise((_, reject) => {
            abortListener = () => {
              controller.abort(signal.reason);
              const error = new Error("The browser operation was cancelled.");
              error.name = "AbortError";
              reject(error);
            };
            signal.addEventListener("abort", abortListener, { once: true });
            if (signal.aborted) abortListener();
          })
        : new Promise(() => {});
      const result = await Promise.race([
        request,
        timeoutPromise,
        cancellationPromise,
      ]);
      return getToolText(result, name);
    } catch (error) {
      if (signal?.aborted) throwIfAborted(signal);
      if (timedOut && error?.code !== "BROWSER_TOOL_TIMEOUT") {
        throw createBrowserToolTimeout(name, timeoutMs, error);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      if (abortListener) signal.removeEventListener("abort", abortListener);
      session.pendingRequests.delete(requestId);
    }
  }

  async checkConnectionHealth(session, signal) {
    const startedAt = performance.now();
    let browserConnected = Boolean(this.browser?.isConnected?.());
    let mcpConnected = false;
    let pageResponsive = false;

    try {
      throwIfAborted(signal);
      if (session.client && typeof session.client.ping === "function") {
        await session.client.ping({ timeout: this.timeouts.health, signal });
        mcpConnected = true;
      } else {
        mcpConnected =
          Boolean(session.client) &&
          !["disconnected", "closed"].includes(session.connectionState);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      mcpConnected = false;
    }

    let responseTimer;
    try {
      if (session.page && !session.page.isClosed()) {
        await Promise.race([
          session.page.evaluate(() => document.readyState),
          new Promise((_, reject) => {
            responseTimer = setTimeout(
              () =>
                reject(
                  new Error("Active page responsiveness check timed out."),
                ),
              this.timeouts.health,
            );
          }),
        ]);
        pageResponsive = true;
      }
    } catch {
      pageResponsive = false;
    } finally {
      clearTimeout(responseTimer);
    }

    if (!browserConnected && this.browser?.isConnected?.()) {
      browserConnected = true;
    }
    const health = {
      browserConnected,
      mcpConnected,
      pageResponsive,
      connected: browserConnected && mcpConnected && pageResponsive,
    };
    emitValidationMetric("browser_health_check", startedAt, health);
    return health;
  }

  async reconnectSession(session, { signal, reason = "connection failure" } = {}) {
    if (session.reconnectPromise) return session.reconnectPromise;
    if (session.closed) {
      throw new Error("The Playwright MCP session has already been closed.");
    }

    const startedAt = performance.now();
    this.setConnectionState(session, "reconnecting", { reason });
    session.reconnectPromise = (async () => {
      const preferredUrl = session.page?.isClosed()
        ? session.webContents?.getURL()
        : session.page?.url() || session.webContents?.getURL();
      const preferredTitle = session.page?.isClosed()
        ? session.webContents?.getTitle()
        : await session.page?.title().catch(() => "");
      let lastError = null;

      for (let attempt = 1; attempt <= this.reconnectAttempts; attempt += 1) {
        throwIfAborted(signal);
        const delayMs = Math.min(
          this.reconnectBaseDelayMs * 2 ** (attempt - 1),
          this.reconnectMaxDelayMs,
        );
        if (attempt > 1 || delayMs > 0) await waitForRetry(delayMs, signal);

        try {
          for (const pending of session.pendingRequests.values()) {
            pending.controller.abort();
          }
          await this.closeMcpConnection(session);
          await this.openSession(session.webContents, {
            session,
            preferredUrl,
            preferredTitle,
          });
          return session;
        } catch (error) {
          lastError = error;
        }
      }

      this.setConnectionState(session, "disconnected", {
        error: lastError?.message || "Reconnect attempts exhausted.",
      });
      const error = new Error(
        `Playwright MCP could not reconnect after ${this.reconnectAttempts} attempts: ${lastError?.message || "unknown connection error"}`,
        { cause: lastError || undefined },
      );
      error.code = "MCP_RECONNECT_FAILED";
      throw error;
    })();

    try {
      return await session.reconnectPromise;
    } finally {
      session.reconnectPromise = null;
      emitValidationMetric("mcp_reconnection", startedAt, {
        state: session.connectionState,
      });
    }
  }

  async callTool(session, name, args, options = {}) {
    if (!session) throw new Error("A browser MCP session is not available.");
    const safeReadTool = name === "browser_snapshot" || name === "browser_tabs";
    const retrySafe = options.retrySafe ?? safeReadTool;
    const timeoutMs =
      options.timeoutMs ||
      (name === "browser_navigate"
        ? this.timeouts.navigation
        : name === "browser_snapshot"
          ? this.timeouts.snapshot
          : this.timeouts.action);
    const maxAttempts = retrySafe ? this.reconnectAttempts + 1 : 1;
    let lastError;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      throwIfAborted(options.signal);
      if (
        session.reconnectPromise &&
        session.connectionState !== "connecting"
      ) {
        await session.reconnectPromise;
      }
      const startedAt = performance.now();
      try {
        const text = await this.requestTool(session, name, args, {
          signal: options.signal,
          timeoutMs,
        });
        if (
          session.connectionState !== "connected" &&
          session.connectionState !== "connecting"
        ) {
          this.setConnectionState(session, "connected");
        }
        emitValidationMetric(`browser_tool_execution.${name}`, startedAt, {
          tool: name,
          attempt,
          outcome: "success",
        });
        return text;
      } catch (error) {
        emitValidationMetric(`browser_tool_execution.${name}`, startedAt, {
          tool: name,
          attempt,
          outcome: isTimeoutError(error) ? "timeout" : "failed",
        });
        if (options.signal?.aborted || error?.name === "AbortError") {
          throw error;
        }
        if (error?.code === "MCP_TOOL_ERROR") throw error;

        const timedOut = isTimeoutError(error);
        if (!timedOut && !isTransportError(error)) throw error;
        lastError = error;
        this.setConnectionState(session, "degraded", {
          tool: name,
          reason: error.message,
        });

        const health = await this.checkConnectionHealth(session, options.signal);
        throwIfAborted(options.signal);
        if (!health.connected || !timedOut) {
          try {
            await this.reconnectSession(session, {
              signal: options.signal,
              reason: `tool ${name} ${timedOut ? "timed out" : "lost its transport"}`,
            });
          } catch (reconnectError) {
            if (!retrySafe) {
              if (timedOut) {
                const timeoutError = createBrowserToolTimeout(
                  name,
                  timeoutMs,
                  error,
                );
                timeoutError.recoveryError = reconnectError.message;
                throw timeoutError;
              }
              if (error?.code !== "MCP_DISCONNECTED") {
                throw createUncertainBrowserAction(
                  name,
                  error,
                  reconnectError,
                );
              }
              throw reconnectError;
            }
            lastError = reconnectError;
          }
        }

        if (!retrySafe) {
          if (timedOut) throw createBrowserToolTimeout(name, timeoutMs, error);
          if (error?.code !== "MCP_DISCONNECTED") {
            throw createUncertainBrowserAction(name, error);
          }
          throw error;
        }
        if (lastError?.code === "MCP_RECONNECT_FAILED") break;
        if (attempt >= maxAttempts) break;
        if (health.connected && timedOut) {
          await waitForRetry(
            Math.min(
              this.reconnectBaseDelayMs * 2 ** (attempt - 1),
              this.reconnectMaxDelayMs,
            ),
            options.signal,
          );
        }
      }
    }

    throw lastError || new Error(`Playwright MCP tool ${name} failed.`);
  }

  async getPageSnapshot(session, options = {}) {
    throwIfAborted(options.signal);
    const newPage = session.context
      .pages()
      .find(
        (candidate) =>
          !candidate.isClosed() && !session.knownPages.has(candidate),
      );
    if (newPage) {
      session.knownPages.add(newPage);
      session.pendingPage = newPage;
      session.watchPage(newPage);
    }
    if (session.pendingPage?.isClosed()) session.pendingPage = null;
    if (session.pendingPage && !session.pendingPage.isClosed()) {
      const popupIndex = session.context.pages().indexOf(session.pendingPage);
      if (popupIndex < 0) {
        throw new Error("The newly opened browser page is no longer available.");
      }
      await this.callTool(
        session,
        "browser_tabs",
        { action: "list" },
        { signal: options.signal },
      );
      await this.callTool(session, "browser_tabs", {
        action: "select",
        index: popupIndex,
      }, { signal: options.signal });
      session.page = session.pendingPage;
      session.pendingPage = null;
      await this.waitForPageReady(session.page, options.signal);
    } else if (session.page.isClosed()) {
      const parentPage = session.parentPages.get(session.page);
      const fallbackPage =
        parentPage && !parentPage.isClosed()
          ? parentPage
          : session.context.pages().find((candidate) => !candidate.isClosed());
      if (!fallbackPage) {
        throw new Error("The active browser page was closed unexpectedly.");
      }
      const fallbackIndex = session.context.pages().indexOf(fallbackPage);
      await this.callTool(
        session,
        "browser_tabs",
        { action: "list" },
        { signal: options.signal },
      );
      await this.callTool(session, "browser_tabs", {
        action: "select",
        index: fallbackIndex,
      }, { signal: options.signal });
      session.page = fallbackPage;
    }

    const settleMs = Number.isInteger(options.settleMs)
      ? Math.min(1000, Math.max(0, options.settleMs))
      : 0;
    if (settleMs > 0) await waitForRetry(settleMs, options.signal);

    const snapshotOptions = {};
    if (typeof options.target === "string" && options.target) {
      snapshotOptions.target = options.target;
    }
    if (Number.isInteger(options.depth) && options.depth > 0) {
      snapshotOptions.depth = options.depth;
    }

    let snapshotText;
    try {
      snapshotText = await this.callTool(
        session,
        "browser_snapshot",
        snapshotOptions,
        { signal: options.signal },
      );
    } catch (error) {
      if (
        snapshotOptions.target &&
        /Ref .* not found in the current page snapshot|does not match any elements/i.test(
          String(error?.message || ""),
        )
      ) {
        return {
          url: session.page.url(),
          title: await session.page.title().catch(() => ""),
          text: "",
          elements: [],
          hasSensitiveControl: false,
          hasSensitivePaymentControl: false,
          targetMissing: true,
        };
      }
      throw error;
    }
    const parsed = parsePlaywrightSnapshot(snapshotText);
    const cleanedText = sanitizePageText(snapshotText).slice(0, 14000);
    const navigationResponse = session.mainFrameHttpStatus.get(session.page);

    return {
      url: session.page.url(),
      title: await session.page.title().catch(() => ""),
      text: cleanedText,
      httpStatus:
        navigationResponse?.url === session.page.url()
          ? navigationResponse.status
          : null,
      elements: parsed.elements,
      hasSensitiveControl: parsed.hasSensitiveControl,
      hasSensitivePaymentControl: parsed.hasSensitivePaymentControl,
    };
  }

  async waitForPageReady(page, signal) {
    throwIfAborted(signal);
    if (!signal) {
      return page.waitForLoadState("domcontentloaded", {
        timeout: this.timeouts.pageReady,
      });
    }

    let abortListener;
    try {
      await Promise.race([
        page.waitForLoadState("domcontentloaded", {
          timeout: this.timeouts.pageReady,
        }),
        new Promise((_, reject) => {
          abortListener = () => {
            const error = new Error("The browser operation was cancelled.");
            error.name = "AbortError";
            reject(error);
          };
          signal.addEventListener("abort", abortListener, { once: true });
          if (signal.aborted) abortListener();
        }),
      ]);
    } finally {
      if (abortListener) signal.removeEventListener("abort", abortListener);
    }
  }

  async captureViewportScreenshot(session, { signal } = {}) {
    throwIfAborted(signal);
    const page = session?.page;
    if (!page || page.isClosed()) {
      throw new Error("There is no active browser page to capture.");
    }
    const url = page.url();
    const viewport = page.viewportSize();
    if (!viewport?.width || !viewport?.height) {
      throw new Error("The active browser page has no measurable viewport.");
    }
    const pageMetrics = await page.evaluate(() => ({
      devicePixelRatio: window.devicePixelRatio || 1,
      scrollX: window.scrollX || 0,
      scrollY: window.scrollY || 0,
    }));
    const screenshotBuffer = await page.screenshot({
      type: "jpeg",
      quality: 75,
      fullPage: false,
      timeout: this.timeouts.snapshot,
    });
    throwIfAborted(signal);
    const currentViewport = page.isClosed() ? null : page.viewportSize();
    const currentMetrics = page.isClosed()
      ? null
      : await page.evaluate(() => ({
          devicePixelRatio: window.devicePixelRatio || 1,
          scrollX: window.scrollX || 0,
          scrollY: window.scrollY || 0,
        }));
    if (
      page.isClosed() ||
      page.url() !== url ||
      !currentViewport ||
      currentViewport.width !== viewport.width ||
      currentViewport.height !== viewport.height ||
      Number(currentMetrics?.devicePixelRatio) !==
        Number(pageMetrics.devicePixelRatio) ||
      Number(currentMetrics?.scrollX) !== Number(pageMetrics.scrollX) ||
      Number(currentMetrics?.scrollY) !== Number(pageMetrics.scrollY)
    ) {
      throw new Error(
        "The page, viewport, or scroll position changed while its screenshot was captured.",
      );
    }
    if (!Buffer.isBuffer(screenshotBuffer) || !screenshotBuffer.length) {
      throw new Error("The browser returned an empty viewport screenshot.");
    }
    return {
      screenshotBuffer,
      url,
      viewport: { width: viewport.width, height: viewport.height },
      scrollPosition: {
        x: Number(pageMetrics.scrollX),
        y: Number(pageMetrics.scrollY),
      },
      devicePixelRatio:
        Number.isFinite(Number(pageMetrics.devicePixelRatio)) &&
        Number(pageMetrics.devicePixelRatio) > 0
          ? Number(pageMetrics.devicePixelRatio)
          : 1,
      capturedAt: Date.now(),
    };
  }

  async clickViewportCoordinates(
    session,
    {
      x,
      y,
      expectedUrl,
      expectedViewport,
      expectedScrollPosition,
      expectedDevicePixelRatio,
      expectedTarget,
      signal,
    } = {},
  ) {
    throwIfAborted(signal);
    const page = session?.page;
    if (!page || page.isClosed()) {
      throw new Error("There is no active browser page for a visual click.");
    }
    const viewport = page.viewportSize();
    const pageMetrics = await page.evaluate(() => ({
      devicePixelRatio: window.devicePixelRatio || 1,
      scrollX: window.scrollX || 0,
      scrollY: window.scrollY || 0,
    }));
    const devicePixelRatio = Number(pageMetrics.devicePixelRatio);
    if (
      (expectedUrl && page.url() !== expectedUrl) ||
      !viewport ||
      (expectedViewport &&
        (viewport.width !== expectedViewport.width ||
          viewport.height !== expectedViewport.height)) ||
      (expectedScrollPosition &&
        (Number(pageMetrics.scrollX) !== expectedScrollPosition.x ||
          Number(pageMetrics.scrollY) !== expectedScrollPosition.y)) ||
      (Number.isFinite(expectedDevicePixelRatio) &&
        devicePixelRatio !== expectedDevicePixelRatio)
    ) {
      throw new Error(
      "The page, viewport, or scroll position changed after visual target identification; no coordinate click was sent.",
      );
    }
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      y < 0 ||
      x >= viewport.width ||
      y >= viewport.height
    ) {
      throw new Error("The visual target is outside the current browser viewport.");
    }
    const expectedRoles = accessibleRolesForTarget(expectedTarget);
    const expectedLabel = String(expectedTarget?.label || "").trim();
    if (expectedRoles.length && expectedLabel) {
      const matchingLocators = [];
      for (const role of expectedRoles) {
        const locator = page.getByRole(role, {
          name: expectedLabel,
          exact: true,
        });
        const targetCount = await locator.count();
        if (targetCount > 1) {
          throw new Error(
            "The visual target is ambiguous in the current accessibility tree; no coordinate click was sent.",
          );
        }
        if (targetCount === 1) matchingLocators.push(locator);
      }
      if (matchingLocators.length > 1) {
        throw new Error(
          "The visual target is ambiguous in the current accessibility tree; no coordinate click was sent.",
        );
      }
      if (matchingLocators.length === 1) {
        const [locator] = matchingLocators;
        if (!(await locator.isVisible())) {
          throw new Error(
            "The visual target is no longer visible; no coordinate click was sent.",
          );
        }
        const targetBox = await locator.boundingBox();
        if (
          !targetBox ||
          x < targetBox.x ||
          y < targetBox.y ||
          x >= targetBox.x + targetBox.width ||
          y >= targetBox.y + targetBox.height
        ) {
          throw new Error(
            "The visual target moved after screenshot analysis; no stale coordinate click was sent.",
          );
        }
      }
    }
    await page.mouse.click(x, y);
    throwIfAborted(signal);
    return {
      success: true,
      description: "Clicked the visually identified target.",
    };
  }

  async typeAtFocusedElement(session, { text, signal } = {}) {
    throwIfAborted(signal);
    const page = session?.page;
    if (!page || page.isClosed()) {
      throw new Error("There is no active browser page for visual text entry.");
    }
    if (typeof text !== "string" || !text.length) {
      throw new TypeError("Visual text entry requires non-empty text.");
    }
    const focusedElement = await page.evaluate(() => {
      const element = document.activeElement;
      if (!element) return null;
      const tag = String(element.tagName || "").toLowerCase();
      const inputType =
        tag === "input"
          ? String(element.getAttribute("type") || "text").toLowerCase()
          : "";
      const labelElement = Array.from(document.querySelectorAll("label")).find(
        (label) => label.control === element,
      );
      return {
        editable:
          (tag === "input" &&
            !["button", "checkbox", "file", "hidden", "radio", "submit"].includes(
              inputType,
            )) ||
          tag === "textarea" ||
          element.isContentEditable === true,
        inputType,
        autocomplete: String(element.getAttribute("autocomplete") || ""),
        label: [
          element.getAttribute("aria-label"),
          element.getAttribute("name"),
          element.getAttribute("placeholder"),
          labelElement?.innerText,
        ]
          .filter(Boolean)
          .join(" "),
      };
    });
    if (!focusedElement?.editable) {
      throw new Error(
        "The visual interaction did not focus an editable, non-sensitive control.",
      );
    }
    if (
      isSensitiveTarget(focusedElement.label) ||
      isSensitiveInputMetadata(focusedElement)
    ) {
      throw new Error("Jarvis cannot enter sensitive information visually.");
    }
    try {
      await page.keyboard.insertText(text);
      throwIfAborted(signal);
    } catch (error) {
      error.mayHaveCompleted = true;
      throw error;
    }
    return {
      success: true,
      description: "Entered text into the visually focused control.",
    };
  }

  async executeAction(
    session,
    { plan, target, interactionStrategy = "dom", signal },
  ) {
    let description;
    switch (plan?.type) {
      case "navigate":
        await this.callTool(
          session,
          "browser_navigate",
          { url: plan.url },
          { retrySafe: false, signal },
        );
        description = `Navigated to ${new URL(plan.url).hostname}.`;
        break;
      case "click":
      case "type":
        if (isSensitiveTarget(target?.label)) {
          throw new Error("Jarvis cannot interact with credential or payment fields.");
        }
        if (interactionStrategy === "accessibility") {
          const roles = accessibleRolesForTarget(target);
          const label = String(target?.label || "").trim();
          const page = session?.page;
          if (!page || page.isClosed()) {
            throw new Error("There is no active page for accessibility interaction.");
          }
          if (!roles.length || !label) {
            throw new Error(
              "The target has no supported accessible role and exact name for a safe retry.",
            );
          }
          const matches = [];
          for (const role of roles) {
            const locator = page.getByRole(role, { name: label, exact: true });
            const count = await locator.count();
            if (count > 1) {
              throw new Error(
                `Accessibility retry found ${count} exact ${role} targets named ${JSON.stringify(label)}; exactly one is required.`,
              );
            }
            if (count === 1) matches.push({ locator, role });
          }
          if (matches.length !== 1) {
            throw new Error(
              `Accessibility retry found ${matches.length} unique targets named ${JSON.stringify(label)}; exactly one is required.`,
            );
          }
          const { locator, role } = matches[0];
          if (!(await locator.isVisible())) {
            throw new Error("The accessibility target is not visible.");
          }
          if (!(await locator.isEnabled())) {
            throw new Error("The accessibility target is disabled.");
          }
          if (plan.type === "click") {
            await locator.click({ timeout: this.timeouts.action });
            description = `Clicked ${label} using its accessible role and exact name.`;
          } else if (plan.type === "type") {
            const inputMetadata = await locator.evaluate((element) => ({
              inputType:
                String(element.tagName || "").toLowerCase() === "input"
                  ? String(element.getAttribute("type") || "text").toLowerCase()
                  : "",
              autocomplete: String(
                element.getAttribute("autocomplete") || "",
              ),
            }));
            if (isSensitiveInputMetadata(inputMetadata)) {
              throw new Error(
                "Jarvis cannot enter credentials or payment information.",
              );
            }
            await locator.fill(plan.value, {
              timeout: this.timeouts.action,
            });
            description = `Entered text in ${label} using its accessible role and exact name.`;
          } else {
            throw new Error(
              `Accessibility retry does not support ${plan.type} actions.`,
            );
          }
          break;
        }
        if (!target?.ref || !/^e\d+$/.test(target.ref)) {
          throw new Error("The selected Playwright target is no longer available.");
        }
        if (plan.type === "click") {
          await this.callTool(
            session,
            "browser_click",
            {
              target: target.ref,
              element: target.label || target.kind,
            },
            { retrySafe: false, signal },
          );
          description = `Clicked ${target.label || "the selected control"}.`;
        } else {
          await this.callTool(
            session,
            "browser_type",
            {
              target: target.ref,
              text: plan.value,
            },
            { retrySafe: false, signal },
          );
          description = `Entered text in ${target.label || "the selected field"}.`;
        }
        break;
      case "select":
        if (!target?.ref || !/^e\d+$/.test(target.ref)) {
          throw new Error("The selected Playwright dropdown is no longer available.");
        }
        if (isSensitiveTarget(target.label)) {
          throw new Error("Jarvis cannot interact with credential or payment fields.");
        }
        await this.callTool(session, "browser_select_option", {
          target: target.ref,
          values: [plan.value],
        }, { retrySafe: false, signal });
        description = `Selected ${plan.value} in ${target.label || "the dropdown"}.`;
        break;
      case "upload":
        if (!target?.ref || !/^e\d+$/.test(target.ref)) {
          throw new Error("The selected file-upload control is no longer available.");
        }
        if (
          !Array.isArray(plan.paths) ||
          plan.paths.length < 1 ||
          plan.paths.length > 20 ||
          plan.paths.some(
            (filePath) =>
              typeof filePath !== "string" || !path.isAbsolute(filePath),
          )
        ) {
          throw new Error("File uploads require one or more user-selected absolute paths.");
        }
        await this.callTool(session, "browser_click", {
          target: target.ref,
          element: target.label || "file upload control",
        }, { retrySafe: false, signal });
        await this.callTool(session, "browser_file_upload", {
          paths: plan.paths,
        }, { retrySafe: false, signal });
        description = `Uploaded ${plan.paths.length} user-selected file${plan.paths.length === 1 ? "" : "s"} using ${target.label || "the file control"}.`;
        break;
      case "scroll":
        await this.callTool(session, "browser_press_key", {
          key: plan.direction === "down" ? "PageDown" : "PageUp",
        }, { retrySafe: false, signal });
        description = `Scrolled ${plan.direction}.`;
        break;
      default:
        throw new Error(`Unsupported Playwright MCP action: ${plan?.type || "unknown"}.`);
    }

    return { success: true, description };
  }

  async getTaskDownloads(session, { signal } = {}) {
    if (!session) return [];
    throwIfAborted(signal);
    const startedAt = performance.now();
    const pending = session.downloads
      .filter(({ record }) => record.state === "in_progress")
      .map(({ completion }) => completion);
    let timedOut = false;
    let timeout;
    let abortListener;
    if (pending.length) {
      const waits = [
        Promise.all(pending),
        new Promise((resolve) => {
          timeout = setTimeout(() => {
            timedOut = true;
            resolve();
          }, this.timeouts.download);
        }),
      ];
      if (signal) {
        waits.push(
          new Promise((_, reject) => {
            abortListener = () => {
              const error = new Error("The browser operation was cancelled.");
              error.name = "AbortError";
              reject(error);
            };
            signal.addEventListener("abort", abortListener, { once: true });
            if (signal.aborted) abortListener();
          }),
        );
      }
      try {
        await Promise.race(waits);
      } finally {
        clearTimeout(timeout);
        if (abortListener) signal.removeEventListener("abort", abortListener);
      }
    }
    if (timedOut) {
      console.warn(
        `[Playwright MCP] Download verification timed out after ${this.timeouts.download} ms; unfinished downloads remain unverified.`,
      );
    }
    emitValidationMetric("download_completion_wait", startedAt, {
      pending: pending.length,
      timedOut,
    });
    return session.downloads.map(({ record }) => ({
      url: record.url,
      state: record.state,
    }));
  }

  async closeMcpConnection(session) {
    if (!session) return;
    session.closing = true;
    for (const pending of session.pendingRequests?.values?.() || []) {
      pending.controller.abort();
    }
    session.pendingRequests?.clear?.();

    for (const { page, event, listener } of session.pageListeners || []) {
      page.removeListener(event, listener);
    }
    session.pageListeners = [];
    if (session.browserDisconnectListener) {
      session.browserDisconnectListener.browser.removeListener(
        "disconnected",
        session.browserDisconnectListener.listener,
      );
      session.browserDisconnectListener = null;
    }

    const connections = [session.client, session.server];
    session.client = null;
    session.server = null;
    for (const connection of connections) {
      if (typeof connection?.close !== "function") continue;
      try {
        await connection.close();
      } catch (error) {
        console.warn("[Playwright MCP] Connection cleanup failed:", error.message);
      }
    }
    session.closing = false;
  }

  async closeSession(session) {
    if (!session) return;
    session.closed = true;
    this.setConnectionState(session, "closed");
    await this.closeMcpConnection(session);
    if (session.outputDir) {
      await fs.rm(session.outputDir, { recursive: true, force: true });
      session.outputDir = null;
    }
  }
}

module.exports = {
  PlaywrightMcpController,
  isSensitivePage,
  isSensitiveTarget,
  parsePlaywrightSnapshot,
  readCdpEndpoint,
  sanitizePageText,
  shouldCaptureTaskVisualEvidence,
};
