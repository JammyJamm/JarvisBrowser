//==========================================================
//
// tests/test-shared-ui-smoke.js
//
// End-to-End Smoke Test for Built Shared UI Bundle (packages/shared-ui/dist)
//
// Validates in headless Chromium:
// 1. Zero uncaught page errors during bootstrap
// 2. window.jarvisCore & window.browserAPI initialize cleanly
// 3. The read-only page agent is discoverable in the web build
// 4. Multi-tab & Private Tab creation work in UI
// 5. Search engine setting changes URL formatting
// 6. Bookmarks & History isolate private browsing tabs
//
//==========================================================

import assert from "assert";
import http from "http";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { chromium } from "playwright";

globalThis.__jarvisValidationMarkInitialized?.();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, "../packages/shared-ui/dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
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

async function verifyPdfThumbnail(page) {
  const assetsDir = path.join(distDir, "assets");
  const files = fs.readdirSync(assetsDir);
  const pdfModule = files.find((name) => /^pdf-[\w-]+\.js$/.test(name));
  const pdfWorker = files.find((name) => /^pdf\.worker\.min-[\w-]+\.mjs$/.test(name));
  assert(pdfModule && pdfWorker, "The PDF.js preview module and worker should be in the built UI");
  const rendered = await page.evaluate(async ({ pdfModule, pdfWorker }) => {
    const pdfjs = await import(`/assets/${pdfModule}`);
    pdfjs.GlobalWorkerOptions.workerSrc = `/assets/${pdfWorker}`;
    const stream = "BT /F1 18 Tf 20 100 Td (My Doc thumbnail) Tj ET";
    const streamLength = new TextEncoder().encode(stream).length;
    const objects = [
      "<< /Type /Catalog /Pages 2 0 R >>",
      "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
      `<< /Length ${streamLength} >>\nstream\n${stream}\nendstream`,
      "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];
    let source = "%PDF-1.4\n";
    const offsets = [0];
    for (let index = 0; index < objects.length; index += 1) {
      offsets.push(new TextEncoder().encode(source).length);
      source += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
    }
    const xrefOffset = new TextEncoder().encode(source).length;
    source += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets.slice(1)) {
      source += `${String(offset).padStart(10, "0")} 00000 n \n`;
    }
    source += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
    const pdf = await pdfjs.getDocument({ data: new TextEncoder().encode(source) }).promise;
    const firstPage = await pdf.getPage(1);
    const viewport = firstPage.getViewport({ scale: 0.5 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await firstPage.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
    await pdf.destroy();
    return canvas.width === 100 && canvas.height === 100;
  }, { pdfModule, pdfWorker });
  assert.strictEqual(rendered, true, "PDF first-page thumbnail should render in Chromium");
}

async function runSmokeTest() {
  console.log("--- Starting Shared UI Bundle Smoke Test ---");
  assert(fs.existsSync(path.join(distDir, "index.html")), "packages/shared-ui/dist/index.html must exist");

  const startServer = () => startStaticServer(distDir);
  const { server, url } = globalThis.__jarvisMeasureValidation
    ? await globalThis.__jarvisMeasureValidation(
        "ui_test_server_initialization",
        startServer,
      )
    : await startServer();
  const browser = globalThis.__jarvisMeasureValidation
    ? await globalThis.__jarvisMeasureValidation("browser_initialization", () =>
        chromium.launch({ headless: true }),
      )
    : await chromium.launch({ headless: true });

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err.message));
    page.on("dialog", (dialog) => dialog.accept());
    await page.addInitScript(() => {
      const localNow = new Date();
      const dateKey = [
        localNow.getFullYear(),
        String(localNow.getMonth() + 1).padStart(2, "0"),
        String(localNow.getDate()).padStart(2, "0"),
      ].join("-");
      const nowMs = Date.now();
      if (sessionStorage.getItem("__testOfficeAutoStart") !== "true") {
        localStorage.setItem(
          "jarvis.office.attendance",
          JSON.stringify({
            [dateKey]: {
              date: dateKey,
              targetMinutes: 510,
              elapsedSeconds: 50000,
              sessions: [
                {
                  start: new Date(nowMs - 2 * 60 * 60 * 1000).toISOString(),
                  end: new Date(nowMs - 2 * 60 * 60 * 1000 + 20 * 60 * 1000).toISOString(),
                  durationSeconds: 9999,
                  active: false,
                },
                {
                  start: new Date(nowMs - 60000).toISOString(),
                  end: new Date(nowMs - 30000).toISOString(),
                  durationSeconds: 30,
                  active: true,
                },
              ],
            },
          }),
        );
      }
      window.__officeConfigSaves = [];
      window.officeTimerAPI = {
        getConfig: async () => ({
          success: true,
          exists: true,
          config: {
            officeNetworks: ["OPPO Reno6 5G"],
            defaultTargetMinutes: 510,
            autoStartOnOfficeNetwork: true,
          },
        }),
        saveConfig: async (config) => {
          window.__officeConfigSaves.push(config);
          return { success: true, config };
        },
        getDay: async () => ({ success: true, record: null }),
        saveDay: async () => ({ success: true }),
        getNetwork: async () => ({
          connected: true,
          type: "wifi",
          name: "CS-B5F-AP",
          ssid: "CS-B5F-AP",
          profile: "CS-B5F-AP",
          identifiers: ["CS-B5F-AP"],
        }),
        onNetworkChanged: () => () => {},
        onPowerEvent: () => () => {},
      };
      const records = [];
      window.financeKadanAPI = {
        list: async () => records.map((record) => ({ ...record })),
        add: async (record) => {
          const id = "test-kadan-1";
          records.push({ id, ...record });
          return id;
        },
        update: async (id, record) => {
          const index = records.findIndex((item) => item.id === id);
          records[index] = { id, ...record };
        },
        delete: async (id) => {
          const index = records.findIndex((item) => item.id === id);
          records.splice(index, 1);
        },
      };
      const myDocFolders = [{ id: "root", folderName: "My Doc" }];
      const myDocFiles = [];
      const myDocBytes = new Map();
      window.myDocumentsAPI = {
        listFolders: async () => myDocFolders.map((folder) => ({ ...folder })),
        listFiles: async () => myDocFiles.map((file) => ({ ...file })),
        createFolder: async (folderName) => {
          const folder = { id: `folder-${myDocFolders.length}`, folderName };
          myDocFolders.push(folder);
          return folder;
        },
        uploadFile: async (file) => {
          const record = {
            fileId: `file-${myDocFiles.length}`,
            fileName: file.fileName,
            fileType: file.fileType,
            fileSize: file.bytes.byteLength,
            folderId: file.folderId,
            folderName: myDocFolders.find((folder) => folder.id === file.folderId).folderName,
            uploadedAt: new Date().toISOString(),
          };
          myDocFiles.push(record);
          myDocBytes.set(record.fileId, Array.from(file.bytes));
          return record;
        },
        getFile: async (fileId) => {
          const record = myDocFiles.find((file) => file.fileId === fileId);
          return {
            bytes: new Uint8Array(myDocBytes.get(fileId) || []),
            fileType: record?.fileType || "application/octet-stream",
          };
        },
        onUploadProgress: () => () => {},
        downloadFile: async () => ({ cancelled: true }),
        deleteFile: async (fileId) => {
          const index = myDocFiles.findIndex((file) => file.fileId === fileId);
          myDocFiles.splice(index, 1);
          myDocBytes.delete(fileId);
        },
      };
      window.__taskRequests = [];
      window.__paymentApprovals = [];
      window.__clearConversationRequests = 0;
      window.__confirmCalls = [];
      window.confirm = (message) => {
        window.__confirmCalls.push(message);
        return true;
      };
      window.__agentTaskProgress = () => {};
      window.__paymentApprovalRequired = () => {};
      window.pageAgentAPI = {
        getConversationState: async () => ({
          messages: [],
        }),
        clearConversation: async () => {
          window.__clearConversationRequests += 1;
          return { state: { messages: [] }, warnings: [] };
        },
        getOllamaConfig: async () => ({
          baseUrl: "https://ollama.vpn.example",
          model: "qwen3.5:4b",
        }),
        checkOllama: async () => ({
          status: "connected",
          connected: true,
          modelAvailable: true,
          baseUrl: "https://ollama.vpn.example",
          model: "qwen3.5:4b",
          latencyMs: 18,
          checkedAt: new Date().toISOString(),
        }),
        runTask: (request) => {
          window.__taskRequests.push(request);
          if (request.command === "Test payment approval") {
            window.__paymentApprovalRequired({
              requestId: "test-payment-approval",
              taskId: request.taskId,
              merchant: "shop.example",
              amount: "$10.00",
              action: "Pay now",
              target: "Pay now",
              consequence: "This may charge $10.00 and submit a financial transaction.",
            });
            return new Promise((resolve) => {
              window.__resolvePaymentApproval = (approved) => resolve({
                success: true,
                paymentDeclined: !approved,
                reply: approved ? "Payment approved." : "Stopped before payment.",
              });
            });
          }
          return new Promise((resolve) => {
            window.__resolveTask = resolve;
          });
        },
        cancelTask: async () => {
          window.__resolveTask({
            success: true,
            cancelled: true,
            reply: "Stopped by user.",
          });
          return { success: true };
        },
        respondToPaymentApproval: async (_requestId, approved) => {
          window.__paymentApprovals.push(approved);
          window.__resolvePaymentApproval(approved);
          return { success: true };
        },
        onTaskProgress: (callback) => {
          window.__agentTaskProgress = callback;
          return () => {};
        },
        onPaymentApprovalRequired: (callback) => {
          window.__paymentApprovalRequired = callback;
          return () => {};
        },
      };
    });

    const waitForUi = async () => {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() =>
        Boolean(window.jarvisCore && window.browserAPI),
      );
    };
    if (globalThis.__jarvisMeasureValidation) {
      await globalThis.__jarvisMeasureValidation(
        "ui_bootstrap_readiness",
        waitForUi,
      );
    } else {
      await waitForUi();
    }
    await page.waitForFunction(() =>
      document
        .getElementById("statusbarOfficeElapsed")
        ?.title.includes("tracked"),
    );
    assert.strictEqual(
      await page.locator(".statusbar-office-timing").getAttribute("aria-label"),
      "Office timing",
    );
    assert.match(
      await page.locator(".statusbar-office-timing").innerText(),
      /Office\s+Start\s+.+Timer\s+00:21:\d{2}\s+End\s+.+/s,
    );
    const officeFooterBounds = await page.evaluate(() => {
      const footer = document.querySelector(".statusbar").getBoundingClientRect();
      const timing = document
        .querySelector(".statusbar-office-timing")
        .getBoundingClientRect();
      return { footerRight: footer.right, timingRight: timing.right };
    });
    assert(officeFooterBounds.timingRight <= officeFooterBounds.footerRight);
    await page.setViewportSize({ width: 390, height: 800 });
    const compactOfficeFooterBounds = await page.evaluate(() => {
      const footer = document.querySelector(".statusbar").getBoundingClientRect();
      const timing = document
        .querySelector(".statusbar-office-timing")
        .getBoundingClientRect();
      return { footerRight: footer.right, timingRight: timing.right };
    });
    assert(compactOfficeFooterBounds.timingRight <= compactOfficeFooterBounds.footerRight);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(() => {
      sessionStorage.setItem("__testOfficeAutoStart", "true");
      localStorage.removeItem("jarvis.office.attendance");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() =>
      Boolean(window.jarvisCore && window.browserAPI),
    );
    await page.waitForFunction(() => {
      const start = document.getElementById("statusbarOfficeStart")?.textContent;
      const elapsed = document.getElementById("statusbarOfficeElapsed")?.textContent;
      return start && start !== "--:--" && elapsed && elapsed !== "00:00:00";
    });
    assert(
      await page.evaluate(() =>
        window.__officeConfigSaves.some((config) =>
          config.officeNetworks.includes("CS-B5F-AP"),
        ),
      ),
      "The default office network should be migrated into a saved config that omitted it",
    );
    assert.notStrictEqual(
      await page.locator("#statusbarOfficeEnd").textContent(),
      "--:--",
      "Automatic office start should provide an estimated end time",
    );
    await page.evaluate(() =>
      sessionStorage.removeItem("__testOfficeAutoStart"),
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() =>
      Boolean(window.jarvisCore && window.browserAPI),
    );
    await page.waitForFunction(() =>
      document
        .getElementById("statusbarOfficeElapsed")
        ?.title.includes("tracked"),
    );
    await page.locator(".assistant-shortcut").click();
    await page.waitForFunction(
      () => !document.getElementById("browserAssistantPanel").hidden,
    );
    assert.strictEqual(
      await page.locator("#clearAgentHistoryBtn").getAttribute("aria-label"),
      "Clear conversation and history",
    );
    assert.strictEqual(
      await page.locator("#clearAgentHistoryBtn").getAttribute("title"),
      "Clear conversation and history",
    );
    assert.strictEqual(
      await page.evaluate(
        () =>
          document.getElementById("stopAgentTaskBtn").nextElementSibling?.id,
      ),
      "clearAgentHistoryBtn",
    );
    assert.strictEqual(await page.locator("#clearAgentHistoryBtn").isVisible(), true);
    await page.locator("#clearAgentHistoryBtn").click();
    await page.waitForFunction(() => window.__clearConversationRequests === 1);
    assert.match(
      await page.evaluate(() => window.__confirmCalls.at(-1)),
      /clear conversation and history/i,
    );
    assert.strictEqual(await page.locator(".agent-task-card").count(), 0);
    assert.match(await page.textContent("#statusText"), /Ready when you are/);
    console.log("Browser Agent clear-history UI regression passed");
    await page.locator("#closeBrowserAssistant").click();
    await page.waitForFunction(
      () => document.getElementById("browserAssistantPanel").hidden,
    );

    const themeSnapshot = () =>
      page.evaluate(() => ({
        theme: document.body.dataset.theme,
        colorScheme: getComputedStyle(document.body).colorScheme,
        background: getComputedStyle(document.body).backgroundColor,
        statusbar: getComputedStyle(document.querySelector(".statusbar")).backgroundColor,
        statusbarText: getComputedStyle(document.querySelector(".statusbar")).color,
        sidebar: getComputedStyle(document.querySelector(".sidebar")).backgroundColor,
        browserToolbar: getComputedStyle(
          document.querySelector(".browser-toolbar"),
        ).backgroundColor,
        browserAgent: getComputedStyle(
          document.getElementById("browserAssistantPanel"),
        ).backgroundColor,
      }));
    assert.deepStrictEqual(await themeSnapshot(), {
      theme: "dark",
      colorScheme: "dark",
      background: "rgb(33, 37, 43)",
      statusbar: "rgb(33, 37, 43)",
      statusbarText: "rgb(204, 204, 204)",
      sidebar: "rgb(24, 24, 24)",
      browserToolbar: "rgb(24, 24, 24)",
      browserAgent: "rgb(24, 24, 24)",
    });
    await page.locator('[data-action="toggle-theme"]').click();
    await page.waitForFunction(() => document.body.dataset.theme === "light");
    assert.deepStrictEqual(await themeSnapshot(), {
      theme: "light",
      colorScheme: "light",
      background: "rgb(243, 243, 243)",
      statusbar: "rgb(0, 122, 204)",
      statusbarText: "rgb(255, 255, 255)",
      sidebar: "rgb(243, 243, 243)",
      browserToolbar: "rgb(243, 243, 243)",
      browserAgent: "rgb(255, 255, 255)",
    });
    assert.strictEqual(
      await page.locator('[data-action="toggle-theme"]').getAttribute("aria-label"),
      "Switch to dark theme",
    );
    await page.locator('[data-action="toggle-theme"]').click();
    await page.waitForFunction(() => document.body.dataset.theme === "dark");
    await page.click('.nav-link[data-page="food"]');
    await page.waitForSelector("#foodPage:not([hidden])");
    const foodOption = page.locator(".food-today-recipe-option").first();
    assert.strictEqual(
      await foodOption.evaluate((option) => getComputedStyle(option).backgroundColor),
      "rgb(24, 24, 24)",
    );
    await page.locator('[data-action="toggle-theme"]').click();
    await page.waitForFunction(() => document.body.dataset.theme === "light");
    await page.waitForFunction(() =>
      getComputedStyle(document.querySelector(".food-today-recipe-option")).backgroundColor
        === "rgb(255, 255, 255)",
    );
    assert.strictEqual(
      await foodOption.evaluate((option) => getComputedStyle(option).backgroundColor),
      "rgb(255, 255, 255)",
    );
    await page.locator('[data-action="toggle-theme"]').click();
    await page.waitForFunction(() => document.body.dataset.theme === "dark");
    await page.click('.nav-link[data-page="browser"]');
    await page.waitForSelector("#browserPage:not([hidden])");
    await page.waitForFunction(
      () =>
        document.getElementById("ollamaConnectionStatus")?.dataset.state ===
        "connected",
    );
    assert.strictEqual(
      await page.locator("#ollamaConnectionStatus").evaluate(
        (status) => status.closest("#assistantLogsView") !== null,
      ),
      true,
    );
    assert.match(
      await page.locator("#ollamaConnectionDetails").textContent(),
      /ollama\.vpn\.example.*qwen3\.5:4b.*18 ms/,
    );
    assert.match(
      await page.locator("#ollamaConnectionLastResult").textContent(),
      /Last check.*model is available/i,
    );
    const compactLayout = await page.evaluate(() => {
      const timerTitle = document.querySelector(".office-timer-eyebrow");
      const timerValue = document.getElementById("officeTimerRemaining");
      return {
        tabsDisplay: getComputedStyle(document.getElementById("tabs")).display,
        workspacePaddingBottom: getComputedStyle(
          document.querySelector(".workspace"),
        ).paddingBottom,
        browserPageGap: getComputedStyle(
          document.getElementById("browserPage"),
        ).rowGap,
        timerText: timerValue.textContent,
        timerTitleTop: timerTitle.getBoundingClientRect().top,
        timerValueTop: timerValue.getBoundingClientRect().top,
      };
    });
    assert.strictEqual(compactLayout.tabsDisplay, "none");
    assert.strictEqual(compactLayout.workspacePaddingBottom, "0px");
    assert.strictEqual(compactLayout.browserPageGap, "0px");
    assert.doesNotMatch(compactLayout.timerText, /Goal met/i);
    assert(Math.abs(compactLayout.timerTitleTop - compactLayout.timerValueTop) < 4);

    await page.waitForSelector("#browserPage:not([hidden])");
    assert.strictEqual(await page.locator("#browserAssistantPanel").isHidden(), true);
    await page.locator('.nav-link[data-page="browser"]').click();
    await page.locator("#url").click();
    assert.strictEqual(await page.evaluate(() => document.activeElement?.id), "url");
    await page.locator("#url").fill("https://example.net");
    assert.strictEqual(await page.locator("#url").inputValue(), "https://example.net");

    await page.click('.nav-link[data-page="architecture"]');
    await page.waitForSelector("#architecturePage:not([hidden])");
    assert.strictEqual(await page.locator(".architecture-flow-step").count(), 6);
    assert.strictEqual(await page.locator(".architecture-outcome").count(), 4);
    assert.match(
      await page.textContent("#architecturePage"),
      /Playwright MCP|payment approval|Ollama/i,
    );
    await page.locator(".architecture-node").nth(1).locator("summary").click();
    assert.strictEqual(
      await page.locator(".architecture-node").nth(1).evaluate((node) => node.open),
      true,
    );
    assert.match(await page.locator(".architecture-node").nth(1).textContent(), /Ollama|next action/i);
    await page.click(".assistant-shortcut");
    await page.waitForFunction(() => !document.getElementById("browserAssistantPanel").hidden);
    await page.locator("#assistantLogsTab").click();
    assert.strictEqual(
      await page.locator("#ollamaConnectionStatus").isVisible(),
      true,
    );
    await page.locator("#assistantLiveTab").click();
    await page.locator("#cmd").click();
    assert.strictEqual(await page.evaluate(() => document.activeElement?.id), "cmd");
    await page.locator("#cmd").fill("Test browser assistant input");
    assert.strictEqual(await page.locator("#cmd").inputValue(), "Test browser assistant input");
    await page.locator("#cmd").fill("Add this product to the cart");
    await page.locator("#submitCmdBtn").click();
    await page.waitForFunction(() => window.__taskRequests.length === 1);
    assert.strictEqual(await page.locator("#agentTaskTimer").isVisible(), true);
    assert.match(await page.textContent("#agentTaskTimer"), /^\d{2}:\d{2}$/);
    assert.doesNotMatch(await page.textContent("#statusText"), /Elapsed/i);
    const statusLineRects = await page.evaluate(() => ({
      status: document.getElementById("statusText").getBoundingClientRect(),
      timer: document.getElementById("agentTaskTimer").getBoundingClientRect(),
    }));
    assert(Math.abs(statusLineRects.status.top - statusLineRects.timer.top) < 4);
    assert.strictEqual(await page.locator(".agent-task-card").count(), 1);
    assert.strictEqual(await page.locator(".agent-plan-card").count(), 0);
    assert.match(await page.textContent("#statusText"), /Working on your browser task/i);
    await page.evaluate(() => {
      const taskId = window.__taskRequests[0].taskId;
      window.__agentTaskProgress({
        taskId,
        state: "ollama_health",
        status: "connected",
        baseUrl: "https://ollama.vpn.example",
        model: "qwen3.5:4b",
        latencyMs: 18,
        checkedAt: new Date().toISOString(),
      });
      window.__agentTaskProgress({
        taskId,
        step: 1,
        state: "planned",
        message: "Planned: Click “Add to cart”.",
      });
      window.__agentTaskProgress({
        taskId,
        step: 1,
        attempt: 1,
        stage: "llm_generation",
        phase: "started",
        state: "trace",
      });
      window.__agentTaskProgress({
        taskId,
        step: 1,
        attempt: 1,
        stage: "llm_generation",
        phase: "metrics",
        model: "qwen3.5:4b",
        promptTokens: 123,
        generatedTokens: 22,
        tokensPerSecond: 11,
        state: "trace",
      });
      window.__agentTaskProgress({
        taskId,
        step: 1,
        attempt: 1,
        stage: "llm_generation",
        phase: "completed",
        elapsedMs: 42,
        outcome: "success",
        state: "trace",
      });
      window.__agentTaskProgress({
        taskId,
        step: 1,
        stage: "ollama_runtime",
        phase: "started",
        state: "trace",
      });
      window.__agentTaskProgress({
        taskId,
        step: 1,
        stage: "ollama_runtime",
        phase: "metrics",
        model: "qwen3.5:4b",
        loaded: true,
        keepAlive: "10m",
        accelerator: "GPU VRAM allocated: 1024 bytes",
        state: "trace",
      });
      window.__agentTaskProgress({
        taskId,
        step: 1,
        stage: "ollama_runtime",
        phase: "completed",
        elapsedMs: 4,
        outcome: "success",
        state: "trace",
      });
      window.__agentTaskProgress({
        taskId,
        state: "ocr_running",
        message: "Reading the visible page with local OCR.",
      });
      window.__agentTaskProgress({
        taskId,
        state: "ocr_used",
        message: "Local OCR text was added to the task context.",
      });
    });
    assert.strictEqual(
      await page.locator(".agent-task-steps li[data-state='planned']").count(),
      1,
    );
    assert.match(
      await page.locator(".agent-task-trace").textContent(),
      /LLM response: 42 ms · qwen3\.5:4b · 123 prompt \/ 22 generated tokens/,
    );
    assert.match(
      await page.locator(".agent-task-trace").textContent(),
      /Ollama runtime: 4 ms · qwen3\.5:4b loaded · keep-alive 10m · GPU VRAM allocated: 1024 bytes/,
    );
    assert.match(
      await page.locator(".agent-task-steps li[data-state='planned']").evaluate(
        (item) => getComputedStyle(item, "::before").content,
      ),
      /⏸/,
    );
    await page.evaluate(() => {
      const taskId = window.__taskRequests[0].taskId;
      window.__agentTaskProgress({
        taskId,
        state: "step_complete",
        step: 1,
        message: "Added the product to the cart.",
      });
      window.__resolveTask({
        success: true,
        reply: "The product is in the cart.",
        actions: [{ action: "click", target: "Add to cart" }],
      });
    });
    await page.waitForFunction(() =>
      document.querySelector(".agent-task-card")?.textContent.includes("The product is in the cart."),
    );
    assert.strictEqual(await page.locator(".agent-task-progress").first().isHidden(), true);
    assert.doesNotMatch(
      await page.locator(".agent-task-card").first().textContent(),
      /Task complete|Current task performance|completion score/i,
    );
    assert.match(await page.textContent("#agentTaskTimer"), /^\d{2}:\d{2}$/);
    assert.match(await page.textContent(".agent-task-steps"), /Added the product to the cart/);
    assert.match(await page.textContent(".agent-task-steps"), /Local OCR text was added/);
    assert.strictEqual(
      await page.locator(".agent-task-steps li[data-state='complete']").count(),
      1,
    );
    assert.match(
      await page.locator(".agent-task-steps li[data-state='complete']").evaluate(
        (item) => getComputedStyle(item, "::before").content,
      ),
      /✓/,
    );

    await page.locator("#cmd").fill("Test payment approval");
    await page.locator("#submitCmdBtn").click();
    await page.waitForFunction(
      () => !document.getElementById("paymentApprovalPanel").hidden,
    );
    assert.strictEqual(
      await page.textContent("#paymentApprovalMerchant"),
      "shop.example",
    );
    assert.strictEqual(await page.textContent("#paymentApprovalAmount"), "$10.00");
    assert.strictEqual(await page.textContent("#paymentApprovalTarget"), "Pay now");
    assert.match(
      await page.textContent("#paymentApprovalConsequence"),
      /charge \$10\.00/,
    );
    await page.locator("#denyPaymentButton").click();
    await page.waitForFunction(() => window.__paymentApprovals.length === 1);
    assert.strictEqual(
      await page.locator(".agent-task-card").nth(1).locator(".agent-task-result").textContent(),
      "Stopped before payment.",
    );

    await page.locator("#cmd").fill("Test cancellation");
    await page.locator("#submitCmdBtn").click();
    await page.waitForFunction(() => window.__taskRequests.length === 3);
    assert.strictEqual(await page.locator("#stopAgentTaskBtn").isVisible(), true);
    await page.locator("#stopAgentTaskBtn").click();
    await page.waitForFunction(() =>
      document.querySelector(".agent-task-card:nth-child(3)")?.textContent.includes("Stopped by user."),
    );
    assert.strictEqual(await page.locator("#stopAgentTaskBtn").isHidden(), true);

    await page.locator("#cmd").fill("");
    await page.locator("#closeBrowserAssistant").click();
    await page.click('.nav-link[data-page="architecture"]');
    await page.waitForSelector("#architecturePage:not([hidden])");
    await page.evaluate(() => {
      window.dispatchEvent(
        new CustomEvent("jarvis:architecture-condition", {
          detail: {
            state: "executing",
            step: 4,
            branch: "yes",
            message: "Browser interaction authorized · automatic execution.",
          },
        }),
      );
    });
    assert.strictEqual(
      await page.locator('.architecture-flow-step[data-flow-step="4"]').getAttribute("data-state"),
      "active",
    );
    assert.strictEqual(
      await page.locator('[data-condition-branch="yes"]').getAttribute("data-state"),
      "active",
    );
    await page.evaluate(() => {
      window.dispatchEvent(
        new CustomEvent("jarvis:architecture-condition", {
          detail: {
            state: "answer",
            step: 6,
            branch: "no",
            message: "Answer-only request · browser execution is skipped.",
          },
        }),
      );
    });
    assert.strictEqual(
      await page.locator('.architecture-flow-step[data-flow-step="4"]').getAttribute("data-state"),
      "skipped",
    );
    assert.strictEqual(
      await page.locator('[data-condition-branch="no"]').getAttribute("data-state"),
      "active",
    );
    assert.match(await page.textContent("#architectureConditionStatus"), /Answer-only request/);
    await page.evaluate(() => {
      window.dispatchEvent(
        new CustomEvent("jarvis:agent-activity", {
          detail: {
            message: "Browser action failed",
            state: "error",
            source: "Browser Agent",
            timestamp: Date.now(),
          },
        }),
      );
    });
    assert.match(await page.textContent("#architectureActivityList"), /Browser action failed/);
    await page.click("#architectureClearActivity");
    assert.match(await page.textContent("#architectureActivityList"), /activity will appear here/i);

    await page.click('.nav-link[data-page="finance"]');
    await page.waitForFunction(
      () => document.getElementById("financeKadanStatus").textContent === "Synced with Firebase.",
    );
    await page.fill('#financeKadanForm input[name="username"]', "Asha");
    await page.fill('#financeKadanForm input[name="amount"]', "100.25");
    await page.click('#financeKadanForm button[type="submit"]');
    await page.waitForFunction(
      () => document.querySelector("#financeKadanList [data-finance-kadan-edit]"),
    );
    assert.strictEqual(
      (await page.textContent("#financeKadanTotal")).replace(/[^\d.]/g, ""),
      "100.25",
    );

    await page.click('[data-finance-kadan-edit="test-kadan-1"]');
    await page.fill('#financeKadanForm input[name="amount"]', "125.50");
    await page.click('#financeKadanForm button[type="submit"]');
    await page.waitForFunction(
      () => document.querySelector("#financeKadanList")?.textContent.includes("$125.50"),
    );
    assert.strictEqual(
      (await page.textContent("#financeKadanTotal")).replace(/[^\d.]/g, ""),
      "125.50",
    );

    await page.click('[data-finance-kadan-delete="test-kadan-1"]');
    await page.waitForFunction(
      () => document.querySelector("#financeKadanList [data-finance-kadan-delete]") === null,
    );
    assert.strictEqual(
      (await page.textContent("#financeKadanTotal")).replace(/[^\d.]/g, ""),
      "0.00",
    );

    await page.click('.nav-link[data-page="food"]');
    await page.waitForSelector("#foodPage:not([hidden])");
    assert.strictEqual(await page.locator(".food-hero").count(), 0);
    assert.strictEqual(await page.locator(".food-category-nav a").count(), 2);
    assert.strictEqual(await page.locator("#foodProteinPanel").count(), 0);
    assert.strictEqual(await page.getByRole("heading", { name: "Protein by meal" }).count(), 0);
    assert.strictEqual(await page.locator("#foodTodayPlanSection").count(), 1);
    assert.strictEqual(await page.locator("#todayDinnerChoices").count(), 0);
    assert.strictEqual(await page.locator("#foodTodayPlanSection .food-meal-date").count(), 0);
    assert.strictEqual(await page.locator("#foodTodayDateLabel").count(), 0);
    assert.deepStrictEqual(
      await page.locator(".food-today-recipe-list").evaluateAll((lists) =>
        lists.map((list) => ({
          count: list.querySelectorAll("[data-today-meal-choice]").length,
          overflowX: getComputedStyle(list).overflowX,
          flexWrap: getComputedStyle(list).flexWrap,
        })),
      ),
      [
        { count: 7, overflowX: "auto", flexWrap: "nowrap" },
        { count: 7, overflowX: "auto", flexWrap: "nowrap" },
      ],
    );
    assert.deepStrictEqual(
      await page.locator(".food-today-recipe-list").evaluateAll((lists) =>
        lists.map((list) => list.scrollWidth > list.clientWidth),
      ),
      [true, true],
    );
    assert.strictEqual(
      await page.evaluate(() => {
        const todaySection = document.getElementById("foodTodayPlanSection");
        const categoryNav = document.querySelector(".food-category-nav");
        return Boolean(
          todaySection.compareDocumentPosition(categoryNav) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        );
      }),
      true,
    );
    await page.waitForFunction(
      () => document.querySelectorAll("#foodAvailableOther .available-food-option").length === 3,
    );
    assert.strictEqual(await page.locator("#foodAvailableFruits .available-food-option").count(), 5);
    assert.strictEqual(await page.locator("#foodAvailableVegetables .available-food-option").count(), 5);
    assert.strictEqual(await page.locator("#foodAvailableOther .available-food-option").count(), 3);
    const todayBreakfastRecipe = page.locator(
      "#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-accordion[data-meal='breakfast']",
    );
    const todayRecipeProtein = await todayBreakfastRecipe.getAttribute(
      "data-protein-grams",
    );
    const todayDinnerRecipe = page.locator(
      "#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-accordion[data-meal='dinner']",
    );
    const todayDinnerProtein = await todayDinnerRecipe.getAttribute(
      "data-protein-grams",
    );
    const todaySnackRecipe = page.locator(
      "#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-accordion[data-meal='snack']",
    );
    const todaySnackProtein = await todaySnackRecipe.getAttribute(
      "data-protein-grams",
    );
    assert.ok(Number(todayRecipeProtein) > 0);
    assert.ok(Number(todaySnackProtein) > 0);
    assert.ok(Number(todayDinnerProtein) > 0);
    assert.strictEqual(await page.locator("[data-meal-form]").count(), 0);
    assert.strictEqual(await page.locator("#breakfastFoods, #dinnerFoods").count(), 0);
    assert.strictEqual(
      await page.getAttribute("#todayProteinPieChart", "data-total"),
      String(Number(todayRecipeProtein) + Number(todaySnackProtein) + Number(todayDinnerProtein)),
    );
    assert.match(await page.getAttribute("#todayProteinPieChart", "style"), /--food-protein-breakfast/);
    assert.match(await page.getAttribute("#todayProteinPieChart", "style"), /--food-protein-snack/);
    assert.strictEqual(
      await page.textContent("#todayProteinBreakfast"),
      todayRecipeProtein,
    );
    assert.strictEqual(await page.textContent("#todayProteinSnack"), todaySnackProtein);
    assert.strictEqual(await page.textContent("#todayProteinDinner"), todayDinnerProtein);

    await page.click('[data-add-available-food="bananas"]');
    assert.match(await page.textContent("#availableFruits"), /Bananas/);
    assert.match(await page.textContent("#availableFruits"), /1 count/);
    assert.strictEqual(await page.textContent("#foodProduceCount"), "1 item");
    await page.click('[data-add-available-food="bananas"]');
    assert.match(await page.textContent("#availableFruits"), /2 count/);
    await page.click("[data-remove-produce]");
    assert.strictEqual(await page.textContent("#foodProduceCount"), "0 items");

    await page.click('[data-add-available-food="curd"]');
    assert.match(await page.textContent("#availableOtherFoods"), /Curd/);
    assert.match(await page.textContent("#availableOtherFoods"), /0\.5 kg/);
    await page.click('[data-add-available-food="eggs"]');
    assert.match(await page.textContent("#availableOtherFoods"), /6 count/);
    await page.click('[data-add-available-food="paneer"]');
    assert.match(await page.textContent("#availableOtherFoods"), /0\.25 kg/);
    for (let index = 0; index < 3; index += 1) {
      await page.click("[data-remove-produce]");
    }
    assert.strictEqual(await page.textContent("#foodProduceCount"), "0 items");

    const expectedBreakfastDates = await page.evaluate(() => {
      const monday = new Date();
      monday.setHours(0, 0, 0, 0);
      monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
      return Array.from({ length: 7 }, (_, index) => {
        const date = new Date(monday);
        date.setDate(monday.getDate() + index);
        const month = String(date.getMonth() + 1).padStart(2, "0");
        const day = String(date.getDate()).padStart(2, "0");
        return `${date.getFullYear()}-${month}-${day}`;
      });
    });
    await page.waitForFunction(
      () => document.querySelectorAll("#breakfastWeekPlan .food-day-plan").length === 7,
    );
    assert.strictEqual(
      await page.locator("#breakfastWeekPlan .food-recipe-accordion").count(),
      21,
    );
    assert.match(await page.locator("#breakfastFoodPlan > summary").innerText(), /Food plan/);
    assert.deepStrictEqual(
      await page.locator("#breakfastWeekPlan .food-day-plan").evaluateAll((cards) =>
        cards.map((card) => card.dataset.date),
      ),
      expectedBreakfastDates,
    );
    assert.strictEqual(await page.locator("#generateBreakfastWeekBtn").count(), 0);
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-day-plan")
        .evaluateAll((days) =>
          days.map((day) => Number(day.dataset.proteinGrams)),
        ),
      [32, 42, 30, 43, 33, 42, 49],
    );
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-accordion[data-meal='breakfast'] .food-recipe-heading strong")
        .allTextContents(),
      [
        "Banana & Curd Breakfast Bowl",
        "Spinach & Tomato Egg Scramble",
        "Mango Curd Smoothie Bowl",
        "Paneer & Spinach Skillet",
        "Apple & Strawberry Curd Bowl",
        "Broccoli & Egg Breakfast Skillet",
        "Carrot Paneer Breakfast Hash",
      ],
    );
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-accordion[data-meal='snack'] .food-recipe-heading strong")
        .allTextContents(),
      [
        "Apple & Curd Mini Bowl",
        "Strawberry Paneer Bites",
        "Banana & Curd Snack Cup",
        "Egg & Tomato Snack Cup",
        "Mango Curd Snack Bowl",
        "Carrot Paneer Snack Sticks",
        "Broccoli Egg Bites",
      ],
    );
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-accordion[data-meal='dinner'] .food-recipe-heading strong")
        .allTextContents(),
      [
        "Paneer, Spinach & Tomato Skillet",
        "Broccoli & Egg Dinner Bowl",
        "Carrot Paneer Curry Bowl",
        "Spinach Tomato Egg Curry",
        "Paneer & Broccoli Skillet",
        "Egg & Carrot Veggie Pan",
        "Paneer & Spinach Curd Bowl",
      ],
    );
    const expectedMealPlanDateLabels = await page.evaluate((dates) => {
      const dateFormatter = new Intl.DateTimeFormat(undefined, {
        weekday: "long",
        month: "short",
        day: "numeric",
      });
      return dates.map((dateKey) => {
        const [year, month, day] = dateKey.split("-").map(Number);
        return dateFormatter.format(new Date(year, month - 1, day));
      });
    }, expectedBreakfastDates);
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-day-date")
        .allTextContents(),
      expectedMealPlanDateLabels,
    );
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-accordion[data-meal='breakfast']")
        .evaluateAll((meals) =>
          meals.map((meal) => Number(meal.dataset.proteinGrams)),
        ),
      [7, 14, 7, 20, 6, 16, 21],
    );
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-accordion[data-meal='dinner']")
        .evaluateAll((meals) =>
          meals.map((meal) => Number(meal.dataset.proteinGrams)),
        ),
      [21, 18, 18, 16, 22, 16, 20],
    );
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-accordion[data-meal='snack']")
        .evaluateAll((meals) =>
          meals.map((meal) => Number(meal.dataset.proteinGrams)),
        ),
      [4, 10, 5, 7, 5, 10, 8],
    );
    const mealProteinChipColors = await page
      .locator(
        "#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-meal-chip",
      )
      .evaluateAll((chips) =>
        chips.map((chip) => getComputedStyle(chip).backgroundColor),
      );
    assert.strictEqual(new Set(mealProteinChipColors).size, 3);
    const todayMealChips = await page
      .locator("#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-meal-chip")
      .allTextContents();
    assert.match(todayMealChips[0], /^Breakfast · ~\d+ g p$/);
    assert.match(todayMealChips[1], /^Snack · ~\d+ g p$/);
    assert.match(todayMealChips[2], /^Dinner · ~\d+ g p$/);
    assert.deepStrictEqual(
      await page
        .locator("#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-meal-icon")
        .evaluateAll((icons) => icons.map((icon) => icon.getAttribute("aria-label"))),
      ["Breakfast", "Snack", "Dinner"],
    );
    assert.strictEqual(
      await page
        .locator("#breakfastWeekPlan .food-recipe-heading strong")
        .first()
        .evaluate((title) => getComputedStyle(title).whiteSpace),
      "nowrap",
    );
    assert.match(await page.textContent("#breakfastWeekPlan"), /Banana & Curd Breakfast Bowl/);
    assert.match(await page.textContent("#breakfastWeekPlan"), /Carrot Paneer Breakfast Hash/);
    assert.match(await page.textContent("#breakfastWeekPlan"), /Paneer, Spinach & Tomato Skillet/);
    assert.match(await page.textContent("#breakfastWeekPlan"), /Paneer & Spinach Curd Bowl/);
    assert.strictEqual(await page.locator("#breakfastWeekPlan .food-recipe-food-icon[role='img']").count(), 57);
    assert.strictEqual(await page.locator("#breakfastWeekPlan .food-recipe-accordion[open]").count(), 1);
    assert.strictEqual(await page.locator("#breakfastWeekPlan .food-recipe-chevron").count(), 0);
    assert.match(
      await page.locator("#breakfastWeekPlan .food-recipe-accordion[open] .food-recipe-method-title").innerText(),
      /How to cook/,
    );
    assert.match(await page.textContent("#breakfastWeekRange"), /–/);
    const firstBreakfastPlan = page.locator(
      `#breakfastWeekPlan .food-day-plan[data-date="${expectedBreakfastDates[0]}"]`,
    );
    const firstBreakfastMeal = firstBreakfastPlan.locator(
      ".food-recipe-accordion[data-meal='breakfast']",
    );
    await firstBreakfastMeal.locator("summary").click();
    assert.strictEqual(await firstBreakfastMeal.evaluate((details) => details.open), true);
    assert.strictEqual(
      await firstBreakfastMeal.locator(".food-recipe-ingredient").count(),
      3,
    );
    assert.match(await firstBreakfastMeal.textContent(), /How to cook/);
    const firstDinnerMeal = firstBreakfastPlan.locator(
      ".food-recipe-accordion[data-meal='dinner']",
    );
    await firstDinnerMeal.locator("summary").click();
    assert.strictEqual(await firstDinnerMeal.evaluate((details) => details.open), true);
    assert.match(await firstDinnerMeal.textContent(), /How to cook/);
    const firstSnackMeal = firstBreakfastPlan.locator(
      ".food-recipe-accordion[data-meal='snack']",
    );
    await firstSnackMeal.locator("summary").click();
    assert.strictEqual(await firstSnackMeal.evaluate((details) => details.open), true);
    assert.match(await firstSnackMeal.textContent(), /How to cook/);
    await page.locator("#breakfastFoodPlan > summary").click();
    assert.strictEqual(await page.locator("#breakfastFoodPlan").evaluate((details) => details.open), false);
    await page.locator("#breakfastFoodPlan > summary").click();
    assert.strictEqual(await page.locator("#breakfastFoodPlan").evaluate((details) => details.open), true);

    const currentSnackIndex = Number(
      await page
        .locator("#todaySnackChoices [aria-pressed='true']")
        .getAttribute("data-recipe-index"),
    );
    const nextSnackIndex = (currentSnackIndex + 1) % 7;
    const nextSnackChoice = page.locator(
      `#todaySnackChoices [data-recipe-index="${nextSnackIndex}"]`,
    );
    const selectedSnackName = await nextSnackChoice
      .locator(".food-today-recipe-name")
      .textContent();
    const selectedSnackProtein = await nextSnackChoice.getAttribute(
      "data-protein-grams",
    );
    await nextSnackChoice.click();
    assert.strictEqual(await nextSnackChoice.getAttribute("aria-pressed"), "true");
    assert.strictEqual(
      await page.locator("#breakfastWeekPlan .food-day-plan[data-today='true'] .food-recipe-accordion[data-meal='snack'] .food-recipe-heading strong").textContent(),
      selectedSnackName,
    );
    assert.strictEqual(
      await page.textContent("#todayProteinSnack"),
      selectedSnackProtein,
    );
    assert.strictEqual(
      await page.getAttribute("#todayProteinPieChart", "data-total"),
      String(
        Number(await page.textContent("#todayProteinBreakfast")) +
          Number(selectedSnackProtein) +
          Number(await page.textContent("#todayProteinDinner")),
      ),
    );
    assert.match(await page.textContent("#foodStatus"), /Snack plan selected/);
    const savedSnackPlan = await page.evaluate(() => {
      const date = new Date();
      const dateKey = [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0"),
      ].join("-");
      return JSON.parse(localStorage.getItem("jarvis.food.meals"))[dateKey].snack;
    });
    assert.deepStrictEqual(savedSnackPlan, {
      foods: selectedSnackName,
      protein: Number(selectedSnackProtein),
      isSaved: true,
    });

    await page.fill("#produceName", "Spinach");
    assert.strictEqual(await page.inputValue("#produceType"), "vegetable");
    assert.strictEqual(await page.inputValue("#produceUnit"), "kg");
    assert.strictEqual(await page.inputValue("#produceQuantity"), "0.25");
    await page.fill("#produceName", "Apples");
    assert.strictEqual(await page.inputValue("#produceType"), "fruit");
    assert.strictEqual(await page.inputValue("#produceUnit"), "count");
    await page.fill("#produceName", "Curd");
    assert.strictEqual(await page.inputValue("#produceType"), "other");
    assert.strictEqual(await page.inputValue("#produceUnit"), "kg");
    assert.strictEqual(await page.inputValue("#produceQuantity"), "0.5");
    await page.fill("#produceName", "Apples");
    await page.fill("#produceQuantity", "3");
    await page.click('#produceForm button[type="submit"]');
    assert.strictEqual(await page.textContent("#foodProduceCount"), "1 item");
    assert.match(await page.textContent("#availableFruits"), /Apples/);
    assert.match(await page.textContent("#availableFruits"), /3 count/);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileFoodLayout = await page.evaluate(() => {
      const foodPage = document.getElementById("foodPage");
      return {
        scrollWidth: foodPage.scrollWidth,
        clientWidth: foodPage.clientWidth,
        categoryScroller: getComputedStyle(document.querySelector(".food-category-nav")).overflowX,
      };
    });
    assert(mobileFoodLayout.scrollWidth <= mobileFoodLayout.clientWidth + 1, "Food page should not overflow horizontally on mobile");
    assert.strictEqual(mobileFoodLayout.categoryScroller, "auto");
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.click('[data-page="agent"]');
    await page.waitForFunction(() =>
      !document.getElementById("browserPage").hidden &&
      !document.getElementById("browserAssistantPanel").hidden,
    );
    assert.strictEqual(await page.getAttribute('[data-page="agent"]', "aria-current"), "page");
    const assistantResizer = page.locator("#browserAssistantResizer");
    assert.strictEqual(await assistantResizer.getAttribute("role"), "separator");
    assert.strictEqual(await assistantResizer.isVisible(), true);
    const initialBrowserWidth = await page.locator("#browser").evaluate(
      (browserPane) => browserPane.getBoundingClientRect().width,
    );
    const initialAssistantWidth = await page
      .locator("#browserAssistantPanel")
      .evaluate((panel) => panel.getBoundingClientRect().width);
    const resizerBounds = await assistantResizer.boundingBox();
    await page.mouse.move(
      resizerBounds.x + resizerBounds.width / 2,
      resizerBounds.y + 100,
    );
    await page.mouse.down();
    await page.mouse.move(
      resizerBounds.x + resizerBounds.width / 2 + 60,
      resizerBounds.y + 100,
    );
    await page.mouse.up();
    const resizedBrowserWidth = await page.locator("#browser").evaluate(
      (browserPane) => browserPane.getBoundingClientRect().width,
    );
    assert(
      resizedBrowserWidth >= initialBrowserWidth + 50,
      "Dragging the divider should expand the website viewport",
    );
    assert(
      Number(await assistantResizer.getAttribute("aria-valuenow")) <=
        initialAssistantWidth - 50,
      "Dragging the divider should reduce the Browser Agent panel width",
    );

    await page.setViewportSize({ width: 722, height: 800 });
    const mobileAgentLayout = await page.evaluate(() => {
      const browser = document.getElementById("browser");
      const panel = document.getElementById("browserAssistantPanel");
      const layout = document.getElementById("layout");
      return {
        browserDisplay: getComputedStyle(browser).display,
        browserRect: browser.getBoundingClientRect().toJSON(),
        panelRect: panel.getBoundingClientRect().toJSON(),
        layoutRect: layout.getBoundingClientRect().toJSON(),
        browserPagePaddingBottom: parseFloat(getComputedStyle(document.querySelector(".browser-page")).paddingBottom),
      };
    });
    assert.notStrictEqual(mobileAgentLayout.browserDisplay, "none");
    assert(mobileAgentLayout.browserRect.width > 0, "The website stays visible to the left of the agent");
    assert(mobileAgentLayout.panelRect.width > 0);
    assert(mobileAgentLayout.browserRect.left < mobileAgentLayout.panelRect.left);
    assert(mobileAgentLayout.panelRect.right <= mobileAgentLayout.layoutRect.right + 1);
    assert(mobileAgentLayout.browserPagePaddingBottom >= 72, "Browser content clears the fixed bottom navigation");
    await page.setViewportSize({ width: 1280, height: 800 });

    // Switch to Browser page
    await page.click('[data-page="browser"]');
    await page.waitForSelector("#browserPage:not([hidden])");
    await page.click("#browserCaptureButton");
    await page.waitForSelector("#captureOcrPanel:not([hidden])");
    assert.match(await page.textContent(".capture-ocr-footer"), /OCR runs locally/);
    assert.match(await page.textContent("#captureFooterStatus"), /Ready/);
    assert.strictEqual(await page.isHidden("#captureCancelBtn"), true);

    // Verify default tab exists
    const initialTabCount = await page.locator("#tabs .browser-tab").count();
    assert(initialTabCount >= 1, "Expected at least 1 initial tab");

    // Open a private tab via UI button
    await page.click('[data-browser-tool="private"]');
    await page.waitForFunction(
      () => Boolean(document.querySelector("#tabs .browser-tab.is-private")),
    );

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

    // Check Find-in-Page bar toggles cleanly
    await page.click("#browserFindButton");
    await page.waitForSelector("#browserFindBar:not([hidden])");
    await page.click("#browserFindCloseBtn");
    await page.waitForSelector("#browserFindBar[hidden]", { state: "attached" });

    await page.click('.nav-link[data-page="projects"]');
    await page.waitForSelector("#projectAuthForm:not([hidden])");
    assert.strictEqual(await page.isVisible("#projectBrowserPage"), true);
    assert.strictEqual(await page.isVisible("#projectAuthEmail"), true);

    await page.waitForFunction(
      () => document.querySelector("#myDocCard")?.dataset.initialized === "true",
    );
    await page.waitForFunction(
      () => document.getElementById("myDocUploadButton")?.disabled === false,
    );
    assert.strictEqual(await page.isVisible("#myDocCard"), true);
    assert.strictEqual(
      await page.locator("#myDocCard").evaluate((card) =>
        Boolean(card.closest("#projectBrowserPage")),
      ),
      true,
    );
    assert.strictEqual(await page.getAttribute('[data-my-doc-folder="root"]', "data-my-doc-folder"), "root");
    await page.fill("#myDocFolderName", "Plans");
    await page.click('#myDocCreateFolderForm button[type="submit"]');
    await page.waitForSelector('[data-my-doc-folder="folder-1"]');
    await page.click('[data-my-doc-folder="folder-1"]');
    await page.setInputFiles("#myDocFileInput", {
      name: "field-notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("A local project note."),
    });
    await page.waitForSelector(".my-doc-file-name");
    assert.strictEqual(await page.textContent(".my-doc-file-name"), "field-notes.txt");
    await verifyPdfThumbnail(page);

    const sampleImage = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#2878c8"/></svg>',
    );
    await page.setInputFiles("#myDocFileInput", {
      name: "plans-preview.svg",
      mimeType: "image/svg+xml",
      buffer: sampleImage,
    });
    await page.waitForFunction(() =>
      [...document.querySelectorAll("#myDocFiles .my-doc-file-name")].some(
        (name) => name.textContent === "plans-preview.svg",
      ),
    );
    await page.click('[data-my-doc-folder="root"]');
    await page.setInputFiles("#myDocFileInput", {
      name: "personal-preview.svg",
      mimeType: "image/svg+xml",
      buffer: sampleImage,
    });
    await page.waitForFunction(
      () => document.getElementById("myDocImageCount").textContent === "2",
    );
    await page.click('[data-my-doc-view="images"]');
    await page.waitForFunction(
      () => document.querySelectorAll("#myDocImages .my-doc-image-card").length === 2,
    );
    assert.deepStrictEqual(
      await page.locator("#myDocImages .my-doc-image-card").evaluateAll((cards) =>
        [...new Set(cards.map((card) => card.dataset.folderId))].sort(),
      ),
      ["folder-1", "root"],
    );
    await page.locator('#myDocImages [data-my-doc-action="preview"]').first().click();
    await page.waitForSelector("#myDocPreviewDialog[open]");
    assert.match(await page.textContent("#myDocPreviewTitle"), /preview\.svg$/);
    await page.click("#myDocPreviewClose");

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
