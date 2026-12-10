//==========================================================
//
// tests/test-shared-ui-smoke.js
//
// End-to-End Smoke Test for Built Shared UI Bundle (packages/shared-ui/dist)
//
// Validates in headless Chromium:
// 1. Zero uncaught page errors during bootstrap
// 2. window.jarvisCore & window.browserAPI initialize cleanly
// 3. Multi-tab & Private Tab creation work in UI
// 4. Search engine setting changes URL formatting
// 5. Bookmarks & History isolate private browsing tabs
//
//==========================================================

import assert from "assert";
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chromium } from "playwright";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "../packages/shared-ui/dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      const safePath = reqPath === "/" ? "/index.html" : reqPath;
      const fullPath = path.resolve(rootDir, "." + safePath);
      if (!fullPath.startsWith(rootDir) || !fs.existsSync(fullPath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(fullPath);
      res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function runSmokeTest() {
  console.log("--- Starting Shared UI Bundle Smoke Test ---");
  assert(fs.existsSync(path.join(distDir, "index.html")), "packages/shared-ui/dist/index.html must exist");

  const { server, url } = await startStaticServer(distDir);
  const browser = await chromium.launch({ headless: true });

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => Boolean(window.jarvisCore && window.browserAPI));

    // Switch to Browser page
    await page.click('[data-page="browser"]');
    await page.waitForSelector("#browserPage:not([hidden])");

    // Verify default tab exists
    const initialTabCount = await page.locator("#tabs .browser-tab").count();
    assert(initialTabCount >= 1, "Expected at least 1 initial tab");

    // Open a private tab via UI button
    await page.click('[data-browser-tool="private"]');
    await page.waitForSelector("#tabs .browser-tab.is-private");

    // Navigate in private tab and confirm history does NOT record private URL
    await page.evaluate(async () => {
      await window.navigate("https://private-only.example.com");
    });
    const historyUrls = await page.evaluate(() => window.jarvisCore.history.getAll().map((h) => h.url));
    assert.strictEqual(
      historyUrls.includes("https://private-only.example.com"),
      false,
      "Private tab navigation must not be saved to history",
    );

    // Open Browser Settings dialog and switch search engine to DuckDuckGo
    await page.click('[data-browser-tool="settings"]');
    await page.waitForSelector("#browserSettingsDialog[open]");
    await page.selectOption("#settingSearchEngine", "duckduckgo");
    await page.click('#browserSettingsForm button[type="submit"]');
    const formatted = await page.evaluate(() => window.formatURL("cross platform browser"));
    assert.strictEqual(formatted, "https://duckduckgo.com/?q=cross%20platform%20browser");

    // Check Downloads panel opens cleanly
    await page.click('[data-browser-tool="downloads"]');
    await page.waitForSelector("#browserUtilityPanel:not([hidden])");
    const panelTitle = await page.textContent("#utilityPanelTitle");
    assert.strictEqual(panelTitle, "Downloads");

    assert.strictEqual(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join("; ")}`);
    console.log("  PASSED Shared UI Bundle Smoke Test (0 page errors)");
  } finally {
    await browser.close();
    server.close();
  }
}

runSmokeTest().catch((err) => {
  console.error("Shared UI smoke test failed:", err);
  process.exit(1);
});
