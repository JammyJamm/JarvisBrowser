//==========================================================
//
// main/capture/dom-extractor.js
//
// Extracts structured DOM text, headings, tables, links,
// metadata, and visual OCR signals from an active WebContents
// using the shared @jarvis/page-intelligence extractor script.
//
//==========================================================

const path = require("node:path");
const { pathToFileURL } = require("node:url");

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

async function buildDomExtractionScript() {
  const pageIntel = await getPageIntelligence();
  return pageIntel.getDomExtractionScript();
}

async function extractDomContent(webContents) {
  if (!webContents || webContents.isDestroyed()) {
    throw new Error("No active webpage available for DOM extraction.");
  }
  const script = await buildDomExtractionScript();
  return await webContents.executeJavaScript(script, true);
}

module.exports = {
  extractDomContent,
  buildDomExtractionScript,
};
