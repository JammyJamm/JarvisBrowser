import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  PlaywrightMcpController,
  isSensitivePage,
  parsePlaywrightSnapshot,
  readCdpEndpoint,
  sanitizePageText,
  shouldCaptureTaskVisualEvidence,
} = require("../main/playwright-mcp-controller.js");
const { chromium } = require("playwright");
const { default: aiEngine } = await import("../backend/aiEngine.js");
globalThis.__jarvisValidationMarkInitialized?.();

const parsed = parsePlaywrightSnapshot(`### Snapshot
\`\`\`yaml
- textbox "Search products" [ref=e1]
- button "Pay now" [ref=e2]
- textbox "Card number" [ref=e3]
\`\`\``);
assert.deepEqual(
  parsed.elements.map(({ kind, label, ref }) => ({ kind, label, ref })),
  [
    { kind: "input", label: "Search products", ref: "e1" },
    { kind: "button", label: "Pay now", ref: "e2" },
  ],
);
assert.equal(parsed.hasSensitiveControl, true);
assert.equal(
  isSensitivePage({
    url: "https://shop.example/checkout/payment",
    hasSensitiveControl: false,
  }),
  true,
);
assert.match(
  sanitizePageText("Card number: 4111 1111 1111 1111"),
  /redacted/i,
);
assert.equal(
  shouldCaptureTaskVisualEvidence("Search for a product", {
    text: "Accessible page content with a visible search field.",
    elements: [{ kind: "input", label: "Search products" }],
  }),
  false,
);
assert.equal(
  shouldCaptureTaskVisualEvidence("Read the text in this image", {
    text: "Accessible page content.",
    elements: [{ kind: "button", label: "Open image" }],
  }),
  true,
);
assert.equal(
  shouldCaptureTaskVisualEvidence("Find the next control", {
    text: "",
    elements: [],
  }),
  true,
);
assert.equal(
  shouldCaptureTaskVisualEvidence("Click the visible tab", {
    text: "Canvas-rendered page content that does not expose interactive controls to the accessibility tree.",
    elements: [],
  }),
  true,
);

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "jarvis-cdp-test-"));
const debugServer = http.createServer((_request, response) => {
  response.writeHead(200, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ webSocketDebuggerUrl: "ws://127.0.0.1/mock" }));
});
await new Promise((resolve) => debugServer.listen(0, "127.0.0.1", resolve));
const debugPort = debugServer.address().port;

try {
  await fs.writeFile(
    path.join(tempDir, "DevToolsActivePort"),
    `${debugPort}\n/devtools/browser/test\n`,
    "utf8",
  );
  assert.equal(
    await readCdpEndpoint(tempDir),
    `http://127.0.0.1:${debugPort}`,
  );
} finally {
  await new Promise((resolve, reject) =>
    debugServer.close((error) => (error ? reject(error) : resolve())),
  );
  await fs.rm(tempDir, { recursive: true, force: true });
}

function createFakePage(url = "https://owned.test/recovery") {
  const listeners = new Map();
  return {
    url: () => url,
    title: async () => "Recovery fixture",
    isClosed: () => false,
    evaluate: async () => "complete",
    on(event, listener) {
      listeners.set(event, listener);
    },
    removeListener(event, listener) {
      if (listeners.get(event) === listener) listeners.delete(event);
    },
  };
}

function createFakeBrowser(context, isConnected = () => true) {
  const listeners = new Map();
  return {
    isConnected,
    contexts: () => [context],
    on(event, listener) {
      listeners.set(event, listener);
    },
    removeListener(event, listener) {
      if (listeners.get(event) === listener) listeners.delete(event);
    },
  };
}

