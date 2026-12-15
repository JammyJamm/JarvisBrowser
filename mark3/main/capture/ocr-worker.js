//==========================================================
//
// main/capture/ocr-worker.js
//
// Background Worker Thread for image stitching, thumbnail
// preview generation, and chunked multi-language Tesseract OCR.
//
//==========================================================

const { parentPort } = require("node:worker_threads");
const path = require("node:path");
const fs = require("node:fs/promises");
const { pathToFileURL } = require("node:url");
const sharp = require("sharp");
const { createWorker } = require("tesseract.js");
const SUPPORTED_LANGUAGES = new Set([
  "eng",
  "eng+spa",
  "eng+fra",
  "eng+deu",
  "eng+hin",
  "eng+tam",
  "eng+jpn",
  "eng+chi_sim",
]);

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

const cancelledJobs = new Set();

function postProgress(jobId, payload) {
  parentPort.postMessage({ type: "progress", jobId, ...payload });
}

function postResult(jobId, result) {
  parentPort.postMessage({ type: "result", jobId, result });
}

function postError(jobId, error) {
  parentPort.postMessage({
    type: "error",
    jobId,
    error: error?.message || String(error),
  });
}

async function generatePreviewDataUrl(sourceInput, maxWidth = 1100) {
  const meta = await sharp(sourceInput, { limitInputPixels: false }).metadata();
  const targetWidth = Math.min(meta.width || maxWidth, maxWidth);
  const previewBuf = await sharp(sourceInput, { limitInputPixels: false })
    .resize({ width: targetWidth, withoutEnlargement: true })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();
  return `data:image/jpeg;base64,${previewBuf.toString("base64")}`;
}

async function handlePrepareSingleCapture(jobId, payload) {
  const { imageBuffer, targetPath, previewMaxWidth = 1100 } = payload;
  const buf = Buffer.from(imageBuffer);
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, buf);

  const meta = await sharp(buf, { limitInputPixels: false }).metadata();
  const previewDataUrl = await generatePreviewDataUrl(buf, previewMaxWidth);

  return {
    imagePath: targetPath,
    width: meta.width || 0,
    height: meta.height || 0,
    fileSize: buf.length,
    previewDataUrl,
  };
}

