//==========================================================
//
// tests/test-capture-ocr.js
//
// End-to-End & Integration Tests for Full-Page Capture,
// Hybrid DOM + PDF + Worker OCR, Layout Structuring,
// Grounded AI Prompting, and Shared UI Studio Panel.
//
//==========================================================

import assert from "assert";
import http from "http";
import fs from "fs/promises";
import fsSync from "fs";
import os from "os";
import path from "path";
import { Worker } from "worker_threads";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { chromium } from "playwright";

import {
  dedupeLines,
  structureOcrLayout,
  mergeDomAndOcr,
  tablesToCsv,
  searchExtractedContent,
  buildGroundedAiPrompt,
  buildOfflinePageAnalysis,
} from "../packages/page-intelligence/src/index.js";

const require = createRequire(import.meta.url);
const sharp = require("sharp");
const { buildDomExtractionScript } = require("../main/capture/dom-extractor.js");
const { extractPdfFromUrl, isPdfUrl } = require("../main/capture/pdf-extractor.js");
const { captureFullPage } = require("../main/capture/full-page-capture.js");
const { renderScannedPdfPages } = require("../main/capture/scanned-pdf-renderer.js");
const { PageIntelligenceService } = require("../main/capture/intelligence-service.js");

globalThis.__jarvisValidationMarkInitialized?.();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function runWorkerJob(type, payload, { cancelAfterMs = null } = {}) {
  const run = () => new Promise((resolve, reject) => {
    const worker = new Worker(path.resolve(__dirname, "../main/capture/ocr-worker.js"));
    const jobId = `test_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const progressEvents = [];

    worker.on("message", (msg) => {
      if (msg.type === "progress") {
        progressEvents.push(msg);
      } else if (msg.type === "result") {
        worker.terminate().finally(() => resolve({ result: msg.result, progressEvents }));
      } else if (msg.type === "error") {
        worker.terminate().finally(() => reject(new Error(msg.error)));
      }
    });
    worker.on("error", (err) => {
      worker.terminate().finally(() => reject(err));
    });

    worker.postMessage({ jobId, type, payload });
    if (cancelAfterMs !== null) {
      setTimeout(() => {
        worker.postMessage({ type: "cancel", jobId });
      }, cancelAfterMs);
    }
  });
  return globalThis.__jarvisMeasureValidation
    ? globalThis.__jarvisMeasureValidation(`ocr_worker_${type}`, run)
    : run();
}

function buildMinimalPdfBuffer(text) {
  const escaped = String(text).replace(/[()\\]/g, "\\$&");
  const stream = `BT\n/F1 18 Tf\n72 720 Td\n(${escaped}) Tj\nET`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

function createPlaywrightWebContentsShim(page) {
  let cdpSession = null;
  let attached = false;

  return {
    isDestroyed: () => page.isClosed(),
    getURL: () => page.url(),
    getTitle: () => "",
    executeJavaScript: (script) => page.evaluate((code) => (0, eval)(code), script),
    capturePage: async () => {
      const buf = await page.screenshot({ type: "png" });
      return { toPNG: () => buf };
    },
    debugger: {
      isAttached: () => attached,
      attach: () => {
        attached = true;
      },
      detach: () => {
        attached = false;
      },
      sendCommand: async (method, params) => {
        if (!cdpSession) {
          cdpSession = await page.context().newCDPSession(page);
        }
        return await cdpSession.send(method, params);
      },
    },
  };
}

function startStaticServer(rootDir) {
  const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json",
  };
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      const safePath = reqPath === "/" ? "/index.html" : reqPath;
      const fullPath = path.resolve(rootDir, "." + safePath);
      if (!fullPath.startsWith(rootDir) || !fsSync.existsSync(fullPath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      res.writeHead(200, { "Content-Type": mime[path.extname(fullPath)] || "application/octet-stream" });
      fsSync.createReadStream(fullPath).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => {
      resolve({ srv, url: `http://127.0.0.1:${srv.address().port}` });
    });
  });
}

