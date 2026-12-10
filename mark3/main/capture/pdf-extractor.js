//==========================================================
//
// main/capture/pdf-extractor.js
//
// Extracts structured page text & metadata from PDF URLs
// using pdfjs-dist, preserving visual line/column reading order.
//
//==========================================================

const fs = require("node:fs/promises");
const { fileURLToPath } = require("node:url");

let pdfjsModulePromise = null;

async function getPdfJs() {
  if (!pdfjsModulePromise) {
    pdfjsModulePromise = import("pdfjs-dist/legacy/build/pdf.mjs");
  }
  return await pdfjsModulePromise;
}

function isPdfUrl(url = "", contentType = "") {
  if (String(contentType || "").toLowerCase().includes("application/pdf")) {
    return true;
  }
  try {
    const parsed = new URL(String(url || ""));
    return parsed.pathname.toLowerCase().endsWith(".pdf");
  } catch {
    return String(url || "").toLowerCase().includes(".pdf");
  }
}

async function loadPdfBuffer(url, webContents = null) {
  const parsed = new URL(url);
  if (parsed.protocol === "file:") {
    return await fs.readFile(fileURLToPath(parsed));
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported PDF URL protocol: ${parsed.protocol}`);
  }
  const fetcher =
    webContents && !webContents.isDestroyed() && webContents.session?.fetch
      ? webContents.session.fetch.bind(webContents.session)
      : fetch;
  const response = await fetcher(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch PDF (${response.status} ${response.statusText})`);
  }
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/**
 * Reconstructs visual line order from pdf.js text content items.
 */
function reconstructPdfPageLines(items = []) {
  const tokens = items
    .filter((item) => item && typeof item.str === "string" && item.str.trim())
    .map((item) => ({
      str: item.str,
      x: Number(item.transform?.[4] || 0),
      y: Number(item.transform?.[5] || 0),
      height: Math.abs(Number(item.transform?.[3] || item.height || 10)),
    }))
    // PDF Y coordinate originates at bottom-left, so sort descending Y, ascending X
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const lines = [];
  for (const token of tokens) {
    const tolerance = Math.max(3, token.height * 0.45);
    const current = lines[lines.length - 1];
    if (current && Math.abs(current.y - token.y) <= tolerance) {
      current.tokens.push(token);
    } else {
      lines.push({ y: token.y, tokens: [token] });
    }
  }

  return lines
    .map((line) =>
      line.tokens
        .sort((a, b) => a.x - b.x)
        .map((t) => t.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
}

async function extractPdfFromUrl(url, { webContents = null, maxPages = 40, onProgress = null } = {}) {
  const pdfjs = await getPdfJs();
  const buffer = await loadPdfBuffer(url, webContents);
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableWorker: true,
    verbosity: 0,
  });

  const pdfDoc = await loadingTask.promise;
  const totalPages = pdfDoc.numPages || 0;
  const pagesToRead = Math.min(totalPages, maxPages);
  const pages = [];
  let docTitle = "";

  try {
    const meta = await pdfDoc.getMetadata();
    docTitle = String(meta?.info?.Title || "").trim();
  } catch {}

  for (let pageNum = 1; pageNum <= pagesToRead; pageNum += 1) {
    const page = await pdfDoc.getPage(pageNum);
    const textContent = await page.getTextContent();
    const lines = reconstructPdfPageLines(textContent.items || []);
    const pageText = lines.join("\n");
    pages.push({
      pageNumber: pageNum,
      text: pageText,
      charCount: pageText.length,
    });
    if (typeof onProgress === "function") {
      onProgress({
        stage: "pdf",
        percent: Math.round((pageNum / Math.max(1, pagesToRead)) * 100),
        message: `Extracted PDF page ${pageNum} of ${pagesToRead}`,
      });
    }
  }

  await pdfDoc.destroy();

  const fullText = pages
    .map((p) => (p.text ? `--- Page ${p.pageNumber} ---\n${p.text}` : ""))
    .filter(Boolean)
    .join("\n\n");

  const nonSpaceChars = fullText.replace(/\s+/g, "").length;
  const isScannedPdf = totalPages > 0 && nonSpaceChars < 60;

  return {
    isPdf: true,
    pageCount: totalPages,
    pagesRead: pagesToRead,
    title: docTitle || decodeURIComponent(url.split("/").pop() || "PDF Document"),
    pages,
    text: fullText,
    isScannedPdf,
  };
}

module.exports = {
  isPdfUrl,
  loadPdfBuffer,
  extractPdfFromUrl,
  reconstructPdfPageLines,
};
