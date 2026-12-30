//==========================================================
//
// main/capture/intelligence-service.js
//
// Coordinates Full-Page Capture, Hybrid DOM + PDF + Worker OCR
// Extraction, Cancellation, Temp File Cleanup, and Exports.
//
//==========================================================

const { Worker } = require("node:worker_threads");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs/promises");
const { pathToFileURL } = require("node:url");
const sharp = require("sharp");

const { captureFullPage } = require("./full-page-capture.js");
const { extractDomContent } = require("./dom-extractor.js");
const { isPdfUrl, extractPdfFromUrl } = require("./pdf-extractor.js");
const { renderScannedPdfPages } = require("./scanned-pdf-renderer.js");

let pageIntelPromise = null;
function getPageIntelligence() {
  if (!pageIntelPromise) {
    const modUrl = pathToFileURL(
      path.resolve(__dirname, "../../packages/page-intelligence/src/index.js"),
    ).href;
    pageIntelPromise = import(modUrl);
  }
  return pageIntelPromise;
}

class PageIntelligenceService {
  constructor({ app, dialog, onProgress = null } = {}) {
    this.app = app;
    this.dialog = dialog;
    this.onProgress = onProgress;

    this.tempDir = path.join(os.tmpdir(), `jarvis-captures-${process.pid}`);
    this.tessCacheDir = app
      ? path.join(app.getPath("userData"), "tessdata")
      : path.join(os.tmpdir(), "jarvis-tessdata");

    this.worker = null;
    this.pendingWorkerJobs = new Map();
    this.activeJob = null;
    this.latestState = null;
    this.tempFiles = new Set();
  }

  ensureWorker() {
    if (this.worker) return this.worker;

    const worker = new Worker(path.join(__dirname, "ocr-worker.js"));
    worker.on("message", (msg) => {
      if (!msg || typeof msg !== "object") return;
      const pending = this.pendingWorkerJobs.get(msg.jobId);
      if (msg.type === "progress") {
        this.emitProgress({
          jobId: msg.jobId,
          phase: msg.stage?.startsWith("ocr") ? "ocr" : "capture",
          stage: msg.stage || "working",
          percent: msg.percent ?? 0,
          message: msg.message || "",
        });
        return;
      }
      if (!pending) return;
      if (msg.type === "result") {
        this.pendingWorkerJobs.delete(msg.jobId);
        pending.resolve(msg.result);
      } else if (msg.type === "error") {
        this.pendingWorkerJobs.delete(msg.jobId);
        pending.reject(new Error(msg.error || "Worker task failed."));
      }
    });

    worker.on("error", (err) => {
      for (const [, pending] of this.pendingWorkerJobs.entries()) {
        pending.reject(err);
      }
      this.pendingWorkerJobs.clear();
      this.worker = null;
    });

    worker.on("exit", (code) => {
      if (code !== 0) {
        for (const [, pending] of this.pendingWorkerJobs.entries()) {
          pending.reject(new Error(`OCR worker exited with code ${code}`));
        }
        this.pendingWorkerJobs.clear();
      }
      if (this.worker === worker) {
        this.worker = null;
      }
    });

    this.worker = worker;
    return worker;
  }