async function handleStitchTiles(jobId, payload) {
  const { tiles = [], targetPath, previewMaxWidth = 1100, maxOutputHeight = 28000 } = payload;
  if (!Array.isArray(tiles) || tiles.length === 0) {
    throw new Error("No screenshot tiles provided for stitching.");
  }

  postProgress(jobId, { stage: "stitching", percent: 15, message: "Preparing tiles..." });

  const prepared = [];
  let totalHeight = 0;
  let canvasWidth = 0;

  for (let i = 0; i < tiles.length; i += 1) {
    if (cancelledJobs.has(jobId)) throw new Error("Capture cancelled.");

    const tile = tiles[i];
    const rawBuf = Buffer.from(tile.buffer);
    const meta = await sharp(rawBuf, { limitInputPixels: false }).metadata();
    const origW = meta.width || tile.width || 1200;
    const origH = meta.height || tile.height || 800;

    const cropTop = Math.max(0, Math.min(origH - 1, Math.round(tile.cropTop || 0)));
    const cropHeight = Math.max(1, origH - cropTop);

    let tileBuf = rawBuf;
    if (cropTop > 0) {
      tileBuf = await sharp(rawBuf, { limitInputPixels: false })
        .extract({ left: 0, top: cropTop, width: origW, height: cropHeight })
        .png()
        .toBuffer();
    }

    canvasWidth = Math.max(canvasWidth, origW);
    prepared.push({
      input: tileBuf,
      left: 0,
      top: totalHeight,
      height: cropHeight,
    });
    totalHeight += cropHeight;

    postProgress(jobId, {
      stage: "stitching",
      percent: 15 + Math.round(((i + 1) / tiles.length) * 45),
      message: `Prepared tile ${i + 1} of ${tiles.length}`,
    });
  }

  if (cancelledJobs.has(jobId)) throw new Error("Capture cancelled.");

  // Cap ultra-long pages cleanly so sharp/libvips PNG export remains reliable
  const clampedHeight = Math.min(totalHeight, maxOutputHeight);
  const compositeInputs = prepared
    .filter((item) => item.top < clampedHeight)
    .map((item) => ({
      input: item.input,
      left: item.left,
      top: item.top,
    }));

  postProgress(jobId, { stage: "stitching", percent: 72, message: "Compositing full-page PNG..." });

  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await sharp({
    create: {
      width: canvasWidth,
      height: clampedHeight,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
    limitInputPixels: false,
  })
    .composite(compositeInputs)
    .png({ compressionLevel: 6 })
    .toFile(targetPath);

  const stat = await fs.stat(targetPath);
  postProgress(jobId, { stage: "stitching", percent: 90, message: "Generating preview..." });
  const previewDataUrl = await generatePreviewDataUrl(targetPath, previewMaxWidth);

  return {
    imagePath: targetPath,
    width: canvasWidth,
    height: clampedHeight,
    truncated: totalHeight > maxOutputHeight,
    fileSize: stat.size,
    previewDataUrl,
  };
}

async function handleRunOcr(jobId, payload) {
  const {
    imagePath,
    language = "eng",
    cachePath,
    chunkHeight = 2000,
    overlap = 120,
  } = payload;

  if (!imagePath) {
    throw new Error("Missing imagePath for OCR.");
  }
  if (!SUPPORTED_LANGUAGES.has(language)) {
    throw new Error(`Unsupported OCR language: ${language}`);
  }

  const startedAt = Date.now();
  const pageIntel = await getPageIntelligence();
  const meta = await sharp(imagePath, { limitInputPixels: false }).metadata();
  const origWidth = meta.width || 1200;
  const origHeight = meta.height || 800;

  // Build chunk slices with overlap
  const chunks = [];
  const step = Math.max(400, chunkHeight - overlap);
  for (let top = 0; top < origHeight; top += step) {
    const height = Math.min(chunkHeight, origHeight - top);
    chunks.push({ top, height });
    if (top + height >= origHeight) break;
  }

  postProgress(jobId, {
    stage: "ocr-init",
    percent: 5,
    message: `Initializing OCR engine (${language})...`,
  });

  const workerOptions = {
    logger: (msg) => {
      if (msg?.status === "loading language traineddata" && typeof msg.progress === "number") {
        postProgress(jobId, {
          stage: "ocr-init",
          percent: Math.min(18, Math.round(msg.progress * 18)),
          message: `Loading OCR language data (${language})...`,
        });
      }
    },
  };
  if (cachePath) {
    await fs.mkdir(cachePath, { recursive: true });
    workerOptions.cachePath = cachePath;
  }

  const tesseractWorker = await createWorker(language, 1, workerOptions);

  const allLines = [];
  const rawBlocks = [];
  let confidenceSum = 0;
  let confidenceCount = 0;

  try {
    for (let idx = 0; idx < chunks.length; idx += 1) {
      if (cancelledJobs.has(jobId)) {
        throw new Error("OCR cancelled.");
      }

      const chunk = chunks[idx];
      postProgress(jobId, {
        stage: "ocr",
        percent: 20 + Math.round((idx / chunks.length) * 72),
        message: `Running OCR on section ${idx + 1} of ${chunks.length}...`,
      });

      // Preprocess slice with sharp for sharper OCR
      const targetScale = origWidth < 1000 ? 1.5 : origWidth > 2400 ? 2400 / origWidth : 1;
      let pipeline = sharp(imagePath, { limitInputPixels: false })
        .extract({ left: 0, top: chunk.top, width: origWidth, height: chunk.height })
        .grayscale()
        .normalize();

      if (targetScale !== 1) {
        pipeline = pipeline.resize({
          width: Math.max(1, Math.round(origWidth * targetScale)),
        });
      }

      const chunkBuf = await pipeline.png().toBuffer();
      const { data } = await tesseractWorker.recognize(
        chunkBuf,
        {},
        { blocks: true, text: true },
      );

      if (cancelledJobs.has(jobId)) {
        throw new Error("OCR cancelled.");
      }

      const blocks = Array.isArray(data?.blocks) ? data.blocks : [];
      for (const block of blocks) {
        const blockParas = Array.isArray(block.paragraphs) ? block.paragraphs : [];
        for (const para of blockParas) {
          const lines = Array.isArray(para.lines) ? para.lines : [];
          for (const line of lines) {
            const text = String(line.text || "").replace(/\s+/g, " ").trim();
            if (!text) continue;
            const bbox = {
              x0: Math.round((line.bbox?.x0 || 0) / targetScale),
              y0: Math.round((line.bbox?.y0 || 0) / targetScale + chunk.top),
              x1: Math.round((line.bbox?.x1 || 0) / targetScale),
              y1: Math.round((line.bbox?.y1 || 0) / targetScale + chunk.top),
            };
            const confidence = Number(line.confidence || 0);
            confidenceSum += confidence;
            confidenceCount += 1;

            allLines.push({
              text,
              confidence,
              bbox,
              words: Array.isArray(line.words)
                ? line.words.map((w) => ({
                    text: w.text,
                    confidence: Number(w.confidence || 0),
                    bbox: {
                      x0: Math.round((w.bbox?.x0 || 0) / targetScale),
                      y0: Math.round((w.bbox?.y0 || 0) / targetScale + chunk.top),
                      x1: Math.round((w.bbox?.x1 || 0) / targetScale),
                      y1: Math.round((w.bbox?.y1 || 0) / targetScale + chunk.top),
                    },
                  }))
                : [],
            });
          }
        }
        if (block.text && block.text.trim()) {
          rawBlocks.push({
            text: block.text.trim(),
            confidence: Number(block.confidence || 0),
            bbox: {
              x0: Math.round((block.bbox?.x0 || 0) / targetScale),
              y0: Math.round((block.bbox?.y0 || 0) / targetScale + chunk.top),
              x1: Math.round((block.bbox?.x1 || 0) / targetScale),
              y1: Math.round((block.bbox?.y1 || 0) / targetScale + chunk.top),
            },
          });
        }
      }
    }
  } finally {
    try {
      await tesseractWorker.terminate();
    } catch {}
  }

  postProgress(jobId, {
    stage: "ocr",
    percent: 95,
    message: "Structuring headings, columns, and tables...",
  });

  // Deduplicate overlapping chunk lines while preserving bounding boxes
  const dedupedLines = [];
  const seenKeys = [];
  for (const line of allLines) {
    const key = pageIntel.normalizeComparisonKey(line.text);
    if (!key) continue;
    const isOverlapDuplicate = dedupedLines.some(
      (prev) =>
        Math.abs(prev.bbox.y0 - line.bbox.y0) <= 36 &&
        pageIntel.normalizeComparisonKey(prev.text) === key,
    );
    if (isOverlapDuplicate) continue;
    const isRecentDup = seenKeys.slice(-6).includes(key);
    if (isRecentDup && line.text.length > 15) continue;
    dedupedLines.push(line);
    seenKeys.push(key);
  }

  const structured = pageIntel.structureOcrLayout(dedupedLines, origWidth);
  const avgConfidence = confidenceCount > 0 ? Math.round(confidenceSum / confidenceCount) : 0;

  return {
    language,
    imageWidth: origWidth,
    imageHeight: origHeight,
    chunksProcessed: chunks.length,
    lineCount: dedupedLines.length,
    avgConfidence,
    lines: dedupedLines.slice(0, 600),
    blocks: rawBlocks.slice(0, 200),
    structured,
    text: structured.orderedText,
    durationMs: Date.now() - startedAt,
  };
}

parentPort.on("message", async (msg) => {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "cancel") {
    if (msg.jobId) cancelledJobs.add(msg.jobId);
    return;
  }

  const { jobId, type, payload } = msg;
  try {
    let result;
    if (type === "prepare-single") {
      result = await handlePrepareSingleCapture(jobId, payload);
    } else if (type === "stitch") {
      result = await handleStitchTiles(jobId, payload);
    } else if (type === "ocr") {
      result = await handleRunOcr(jobId, payload);
    } else {
      throw new Error(`Unknown worker task type: ${type}`);
    }
    if (cancelledJobs.has(jobId)) {
      throw new Error("Operation cancelled.");
    }
    postResult(jobId, result);
  } catch (err) {
    postError(jobId, err);
  } finally {
    cancelledJobs.delete(jobId);
  }
});