const recoveryPage = createFakePage();
const recoveryContext = { pages: () => [recoveryPage] };
let recoveryBrowserConnected = true;
const recoveryBrowser = createFakeBrowser(
  recoveryContext,
  () => recoveryBrowserConnected,
);
const restartedBrowser = createFakeBrowser(recoveryContext);
let recoveryClientCount = 0;
let recoveryServerCount = 0;
let maximumConcurrentMcpServers = 0;
let recoveryBrowserConnectionCount = 0;
let recoverySnapshotCalls = 0;
let clickCalls = 0;
let clickWasCancelled = false;
let disconnectNextClick = false;
const recoveryController = new PlaywrightMcpController({
  userDataPath: "unused-test-profile",
  resolveCdpEndpoint: async () => "http://127.0.0.1:9222",
  connectBrowser: async () => {
    recoveryBrowserConnectionCount += 1;
    return recoveryBrowserConnectionCount === 1
      ? recoveryBrowser
      : restartedBrowser;
  },
  reconnectAttempts: 2,
  reconnectBaseDelayMs: 1,
  reconnectMaxDelayMs: 2,
  timeouts: { action: 25, health: 50, snapshot: 100 },
  createMcpConnection: async () => ({
    connect: async () => {
      recoveryServerCount += 1;
      maximumConcurrentMcpServers = Math.max(
        maximumConcurrentMcpServers,
        recoveryServerCount,
      );
    },
    close: async () => {
      recoveryServerCount -= 1;
    },
  }),
  createMcpClient: () => {
    const clientNumber = ++recoveryClientCount;
    return {
      connect: async () => {},
      ping: async () => {
        if (clientNumber === 1) {
          throw Object.assign(new Error("MCP transport disconnected"), {
            code: "ECONNRESET",
          });
        }
      },
      callTool: async ({ name }, _schema, options) => {
        if (name === "browser_snapshot") {
          recoverySnapshotCalls += 1;
          if (clientNumber === 1) {
            throw Object.assign(new Error("MCP transport disconnected"), {
              code: "ECONNRESET",
            });
          }
          return { content: [{ type: "text", text: "Recovered snapshot" }] };
        }
        if (name === "browser_click") {
          clickCalls += 1;
          if (disconnectNextClick) {
            disconnectNextClick = false;
            throw Object.assign(new Error("MCP transport disconnected"), {
              code: "ECONNRESET",
            });
          }
          return new Promise((resolve, reject) => {
            options.signal.addEventListener(
              "abort",
              () => {
                clickWasCancelled = true;
                reject(new Error("Request cancelled after timeout"));
              },
              { once: true },
            );
          });
        }
        return { content: [{ type: "text", text: "Tab selected" }] };
      },
      close: async () => {},
    };
  },
});
const recoverySession = await recoveryController.openSession({
  isDestroyed: () => false,
  getURL: () => recoveryPage.url(),
  getTitle: () => "Recovery fixture",
});
const originalUploadDirectory = recoverySession.outputDir;
const recoveredSnapshots = await Promise.all([
  recoveryController.callTool(
    recoverySession,
    "browser_snapshot",
    {},
    { timeoutMs: 100 },
  ),
  recoveryController.callTool(
    recoverySession,
    "browser_snapshot",
    {},
    { timeoutMs: 100 },
  ),
]);
assert.deepEqual(recoveredSnapshots, ["Recovered snapshot", "Recovered snapshot"]);
assert.equal(recoveryClientCount, 2, "A disconnected MCP client should be replaced once.");
assert.equal(recoverySession.connectionState, "connected");
assert.equal(recoveryBrowserConnectionCount, 1, "Recovery must reuse a live browser connection.");
assert.equal(recoverySession.outputDir, originalUploadDirectory);
assert.equal(maximumConcurrentMcpServers, 1, "Reconnect must not overlap MCP servers.");
await assert.rejects(
  recoveryController.executeAction(recoverySession, {
    plan: { type: "click" },
    target: { ref: "e1", label: "Continue" },
  }),
  (error) =>
    error.code === "BROWSER_TOOL_TIMEOUT" && error.mayHaveCompleted === true,
);
assert.equal(clickCalls, 1, "A timed-out non-idempotent click must not be retried.");
assert.equal(clickWasCancelled, true, "The timed-out MCP request should be cancelled.");
assert.equal(
  await recoveryController.callTool(recoverySession, "browser_snapshot", {}),
  "Recovered snapshot",
  "A safe observation should recover the current page state after a timed-out action.",
);
assert.equal(recoverySession.connectionState, "connected");
assert.equal(recoverySnapshotCalls, 5);
const cancellationController = new AbortController();
const cancelledAction = recoveryController.executeAction(recoverySession, {
  plan: { type: "click" },
  target: { ref: "e1", label: "Continue" },
  signal: cancellationController.signal,
});
setTimeout(() => cancellationController.abort(), 2);
await assert.rejects(cancelledAction, (error) => error.name === "AbortError");
assert.equal(clickCalls, 2, "Cancellation should not initiate another browser action.");
recoveryBrowserConnected = false;
disconnectNextClick = true;
await assert.rejects(
  recoveryController.executeAction(recoverySession, {
    plan: { type: "click" },
    target: { ref: "e1", label: "Continue" },
  }),
  (error) =>
    error.code === "BROWSER_ACTION_UNCERTAIN" &&
    error.mayHaveCompleted === true,
);
assert.equal(clickCalls, 3, "A transport failure must not replay a dispatched click.");
assert.equal(recoveryClientCount, 3, "The broken transport should be reconnected once.");
assert.equal(recoveryBrowserConnectionCount, 2, "A terminated browser process should reconnect.");
assert.equal(maximumConcurrentMcpServers, 1, "Only one MCP server may be active at a time.");
await recoveryController.getPageSnapshot(recoverySession);
await recoveryController.closeSession(recoverySession);

