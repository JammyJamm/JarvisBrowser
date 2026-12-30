"use strict";

const crypto = require("node:crypto");
const { isIP } = require("node:net");
const {
  isSensitiveTarget,
  parsePlaywrightSnapshot,
  sanitizePageText,
} = require("./playwright-mcp-controller.js");

const DEFAULT_REQUEST_TIMEOUT_MS = 60000;
const DEFAULT_HEALTH_TIMEOUT_MS = 5000;
const DEFAULT_CONNECT_ATTEMPTS = 3;
const DEFAULT_RETRY_DELAY_MS = 250;
const MAX_RETRY_DELAY_MS = 3000;

function readPositiveInteger(name, fallback, maximum) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > maximum) {
    console.warn(
      `[Camofox] Ignoring invalid ${name}; expected an integer from 1 to ${maximum}.`,
    );
    return fallback;
  }
  return value;
}

function abortError() {
  const error = new Error("The browser operation was cancelled.");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal) {
  if (signal?.aborted) throw abortError();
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
      signal?.removeEventListener("abort", onAbort);
      reject(abortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

function normalizeBaseUrl(rawValue) {
  const value = String(rawValue || "").trim();
  if (!value) {
    throw new Error("Set CAMOFOX_BASE_URL to the existing Camofox service URL.");
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error("CAMOFOX_BASE_URL must be an absolute HTTP or HTTPS URL.");
  }
  if (
    !["http:", "https:"].includes(parsed.protocol) ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error(
      "CAMOFOX_BASE_URL must use HTTP or HTTPS and cannot contain credentials, a query, or a fragment.",
    );
  }
  if (parsed.protocol === "http:" && !isLoopbackHost(parsed.hostname)) {
    throw new Error(
      "CAMOFOX_BASE_URL must use HTTPS unless the service is on the local loopback interface.",
    );
  }
  return parsed;
}

function isLoopbackHost(hostname) {
  const host = String(hostname || "")
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host === "::1" ||
    (isIP(host) === 4 && host.startsWith("127."))
  );
}

function requireTabId(session) {
  if (!session || session.closed || !session.tabId) {
    throw new Error("The Camofox browser session is no longer available.");
  }
  return session.tabId;
}

function checkRef(target, description) {
  if (!target?.ref || !/^e\d+$/.test(target.ref)) {
    throw new Error(`The selected Camofox ${description} is no longer available.`);
  }
  if (isSensitiveTarget(target.label || "")) {
    throw new Error("Jarvis cannot interact with credential or payment fields.");
  }
  return target.ref;
}

class CamofoxBrowserProvider {
  constructor({
    baseUrl = process.env.CAMOFOX_BASE_URL,
    accessKey =
      process.env.CAMOFOX_ACCESS_KEY || process.env.CAMOFOX_API_KEY || "",
    userDataPath = process.env.JARVIS_USER_DATA_PATH || process.cwd(),
    userId,
    fetchImpl = globalThis.fetch,
    requestTimeoutMs = readPositiveInteger(
      "CAMOFOX_REQUEST_TIMEOUT_MS",
      DEFAULT_REQUEST_TIMEOUT_MS,
      300000,
    ),
    healthTimeoutMs = readPositiveInteger(
      "CAMOFOX_HEALTH_TIMEOUT_MS",
      DEFAULT_HEALTH_TIMEOUT_MS,
      60000,
    ),
    connectAttempts = readPositiveInteger(
      "CAMOFOX_CONNECT_ATTEMPTS",
      DEFAULT_CONNECT_ATTEMPTS,
      10,
    ),
    retryDelayMs = readPositiveInteger(
      "CAMOFOX_RETRY_DELAY_MS",
      DEFAULT_RETRY_DELAY_MS,
      10000,
    ),
  } = {}) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.basePath = this.baseUrl.pathname.replace(/\/+$/, "");
    if (typeof fetchImpl !== "function") {
      throw new Error("This runtime does not provide an HTTP fetch implementation.");
    }
    this.fetchImpl = fetchImpl;
    this.accessKey = String(accessKey || "").trim();
    this.userId =
      String(userId || "").trim() ||
      `jarvis-${crypto
        .createHash("sha256")
        .update(String(userDataPath))
        .digest("hex")
        .slice(0, 24)}`;
    this.timeouts = {
      request: requestTimeoutMs,
      health: healthTimeoutMs,
    };
    this.connectAttempts = connectAttempts;
    this.retryDelayMs = retryDelayMs;
    this.providerName = "camofox";
    this.supportsUploads = false;
    this.supportsCoordinateClicks = false;
  }

  getInteractiveViewerUrl() {
    const configuredUrl = String(process.env.CAMOFOX_VNC_URL || "").trim();
    if (!configuredUrl) return "";
    let parsed;
    try {
      parsed = new URL(configuredUrl);
    } catch {
      throw new Error("CAMOFOX_VNC_URL must be an absolute HTTP or HTTPS URL.");
    }
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password
    ) {
      throw new Error(
        "CAMOFOX_VNC_URL must use HTTP or HTTPS and cannot contain credentials.",
      );
    }
    if (parsed.protocol === "http:" && !isLoopbackHost(parsed.hostname)) {
      throw new Error(
        "CAMOFOX_VNC_URL must use HTTPS unless the viewer is on the local loopback interface.",
      );
    }
    return parsed.href;
  }

  buildUrl(path, query) {
    const url = new URL(this.baseUrl.href);
    url.pathname = `${this.basePath}${path}`;
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(key, String(value));
        }
      }
    }
    return url;
  }

  async request(path, {
    method = "GET",
    query,
    body,
    signal,
    timeoutMs = this.timeouts.request,
    acceptedStatuses = [],
    responseType = "json",
  } = {}) {
    throwIfAborted(signal);
    const controller = new AbortController();
    let timedOut = false;
    let abortListener;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    if (signal) {
      abortListener = () => controller.abort();
      signal.addEventListener("abort", abortListener, { once: true });
      if (signal.aborted) abortListener();
    }

    let response;
    try {
      const headers = { Accept: "application/json" };
      if (this.accessKey) {
        headers.Authorization = `Bearer ${this.accessKey}`;
      }
      if (body !== undefined) headers["Content-Type"] = "application/json";
      response = await this.fetchImpl(this.buildUrl(path, query), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (cause) {
      if (signal?.aborted) throw abortError();
      const mayHaveCompleted = !["GET", "HEAD", "OPTIONS", "DELETE"].includes(
        method,
      );
      const error = new Error(
        timedOut
          ? `Camofox ${method} request timed out after ${timeoutMs} ms${mayHaveCompleted ? "; the browser action may have completed and was not retried." : "."}`
          : `Camofox ${method} request could not reach the configured service${mayHaveCompleted ? "; the browser action may have completed and was not retried." : "."}`,
        { cause },
      );
      error.code = timedOut
        ? "CAMOFOX_TIMEOUT"
        : "CAMOFOX_CONNECTION_LOST";
      if (mayHaveCompleted) error.mayHaveCompleted = true;
      throw error;
    } finally {
      clearTimeout(timeout);
      if (signal && abortListener) {
        signal.removeEventListener("abort", abortListener);
      }
    }

    if (
      !response.ok &&
      !acceptedStatuses.includes(response.status)
    ) {
      let detail = "";
      try {
        const payload = await response.json();
        detail = String(payload?.error || payload?.message || "").slice(0, 240);
      } catch {
        detail = "";
      }
      const error = new Error(
        `Camofox returned HTTP ${response.status}${detail ? `: ${detail}` : ""}${response.status >= 500 && !["GET", "HEAD", "OPTIONS", "DELETE"].includes(method) ? "; the browser action may have completed and was not retried." : "."}`,
      );
      error.status = response.status;
      if (response.status === 404) {
        error.code = path.startsWith("/tabs/")
          ? "CAMOFOX_TAB_NOT_FOUND"
          : "CAMOFOX_API_INCOMPATIBLE";
      } else if (response.status === 503) {
        error.code = "CAMOFOX_UNAVAILABLE";
      } else if (
        response.status >= 500 &&
        /out of memory|memory allocation|allocation failed/i.test(detail)
      ) {
        error.code = "CAMOFOX_MEMORY_FAILURE";
      } else {
        error.code = "CAMOFOX_REQUEST_FAILED";
      }
      if (!["GET", "HEAD", "OPTIONS", "DELETE"].includes(method)) {
        error.mayHaveCompleted = response.status >= 500;
      }
      throw error;
    }

    if (responseType === "buffer") {
      return Buffer.from(await response.arrayBuffer());
    }
    if (response.status === 204) return { httpStatus: response.status };
    let payload;
    try {
      payload = await response.json();
    } catch (cause) {
      const error = new Error("Camofox returned an invalid JSON response.", {
        cause,
      });
      error.code = "CAMOFOX_INVALID_RESPONSE";
      throw error;
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Camofox returned an invalid response shape.");
    }
    return { ...payload, httpStatus: response.status };
  }

  async getHealth(signal) {
    return this.request("/health", {
      signal,
      timeoutMs: this.timeouts.health,
      acceptedStatuses: [503],
    });
  }

  async ensureServiceReady(signal) {
    let lastError;
    for (let attempt = 1; attempt <= this.connectAttempts; attempt += 1) {
      throwIfAborted(signal);
      try {
        const health = await this.getHealth(signal);
        if (health.httpStatus !== 503 && health.ok !== false) return health;
        lastError = new Error("Camofox is recovering and is not ready yet.");
        lastError.code = "CAMOFOX_UNAVAILABLE";
      } catch (error) {
        if (error?.name === "AbortError" || signal?.aborted) throw abortError();
        lastError = error;
      }
      if (attempt < this.connectAttempts) {
        const delayMs = Math.min(
          this.retryDelayMs * 2 ** (attempt - 1),
          MAX_RETRY_DELAY_MS,
        );
        await waitForRetry(delayMs, signal);
      }
    }
    throw lastError || new Error("Camofox could not become ready.");
  }

  async checkConnectionHealth(session, signal) {
    const startedAt = performance.now();
    try {
      const health = await this.ensureServiceReady(signal);
      let tabAvailable = null;
      if (session && !session.closed) {
        const listing = await this.request("/tabs", {
          signal,
          query: { userId: this.userId },
        });
        tabAvailable = Array.isArray(listing.tabs)
          ? listing.tabs.some(
              (tab) => tab.tabId === session.tabId || tab.targetId === session.tabId,
            )
          : false;
      }
      const browserConnected = Boolean(
        health.browserConnected || health.browserRunning,
      );
      const browserStatusAvailable =
        typeof health.browserConnected === "boolean" ||
        typeof health.browserRunning === "boolean";
      return {
        provider: this.providerName,
        serviceReachable: true,
        browserConnected,
        tabAvailable,
        connected:
          health.httpStatus !== 503 &&
          health.ok !== false &&
          (!browserStatusAvailable || browserConnected) &&
          (session ? tabAvailable : true),
        activeTabs: Number.isFinite(health.activeTabs)
          ? health.activeTabs
          : null,
        activeSessions: Number.isFinite(health.activeSessions)
          ? health.activeSessions
          : null,
        memory: health.memory || null,
        latencyMs: performance.now() - startedAt,
      };
    } catch (error) {
      return {
        provider: this.providerName,
        serviceReachable: false,
        browserConnected: false,
        tabAvailable: session ? false : null,
        connected: false,
        errorCode: error?.code || "CAMOFOX_HEALTH_FAILED",
        error: error?.message || String(error),
        latencyMs: performance.now() - startedAt,
      };
    }
  }

  async openSession(_webContents, options = {}) {
    const { signal, taskId } = options;
    await this.ensureServiceReady(signal);
    const sessionKey = `jarvis-task-${String(taskId || crypto.randomUUID())
      .replace(/[^\w-]/g, "")
      .slice(0, 100)}`;
    const initialUrl = String(options.initialUrl || options.preferredUrl || "").trim();
    const body = {
      userId: this.userId,
      sessionKey,
      ...(initialUrl ? { url: initialUrl } : {}),
    };
    const result = await this.request("/tabs", {
      method: "POST",
      body,
      signal,
    });
    if (typeof result.tabId !== "string" || !result.tabId) {
      throw new Error("Camofox did not return a tab identifier for the new session.");
    }
    console.info("[Camofox] Browser session opened.", {
      provider: this.providerName,
      tabId: result.tabId,
    });
    return {
      provider: this.providerName,
      userId: this.userId,
      sessionKey,
      tabId: result.tabId,
      currentUrl: String(result.url || initialUrl),
      closed: false,
    };
  }

  async getPageSnapshot(session, options = {}) {
    const tabId = requireTabId(session);
    throwIfAborted(options.signal);
    const readPageEvidence = () =>
      Promise.all([
        this.request(`/tabs/${encodeURIComponent(tabId)}/snapshot`, {
          signal: options.signal,
          query: {
            userId: this.userId,
            format: "aria",
            offset: 0,
          },
        }),
        this.request("/tabs", {
          signal: options.signal,
          query: { userId: this.userId },
        }),
      ]);
    let page;
    let listing;
    try {
      [page, listing] = await readPageEvidence();
    } catch (error) {
      const recoverable = [
        "CAMOFOX_CONNECTION_LOST",
        "CAMOFOX_TIMEOUT",
        "CAMOFOX_UNAVAILABLE",
      ].includes(error?.code);
      if (!recoverable) throw error;
      await this.ensureServiceReady(options.signal);
      [page, listing] = await readPageEvidence();
    }
    const tab = Array.isArray(listing.tabs)
      ? listing.tabs.find(
          (candidate) =>
            candidate.tabId === tabId || candidate.targetId === tabId,
        )
      : null;
    if (Array.isArray(listing.tabs) && !tab) {
      const error = new Error(
        "The Camofox tab is no longer available. Restore the same browser session or start a new task after reviewing the page.",
      );
      error.code = "CAMOFOX_TAB_NOT_FOUND";
      error.tabId = tabId;
      throw error;
    }
    const url = String(page.url || tab?.url || session.currentUrl || "");
    const title = String(tab?.title || "");
    const rawText = String(page.snapshot || "");
    let snapshotText = rawText;
    let targetMissing = false;
    if (typeof options.target === "string" && options.target) {
      const targetIndex = rawText
        .split(/\r?\n/)
        .findIndex((line) => line.includes(`[ref=${options.target}]`));
      if (targetIndex < 0) {
        targetMissing = true;
        snapshotText = "";
      } else {
        const lines = rawText.split(/\r?\n/);
        snapshotText = lines.slice(Math.max(0, targetIndex - 1), targetIndex + 2).join("\n");
      }
    }
    const parsed = parsePlaywrightSnapshot(snapshotText);
    const elements =
      typeof options.target === "string" && options.target
        ? parsed.elements.filter((element) => element.ref === options.target)
        : parsed.elements;
    const cleanedText = sanitizePageText(snapshotText).slice(0, 14000);
    session.currentUrl = url;
    return {
      url,
      title,
      text: cleanedText,
      httpStatus: null,
      elements,
      hasSensitiveControl: parsed.hasSensitiveControl,
      hasSensitivePaymentControl: parsed.hasSensitivePaymentControl,
      ...(targetMissing ? { targetMissing } : {}),
    };
  }

  async captureViewportScreenshot(session, { signal } = {}) {
    const tabId = requireTabId(session);
    throwIfAborted(signal);
    const [screenshot, stats] = await Promise.all([
      this.request(`/tabs/${encodeURIComponent(tabId)}/screenshot`, {
        signal,
        query: { userId: this.userId },
        responseType: "buffer",
      }),
      this.request(`/tabs/${encodeURIComponent(tabId)}/stats`, {
        signal,
        query: { userId: this.userId },
      }),
    ]);
    if (
      screenshot.length < 24 ||
      screenshot.toString("hex", 0, 4) !== "89504e47"
    ) {
      throw new Error("Camofox returned an invalid viewport screenshot.");
    }
    const width = screenshot.readUInt32BE(16);
    const height = screenshot.readUInt32BE(20);
    if (!width || !height) {
      throw new Error("Camofox returned a screenshot without viewport dimensions.");
    }
    return {
      screenshotBuffer: screenshot,
      url: String(stats.url || session.currentUrl || ""),
      viewport: { width, height },
      scrollPosition: null,
      devicePixelRatio: 1,
      capturedAt: Date.now(),
    };
  }

  async clickViewportCoordinates() {
    const error = new Error(
      "The installed Camofox REST API does not implement coordinate clicks. Use accessible controls or configure its interactive VNC viewer.",
    );
    error.code = "CAMOFOX_COORDINATE_CLICK_UNSUPPORTED";
    throw error;
  }

  async typeAtFocusedElement() {
    const error = new Error(
      "The installed Camofox REST API does not support typing into coordinate-focused elements. Use its accessible controls or interactive viewer.",
    );
    error.code = "CAMOFOX_COORDINATE_TYPE_UNSUPPORTED";
    throw error;
  }

  async executeAction(session, { plan, target, signal } = {}) {
    const tabId = requireTabId(session);
    throwIfAborted(signal);
    const path = `/tabs/${encodeURIComponent(tabId)}`;
    switch (plan?.type) {
      case "navigate": {
        const result = await this.request(`${path}/navigate`, {
          method: "POST",
          body: {
            userId: this.userId,
            sessionKey: session.sessionKey,
            url: plan.url,
          },
          signal,
        });
        session.currentUrl = String(result.url || plan.url);
        return { success: true, description: "Navigated to the requested page." };
      }
      case "back": {
        const result = await this.request(`${path}/back`, {
          method: "POST",
          body: { userId: this.userId },
          signal,
        });
        session.currentUrl = String(result.url || session.currentUrl || "");
        return {
          success: true,
          description: "Went back one page in the current browser tab.",
        };
      }
      case "click": {
        const ref = checkRef(target, "target");
        await this.request(`${path}/click`, {
          method: "POST",
          body: { userId: this.userId, ref },
          signal,
        });
        return { success: true, description: `Clicked ${target.label || "the selected control"}.` };
      }
      case "type": {
        const ref = checkRef(target, "target");
        if (typeof plan.value !== "string") {
          throw new Error("Camofox text actions require a string value.");
        }
        await this.request(`${path}/type`, {
          method: "POST",
          body: {
            userId: this.userId,
            ref,
            text: plan.value,
            mode: "fill",
          },
          signal,
        });
        return { success: true, description: `Entered text in ${target.label || "the selected field"}.` };
      }
      case "scroll": {
        if (!["up", "down"].includes(plan.direction)) {
          throw new Error("Camofox scrolling supports only up or down.");
        }
        await this.request(`${path}/scroll`, {
          method: "POST",
          body: {
            userId: this.userId,
            direction: plan.direction,
            amount: 500,
          },
          signal,
        });
        return { success: true, description: `Scrolled ${plan.direction}.` };
      }
      case "select":
        throw new Error(
          "The installed Camofox REST API does not expose a select-option action.",
        );
      case "upload":
        throw new Error(
          "The installed Camofox REST API does not expose a file-upload action.",
        );
      default:
        throw new Error(`Unsupported Camofox action: ${plan?.type || "unknown"}.`);
    }
  }

  async getTaskDownloads(session, { signal } = {}) {
    if (!session || session.closed) return [];
    const result = await this.request(
      `/tabs/${encodeURIComponent(requireTabId(session))}/downloads`,
      {
        signal,
        query: { userId: this.userId },
      },
    );
    if (!Array.isArray(result.downloads)) return [];
    return result.downloads.map((download) => ({
      url: String(download.url || ""),
      state: String(download.state || "unknown"),
      ...(download.fileName ? { fileName: String(download.fileName) } : {}),
    }));
  }

  async closeSession(session, { signal } = {}) {
    if (!session || session.closed) return;
    session.closed = true;
    await this.request(`/tabs/${encodeURIComponent(session.tabId)}`, {
      method: "DELETE",
      query: { userId: this.userId },
      signal,
    });
    console.info("[Camofox] Browser session closed.", {
      provider: this.providerName,
      tabId: session.tabId,
    });
  }
}

module.exports = { CamofoxBrowserProvider, normalizeBaseUrl };