  runWorkerTask(jobId, type, payload) {
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pendingWorkerJobs.set(jobId, { resolve, reject });
      worker.postMessage({ jobId, type, payload });
    });
  }

  emitProgress(payload) {
    if (typeof this.onProgress === "function") {
      try {
        this.onProgress(payload);
      } catch {}
    }
  }

  createJob(kind) {
    if (this.activeJob) {
      throw new Error(`Another ${this.activeJob.kind} job is already running.`);
    }
    const jobId = `cap_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const controller = new AbortController();
    this.activeJob = { jobId, kind, controller };
    return this.activeJob;
  }

  finishJob(jobId) {
    if (this.activeJob?.jobId === jobId) {
      this.activeJob = null;
    }
  }

  cancelJob(jobId = null) {
    const targetId = jobId || this.activeJob?.jobId;
    if (!targetId) return false;
    if (this.activeJob && this.activeJob.jobId === targetId) {
      this.activeJob.controller.abort();
    }
    if (this.worker) {
      this.worker.postMessage({ type: "cancel", jobId: targetId });
    }
    this.emitProgress({
      jobId: targetId,
      phase: "cancelled",
      stage: "cancelled",
      percent: 0,
      message: "Operation cancelled by user.",
    });
    return true;
  }

  async deleteTempFile(filePath) {
    if (!filePath) return;
    this.tempFiles.delete(filePath);
    try {
      await fs.unlink(filePath);
    } catch {}
  }

  async clearCapture() {
    const oldPath = this.latestState?.screenshot?.imagePath;
    this.latestState = null;
    if (oldPath) {
      await this.deleteTempFile(oldPath);
    }
    return true;
  }

  async cleanupPrivateTab(tabId) {
    if (this.latestState?.isPrivate && (!tabId || this.latestState.tabId === tabId)) {
      await this.clearCapture();
    }
  }

  async dispose() {
    if (this.activeJob) {
      this.cancelJob(this.activeJob.jobId);
    }
    if (this.worker) {
      try {
        await this.worker.terminate();
      } catch {}
      this.worker = null;
    }
    for (const filePath of Array.from(this.tempFiles)) {
      await this.deleteTempFile(filePath);
    }
    try {
      await fs.rm(this.tempDir, { recursive: true, force: true });
    } catch {}
  }

  /**
   * Captures either multi-page scanned PDF rendering or full-page web capture,
   * tracking temp files and cleaning up any superseded screenshot.
   */
  async capturePageOrPdf(
    webContents,
    currentUrl,
    job,
    options = {},
    { preferPdfRenderer = false } = {},
  ) {
    const targetPath = path.join(this.tempDir, `${job.jobId}.png`);
    await fs.mkdir(this.tempDir, { recursive: true });
    const prevImagePath = this.latestState?.screenshot?.imagePath;

    const onProgress = (prog) =>
      this.emitProgress({
        jobId: job.jobId,
        phase: "capture",
        ...prog,
      });

    let screenshot = null;
    if (preferPdfRenderer && !options.forceScrollStitch) {
      try {
        screenshot = await renderScannedPdfPages({
          url: currentUrl,
          webContents,
          runWorkerTask: (type, payload) => this.runWorkerTask(job.jobId, type, payload),
          targetPath,
          maxPages: options.maxPdfPages || 12,
          scale: options.pdfScale || 1.75,
          signal: job.controller.signal,
          onProgress,
          customRenderRunner: options.customPdfRenderRunner || null,
        });
      } catch (err) {
        if (job.controller.signal.aborted) throw err;
        console.warn("[PageIntelligence] Scanned PDF render fallback to web capture:", err.message);
      }
    }

    if (!screenshot) {
      screenshot = await captureFullPage({
        webContents,
        runWorkerTask: (type, payload) => this.runWorkerTask(job.jobId, type, payload),
        targetPath,
        signal: job.controller.signal,
        forceScrollStitch: Boolean(options.forceScrollStitch),
        hydrateLazy: options.hydrateLazy !== false,
        onProgress,
      });
    }

    this.tempFiles.add(screenshot.imagePath);
    if (prevImagePath && prevImagePath !== screenshot.imagePath) {
      await this.deleteTempFile(prevImagePath);
    }
    return screenshot;
  }

  async captureFullPage(webContents, tabMeta = {}, options = {}) {
    if (!webContents || webContents.isDestroyed()) {
      throw new Error("No active browser tab available.");
    }

    const job = this.createJob("capture");

    try {
      const url = webContents.getURL() || tabMeta.url || "";
      if (!url || url === "about:blank") {
        throw new Error("Cannot capture an empty tab.");
      }

      const screenshot = await this.capturePageOrPdf(webContents, url, job, options, {
        preferPdfRenderer: isPdfUrl(url),
      });

      const title = webContents.getTitle() || tabMeta.title || "Untitled Page";

      this.latestState = {
        ...(this.latestState && this.latestState.url === url ? this.latestState : {}),
        tabId: tabMeta.id || null,
        isPrivate: Boolean(tabMeta.isPrivate),
        url,
        title,
        metadata: {
          ...(this.latestState?.url === url ? this.latestState.metadata : {}),
          title,
          url,
          width: screenshot.width,
          height: screenshot.height,
        },
        screenshot,
        capturedAt: Date.now(),
      };

      this.emitProgress({
        jobId: job.jobId,
        phase: "capture",
        stage: "done",
        percent: 100,
        message: `Full-page capture ready (${screenshot.width}×${screenshot.height}px)`,
      });

      return this.getSafeRendererState();
    } finally {
      this.finishJob(job.jobId);
    }
  }

  async extractPage(webContents, tabMeta = {}, options = {}) {
    if (!webContents || webContents.isDestroyed()) {
      throw new Error("No active browser tab available.");
    }

    const job = this.createJob("extract");

    try {
      const pageIntel = await getPageIntelligence();
      const currentUrl = webContents.getURL() || tabMeta.url || "";
      if (!currentUrl || currentUrl === "about:blank") {
        throw new Error("Cannot extract content from an empty tab.");
      }

      this.emitProgress({
        jobId: job.jobId,
        phase: "extract",
        stage: "dom",
        percent: 15,
        message: "Extracting DOM text, headings, tables, and links...",
      });

      let dom = null;
      let pdfResult = null;
      const urlLooksPdf = isPdfUrl(currentUrl);

      if (!urlLooksPdf) {
        try {
          dom = await extractDomContent(webContents);
        } catch (err) {
          console.warn("[PageIntelligence] DOM extraction fallback:", err.message);
        }
      }

      if (urlLooksPdf || dom?.metadata?.isPdfViewer) {
        this.emitProgress({
          jobId: job.jobId,
          phase: "extract",
          stage: "pdf",
          percent: 30,
          message: "Extracting PDF document text...",
        });
        try {
          pdfResult = await extractPdfFromUrl(currentUrl, {
            webContents,
            onProgress: (prog) =>
              this.emitProgress({
                jobId: job.jobId,
                phase: "extract",
                ...prog,
              }),
          });
        } catch (pdfErr) {
          console.warn("[PageIntelligence] PDF extraction failed:", pdfErr.message);
        }
      }

      if (job.controller.signal.aborted) {
        throw new Error("Extraction cancelled.");
      }

      const domData = pdfResult
        ? {
            metadata: {
              title: pdfResult.title,
              url: currentUrl,
              contentType: "application/pdf",
              isPdfViewer: true,
              pageCount: pdfResult.pageCount,
            },
            headings: [],
            blocks: pdfResult.pages.map((p) => p.text).filter(Boolean),
            tables: [],
            links: [],
            text: pdfResult.text,
            visualSignals: {
              needsOcrRecommendation: pdfResult.isScannedPdf,
              reasons: pdfResult.isScannedPdf
                ? ["Scanned PDF with little embedded text; OCR recommended"]
                : [],
            },
          }
        : dom || {
            metadata: { title: webContents.getTitle() || currentUrl, url: currentUrl },
            headings: [],
            blocks: [],
            tables: [],
            links: [],
            text: "",
            visualSignals: { needsOcrRecommendation: true, reasons: ["DOM unavailable"] },
          };

      let screenshot =
        this.latestState?.url === currentUrl ? this.latestState.screenshot : null;
      let ocr = null;

      const shouldRunOcr =
        options.forceOcr === true ||
        (options.autoOcr !== false && domData.visualSignals?.needsOcrRecommendation);

      if (shouldRunOcr && !options.domOnly) {
        if (!screenshot || options.recapture) {
          screenshot = await this.capturePageOrPdf(webContents, currentUrl, job, options, {
            preferPdfRenderer: urlLooksPdf || Boolean(domData.metadata?.isPdfViewer),
          });
        }

        if (job.controller.signal.aborted) {
          throw new Error("Extraction cancelled.");
        }

        ocr = await this.runWorkerTask(job.jobId, "ocr", {
          imagePath: screenshot.imagePath,
          language: options.language || "eng",
          cachePath: this.tessCacheDir,
        });
      }

      const merged = pageIntel.mergeDomAndOcr({ dom: domData, ocr });
      const csvTables = pageIntel.tablesToCsv(merged.tables);

      this.latestState = {
        tabId: tabMeta.id || null,
        isPrivate: Boolean(tabMeta.isPrivate),
        url: currentUrl,
        title: domData.metadata?.title || tabMeta.title || "Untitled Page",
        metadata: domData.metadata,
        visualSignals: domData.visualSignals,
        screenshot,
        dom: domData,
        ocr,
        combinedText: merged.combinedText,
        domText: merged.domText,
        ocrUniqueText: merged.ocrUniqueText,
        tables: merged.tables,
        csvTables,
        headings: merged.headings,
        links: merged.links,
        usedOcr: Boolean(ocr),
        extractedAt: Date.now(),
      };

      this.emitProgress({
        jobId: job.jobId,
        phase: "extract",
        stage: "done",
        percent: 100,
        message: ocr
          ? `Extracted hybrid DOM + OCR text (${ocr.lineCount} OCR lines)`
          : "Extracted structured DOM/PDF content",
      });

      return this.getSafeRendererState();
    } finally {
      this.finishJob(job.jobId);
    }
  }

  async runOcr(webContents, tabMeta = {}, options = {}) {
    if (!webContents || webContents.isDestroyed()) {
      throw new Error("No active browser tab available.");
    }

    const job = this.createJob("ocr");

    try {
      const pageIntel = await getPageIntelligence();
      const currentUrl = webContents.getURL() || tabMeta.url || "";
      if (!currentUrl || currentUrl === "about:blank") {
        throw new Error("Cannot run OCR on an empty tab.");
      }

      const recapture = options.recapture !== false;
      let screenshot =
        !recapture && this.latestState?.url === currentUrl
          ? this.latestState.screenshot
          : null;

      if (!screenshot) {
        screenshot = await this.capturePageOrPdf(webContents, currentUrl, job, options, {
          preferPdfRenderer:
            isPdfUrl(currentUrl) || Boolean(this.latestState?.metadata?.isPdfViewer),
        });
      }

      if (job.controller.signal.aborted) {
        throw new Error("OCR cancelled.");
      }

      let dom = !recapture && this.latestState?.url === currentUrl ? this.latestState.dom : null;
      if (!dom && !isPdfUrl(currentUrl)) {
        try {
          dom = await extractDomContent(webContents);
        } catch (error) {
          console.warn("[PageIntelligence] DOM refresh failed before OCR:", error.message);
        }
      }

      const ocr = await this.runWorkerTask(job.jobId, "ocr", {
        imagePath: screenshot.imagePath,
        language: options.language || "eng",
        cachePath: this.tessCacheDir,
      });

      const merged = pageIntel.mergeDomAndOcr({ dom, ocr });
      const csvTables = pageIntel.tablesToCsv(merged.tables);

      this.latestState = {
        tabId: tabMeta.id || null,
        isPrivate: Boolean(tabMeta.isPrivate),
        url: currentUrl,
        title: dom?.metadata?.title || webContents.getTitle() || tabMeta.title || "Untitled Page",
        metadata: dom?.metadata || {
          title: webContents.getTitle() || currentUrl,
          url: currentUrl,
          width: screenshot.width,
          height: screenshot.height,
        },
        visualSignals: dom?.visualSignals || null,
        screenshot,
        dom,
        ocr,
        combinedText: merged.combinedText || ocr.text,
        domText: merged.domText,
        ocrUniqueText: merged.ocrUniqueText || ocr.text,
        tables: merged.tables,
        csvTables,
        headings: merged.headings,
        links: merged.links,
        usedOcr: true,
        extractedAt: Date.now(),
      };

      this.emitProgress({
        jobId: job.jobId,
        phase: "ocr",
        stage: "done",
        percent: 100,
        message: `OCR completed (${ocr.lineCount} lines, ${ocr.avgConfidence}% avg confidence)`,
      });

      return this.getSafeRendererState();
    } finally {
      this.finishJob(job.jobId);
    }
  }

  async captureTaskOcrEvidence(webContents, { signal = null } = {}) {
    const throwIfAborted = () => {
      if (!signal?.aborted) return;
      const error = new Error("Task OCR was cancelled.");
      error.name = "AbortError";
      throw error;
    };
    if (!webContents || webContents.isDestroyed()) {
      throw new Error("No active browser tab available for task OCR.");
    }
    throwIfAborted();

    const job = this.createJob("task-evidence");
    const screenshotPath = path.join(this.tempDir, `${job.jobId}.jpg`);
    let workerJobStarted = false;
    const cancelWorker = () => {
      if (!workerJobStarted) return;
      this.worker?.postMessage({ type: "cancel", jobId: job.jobId });
    };
    signal?.addEventListener("abort", cancelWorker, { once: true });

    try {
      await fs.mkdir(this.tempDir, { recursive: true });
      const image = await webContents.capturePage();
      throwIfAborted();
      const { width, height } = image.getSize();
      if (!width || !height) {
        throw new Error("The browser returned an empty OCR screenshot.");
      }

      const previewImage =
        width > 1400 ? image.resize({ width: 1400 }) : image;
      const imageBuffer = previewImage.toJPEG(72);
      if (!imageBuffer.length) {
        throw new Error("The browser returned an empty OCR screenshot.");
      }

      this.tempFiles.add(screenshotPath);
      await fs.writeFile(screenshotPath, imageBuffer);
      throwIfAborted();
      workerJobStarted = true;
      const ocr = await this.runWorkerTask(job.jobId, "ocr", {
        imagePath: screenshotPath,
        language: "eng",
        cachePath: this.tessCacheDir,
      });
      throwIfAborted();

      return {
        screenshotDataUrl: `data:image/jpeg;base64,${imageBuffer.toString("base64")}`,
        text: ocr.text || "",
        lineCount: ocr.lineCount || 0,
        avgConfidence: ocr.avgConfidence || 0,
      };
    } finally {
      signal?.removeEventListener("abort", cancelWorker);
      this.finishJob(job.jobId);
      await this.deleteTempFile(screenshotPath);
    }
  }

  async recognizeViewportScreenshot(
    screenshotBuffer,
    { signal = null } = {},
  ) {
    const sourceBuffer = Buffer.isBuffer(screenshotBuffer)
      ? screenshotBuffer
      : Buffer.from(screenshotBuffer || []);
    if (!sourceBuffer.length || sourceBuffer.length > 8 * 1024 * 1024) {
      throw new Error("The visual-click screenshot is empty or exceeds 8 MB.");
    }

    const throwIfAborted = () => {
      if (!signal?.aborted) return;
      const error = new Error("Visual-click OCR was cancelled.");
      error.name = "AbortError";
      throw error;
    };
    throwIfAborted();

    const metadata = await sharp(sourceBuffer, {
      limitInputPixels: false,
    }).metadata();
    if (!metadata.width || !metadata.height) {
      throw new Error("The visual-click screenshot has invalid dimensions.");
    }
    let imageBuffer = await sharp(sourceBuffer, {
      limitInputPixels: false,
    })
      .resize({ width: 1400, withoutEnlargement: true })
      .jpeg({ quality: 70, mozjpeg: true })
      .toBuffer();
    if (imageBuffer.length > 1_100_000) {
      imageBuffer = await sharp(sourceBuffer, {
        limitInputPixels: false,
      })
        .resize({ width: 1000, withoutEnlargement: true })
        .jpeg({ quality: 58, mozjpeg: true })
        .toBuffer();
    }
    if (imageBuffer.length > 1_100_000) {
      throw new Error("The visual-click screenshot could not be reduced safely.");
    }
    const imageMetadata = await sharp(imageBuffer, {
      limitInputPixels: false,
    }).metadata();

    const job = this.createJob("visual-click-ocr");
    const screenshotPath = path.join(
      this.tempDir,
      `${job.jobId}.jpg`,
    );
    let workerJobStarted = false;
    const cancelWorker = () => {
      if (workerJobStarted) {
        this.worker?.postMessage({ type: "cancel", jobId: job.jobId });
      }
    };
    signal?.addEventListener("abort", cancelWorker, { once: true });
    try {
      await fs.mkdir(this.tempDir, { recursive: true });
      await fs.writeFile(screenshotPath, imageBuffer);
      this.tempFiles.add(screenshotPath);
      throwIfAborted();
      workerJobStarted = true;
      let result;
      let ocrError = "";
      try {
        result = await this.runWorkerTask(job.jobId, "ocr", {
          imagePath: screenshotPath,
          language: "eng",
          cachePath: this.tessCacheDir,
        });
      } catch (error) {
        throwIfAborted();
        ocrError = String(error?.message || "OCR worker failed").slice(0, 240);
      }
      throwIfAborted();
      const lines = (Array.isArray(result?.lines) ? result.lines : [])
        .slice(0, 600)
        .map((line) => ({
          text: String(line?.text || "").slice(0, 300),
          confidence: Number(line?.confidence) || 0,
          bbox: line?.bbox || null,
          words: (Array.isArray(line?.words) ? line.words : [])
            .slice(0, 60)
            .map((word) => ({
              text: String(word?.text || "").slice(0, 80),
              confidence: Number(word?.confidence) || 0,
              bbox: word?.bbox || null,
            })),
        }));
      return {
        screenshotDataUrl: `data:image/jpeg;base64,${imageBuffer.toString("base64")}`,
        imageWidth: Number(result?.imageWidth) || Number(imageMetadata.width) || 0,
        imageHeight:
          Number(result?.imageHeight) || Number(imageMetadata.height) || 0,
        lineCount: Number(result?.lineCount) || lines.length,
        avgConfidence: Number(result?.avgConfidence) || 0,
        lines,
        ocrError,
      };
    } finally {
      signal?.removeEventListener("abort", cancelWorker);
      this.finishJob(job.jobId);
      await this.deleteTempFile(screenshotPath);
    }
  }

  /**
   * Returns a renderer-safe snapshot without exposing local filesystem paths.
   */
  getSafeRendererState() {
    if (!this.latestState) return null;
    const s = this.latestState;
    return {
      tabId: s.tabId,
      isPrivate: Boolean(s.isPrivate),
      url: s.url,
      title: s.title,
      metadata: s.metadata || null,
      visualSignals: s.visualSignals || null,
      screenshot: s.screenshot
        ? {
            hasImage: Boolean(s.screenshot.imagePath),
            width: s.screenshot.width,
            height: s.screenshot.height,
            fileSize: s.screenshot.fileSize,
            method: s.screenshot.method,
            tileCount: s.screenshot.tileCount || 1,
            truncated: Boolean(s.screenshot.truncated),
            previewDataUrl: s.screenshot.previewDataUrl || "",
          }
        : null,
      usedOcr: Boolean(s.usedOcr),
      combinedText: s.combinedText || "",
      domText: s.domText || "",
      ocrUniqueText: s.ocrUniqueText || "",
      tables: s.tables || [],
      csvTables: s.csvTables || "",
      headings: s.headings || [],
      links: s.links || [],
      ocr: s.ocr
        ? {
            language: s.ocr.language,
            lineCount: s.ocr.lineCount,
            chunksProcessed: s.ocr.chunksProcessed,
            avgConfidence: s.ocr.avgConfidence,
            durationMs: s.ocr.durationMs,
            columnsDetected: s.ocr.structured?.columnsDetected || 1,
            text: s.ocr.text || "",
            lines: (s.ocr.lines || []).slice(0, 300).map((l) => ({
              text: l.text,
              confidence: l.confidence,
              bbox: l.bbox,
            })),
          }
        : null,
      capturedAt: s.capturedAt || null,
      extractedAt: s.extractedAt || null,
    };
  }

  async saveScreenshot(win) {
    const imgPath = this.latestState?.screenshot?.imagePath;
    if (!imgPath) {
      throw new Error("No captured screenshot is available to download.");
    }
    const safeTitle = String(this.latestState?.title || "jarvis-capture")
      .replace(/[^a-z0-9-_]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "jarvis-capture";

    const { canceled, filePath } = await this.dialog.showSaveDialog(win, {
      title: "Save Full-Page Screenshot",
      defaultPath: `${safeTitle}.png`,
      filters: [{ name: "PNG Image", extensions: ["png"] }],
    });
    if (canceled || !filePath) return { saved: false };

    await fs.copyFile(imgPath, filePath);
    return { saved: true, filename: path.basename(filePath) };
  }

  async exportText(win, { format = "txt", content = "" } = {}) {
    const ext = format === "md" ? "md" : "txt";
    const textToSave = String(content || this.latestState?.combinedText || "");
    if (!textToSave.trim()) {
      throw new Error("No extracted text is available to export.");
    }
    const safeTitle = String(this.latestState?.title || "jarvis-extracted")
      .replace(/[^a-z0-9-_]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "jarvis-extracted";

    const { canceled, filePath } = await this.dialog.showSaveDialog(win, {
      title: "Export Extracted Page Text",
      defaultPath: `${safeTitle}.${ext}`,
      filters: [
        {
          name: ext === "md" ? "Markdown Document" : "Text Document",
          extensions: [ext],
        },
      ],
    });
    if (canceled || !filePath) return { saved: false };

    await fs.writeFile(filePath, textToSave, "utf8");
    return { saved: true, filename: path.basename(filePath) };
  }

  async exportCsv(win, { csvContent = "", defaultName = "jarvis-tables.csv" } = {}) {
    const csv = String(csvContent || this.latestState?.csvTables || "");
    if (!csv.trim()) {
      throw new Error("No table data is available to export as CSV.");
    }
    const safeName = String(defaultName || "jarvis-tables.csv")
      .replace(/[^a-z0-9-_.]+/gi, "-")
      .replace(/^-+|-+$/g, "");
    const { canceled, filePath } = await this.dialog.showSaveDialog(win, {
      title: "Export Extracted Tables (CSV)",
      defaultPath: safeName.endsWith(".csv") ? safeName : `${safeName}.csv`,
      filters: [{ name: "CSV Spreadsheet", extensions: ["csv"] }],
    });
    if (canceled || !filePath) return { saved: false };

    await fs.writeFile(filePath, csv, "utf8");
    return { saved: true, filename: path.basename(filePath) };
  }
}

module.exports = {
  PageIntelligenceService,
};