let failingReconnectCount = 0;
const boundedController = new PlaywrightMcpController({
  userDataPath: "unused-test-profile",
  resolveCdpEndpoint: async () => "http://127.0.0.1:9222",
  connectBrowser: async () => recoveryBrowser,
  reconnectAttempts: 2,
  reconnectBaseDelayMs: 1,
  reconnectMaxDelayMs: 2,
  timeouts: { download: 5 },
  createMcpConnection: async () => {
    failingReconnectCount += 1;
    if (failingReconnectCount > 1) {
      throw new Error("Temporary MCP startup failure");
    }
    return {
      connect: async () => {},
      close: async () => {},
    };
  },
  createMcpClient: () => ({
    connect: async () => {},
    ping: async () => {
      throw new Error("MCP transport disconnected");
    },
    callTool: async ({ name }) => {
      if (name === "browser_snapshot") {
        throw Object.assign(new Error("MCP transport disconnected"), {
          code: "ECONNRESET",
        });
      }
      return { content: [{ type: "text", text: "Tab selected" }] };
    },
    close: async () => {},
  }),
});
const unfinishedDownloads = await boundedController.getTaskDownloads({
  downloads: [
    {
      record: { state: "in_progress" },
      completion: new Promise(() => {}),
    },
  ],
});
assert.equal(
  unfinishedDownloads[0].state,
  "in_progress",
  "An unfinished download must remain unverified after the configured wait timeout.",
);
const boundedSession = await boundedController.openSession({
  isDestroyed: () => false,
  getURL: () => recoveryPage.url(),
  getTitle: () => "Recovery fixture",
});
await assert.rejects(
  boundedController.callTool(boundedSession, "browser_snapshot", {}),
  (error) => error.code === "MCP_RECONNECT_FAILED",
);
assert.equal(failingReconnectCount, 3, "Reconnect attempts must stop at the configured maximum.");
await boundedController.closeSession(boundedSession);

const browser = globalThis.__jarvisMeasureValidation
  ? await globalThis.__jarvisMeasureValidation("browser_initialization", () =>
      chromium.launch({ headless: true }),
    )
  : await chromium.launch({ headless: true });
const context = await browser.newContext();
const decoyPage = await context.newPage();
await decoyPage.setContent("<title>Unrelated page</title><h1>Unrelated page</h1>");
const page = await context.newPage();
const fixture = `<!doctype html>
<html><head><meta charset="utf-8"><title>iPhone 18 test fixture</title></head>
<body>
  <h1>iPhone 18</h1>
  <p>₹99,999</p>
  <button id="cart">Add to cart</button>
  <button id="continue" hidden>Continue to payment</button>
  <script>
    document.querySelector("#cart").addEventListener("click", () => {
      document.querySelector("#cart").textContent = "Added to cart";
      document.querySelector("#continue").hidden = false;
    });
    document.querySelector("#continue").addEventListener("click", () => {
      document.body.innerHTML = '<h1>Payment method</h1><p>Order total: ₹99,999</p><button id="pay">Pay now</button>';
      window.paymentSubmitted = false;
      document.querySelector("#pay").addEventListener("click", () => {
        window.paymentSubmitted = true;
      });
    });
  </script>
</body></html>`;

