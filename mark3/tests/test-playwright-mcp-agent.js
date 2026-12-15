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
} = require("../main/playwright-mcp-controller.js");
const { chromium } = require("playwright");
const { default: aiEngine } = await import("../backend/aiEngine.js");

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

const browser = await chromium.launch({ headless: true });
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
  assert.match(
    (await mcpController.getPageSnapshot(mcpSession)).text,
    /iPhone 18/,
  );

  const plans = [
    { action: "click", targetId: 0, answer: "Add the iPhone to the cart." },
    { action: "click", targetId: 1, answer: "Continue to payment." },
    { action: "click", targetId: 0, answer: "Submit payment." },
  ];
  let planIndex = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    assert.match(body.prompt, /Buy iPhone 18 from Flipkart/i);
    const plan = plans[planIndex++];
    return new Response(
      `${JSON.stringify({
        response: JSON.stringify(plan),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };

  const getPageSnapshot = async () => {
    return await mcpController.getPageSnapshot(mcpSession);
  };

  const approvalRequests = [];
  const taskResult = await aiEngine.runBrowserTask(
    "Buy iPhone 18 from Flipkart",
    {
      getPageSnapshot,
      executeAction: (request) =>
        mcpController.executeAction(mcpSession, request),
      requestPaymentApproval: async (details) => {
        approvalRequests.push(details);
        return false;
      },
      maxSteps: 5,
    },
  );

  assert.equal(taskResult.paymentDeclined, true);
  assert.equal(taskResult.actions.length, 2);
  assert.equal(planIndex, 3);
  assert.deepEqual(approvalRequests, [
    {
      merchant: "flipkart.test",
      amount: "₹99,999",
      action: "Pay now",
    },
  ]);
  assert.equal(await page.evaluate(() => window.paymentSubmitted), false);
  console.log(
    "Playwright MCP task loop and payment-approval boundary tests passed",
  );
} finally {
  globalThis.fetch = originalFetch;
  await mcpController?.closeSession(mcpSession);
  await browser.close();
}
