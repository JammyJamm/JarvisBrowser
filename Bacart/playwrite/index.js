import express from "express";
import cors from "cors";
import { chromium } from "playwright";
import { createWorker } from "tesseract.js";
import {
  getTodayDateId,
  saveCoordinateHistory,
  saveFiveNumberTieWindows,
  saveRound,
} from "./gameservice.js";

const app = express();
app.use(cors({ origin: "http://localhost:3006" }));
app.use(express.json());

/* ---------------- MEMORY ---------------- */
let roundHistory = [];
let lastHistorySvgRounds = [];

function sameRound(left, right) {
  return JSON.stringify(left) === JSON.stringify(right);
}

function getNewRounds(rounds, previousRounds) {
  if (!Array.isArray(rounds) || rounds.length === 0) return [];
  if (!Array.isArray(previousRounds) || previousRounds.length === 0) {
    return rounds;
  }

  // Ignore a transient partial SVG, then return only rounds after the
  // largest overlap between the previous and current snapshots.
  if (
    rounds.length <= previousRounds.length &&
    rounds.every((round, index) => sameRound(round, previousRounds[index]))
  ) {
    return [];
  }

  const maxOverlap = Math.min(rounds.length, previousRounds.length);
  for (let overlap = maxOverlap; overlap > 0; overlap -= 1) {
    const previousSuffix = previousRounds.slice(-overlap);
    const currentPrefix = rounds.slice(0, overlap);
    if (
      previousSuffix.every((round, index) =>
        sameRound(round, currentPrefix[index]),
      )
    ) {
      return rounds.slice(overlap);
    }
  }

  return rounds;
}

function appendSvgRoundsToHistory(date, rounds, baseDate = new Date()) {
  if (!date || !Array.isArray(rounds) || rounds.length === 0) return;

  let day = roundHistory.find((entry) => entry[date]);
  if (!day) {
    day = { [date]: [] };
    roundHistory.unshift(day);
  }

  rounds.forEach((round, index) => {
    const timestamp = new Date(
      baseDate.getTime() - (rounds.length - index - 1) * 1000,
    );
    day[date].push({
      [timestamp.toLocaleTimeString("en-US")]: round,
    });
  });

  if (day[date].length > 200) {
    day[date].splice(0, day[date].length - 200);
  }
}

/* ---------------- PLAYWRIGHT ---------------- */
let browser;
let page;
let scrapeInProgress = false;
let scrapeTimer;
let inactivityPopupTimer;
let inactivityPopupCheckInProgress = false;
let inactivityPopupWasActive = false;
let inactivityPopupOcrWorker;
let lastInactivityPopupOcrAt = 0;
const TARGET_IFRAME_URL =
  "https://5ixuqg75.nijsdyfigq.link/frontend/evo/r3/#category=blackjack";
const TARGET_FRAME_KEYWORDS = [
  "5ixuqg75.nijsdyfigq.link",
  "category=blackjack",
  "/frontend/evo/r3/",
  "/frontend/evo/",
];

/* Get the live Evolution game iframe safely. */
async function getGameFrame() {
  if (!page || page.isClosed()) return null;

  for (let attempt = 0; attempt < 8; attempt++) {
    for (const frame of page.frames()) {
      if (frame === page.mainFrame()) continue;

      try {
        const frameUrl = frame.url();
        if (TARGET_FRAME_KEYWORDS.some((kw) => frameUrl.includes(kw))) {
          return frame;
        }

        const targetEl = frame.locator(
          ".ZCkdxY, .i-1wnr, [class*='i-1wnr'], svg[data-role='recent-results'], [data-role='round-history']",
        );
        if (await targetEl.count()) {
          return frame;
        }
      } catch {
        // The iframe can be replaced while the page is refreshing.
      }
    }

    await page.waitForTimeout(500);
  }

  return null;
}