async function runTests() {
  console.log("--- Starting Full-Page Capture & OCR Tests ---");
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "jarvis-cap-test-"));

  try {
    // 1. Page Intelligence Unit Checks
    const deduped = dedupeLines(["Hello World", "hello world!", "Second line", "Second line"]);
    assert.deepStrictEqual(deduped, ["Hello World", "Second line"]);

    const twoColLines = [
      { text: "MAIN REPORT TITLE", bbox: { x0: 100, y0: 20, x1: 900, y1: 60 } },
      { text: "Left col line 1", bbox: { x0: 40, y0: 120, x1: 420, y1: 140 } },
      { text: "Right col line 1", bbox: { x0: 660, y0: 120, x1: 1040, y1: 140 } },
      { text: "Left col line 2", bbox: { x0: 40, y0: 150, x1: 420, y1: 170 } },
      { text: "Right col line 2", bbox: { x0: 660, y0: 150, x1: 1040, y1: 170 } },
      { text: "Left col line 3", bbox: { x0: 40, y0: 180, x1: 420, y1: 200 } },
      { text: "Right col line 3", bbox: { x0: 660, y0: 180, x1: 1040, y1: 200 } },
    ];
    const structured = structureOcrLayout(twoColLines, 1200);
    assert.strictEqual(structured.columnsDetected, 2);
    assert(structured.headings.some((h) => h.text === "MAIN REPORT TITLE"));
    assert(
      structured.orderedText.indexOf("Left col line 3") <
        structured.orderedText.indexOf("Right col line 1"),
      "Column 1 lines must precede Column 2 lines",
    );

    const csv = tablesToCsv([
      { caption: "Metrics", headers: ["Item", "Note"], rows: [["Alpha", "10,000 \"USD\""]] },
    ]);
    assert(csv.includes('Alpha,"10,000 ""USD"""'));

    const searchRes = searchExtractedContent("Line one\nJarvis OCR check\nLine three", "ocr");
    assert.strictEqual(searchRes.totalMatches, 1);
    assert.strictEqual(searchRes.matches[0].lineNumber, 2);

    const prompt = buildGroundedAiPrompt({
      action: "summarize",
      content: "Sample extracted text",
      metadata: { title: "Demo", url: "https://example.com" },
    });
    assert(prompt.includes("STRICT GROUNDING RULE"));
    assert(prompt.includes("Sample extracted text"));

    const merged = mergeDomAndOcr({
      dom: { metadata: { title: "Doc" }, blocks: ["Header One", "Visible paragraph"], tables: [], headings: [], links: [] },
      ocr: { text: "Visible paragraph\nImage Banner Text Only", structured: { paragraphs: ["Visible paragraph", "Image Banner Text Only"], tables: [], headings: [] } },
    });
    assert(!merged.ocrUniqueText.includes("Visible paragraph"));
    assert(merged.ocrUniqueText.includes("Image Banner Text Only"));
    // Offline Extractive Fallback Check
    const offlineSummary = buildOfflinePageAnalysis({
      action: "summarize",
      content: "# Quarterly Report\nRevenue increased by 24% across cloud regions during Q2.",
      metadata: { title: "Quarterly Report" },
    });
    assert(offlineSummary.includes("Offline Extractive Mode"));
    assert(offlineSummary.includes("Quarterly Report"));
    const offlineAsk = buildOfflinePageAnalysis({
      action: "ask",
      question: "cloud revenue",
      content: "Header\nRevenue increased by 24% across cloud regions during Q2.\nFooter note",
      metadata: { title: "Quarterly Report" },
    });
    assert(offlineAsk.includes("24% across cloud regions"));

    console.log("  PASSED @jarvis/page-intelligence unit tests");

    // 2. Worker Image Stitching (sharp)
    const tile1 = await sharp({
      create: { width: 800, height: 600, channels: 4, background: { r: 240, g: 245, b: 255, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const tile2 = await sharp({
      create: { width: 800, height: 600, channels: 4, background: { r: 255, g: 245, b: 240, alpha: 1 } },
    })
      .png()
      .toBuffer();
    const stitchedPath = path.join(tempRoot, "stitched.png");
    const { result: stitchRes } = await runWorkerJob("stitch", {
      tiles: [
        { buffer: tile1, cropTop: 0, width: 800, height: 600 },
        { buffer: tile2, cropTop: 150, width: 800, height: 600 },
      ],
      targetPath: stitchedPath,
      previewMaxWidth: 400,
    });
    assert.strictEqual(stitchRes.width, 800);
    assert.strictEqual(stitchRes.height, 1050);
    assert(stitchRes.previewDataUrl.startsWith("data:image/jpeg;base64,"));
    assert(fsSync.existsSync(stitchedPath));
    console.log("  PASSED worker sharp scroll-stitching & preview generation");

    // 3. Real Tesseract.js Worker OCR on rendered text PNG
    const ocrImgPath = path.join(tempRoot, "ocr-sample.png");
    const svgText = `
      <svg width="1000" height="320" xmlns="http://www.w3.org/2000/svg">
        <rect width="100%" height="100%" fill="#ffffff"/>
        <text x="48" y="90" font-family="Arial, Helvetica, sans-serif" font-size="42" font-weight="bold" fill="#111111">JARVIS BROWSER OCR TEST</text>
        <text x="48" y="170" font-family="Arial, Helvetica, sans-serif" font-size="28" fill="#111111">Revenue 2026 Growth 42 Percent</text>
      </svg>
    `;
    await sharp(Buffer.from(svgText)).png().toFile(ocrImgPath);

    const { result: ocrRes, progressEvents } = await runWorkerJob("ocr", {
      imagePath: ocrImgPath,
      language: "eng",
      cachePath: path.join(tempRoot, "tessdata"),
    });
    const upperOcr = (ocrRes.text || "").toUpperCase();
    assert(upperOcr.includes("JARVIS"), `Expected OCR text to contain JARVIS, got: ${ocrRes.text}`);
    assert(upperOcr.includes("2026") || upperOcr.includes("REVENUE"), `Expected OCR body text, got: ${ocrRes.text}`);
    assert(ocrRes.lineCount >= 1 && ocrRes.lines[0].bbox, "Expected OCR bounding boxes");
    assert(progressEvents.length > 0, "Expected OCR progress events");
    console.log(`  PASSED real worker Tesseract OCR (${ocrRes.lineCount} lines, ${ocrRes.avgConfidence}% confidence)`);

    // 4. Local HTTP Server + Real PDF + Real Webpage Capture Tests
    const pdfBuf = buildMinimalPdfBuffer("Jarvis PDF Extraction Works");
    const server = http.createServer((req, res) => {
      if (req.url === "/sample.pdf") {
        res.writeHead(200, { "Content-Type": "application/pdf" });
        res.end(pdfBuf);
        return;
      }
      if (req.url === "/long-lazy") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`
          <!doctype html>
          <html>
          <head><title>Long Lazy & Table Page</title>
          <style>
            body { margin: 0; font-family: sans-serif; }
            header { position: sticky; top: 0; height: 50px; background: #111; color: #fff; padding: 12px; }
            .cols { display: flex; gap: 20px; padding: 20px; }
            .spacer { height: 2600px; background: linear-gradient(#fff, #eef); padding: 20px; }
          </style>
          </head>
          <body>
            <header>Sticky Header</header>
            <main>
              <h1>Report Overview</h1>
              <div class="cols">
                <div>Column Alpha content paragraph for DOM extraction.</div>
                <div>Column Beta content paragraph for DOM extraction.</div>
              </div>
              <table>
                <thead><tr><th>Quarter</th><th>Sales</th></tr></thead>
                <tbody><tr><td>Q1</td><td>1200</td></tr><tr><td>Q2</td><td>1550</td></tr></tbody>
              </table>
              <div class="spacer">Middle content</div>
              <canvas id="chartCanvas" width="300" height="120"></canvas>
              <div id="lazyFooter">Bottom Lazy Section Reached</div>
              <a href="https://example.org/docs">Official Docs</a>
            </main>
          </body>
          </html>
        `);
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<h1>Short Page</h1><p>Quick capture test.</p>");
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    // PDF extraction test
    assert.strictEqual(isPdfUrl(`${baseUrl}/sample.pdf`), true);
    const pdfData = globalThis.__jarvisMeasureValidation
      ? await globalThis.__jarvisMeasureValidation(
          "pdf_text_extraction",
          () => extractPdfFromUrl(`${baseUrl}/sample.pdf`),
        )
      : await extractPdfFromUrl(`${baseUrl}/sample.pdf`);
    assert.strictEqual(pdfData.isPdf, true);
    assert.strictEqual(pdfData.pageCount, 1);
    assert(pdfData.text.includes("Jarvis PDF Extraction Works"));
    console.log("  PASSED real PDF text extraction via pdfjs-dist");

    // Browser capture + DOM extraction tests via Playwright Chromium
    const browser = globalThis.__jarvisMeasureValidation
      ? await globalThis.__jarvisMeasureValidation("browser_initialization", () =>
          chromium.launch({ headless: true }),
        )
      : await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
      await page.goto(`${baseUrl}/long-lazy`, { waitUntil: "load" });
      const shim = createPlaywrightWebContentsShim(page);

      // DOM Extraction
      const domScript = globalThis.__jarvisMeasureValidation
        ? await globalThis.__jarvisMeasureValidation(
            "dom_extraction_script_generation",
            () => buildDomExtractionScript(),
          )
        : await buildDomExtractionScript();
      const dom = globalThis.__jarvisMeasureValidation
        ? await globalThis.__jarvisMeasureValidation(
            "dom_validation",
            () => page.evaluate((code) => (0, eval)(code), domScript),
          )
        : await page.evaluate((code) => (0, eval)(code), domScript);
      assert.strictEqual(dom.metadata.title, "Long Lazy & Table Page");
      assert.strictEqual(dom.tables.length, 1);
      assert.strictEqual(dom.tables[0].rows[1][1], "1550");
      assert(dom.links.some((l) => l.href === "https://example.org/docs"));
      assert(dom.visualSignals.canvasCount === 1);
      assert(dom.visualSignals.needsOcrRecommendation === true);

      // Multi-page Scanned PDF Rendering + PageIntelligenceService integration
      const pdfRenderPath = path.join(tempRoot, "scanned-pdf-stitched.png");
      const renderPdf = () =>
        renderScannedPdfPages({
          url: `${baseUrl}/sample.pdf`,
          runWorkerTask: async (type, payload) => (await runWorkerJob(type, payload)).result,
          targetPath: pdfRenderPath,
          customRenderRunner: async (renderUrl) => {
            const pdfPage = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
            try {
              await pdfPage.goto(renderUrl, { waitUntil: "networkidle" });
              return await pdfPage.evaluate(() => window.__jarvisRenderPdfPages());
            } finally {
              await pdfPage.close();
            }
          },
        });
      const renderedPdf = globalThis.__jarvisMeasureValidation
        ? await globalThis.__jarvisMeasureValidation("scanned_pdf_render", renderPdf)
        : await renderPdf();
      assert.strictEqual(renderedPdf.method, "scanned-pdf-render");
      assert.strictEqual(renderedPdf.pagesRendered, 1);
      assert(renderedPdf.height > 800, `Expected rendered PDF height > 800, got ${renderedPdf.height}`);

      const intelSvc = new PageIntelligenceService();
      try {
        const pdfWebContentsShim = {
          isDestroyed: () => false,
          getURL: () => `${baseUrl}/sample.pdf`,
          getTitle: () => "Sample PDF",
        };
        const capturePdf = () =>
          intelSvc.captureFullPage(pdfWebContentsShim, {}, {
            customPdfRenderRunner: async (renderUrl) => {
              const pdfPage = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
              try {
                await pdfPage.goto(renderUrl, { waitUntil: "networkidle" });
                return await pdfPage.evaluate(() => window.__jarvisRenderPdfPages());
              } finally {
                await pdfPage.close();
              }
            },
          });
        const pdfState = globalThis.__jarvisMeasureValidation
          ? await globalThis.__jarvisMeasureValidation("pdf_page_capture", capturePdf)
          : await capturePdf();
        assert.strictEqual(pdfState.screenshot.method, "scanned-pdf-render");
      } finally {
        await intelSvc.dispose();
      }
      console.log("  PASSED multi-page scanned PDF rendering & PageIntelligenceService wiring");

      const freshOcrService = new PageIntelligenceService();
      try {
        const freshUrl = `${baseUrl}/fresh-ocr`;
        let recaptured = 0;
        const freshDom = {
          metadata: { title: "Fresh page", url: freshUrl },
          headings: [],
          blocks: ["Fresh DOM content"],
          tables: [],
          links: [],
          text: "Fresh DOM content",
          visualSignals: { needsOcrRecommendation: false, reasons: [] },
        };
        freshOcrService.latestState = {
          url: freshUrl,
          screenshot: { imagePath: "stale-image", previewDataUrl: "data:image/png;base64,stale" },
          dom: { ...freshDom, blocks: ["Stale DOM content"] },
        };
        freshOcrService.capturePageOrPdf = async () => {
          recaptured += 1;
          return {
            imagePath: "fresh-image",
            width: 1200,
            height: 900,
            fileSize: 1,
            previewDataUrl: "data:image/png;base64,fresh",
          };
        };
        freshOcrService.runWorkerTask = async () => ({
          language: "eng",
          lineCount: 1,
          avgConfidence: 99,
          text: "Fresh OCR content",
          lines: [],
          structured: { paragraphs: ["Fresh OCR content"], columnsDetected: 1, tables: [], headings: [] },
        });
        const freshState = await freshOcrService.runOcr({
          isDestroyed: () => false,
          getURL: () => freshUrl,
          getTitle: () => "Fresh page",
          executeJavaScript: async () => freshDom,
        });
        assert.strictEqual(recaptured, 1, "Manual OCR should capture the current page rather than reuse a same-URL image");
        assert.match(freshState.combinedText, /Fresh DOM content/);
        assert.match(freshState.combinedText, /Fresh OCR content/);
        assert.doesNotMatch(freshState.combinedText, /Stale DOM content/);

        const previousLatestState = freshOcrService.latestState;
        const taskScreenshot = Buffer.from("task screenshot");
        let taskScreenshotPath = "";
        freshOcrService.runWorkerTask = async (_jobId, type, payload) => {
          assert.strictEqual(type, "ocr");
          assert.strictEqual(payload.language, "eng");
          taskScreenshotPath = payload.imagePath;
          assert.deepStrictEqual(await fs.readFile(payload.imagePath), taskScreenshot);
          return {
            text: "Visible product search",
            lineCount: 1,
            avgConfidence: 96,
          };
        };
        const taskEvidence = await freshOcrService.captureTaskOcrEvidence({
          isDestroyed: () => false,
          capturePage: async () => ({
            getSize: () => ({ width: 1920, height: 1080 }),
            resize: ({ width }) => {
              assert.strictEqual(width, 1400);
              return {
                toJPEG: (quality) => {
                  assert.strictEqual(quality, 72);
                  return taskScreenshot;
                },
              };
            },
          }),
        });
        assert.strictEqual(
          taskEvidence.screenshotDataUrl,
          `data:image/jpeg;base64,${taskScreenshot.toString("base64")}`,
        );
        assert.strictEqual(taskEvidence.text, "Visible product search");
        assert.strictEqual(taskEvidence.lineCount, 1);
        assert.strictEqual(taskEvidence.avgConfidence, 96);
        assert.strictEqual(freshOcrService.latestState, previousLatestState);
        await assert.rejects(fs.access(taskScreenshotPath));
      } finally {
        await freshOcrService.dispose();
      }
      console.log("  PASSED current-page OCR recapture and fresh DOM merge");

      const taskEvidenceService = new PageIntelligenceService();
      try {
        const viewport = page.viewportSize();
        const taskEvidence = await taskEvidenceService.captureTaskOcrEvidence({
          isDestroyed: () => page.isClosed(),
          capturePage: async () => {
            const jpeg = await page.screenshot({ type: "jpeg", quality: 72 });
            return {
              getSize: () => viewport,
              toJPEG: () => jpeg,
            };
          },
        });
        assert.match(
          taskEvidence.screenshotDataUrl,
          /^data:image\/jpeg;base64,/,
        );
        assert.match(taskEvidence.text, /Report Overview/i);
        assert(taskEvidence.lineCount > 0);
        assert.strictEqual(taskEvidenceService.latestState, null);
        const viewportOcr = await taskEvidenceService.recognizeViewportScreenshot(
          await page.screenshot({ type: "jpeg", quality: 75 }),
        );
        assert.match(viewportOcr.screenshotDataUrl, /^data:image\/jpeg;base64,/);
        assert(viewportOcr.imageWidth > 0);
        assert(viewportOcr.imageHeight > 0);
        assert(
          viewportOcr.lines.some((line) =>
            line.words.some(
              (word) =>
                word.bbox &&
                Number.isFinite(word.bbox.x0) &&
                Number.isFinite(word.bbox.y0) &&
                Number.isFinite(word.bbox.x1) &&
                Number.isFinite(word.bbox.y1),
            ),
          ),
          "Viewport OCR should preserve the word bounding boxes needed for coordinate clicks.",
        );
        const unavailableOcrService = new PageIntelligenceService();
        unavailableOcrService.runWorkerTask = async () => {
          throw new Error("Simulated OCR worker failure.");
        };
        try {
          const visualOnlyEvidence =
            await unavailableOcrService.recognizeViewportScreenshot(
              await page.screenshot({ type: "jpeg", quality: 75 }),
            );
          assert.match(visualOnlyEvidence.ocrError, /Simulated OCR worker failure/);
          assert.match(
            visualOnlyEvidence.screenshotDataUrl,
            /^data:image\/jpeg;base64,/,
          );
          assert(visualOnlyEvidence.imageWidth > 0);
          assert(visualOnlyEvidence.imageHeight > 0);
          assert.deepEqual(visualOnlyEvidence.lines, []);
        } finally {
          await unavailableOcrService.dispose();
        }
      } finally {
        await taskEvidenceService.dispose();
      }
      console.log("  PASSED viewport screenshot OCR and coordinate evidence for browser tasks");

      // CDP Full-Page Capture
      const cdpShotPath = path.join(tempRoot, "cdp-full.png");
      const captureCdp = () =>
        captureFullPage({
          webContents: shim,
          targetPath: cdpShotPath,
          runWorkerTask: async (type, payload) => (await runWorkerJob(type, payload)).result,
        });
      const cdpShot = globalThis.__jarvisMeasureValidation
        ? await globalThis.__jarvisMeasureValidation("cdp_full_page_capture", captureCdp)
        : await captureCdp();
      assert.strictEqual(cdpShot.method, "cdp-full-page");
      assert(cdpShot.height > 2600, `Expected full page height > 2600, got ${cdpShot.height}`);

      // Scroll-and-Stitch Capture
      const stitchFullPath = path.join(tempRoot, "scroll-stitch-full.png");
      const captureStitch = () =>
        captureFullPage({
          webContents: shim,
          targetPath: stitchFullPath,
          forceScrollStitch: true,
          runWorkerTask: async (type, payload) => (await runWorkerJob(type, payload)).result,
        });
      const stitchFull = globalThis.__jarvisMeasureValidation
        ? await globalThis.__jarvisMeasureValidation("scroll_stitch_capture", captureStitch)
        : await captureStitch();
      assert.strictEqual(stitchFull.method, "scroll-stitch");
      assert(stitchFull.tileCount >= 3, `Expected multiple stitched tiles, got ${stitchFull.tileCount}`);
      assert(stitchFull.height >= 2600, `Expected stitched height >= 2600, got ${stitchFull.height}`);

      // Verify UI Capture & OCR Studio opens cleanly in built shared-ui + mobile fallback + offline AI + stale badge
      const uiDist = path.resolve(__dirname, "../packages/shared-ui/dist");
      const { srv: uiServer, url: uiUrl } = await startStaticServer(uiDist);
      const uiPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      try {
        await uiPage.goto(uiUrl, { waitUntil: "domcontentloaded" });
        await uiPage.waitForFunction(() => Boolean(window.jarvisCore && window.captureOcrController));
        await uiPage.click('[data-page="browser"]');
        await uiPage.click("#browserCaptureButton");
        await uiPage.waitForSelector("#captureOcrPanel:not([hidden])");

        // Simulate shared mobile engine extraction & snapshot + unreachable AI backend fallback + stale URL change
        await uiPage.evaluate(() => {
          window.jarvisCore.settings.getAllSync = () => ({ aiBackendUrl: "http://127.0.0.1:59999" });
          window.jarvisCore.adapters.engine.getActiveTab = async () => ({
            id: "tab_mobile_1",
            url: "https://mobile.example/report",
            title: "Mobile Report",
            isPrivate: false,
          });
          window.jarvisCore.adapters.engine.executeScript = async () => ({
            metadata: {
              title: "Mobile Report",
              url: "https://mobile.example/report",
              isPdfViewer: false,
            },
            headings: [{ level: 1, text: "Mobile Report", y: 10 }],
            blocks: ["# Mobile Report", "Cloud revenue grew 32% year-over-year in Q3."],
            tables: [],
            links: [],
            text: "# Mobile Report\n\nCloud revenue grew 32% year-over-year in Q3.",
            visualSignals: { needsOcrRecommendation: false, reasons: [] },
          });
          window.jarvisCore.adapters.engine.captureSnapshot = async () => ({
            success: true,
            width: 320,
            height: 240,
            fileSize: 128,
            dataUrl:
              "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          });
        });

        await uiPage.click("#captureExtractTextBtn");
        await uiPage.waitForFunction(() =>
          (document.getElementById("captureTextOutput")?.value || "").includes("Cloud revenue grew 32%"),
        );

        await uiPage.click("#captureSummarizeBtn");
        await uiPage.waitForFunction(() =>
          (document.getElementById("captureAiOutput")?.innerText || "").includes("Offline Extractive Mode"),
        );

        // Trigger URL change to verify stale capture badge
        await uiPage.evaluate(() => {
          window.jarvisCore.tabStore._notify({
            type: "url-changed",
            tabId: "tab_mobile_1",
            url: "https://mobile.example/other-page",
          });
        });
        await uiPage.waitForFunction(() =>
          (document.getElementById("captureMetaBadge")?.textContent || "").startsWith("Stale"),
        );
        const isStaleFlag = await uiPage.evaluate(() => window.captureOcrController.isStale());
        assert.strictEqual(isStaleFlag, true, "Expected capture state to become stale after URL change");

        await uiPage.click("#closeCapturePanelBtn");
        await uiPage.waitForSelector("#captureOcrPanel[hidden]", { state: "attached" });
      } finally {
        await uiPage.close();
        uiServer.close();
      }

      // Verify cancellation of worker OCR job works cleanly
      let cancelledCleanly = false;
      try {
        await runWorkerJob(
          "ocr",
          {
            imagePath: stitchFullPath,
            language: "eng",
            cachePath: path.join(tempRoot, "tessdata"),
            chunkHeight: 700,
          },
          { cancelAfterMs: 120 },
        );
      } catch (cancelErr) {
        cancelledCleanly = /cancel/i.test(cancelErr.message);
      }
      assert.strictEqual(cancelledCleanly, true, "Expected worker OCR job to cancel cleanly");

      console.log(`  PASSED CDP full-page (${cdpShot.height}px), scroll-stitch (${stitchFull.tileCount} tiles, ${stitchFull.height}px), cancellation, & UI Studio panel`);
    } finally {
      await browser.close();
      server.close();
    }

    console.log("=== All Full-Page Capture & OCR Tests Passed ===");
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  }
}

runTests().catch((err) => {
  console.error("Capture & OCR test failed:", err);
  process.exit(1);
});
