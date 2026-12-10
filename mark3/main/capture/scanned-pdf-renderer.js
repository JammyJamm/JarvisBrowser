//==========================================================
//
// main/capture/scanned-pdf-renderer.js
//
// Renders multi-page scanned PDFs using pdfjs-dist inside an
// isolated loopback sandboxed BrowserWindow (or headless test
// runner) and stitches all pages into one image for OCR.
//
//==========================================================

const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");
const fs = require("node:fs");
const sharp = require("sharp");
const { loadPdfBuffer } = require("./pdf-extractor.js");

function getPdfJsAssetPath(filename) {
  return path.resolve(
    __dirname,
    "../../node_modules/pdfjs-dist/legacy/build",
    filename,
  );
}

function buildRenderHtml(token, maxPages, scale) {
  return `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;background:#fff;">
  <canvas id="c"></canvas>
  <script type="module">
    import * as pdfjsLib from "/pdf.min.mjs?token=${token}";
    pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs?token=${token}";

    window.__jarvisRenderPdfPages = async () => {
      const resp = await fetch("/doc.pdf?token=${token}");
      if (!resp.ok) throw new Error("Failed to load PDF stream");
      const bytes = new Uint8Array(await resp.arrayBuffer());
      const doc = await pdfjsLib.getDocument({ data: bytes, verbosity: 0 }).promise;
      const count = Math.min(doc.numPages || 0, ${Number(maxPages)});
      const canvas = document.getElementById("c");
      const ctx = canvas.getContext("2d", { alpha: false });
      const pages = [];

      for (let i = 1; i <= count; i++) {
        const page = await doc.getPage(i);
        const viewport = page.getViewport({ scale: ${Number(scale)} });
        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport }).promise;
        pages.push({
          pageNumber: i,
          width: canvas.width,
          height: canvas.height,
          dataUrl: canvas.toDataURL("image/png"),
        });
      }

      await doc.destroy();
      return { totalPages: doc.numPages || count, renderedPages: pages };
    };
  </script>
</body>
</html>`;
}

function startScopedPdfServer(pdfBuffer, { maxPages = 12, scale = 1.75 } = {}) {
  const token = crypto.randomBytes(24).toString("hex");
  const pdfJsPath = getPdfJsAssetPath("pdf.min.mjs");
  const pdfWorkerPath = getPdfJsAssetPath("pdf.worker.min.mjs");
  const html = buildRenderHtml(token, maxPages, scale);

  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      try {
        const parsed = new URL(req.url || "/", "http://127.0.0.1");
        if (parsed.searchParams.get("token") !== token) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }
        if (parsed.pathname === "/render.html") {
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(html);
          return;
        }
        if (parsed.pathname === "/pdf.min.mjs") {
          res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
          fs.createReadStream(pdfJsPath).pipe(res);
          return;
        }
        if (parsed.pathname === "/pdf.worker.min.mjs") {
          res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
          fs.createReadStream(pdfWorkerPath).pipe(res);
          return;
        }
        if (parsed.pathname === "/doc.pdf") {
          res.writeHead(200, { "Content-Type": "application/pdf" });
          res.end(pdfBuffer);
          return;
        }
        res.writeHead(404);
        res.end("Not found");
      } catch {
        res.writeHead(500);
        res.end("Server error");
      }
    });

    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        renderUrl: `http://127.0.0.1:${addr.port}/render.html?token=${token}`,
      });
    });
  });
}

async function renderWithElectronHiddenWindow(renderUrl, signal) {
  const { BrowserWindow } = require("electron");
  const hiddenWin = new BrowserWindow({
    show: false,
    width: 1200,
    height: 1600,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  try {
    if (signal?.aborted) throw new Error("Capture cancelled.");
    await hiddenWin.loadURL(renderUrl);
    if (signal?.aborted) throw new Error("Capture cancelled.");
    return await hiddenWin.webContents.executeJavaScript("window.__jarvisRenderPdfPages()", true);
  } finally {
    if (!hiddenWin.isDestroyed()) {
      hiddenWin.destroy();
    }
  }
}

/**
 * Renders multi-page scanned PDFs into a stitched PNG ready for preview & chunked OCR.
 */
async function renderScannedPdfPages({
  url,
  webContents = null,
  runWorkerTask,
  targetPath,
  maxPages = 12,
  scale = 1.75,
  signal = null,
  onProgress = null,
  customRenderRunner = null,
} = {}) {
  if (signal?.aborted) throw new Error("Capture cancelled.");

  onProgress?.({
    stage: "capturing",
    percent: 25,
    message: "Loading scanned PDF pages for rendering...",
  });

  const pdfBuffer = await loadPdfBuffer(url, webContents);
  const { server, renderUrl } = await startScopedPdfServer(pdfBuffer, { maxPages, scale });

  try {
    const rendered = customRenderRunner
      ? await customRenderRunner(renderUrl)
      : await renderWithElectronHiddenWindow(renderUrl, signal);

    if (signal?.aborted) throw new Error("Capture cancelled.");

    const pages = Array.isArray(rendered?.renderedPages) ? rendered.renderedPages : [];
    if (!pages.length) {
      throw new Error("No pages could be rendered from the scanned PDF.");
    }

    const tiles = [];
    for (let i = 0; i < pages.length; i += 1) {
      if (signal?.aborted) throw new Error("Capture cancelled.");
      const p = pages[i];
      const base64 = String(p.dataUrl || "").replace(/^data:image\/png;base64,/, "");
      const buf = Buffer.from(base64, "base64");
      const meta = await sharp(buf, { limitInputPixels: false }).metadata();
      tiles.push({
        buffer: buf,
        cropTop: 0,
        width: meta.width || p.width,
        height: meta.height || p.height,
      });
      onProgress?.({
        stage: "capturing",
        percent: 35 + Math.round(((i + 1) / pages.length) * 40),
        message: `Rendered PDF page ${i + 1} of ${pages.length}`,
      });
    }

    onProgress?.({
      stage: "stitching",
      percent: 80,
      message: `Stitching ${tiles.length} PDF page(s)...`,
    });

    const stitched = await runWorkerTask("stitch", {
      tiles,
      targetPath,
      previewMaxWidth: 1100,
      maxOutputHeight: 36000,
    });

    return {
      ...stitched,
      method: "scanned-pdf-render",
      tileCount: tiles.length,
      pagesRendered: pages.length,
      totalPdfPages: rendered.totalPages || pages.length,
    };
  } finally {
    try {
      server.closeAllConnections?.();
    } catch {}
    server.close();
  }
}

module.exports = {
  renderScannedPdfPages,
};