async function getGameFrameWithSvg() {
  if (!page || page.isClosed()) return null;

  const historySelectors = [
    ".ZCkdxY",
    "svg.i-1wnr",
    ".i-1wnr",
    "[class*='i-1wnr']",
    "svg[data-role='recent-results']",
    "[data-role='round-history']",
    "[data-role='recent-results']",
    "svg[data-type='coordinates']",
  ];
  const fallbackHistorySelectors = ["[class*='history']"];

  for (let attempt = 0; attempt < 8; attempt++) {
    const frames = page.frames().filter((frame) => frame !== page.mainFrame());
    const orderedFrames = frames.sort((left, right) => {
      let leftIsTarget = false;
      let rightIsTarget = false;
      try {
        leftIsTarget = TARGET_FRAME_KEYWORDS.some((keyword) =>
          left.url().includes(keyword),
        );
        rightIsTarget = TARGET_FRAME_KEYWORDS.some((keyword) =>
          right.url().includes(keyword),
        );
      } catch {
        // Detached frames are checked and ignored below.
      }
      return Number(rightIsTarget) - Number(leftIsTarget);
    });

    for (const selectors of [historySelectors, fallbackHistorySelectors]) {
      for (const frame of orderedFrames) {
        for (const selector of selectors) {
          try {
            if ((await frame.locator(selector).count()) > 0) return frame;
          } catch {
            // The iframe can be replaced while the game is loading.
            break;
          }
        }
      }
    }

    await page.waitForTimeout(500);
  }

  console.warn(
    "⚠️ No frame exposed a round-history marker:",
    await Promise.all(
      page.frames()
        .filter((frame) => frame !== page.mainFrame())
        .map(async (frame) => {
          const selectorCounts = {};
          for (const selector of historySelectors) {
            try {
              selectorCounts[selector] = await frame.locator(selector).count();
            } catch {
              selectorCounts[selector] = "frame unavailable";
            }
          }
          return { url: frame.url(), selectorCounts };
        }),
    ),
  );
  return null;
}

async function closeRoundHistoryPopup() {
  if (!page || page.isClosed()) return false;

  for (const frame of page.frames()) {
    try {
      const closeButton = frame.getByRole("button", {
        name: "CLOSE",
        exact: true,
      });

      if ((await closeButton.count()) === 0) continue;
      const button = closeButton.first();
      if (!(await button.isVisible({ timeout: 500 }))) continue;

      await button.scrollIntoViewIfNeeded({ timeout: 1000 });
      try {
        await button.click({ timeout: 2000 });
      } catch {
        // Popup animations can keep the button unstable; force the user-facing
        // button click, then use the DOM event only as a final fallback.
        try {
          await button.click({ timeout: 1000, force: true });
        } catch {
          await button.evaluate((element) => element.click());
        }
      }
      console.log("🖱️ Closed round-history popup");
      return true;
    } catch (error) {
      console.warn(
        `⚠️ Unable to close round-history popup in frame: ${error.message}`,
      );
    }
  }

  return false;
}

async function clickRoundHistoryPlayButton() {
  if (!page || page.isClosed()) return false;

  for (const frame of page.frames()) {
    try {
      const playButton = frame
        .locator("button[data-role='play-button']")
        .first();
      if ((await playButton.count()) === 0) continue;
      if (!(await playButton.isVisible({ timeout: 500 }))) continue;

      await playButton.scrollIntoViewIfNeeded({ timeout: 1000 });
      try {
        await playButton.click({ timeout: 2000 });
      } catch {
        try {
          await playButton.click({ timeout: 1000, force: true });
        } catch {
          await playButton.evaluate((element) => element.click());
        }
      }
      console.log("🖱️ Clicked round-history play button");
      return true;
    } catch (error) {
      console.warn(
        `⚠️ Unable to click round-history play button in frame: ${error.message}`,
      );
    }
  }

  return false;
}

async function recognizePageScreenshot(frame) {
  try {
    if (!inactivityPopupOcrWorker) {
      inactivityPopupOcrWorker = await createWorker("eng");
    }

    const screenshot = frame
      ? await frame.locator("body").screenshot({
          scale: "css",
          timeout: 15000,
        })
      : await page.screenshot({ scale: "css", timeout: 15000 });
    const { data } = await inactivityPopupOcrWorker.recognize(
      screenshot,
      {},
      { blocks: true },
    );
    const words = (data.blocks || []).flatMap((block) =>
      (block.paragraphs || []).flatMap((paragraph) =>
        (paragraph.lines || []).flatMap((line) => line.words || []),
      ),
    );
    return { ...data, words };
  } catch (error) {
    console.warn("⚠️ Page screenshot OCR failed:", error.message);
    return null;
  }
}

async function detectInactivityPopupWithOcr() {
  if (Date.now() - lastInactivityPopupOcrAt < 3000) return false;
  lastInactivityPopupOcrAt = Date.now();
  const ocrResult = await recognizePageScreenshot();
  return /\bSESSION\s+EXPIRED\b/i.test(
    (ocrResult?.text || "").replace(/\s+/g, " "),
  );
}