let mcpController;
let mcpSession;
const originalFetch = globalThis.fetch;
try {
  await page.route("https://flipkart.test/**", (route) =>
    route.fulfill({ contentType: "text/html", body: fixture }),
  );
  await page.route("https://flipkart.test/sync-navigation", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Navigation start</title>
        <a href="https://flipkart.test/sync-destination">Open destination</a>`,
    }),
  );
  await page.route("https://flipkart.test/sync-destination", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Destination</title><h1>Destination loaded</h1>",
    }),
  );
  await page.route("https://flipkart.test/sync-spa", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>SPA start</title>
        <button id="spa">Open SPA view</button><main>Initial view</main>
        <script>
          document.querySelector("#spa").addEventListener("click", () => {
            history.pushState({}, "", "/sync-spa-view");
            document.title = "SPA view";
            document.querySelector("main").textContent = "SPA view is ready";
          });
        </script>`,
    }),
  );
  await page.route("https://flipkart.test/sync-delayed", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Delayed content</title>
        <button id="load">Load content</button><main>Waiting</main>
        <script>
          document.querySelector("#load").addEventListener("click", () => {
            setTimeout(() => {
              document.querySelector("main").textContent = "Delayed content ready";
            }, 120);
          });
        </script>`,
    }),
  );
  await page.route("https://flipkart.test/sync-disappearing", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Disappearing control</title>
        <button id="remove">Remove this control</button><main></main>
        <script>
          document.querySelector("#remove").addEventListener("click", (event) => {
            event.currentTarget.remove();
            document.querySelector("main").textContent = "Control removed";
          });
        </script>`,
    }),
  );
  await page.route("https://flipkart.test/sync-modal", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Modal</title>
        <button id="open">Open dialog</button><dialog>Dialog is open</dialog>
        <script>
          document.querySelector("#open").addEventListener("click", () => {
            document.querySelector("dialog").showModal();
          });
        </script>`,
    }),
  );
  await page.route("https://flipkart.test/sync-protected", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Protected</title>
        <button id="login">Continue</button>
        <script>
          document.querySelector("#login").addEventListener("click", () => {
            location.href = "/sync-login";
          });
        </script>`,
    }),
  );
  await page.route("https://flipkart.test/sync-login", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Sign in</title><h1>Sign in required</h1>",
    }),
  );
  await page.route("https://flipkart.test/upload", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Upload</title>
        <label for="file">Upload document</label>
        <input id="file" type="file" aria-label="Upload document">
        <p id="upload-result"></p>
        <script>
          document.querySelector("#file").addEventListener("change", (event) => {
            document.querySelector("#upload-result").textContent =
              "Selected " + event.target.files[0].name;
          });
        </script>`,
    }),
  );
  await page.route("https://flipkart.test/download", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Download</title>
        <a href="data:text/plain,downloaded" download="task-result.txt">Download report</a>`,
    }),
  );
  await page.route("https://flipkart.test/popup-source", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><title>Popup source</title>
        <a href="https://flipkart.test/popup" target="_blank">Open details</a>`,
    }),
  );
  await context.route("https://flipkart.test/popup", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Popup details</title><h1>Popup details are open.</h1>",
    }),
  );
  await page.goto("https://flipkart.test/product/iphone-18");

  mcpController = new PlaywrightMcpController({
    userDataPath: tempDir,
  });
  mcpController.browser = browser;
  mcpSession = await mcpController.openSession({
    isDestroyed: () => false,
    getURL: () => page.url(),
    getTitle: () => page.title(),
  });
  await page.goto("https://flipkart.test/home");
  await page.goto("https://flipkart.test/product/iphone-18");
  await mcpController.executeAction(mcpSession, {
    plan: { type: "back" },
    target: null,
  });
  assert.equal(page.url(), "https://flipkart.test/home");
  await page.goto("https://flipkart.test/product/iphone-18");
  assert.match(
    (await mcpController.getPageSnapshot(mcpSession)).text,
    /iPhone 18/,
  );
  const targetedSnapshot = await mcpController.getPageSnapshot(mcpSession, {
    target: "e1",
    depth: 2,
  });
  assert.deepEqual(
    targetedSnapshot.elements.map(({ label }) => label),
    ["Add to cart"],
  );

  await page.setContent(`<div id="shadow-host"></div>
    <iframe title="Embedded controls" srcdoc="<div role='tab' aria-label='Frame tab' aria-selected='false'>Frame tab</div>"></iframe>
    <script>
      const root = document.querySelector("#shadow-host").attachShadow({ mode: "open" });
      const tab = document.createElement("div");
      tab.setAttribute("role", "tab");
      tab.setAttribute("aria-label", "Shadow tab");
      tab.setAttribute("aria-selected", "false");
      tab.textContent = "Shadow tab";
      tab.addEventListener("click", () => tab.setAttribute("aria-selected", "true"));
      root.append(tab);
    </script>`);
  await page
    .frameLocator("iframe")
    .locator('[role="tab"]')
    .evaluate((tab) =>
      tab.addEventListener("click", () =>
        tab.setAttribute("aria-selected", "true"),
      ),
    );
  const domInspectedPage = await mcpController.getPageSnapshot(mcpSession);
  const shadowTab = domInspectedPage.elements.find(
    ({ label }) => label === "Shadow tab",
  );
  const frameTab = domInspectedPage.elements.find(
    ({ label }) => label === "Frame tab",
  );
  assert.match(shadowTab?.ref || "", /^d\d+_\d+$/);
  assert.match(frameTab?.ref || "", /^d\d+_\d+$/);
  await mcpController.executeAction(mcpSession, {
    plan: { type: "click" },
    target: shadowTab,
    interactionStrategy: "dom-inspection",
  });
  await mcpController.executeAction(mcpSession, {
    plan: { type: "click" },
    target: frameTab,
    interactionStrategy: "dom-inspection",
  });
  assert.equal(
    await page.locator("#shadow-host").evaluate((host) =>
      host.shadowRoot.querySelector('[role="tab"]').getAttribute("aria-selected"),
    ),
    "true",
    "A control omitted from the accessibility snapshot should remain actionable through DOM inspection.",
  );
  assert.equal(
    await page
      .frameLocator("iframe")
      .locator('[role="tab"]')
      .getAttribute("aria-selected"),
    "true",
    "DOM inspection should discover and act on visible controls in iframes.",
  );
  await page.goto("https://flipkart.test/product/iphone-18");

  const clickByLabel = async (url, pattern) => {
    await page.goto(url);
    const before = await mcpController.getPageSnapshot(mcpSession);
    const target = before.elements.find(({ label }) => pattern.test(label));
    assert(target, `The ${pattern} control should be available.`);
    const result = await mcpController.executeAction(mcpSession, {
      plan: { type: "click", actionId: `sync-${url.split("/").pop()}` },
      target,
    });
    const after = await mcpController.getPageSnapshot(mcpSession, {
      purpose: "goal_verification_refresh",
    });
    return { target, result, after };
  };
  const fullNavigation = await clickByLabel(
    "https://flipkart.test/sync-navigation",
    /open destination/i,
  );
  assert.equal(fullNavigation.result.stateSync.navigationDetected, true);
  assert.equal(fullNavigation.after.url, "https://flipkart.test/sync-destination");
  assert.match(fullNavigation.after.text, /Destination loaded/);

  const spaNavigation = await clickByLabel(
    "https://flipkart.test/sync-spa",
    /open spa view/i,
  );
  assert.equal(spaNavigation.result.stateSync.navigationDetected, true);
  assert.equal(spaNavigation.after.url, "https://flipkart.test/sync-spa-view");
  assert.match(spaNavigation.after.text, /SPA view is ready/);

  const delayedContent = await clickByLabel(
    "https://flipkart.test/sync-delayed",
    /load content/i,
  );
  assert.equal(delayedContent.result.stateSync.pageStateStabilized, true);
  assert.match(delayedContent.after.text, /Delayed content ready/);

  const disappearingControl = await clickByLabel(
    "https://flipkart.test/sync-disappearing",
    /remove this control/i,
  );
  assert.equal(disappearingControl.result.stateSync.navigationDetected, false);
  assert.match(disappearingControl.after.text, /Control removed/);
  assert(!disappearingControl.after.elements.some(({ label }) => /remove this control/i.test(label)));
  const staleControlSnapshot = await mcpController.getPageSnapshot(mcpSession, {
    target: disappearingControl.target.ref,
    depth: 2,
  });
  assert(
    !staleControlSnapshot.elements.some(
      ({ ref }) => ref === disappearingControl.target.ref,
    ),
    "A stale accessibility reference must not be presented as current evidence.",
  );

  const modal = await clickByLabel(
    "https://flipkart.test/sync-modal",
    /open dialog/i,
  );
  assert.match(modal.after.text, /Dialog is open/);

  const loginRedirect = await clickByLabel(
    "https://flipkart.test/sync-protected",
    /continue/i,
  );
  assert.equal(loginRedirect.result.stateSync.navigationDetected, true);
  assert.equal(loginRedirect.after.url, "https://flipkart.test/sync-login");
  assert.match(loginRedirect.after.text, /Sign in required/);

  await page.goto("https://flipkart.test/product/iphone-18");

  const visualTestPage = await context.newPage();
  await visualTestPage.setContent(
    '<button id="visual-target" onclick="this.textContent=\'Activated\'">Activate target</button>',
  );
  const visualTestSession = { page: visualTestPage };
  const accessibleTestPage = await context.newPage();
  await accessibleTestPage.setContent(
    '<button onclick="this.textContent=\'Accessible activation\'">Activate by role</button><input aria-label="Search products" type="search"><input aria-label="Password" type="password">',
  );
  const accessibleClick = await mcpController.executeAction(
    { page: accessibleTestPage },
    {
      plan: { type: "click" },
      target: {
        ref: "e1",
        kind: "button",
        label: "Activate by role",
      },
      interactionStrategy: "accessibility",
    },
  );
  assert.match(accessibleClick.description, /accessible role and exact name/i);
  assert.equal(
    await accessibleTestPage
      .getByRole("button", {
        name: "Accessible activation",
        exact: true,
      })
      .count(),
    1,
  );
  const accessibleType = await mcpController.executeAction(
    { page: accessibleTestPage },
    {
      plan: { type: "type", value: "visual recovery query" },
      target: {
        ref: "e2",
        kind: "input",
        label: "Search products",
      },
      interactionStrategy: "accessibility",
    },
  );
  assert.match(accessibleType.description, /accessible role and exact name/i);
  assert.equal(
    await accessibleTestPage.getByRole("searchbox", {
      name: "Search products",
      exact: true,
    }).inputValue(),
    "visual recovery query",
  );
  const searchField = accessibleTestPage.getByRole("searchbox", {
    name: "Search products",
    exact: true,
  });
  await searchField.fill("");
  await searchField.focus();
  await mcpController.typeAtFocusedElement(
    { page: accessibleTestPage },
    { text: "coordinate recovery query" },
  );
  assert.equal(await searchField.inputValue(), "coordinate recovery query");
  const passwordField = accessibleTestPage.getByLabel("Password", {
    exact: true,
  });
  await passwordField.focus();
  await assert.rejects(
    mcpController.typeAtFocusedElement(
      { page: accessibleTestPage },
      { text: "must not be entered" },
    ),
    /cannot enter sensitive information/i,
  );
  await accessibleTestPage.close();
  const sensitiveMetadataPage = await context.newPage();
  await sensitiveMetadataPage.setContent(
    '<input aria-label="Search products" autocomplete="current-password" value="unchanged">',
  );
  await assert.rejects(
    mcpController.executeAction(
      { page: sensitiveMetadataPage },
      {
        plan: { type: "type", value: "must not be entered" },
        target: {
          ref: "e1",
          kind: "input",
          label: "Search products",
        },
        interactionStrategy: "accessibility",
      },
    ),
    /cannot enter credentials or payment information/i,
  );
  assert.equal(
    await sensitiveMetadataPage
      .getByRole("textbox", { name: "Search products", exact: true })
      .inputValue(),
    "unchanged",
  );
  await sensitiveMetadataPage.close();
  const ambiguousAccessiblePage = await context.newPage();
  await ambiguousAccessiblePage.setContent(
    "<button>Continue</button><button>Continue</button>",
  );
  await assert.rejects(
    mcpController.executeAction(
      { page: ambiguousAccessiblePage },
      {
        plan: { type: "click" },
        target: { kind: "button", label: "Continue" },
        interactionStrategy: "accessibility",
      },
    ),
    /exact button targets named/i,
  );
  assert.equal(
    await ambiguousAccessiblePage
      .getByRole("button", { name: "Continue", exact: true })
      .count(),
    2,
  );
  await ambiguousAccessiblePage.close();
  const viewportCapture = await mcpController.captureViewportScreenshot(
    visualTestSession,
  );
  assert(Buffer.isBuffer(viewportCapture.screenshotBuffer));
  assert(viewportCapture.screenshotBuffer.length > 0);
  assert.deepEqual(viewportCapture.viewport, visualTestPage.viewportSize());
  assert.deepEqual(
    viewportCapture.scrollPosition,
    await visualTestPage.evaluate(() => ({ x: scrollX, y: scrollY })),
  );
  assert.equal(viewportCapture.url, visualTestPage.url());
  const visualTargetBox = await visualTestPage
    .locator("#visual-target")
    .boundingBox();
  assert(visualTargetBox);
  await assert.rejects(
    mcpController.clickViewportCoordinates(visualTestSession, {
      x: visualTargetBox.x + visualTargetBox.width / 2,
      y: visualTargetBox.y + visualTargetBox.height / 2,
      expectedUrl: viewportCapture.url,
      expectedViewport: {
        width: viewportCapture.viewport.width + 1,
        height: viewportCapture.viewport.height,
      },
      expectedDevicePixelRatio: viewportCapture.devicePixelRatio,
    }),
    /page, viewport, or scroll position changed/i,
  );
  await assert.rejects(
    mcpController.clickViewportCoordinates(visualTestSession, {
      x: visualTargetBox.x + visualTargetBox.width / 2,
      y: visualTargetBox.y + visualTargetBox.height / 2,
      expectedUrl: viewportCapture.url,
      expectedViewport: viewportCapture.viewport,
      expectedScrollPosition: {
        x: viewportCapture.scrollPosition.x,
        y: viewportCapture.scrollPosition.y + 1,
      },
      expectedDevicePixelRatio: viewportCapture.devicePixelRatio,
    }),
    /page, viewport, or scroll position changed/i,
  );
  assert.equal(
    await visualTestPage.locator("#visual-target").textContent(),
    "Activate target",
  );
  await assert.rejects(
    mcpController.clickViewportCoordinates(visualTestSession, {
      x: 0,
      y: 0,
      expectedUrl: viewportCapture.url,
      expectedViewport: viewportCapture.viewport,
      expectedScrollPosition: viewportCapture.scrollPosition,
      expectedDevicePixelRatio: viewportCapture.devicePixelRatio,
      expectedTarget: { kind: "button", label: "Activate target" },
    }),
    /target moved after screenshot analysis/i,
  );
  const visualClick = await mcpController.clickViewportCoordinates(
    visualTestSession,
    {
      x: visualTargetBox.x + visualTargetBox.width / 2,
      y: visualTargetBox.y + visualTargetBox.height / 2,
      expectedUrl: viewportCapture.url,
      expectedViewport: viewportCapture.viewport,
      expectedScrollPosition: viewportCapture.scrollPosition,
      expectedDevicePixelRatio: viewportCapture.devicePixelRatio,
      expectedTarget: { kind: "button", label: "Activate target" },
    },
  );
  assert.equal(visualClick.success, true);
  assert.equal(
    await visualTestPage.locator("#visual-target").textContent(),
    "Activated",
  );
  await visualTestPage.close();

  const plans = [
    { action: "click", targetId: 0, answer: "Add the iPhone to the cart." },
    { action: "click", targetId: 1, answer: "Continue to payment." },
    { action: "click", targetId: 0, answer: "Submit payment." },
  ];
  let planIndex = 0;
  globalThis.fetch = async (url, request) => {
    if (String(url).endsWith("/api/ps")) {
      return new Response(
        JSON.stringify({
          models: [
            { name: "qwen3.5:4b", size: 1000, size_vram: 1000 },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    const body = JSON.parse(request.body);
    const prompt = body.messages?.find(({ role }) => role === "user")?.content;
    assert.match(prompt, /Buy iPhone 18 from Flipkart/i);
    assert.equal(body.think, false);
    assert.equal(body.stream, false);
    const plan = plans[planIndex++];
    return new Response(
      `${JSON.stringify({
        response: JSON.stringify(plan),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };

  const getPageSnapshot = async (options) => {
    return await mcpController.getPageSnapshot(mcpSession, options);
  };

  const approvalRequests = [];
  const taskResult = await aiEngine.runBrowserTask(
    "Buy iPhone 18 from Flipkart",
    {
      getPageSnapshot,
      getRuntimeDiagnostics: async () => ({
        status: "connected",
        connected: true,
        modelAvailable: true,
        baseUrl: "http://127.0.0.1:11434",
        model: "qwen3.5:4b",
        latencyMs: 1,
        checkedAt: new Date().toISOString(),
        loaded: true,
        keepAlive: "10m",
      }),
      executeAction: (request) =>
        mcpController.executeAction(mcpSession, request),
      requestPaymentApproval: async (details) => {
        approvalRequests.push(details);
        return false;
      },
      maxSteps: 5,
    },
  );

  assert.equal(taskResult.taskState, "READY_FOR_USER_ACTION");
  assert.equal(taskResult.pendingAction.type, "click");
  assert.equal(taskResult.actions.length, 2);
  assert.equal(planIndex, 3);
  assert.equal(approvalRequests.length, 0);
  assert.equal(await page.evaluate(() => window.paymentSubmitted), false);

  const uploadFilePath = path.join(mcpSession.outputDir, "test-upload.txt");
  await fs.writeFile(uploadFilePath, "user-selected test content", "utf8");
  await page.goto("https://flipkart.test/upload");
  const uploadPage = await mcpController.getPageSnapshot(mcpSession);
  const uploadControl = uploadPage.elements.find(
    ({ label }) => /upload document/i.test(label),
  );
  assert(uploadControl, "The file upload control should be available to the planner.");
  const uploadResult = await mcpController.executeAction(mcpSession, {
    plan: { type: "upload", paths: [uploadFilePath] },
    target: uploadControl,
  });
  assert.equal(uploadResult.success, true);
  await page.waitForFunction(() =>
    document.getElementById("upload-result")?.textContent.includes("test-upload.txt"),
  );

  await page.goto("https://flipkart.test/download");
  const downloadPage = await mcpController.getPageSnapshot(mcpSession);
  const downloadLink = downloadPage.elements.find(
    ({ label }) => /download report/i.test(label),
  );
  assert(downloadLink, "The download link should be available to the planner.");
  await mcpController.executeAction(mcpSession, {
    plan: { type: "click" },
    target: downloadLink,
  });
  const taskDownloads = await mcpController.getTaskDownloads(mcpSession);
  assert(
    taskDownloads.some(({ state }) => state === "completed"),
    "The browser download event should be recorded as completed.",
  );

  await page.goto("https://flipkart.test/popup-source");
  const popupSource = await mcpController.getPageSnapshot(mcpSession);
  const popupLink = popupSource.elements.find(
    ({ label }) => /open details/i.test(label),
  );
  assert(popupLink, "The popup link should be available to the planner.");
  await mcpController.executeAction(mcpSession, {
    plan: { type: "click" },
    target: popupLink,
  });
  const popupSnapshot = await mcpController.getPageSnapshot(mcpSession);
  assert.equal(popupSnapshot.url, "https://flipkart.test/popup");
  assert.match(popupSnapshot.text, /Popup details are open/);
  console.log(
    "Playwright MCP task loop, approval boundary, file upload/download, and popup tests passed",
  );
} finally {
  globalThis.fetch = originalFetch;
  await mcpController?.closeSession(mcpSession);
  await browser.close();
}
