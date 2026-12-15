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
    throw new Error(message || `Playwright MCP tool ${toolName} failed.`);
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
    createMcpConnection = createConnection,
    createMcpClient = (name, version) =>
      new Client({ name, version }),
    createTransportPair = () => InMemoryTransport.createLinkedPair(),
  } = {}) {
    this.userDataPath = userDataPath;
    this.connectBrowser = connectBrowser;
    this.createMcpConnection = createMcpConnection;
    this.createMcpClient = createMcpClient;
    this.createTransportPair = createTransportPair;
    this.browser = null;
    this.endpoint = null;
  }

  async ensureBrowser() {
    if (this.browser?.isConnected()) return this.browser;
    if (!this.userDataPath) {
      throw new Error("The Electron user-data directory is unavailable.");
    }

    this.endpoint = await readCdpEndpoint(this.userDataPath);
    this.browser = await this.connectBrowser(this.endpoint);
    this.browser.on("disconnected", () => {
      this.browser = null;
      this.endpoint = null;
    });
    return this.browser;
  }

  async openSession(webContents) {
    if (!webContents || webContents.isDestroyed()) {
      throw new Error("No active browser tab is available to Playwright MCP.");
    }

    const targetUrl = webContents.getURL();
    const targetTitle = webContents.getTitle();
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

    const { context, page } = matches[0];
    const pageIndex = context.pages().indexOf(page);
    if (pageIndex < 0) {
      throw new Error("The active Electron tab changed while Playwright MCP connected.");
    }

    const outputDir = await fs.mkdtemp(
      path.join(os.tmpdir(), "jarvis-playwright-mcp-"),
    );
    let server = null;
    let client = null;

    try {
      server = await this.createMcpConnection(
        { outputDir },
        async () => context,
      );
      client = this.createMcpClient("jarvis-browser-agent", "3.0.0");
      const [clientTransport, serverTransport] = this.createTransportPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const session = { server, client, context, page, outputDir };
      await this.callTool(session, "browser_tabs", { action: "list" });
      await this.callTool(session, "browser_tabs", {
        action: "select",
        index: pageIndex,
      });
      return session;
    } catch (error) {
      await this.closeSession({ server, client, outputDir });
      throw error;
    }
  }

  async callTool(session, name, args) {
    return getToolText(
      await session.client.callTool({ name, arguments: args }),
      name,
    );
  }

  async getPageSnapshot(session) {
    const snapshotText = await this.callTool(
      session,
      "browser_snapshot",
      {},
    );
    const parsed = parsePlaywrightSnapshot(snapshotText);
    const cleanedText = sanitizePageText(snapshotText).slice(0, 14000);

    return {
      url: session.page.url(),
      title: await session.page.title().catch(() => ""),
      text: cleanedText,
      elements: parsed.elements,
      hasSensitiveControl: parsed.hasSensitiveControl,
      hasSensitivePaymentControl: parsed.hasSensitivePaymentControl,
    };
  }

  async executeAction(session, { plan, target }) {
    let description;
    switch (plan?.type) {
      case "navigate":
        await this.callTool(session, "browser_navigate", { url: plan.url });
        description = `Navigated to ${new URL(plan.url).hostname}.`;
        break;
      case "click":
        if (!target?.ref || !/^e\d+$/.test(target.ref)) {
          throw new Error("The selected Playwright target is no longer available.");
        }
        if (SENSITIVE_CONTROL_PATTERN.test(target.label || "")) {
          throw new Error("Jarvis cannot interact with credential or payment fields.");
        }
        await this.callTool(session, "browser_click", {
          target: target.ref,
          element: target.label || target.kind,
        });
        description = `Clicked ${target.label || "the selected control"}.`;
        break;
      case "type":
        if (!target?.ref || !/^e\d+$/.test(target.ref)) {
          throw new Error("The selected Playwright target is no longer available.");
        }
        if (SENSITIVE_CONTROL_PATTERN.test(target.label || "")) {
          throw new Error("Jarvis cannot enter credentials or payment information.");
        }
        await this.callTool(session, "browser_type", {
          target: target.ref,
          text: plan.value,
        });
        description = `Entered text in ${target.label || "the selected field"}.`;
        break;
      case "select":
        if (!target?.ref || !/^e\d+$/.test(target.ref)) {
          throw new Error("The selected Playwright dropdown is no longer available.");
        }
        if (SENSITIVE_CONTROL_PATTERN.test(target.label || "")) {
          throw new Error("Jarvis cannot interact with credential or payment fields.");
        }
        await this.callTool(session, "browser_select_option", {
          target: target.ref,
          values: [plan.value],
        });
        description = `Selected ${plan.value} in ${target.label || "the dropdown"}.`;
        break;
      case "scroll":
        await this.callTool(session, "browser_press_key", {
          key: plan.direction === "down" ? "PageDown" : "PageUp",
        });
        description = `Scrolled ${plan.direction}.`;
        break;
      default:
        throw new Error(`Unsupported Playwright MCP action: ${plan?.type || "unknown"}.`);
    }

    return { success: true, description };
  }

  async closeSession(session) {
    if (!session) return;
    for (const connection of [session.client, session.server]) {
      if (typeof connection?.close !== "function") continue;
      try {
        await connection.close();
      } catch (error) {
        console.warn("[Playwright MCP] Session cleanup failed:", error.message);
      }
    }
    if (session.outputDir) {
      await fs.rm(session.outputDir, { recursive: true, force: true });
    }
  }
}

module.exports = {
  PlaywrightMcpController,
  isSensitivePage,
  parsePlaywrightSnapshot,
  readCdpEndpoint,
  sanitizePageText,
};