async function clickBaccaratSicBoCategoryWithOcr(frame) {
  const ocrResult = await recognizePageScreenshot(frame);
  const normalizedText = (ocrResult?.text || "")
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .trim();
  if (!/\bbaccarat\s+sic\s+bo\b/.test(normalizedText)) return false;

  const words = ocrResult.words || [];
  const wordText = (word) => word.text.toLowerCase().replace(/[^a-z]+/g, "");
  const baccaratIndex = words.findIndex(
    (word) => wordText(word) === "baccarat",
  );
  const sicIndex = words.findIndex(
    (word, index) => index > baccaratIndex && wordText(word) === "sic",
  );
  const boIndex = words.findIndex(
    (word, index) => index > sicIndex && wordText(word) === "bo",
  );
  if (baccaratIndex < 0 || sicIndex < 0 || boIndex < 0) return false;

  const labelWords = [
    words[baccaratIndex],
    words[sicIndex],
    words[boIndex],
  ];
  const x = Math.round(
    (Math.min(...labelWords.map((word) => word.bbox.x0)) +
      Math.max(...labelWords.map((word) => word.bbox.x1))) /
      2,
  );
  const y = Math.round(
    (Math.min(...labelWords.map((word) => word.bbox.y0)) +
      Math.max(...labelWords.map((word) => word.bbox.y1))) /
      2,
  );

  try {
    await frame
      .locator("body")
      .click({ position: { x, y }, force: true, timeout: 3000 });
    console.log(`🖱️ OCR clicked "Baccarat & Sic Bo" in frame ${frame.url()}`);
    return true;
  } catch (error) {
    console.warn(
      `⚠️ OCR category click failed in frame ${frame.url()}: ${error.message}`,
    );
    return false;
  }
}

async function clickBaccaratSicBoCategoryInFrame(frame) {
  let category;
  try {
    category = frame.locator("#category-navigator-baccarat_sicbo").first();
    if ((await category.count()) === 0 || !(await category.isVisible())) {
      category = frame.getByText("Baccarat & Sic Bo", { exact: true }).first();
    }
    if ((await category.count()) === 0 || !(await category.isVisible())) {
      return false;
    }
  } catch (error) {
    if (!frame.isDetached()) {
      console.warn(
        `⚠️ Unable to locate Baccarat & Sic Bo in frame ${new URL(frame.url()).host}: ${error.message}`,
      );
    }
    return false;
  }

  const activeState = category.locator("[data-active]").first();
  const targets = [
    category.locator(":scope > div").first(),
    category.getByText("Baccarat & Sic Bo", { exact: true }).first(),
    category.locator("svg").first(),
    category,
  ];

  for (const target of targets) {
    try {
      if ((await target.count()) === 0 || !(await target.isVisible())) continue;
      await target.scrollIntoViewIfNeeded({ timeout: 1500 });
      try {
        await target.click({ timeout: 2000 });
      } catch {
        try {
          await target.click({ timeout: 1500, force: true });
        } catch {
          await target.evaluate((element) => element.click());
        }
      }

      if ((await activeState.count()) === 0) {
        console.log(
          `🖱️ Clicked "Baccarat & Sic Bo" in frame ${new URL(frame.url()).host}`,
        );
        return true;
      }

      for (let attempt = 0; attempt < 8; attempt += 1) {
        if ((await activeState.getAttribute("data-active")) === "true") {
          console.log(
            `🖱️ "Baccarat & Sic Bo" is active in frame ${new URL(frame.url()).host}`,
          );
          return true;
        }
        await frame.waitForTimeout(250);
      }
    } catch (error) {
      if (!frame.isDetached()) {
        console.warn(
          `⚠️ Category click attempt failed in frame ${new URL(frame.url()).host}: ${error.message}`,
        );
      }
    }
  }

  console.warn(
    `⚠️ Category click did not activate in frame ${new URL(frame.url()).host}`,
  );
  return false;
}

async function clickBaccaratSicBoCategory() {
  const deadline = Date.now() + 15000;
  const lastOcrAtByFrame = new Map();
  const frameSummary = [];
  const pages = new Set([page]);
  if (browser) {
    for (const context of browser.contexts()) {
      for (const openPage of context.pages()) pages.add(openPage);
    }
  }

  while (Date.now() < deadline) {
    for (const candidatePage of pages) {
      if (!candidatePage || candidatePage.isClosed()) continue;

      for (const frame of candidatePage.frames()) {
        if (await clickBaccaratSicBoCategoryInFrame(frame)) return true;
      }
    }

    for (const candidatePage of pages) {
      if (!candidatePage || candidatePage.isClosed()) continue;

      for (const frame of candidatePage.frames()) {
        const lastOcrAt = lastOcrAtByFrame.get(frame) || 0;
        if (Date.now() - lastOcrAt >= 2000) {
          lastOcrAtByFrame.set(frame, Date.now());
          if (await clickBaccaratSicBoCategoryWithOcr(frame)) return true;
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  for (const candidatePage of pages) {
    if (!candidatePage || candidatePage.isClosed()) continue;
    for (const frame of candidatePage.frames()) {
      try {
        const category = frame
          .locator("#category-navigator-baccarat_sicbo")
          .first();
        const count = await category.count();
        const activeMarker = category.locator("[data-active]").first();
        const activeMarkerCount =
          count > 0 ? await activeMarker.count() : 0;
        frameSummary.push({
          frame: new URL(frame.url()).host || "main frame",
          categoryFound: count > 0,
          categoryVisible: count > 0 ? await category.isVisible() : false,
          active:
            activeMarkerCount > 0
              ? await activeMarker.getAttribute("data-active")
              : null,
        });
      } catch {
        frameSummary.push({
          frame: new URL(frame.url()).host || "main frame",
          error: "frame changed during inspection",
        });
      }
    }
  }

  console.warn(
    '⚠️ "Baccarat & Sic Bo" category was not clickable. Frame diagnostics:',
    JSON.stringify(frameSummary),
  );
  return false;
}

async function checkInactivityPopup() {
  if (!page || page.isClosed() || inactivityPopupCheckInProgress) return false;

  inactivityPopupCheckInProgress = true;
  try {
    let popupActive = false;
    for (const frame of page.frames()) {
      try {
        const popup = frame.locator(
          '[data-role="popup"][data-popup-id="inactivity"]',
        );
        if ((await popup.count()) > 0 && (await popup.first().isVisible())) {
          popupActive = true;
          break;
        }
      } catch {
        // Frames may detach while the page is navigating.
      }
    }
    if (!popupActive) {
      popupActive = await detectInactivityPopupWithOcr();
      if (popupActive) {
        console.warn("🔎 OCR detected the SESSION EXPIRED popup");
      }
    }

    if (!popupActive) {
      inactivityPopupWasActive = false;
      return false;
    }
    if (inactivityPopupWasActive) return true;

    inactivityPopupWasActive = true;
    console.warn("⚠️ Inactivity popup detected; refreshing page");
    await page.reload({ timeout: 60000, waitUntil: "domcontentloaded" });
    console.log("🔁 Page refreshed after inactivity popup");
    await clickBaccaratSicBoCategory();
    return true;
  } catch (error) {
    inactivityPopupWasActive = false;
    console.error("❌ Failed to refresh after inactivity popup:", error);
    return false;
  } finally {
    inactivityPopupCheckInProgress = false;
  }
}

function startInactivityPopupMonitor() {
  if (inactivityPopupTimer) return;
  inactivityPopupTimer = setInterval(() => {
    void checkInactivityPopup();
  }, 1000);
}

async function requestRoundHistory() {
  if (scrapeInProgress) {
    console.warn("⚠️ Previous /round-history request is still running");
    return;
  }

  scrapeInProgress = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    await closeRoundHistoryPopup();
    await clickRoundHistoryPlayButton();
    console.log("📡 Calling /round-history");
    const response = await fetch(`http://127.0.0.1:${PORT}/round-history`, {
      signal: controller.signal,
    });
    console.log(`📡 /round-history response: HTTP ${response.status}`);
    if (!response.ok) {
      console.warn(`⚠️ Automatic scrape returned HTTP ${response.status}`);
    }
  } catch (error) {
    console.error("❌ Automatic scrape request failed:", error.message);
  } finally {
    clearTimeout(timeout);
    scrapeInProgress = false;
  }
}

function startAutomaticScraping() {
  if (scrapeTimer) return;
  const intervalMs = Number(process.env.SCRAPE_INTERVAL_MS) || 5000;
  console.log(`🔄 Automatic SVG scraping enabled every ${intervalMs}ms`);
  setTimeout(requestRoundHistory, 1000);
  scrapeTimer = setInterval(() => {
    console.log("⏱️ Scrape interval tick");
    void requestRoundHistory();
  }, intervalMs);
}

/* ---------------- LAUNCH BROWSER ---------------- */
(async () => {
  try {
    browser = await chromium.launch({ headless: false });
    page = await browser.newPage();
    page.setDefaultTimeout(0);
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) {
        roundHistory = [];
        lastHistorySvgRounds = [];
        console.log("🔁 Page refreshed; SVG round tracking reset");
      }
    });
    startInactivityPopupMonitor();

    const loginUrl = "https://1-x-bet-india.com/en/user/login";
    let lastError;

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await page.goto(loginUrl, {
          timeout: 60000,
          waitUntil: "domcontentloaded",
        });
        console.log("🌐 Login manually → open Aviator game");
        return;
      } catch (error) {
        lastError = error;
        console.error(
          `⚠️ Login page navigation failed (attempt ${attempt}/3): ${error.message}`,
        );
        if (attempt < 3) await page.waitForTimeout(3000);
      }
    }

    throw lastError;
  } catch (error) {
    console.error("❌ Browser startup failed:", error);
  }
})();

/* ---------------- HISTORY ---------------- */
app.get("/round-history", async (req, res) => {
  try {
    console.log("📥 /round-history requested");
    const gameFrame = await getGameFrame();
    if (!gameFrame) {
      console.warn("⚠️ /round-history: game iframe not ready");
      return res.status(503).json({
        success: false,
        error: "Game iframe is not ready. Open the game and try again.",
      });
    }

    const frame = await getGameFrameWithSvg();
    if (!frame) {
      console.warn("⚠️ /round-history: recent-results SVG not ready");
      return res.status(503).json({
        success: false,
        error: "Game history SVG is not ready. Open the game and try again.",
      });
    }

    const svgData = await frame.evaluate(() => {
      // Helper to serialize an SVG node and its children into JSON-compatible structure
      function serializeSvg(node) {
        if (!node || node.nodeType !== Node.ELEMENT_NODE) return null;
        const attributes = {};
        if (node.attributes) {
          for (let i = 0; i < node.attributes.length; i++) {
            attributes[node.attributes[i].name] = node.attributes[i].value;
          }
        }
        let directText = "";
        for (let i = 0; i < node.childNodes.length; i++) {
          if (node.childNodes[i].nodeType === Node.TEXT_NODE) {
            const t = (node.childNodes[i].textContent || "").trim();
            if (t) directText = directText ? `${directText} ${t}` : t;
          }
        }
        const children = [];
        for (let i = 0; i < node.children.length; i++) {
          const childJson = serializeSvg(node.children[i]);
          if (childJson) children.push(childJson);
        }
        const res = {
          tagName: node.tagName.toLowerCase(),
          attributes: Object.keys(attributes).length ? attributes : undefined,
        };
        if (directText) res.textContent = directText;
        else if (children.length === 0 && (node.textContent || "").trim()) {
          res.textContent = node.textContent.trim();
        }
        if (children.length) res.children = children;
        return res;
      }

      // Check whether element with class i-1wnr exists, or inspect fallback selectors
      const PRIMARY_CLASS = ".i-1wnr";
      const FALLBACK_SELECTORS = [
        ".ZCkdxY",
        "svg.i-1wnr",
        ".i-1wnr",
        "[class*='i-1wnr']",
        "[data-role='recent-results'] .i-1wnr",
        "[data-role='round-history'] .i-1wnr",
        "svg[data-role='recent-results']",
        "[data-role='recent-results']",
        "[data-role='round-history']",
        "[data-role='game-history']",
        "[data-role*='history']",
        "[data-role*='results']",
        "[class*='round-history']",
        "[class*='recent-results']",
        "[class*='history']",
        "[data-type='coordinates']",
        "[aria-label*='history' i]",
      ];

      let targetElement = null;
      let resolvedSelector = null;

      for (const sel of FALLBACK_SELECTORS) {
        try {
          const el = document.querySelector(sel);
          if (el) {
            targetElement = el;
            resolvedSelector = sel;
            break;
          }
        } catch {}
      }

      // Dynamic fallback inspection
      if (!targetElement) {
        const historyCandidates = document.querySelectorAll(
          "[class*='history'], [class*='results'], [data-role*='history'], [data-role*='results']",
        );
        for (const candidate of historyCandidates) {
          if (
            candidate.querySelector("svg") ||
            candidate.tagName.toLowerCase() === "svg"
          ) {
            targetElement = candidate;
            resolvedSelector = candidate.className
              ? `.${candidate.className.trim().split(/\s+/)[0]}`
              : candidate.tagName.toLowerCase();
            break;
          }
        }
      }

      // Requirement 5: Log whether the target element exists
      const targetExists = targetElement !== null;
      console.log(
        `[RoundHistory] Target element exists: ${targetExists} (selector: "${resolvedSelector || PRIMARY_CLASS}")`,
      );

      let extractedSvgsJson = [];
      let extractedSvgText = [];
      let rounds = [];
      let coordinateHistory = {
        found: false,
        count: 0,
        results: [],
      };

      if (targetExists) {
        const history =
          targetElement.closest(".ZCkdxY") ||
          document.querySelector(".ZCkdxY") ||
          document.querySelector("svg.i-1wnr") ||
          targetElement.querySelector("svg.i-1wnr") ||
          targetElement;
        const coordinateCells = [
          ...(history.matches('svg[data-type="coordinates"]') ? [history] : []),
          ...history.querySelectorAll('svg[data-type="coordinates"]'),
        ];
        const coordinateResults = Array.from(coordinateCells)
          .map((cell) => {
            const item = cell.querySelector('svg[data-role="roadItem"][name]');
            if (!item) return null;

            const text = item.querySelector("text");
            const path = item.querySelector('[data-role="roadItemColor"] path');
            const getCoordinate = (attribute) => {
              const value = cell.getAttribute(attribute);
              if (value === null || value.trim() === "") return null;
              const number = Number(value);
              return Number.isFinite(number) ? number : null;
            };
            const markers = Array.from(item.querySelectorAll("circle")).map(
              (circle) => ({
                fill: circle.getAttribute("fill"),
                cx: circle.getAttribute("cx"),
                cy: circle.getAttribute("cy"),
                r: circle.getAttribute("r"),
              }),
            );

            return {
              x: getCoordinate("data-x"),
              y: getCoordinate("data-y"),
              result: item.getAttribute("name"),
              value: text?.textContent?.trim() ?? null,
              color: path?.getAttribute("fill") ?? null,
              markers,
            };
          })
          .filter(Boolean);
        coordinateHistory = {
          found: coordinateResults.length > 0,
          count: coordinateResults.length,
          results: coordinateResults,
        };
        console.log(
          "[RoundHistory] Coordinate history:",
          JSON.stringify(coordinateHistory, null, 2),
        );

        // Requirement 3: Extract the first SVG within the relevant history element.
        const firstSvg =
          history.tagName.toLowerCase() === "svg"
            ? history
            : history.querySelector("svg");
        const svgs = firstSvg ? [firstSvg] : [];

        extractedSvgText = svgs.map((svg, index) => {
          const textNodes = Array.from(svg.querySelectorAll("text"))
            .map((text) => text.textContent.trim())
            .filter(Boolean);
          const resultNodes = Array.from(
            svg.querySelectorAll(
              '[data-role="roadItem"][name], [data-result], [data-outcome]',
            ),
          );
          const resultValues = resultNodes
            .map(
              (node) =>
                node.getAttribute("name") ||
                node.getAttribute("data-result") ||
                node.getAttribute("data-outcome") ||
                node.textContent.trim(),
            )
            .filter(Boolean);

          return {
            index,
            texts: textNodes.length > 0 ? textNodes : resultValues,
          };
        });
        rounds = extractedSvgText
          .map(({ texts }) => texts)
          .filter((texts) => texts.length > 0);
        if (rounds.length === 0 && coordinateHistory.results.length > 0) {
          rounds = coordinateHistory.results.map(({ result, value }) =>
            [result, value].filter(Boolean),
          );
        }
        console.log(
          "[RoundHistory] Extracted SVG text:",
          JSON.stringify(extractedSvgText, null, 2),
        );

        // Requirement 4: Convert each SVG into JSON-compatible data
        extractedSvgsJson = svgs.map((s, idx) => ({
          index: idx,
          selector: resolvedSelector,
          svg: serializeSvg(s),
        }));

        // Requirement 6: Output extracted SVG data using console.log(JSON.stringify(data, null, 2))
        console.log(JSON.stringify(extractedSvgsJson, null, 2));
      } else {
        // Requirement 7: Log clear message when element does not exist
        console.warn(
          `[RoundHistory] Element with class "${PRIMARY_CLASS}" and fallback round-history selectors not found in frame.`,
        );
      }

      return {
        targetExists,
        resolvedSelector,
        frameUrl: location.href,
        extractedSvgsJson,
        extractedSvgText,
        coordinateHistory,
        time: new Date().toLocaleTimeString("en-US"),
        rounds,
      };
    });
    console.log(
      `📥 /round-history targetExists: ${svgData.targetExists}, SVGs: ${svgData.extractedSvgsJson?.length || 0}, HTML rounds: ${svgData.rounds?.length || 0}`,
    );
    console.log(
      `📍 /round-history frame: ${svgData.frameUrl}, coordinate cells: ${svgData.coordinateHistory?.count || 0}`,
    );
    console.log(
      `📝 /round-history SVG text nodes: ${svgData.extractedSvgText?.reduce((count, svg) => count + svg.texts.length, 0) || 0}`,
    );

    const dateId = getTodayDateId();
    const coordinateHistorySave = await saveCoordinateHistory(
      dateId,
      svgData.coordinateHistory,
    );
    const tieWindowsSave = await saveFiveNumberTieWindows(
      dateId,
      svgData.coordinateHistory.results,
    );
    const tieWindows = tieWindowsSave.windows;
    console.log(
      "💾 /round-history coordinate history save:",
      JSON.stringify(coordinateHistorySave),
    );
    console.log("💾 /round-history five-number Tie windows:", {
      save: tieWindowsSave,
      count: tieWindows.length,
    });

    const historyRounds =
      svgData && Array.isArray(svgData.rounds) ? svgData.rounds : [];
    if (historyRounds.length === 0) {
      const saveResult = await saveRound(dateId, []);
      lastHistorySvgRounds = [];
      return res.json({
        success: true,
        dateId,
        ...svgData.coordinateHistory,
        frameUrl: svgData.frameUrl,
        history: roundHistory,
        parsedSvgRounds: [],
        extractedSvgText: svgData.extractedSvgText,
        coordinateHistory: svgData.coordinateHistory,
        svgRounds: [],
        scrapedSvgRounds: svgData.coordinateHistory,
        coordinateHistorySave,
        tieWindows,
        tieWindowsSave,
        duplicate: true,
        saved: saveResult.savedCount > 0,
        saveResult,
      });
    }

    const isInitialHistoryLoad = lastHistorySvgRounds.length === 0;
    const newRounds = getNewRounds(historyRounds, lastHistorySvgRounds);
    const isDuplicate = !isInitialHistoryLoad && newRounds.length === 0;

    const roundsToSave = newRounds.length > 0 ? [newRounds[0]] : [];
    let saveResult = null;
    if (newRounds.length > 0) {
      appendSvgRoundsToHistory(
        new Date().toLocaleDateString("en-GB"),
        newRounds,
      );
      saveResult = await saveRound(dateId, roundsToSave, {
        baseDate: new Date(Date.now() - 60000),
      });
      console.log(
        "💾 /round-history Firestore save:",
        JSON.stringify(saveResult),
      );
    }
    lastHistorySvgRounds = historyRounds;
    console.log(
      "📚 /round-history new SVG rounds:",
      JSON.stringify(svgData.coordinateHistory),
      "saving rounds:",
      JSON.stringify(roundsToSave),
    );

    res.json({
      success: true,
      dateId,
      ...svgData.coordinateHistory,
      frameUrl: svgData.frameUrl,
      history: roundHistory,
      parsedSvgRounds: roundsToSave,
      svgRounds: historyRounds,
      extractedSvgText: svgData.extractedSvgText,
      coordinateHistory: svgData.coordinateHistory,
      coordinateHistorySave,
      tieWindows,
      tieWindowsSave,
      scrapedSvgRounds: svgData.coordinateHistory,
      duplicate: isDuplicate,
      saved: saveResult?.success === true,
      saveResult,
    });
  } catch (err) {
    console.error("❌ round-history error:", err);
    res.status(500).json({ success: false, error: err.message });
  }
});

/* ---------------- SERVER ---------------- */
const PORT = process.env.PORT || 9000;
app.listen(PORT, () => {
  console.log(`🚀 Backend running on http://localhost:${PORT}`);
  startAutomaticScraping();
});

process.on("unhandledRejection", console.error);
