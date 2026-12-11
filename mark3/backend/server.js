//==========================================================
//
// backend/server.js
//
// Jarvis Local AI, Page Intelligence & Office Timer Backend
//
//==========================================================

import express from "express";
import cors from "cors";
import crypto from "crypto";

import aiEngine from "./aiEngine.js";
import {
  getOfficeTimerConfig,
  saveOfficeTimerConfig,
  saveOfficeAttendance,
  getOfficeAttendance,
  getOfficeAttendanceRange,
} from "../database/officeTimerService.js";

const app = express();

app.use(cors());
app.use(express.json({ limit: "25mb" }));
app.use(express.urlencoded({ extended: true, limit: "25mb" }));

// Optional bearer token protection when exposing backend remotely over HTTPS
const API_TOKEN = process.env.JARVIS_API_TOKEN || "";
if (API_TOKEN) {
  app.use((req, res, next) => {
    if (req.path === "/health") return next();
    const header = String(req.headers.authorization || "");
    const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
    const a = Buffer.from(provided);
    const b = Buffer.from(API_TOKEN);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(401).json({ success: false, error: "Unauthorized" });
    }
    return next();
  });
}

const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 9000);
const CONFIG = {
  model: process.env.AI_MODEL || "qwen3.5:4b",
  endpoint: process.env.OLLAMA_ENDPOINT || "http://127.0.0.1:11434/api/generate",
  debug: process.env.DEBUG === "true",
};

function normalizeConversationHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((item) => item && ["user", "assistant"].includes(item.role) && typeof item.content === "string")
    .slice(-16)
    .map((item) => ({
      role: item.role,
      content: item.content.slice(0, 1400),
    }));
}

app.get("/health", (_req, res) => {
  res.json({
    success: true,
    status: "ok",
    mode: "chrome-browser-qa",
    model: CONFIG.model,
    timestamp: Date.now(),
  });
});

//==========================================================
// CHAT & PAGE Q&A
//==========================================================

app.post("/run", async (req, res) => {
  const command = String(req.body?.command || "").trim();
  if (!command) {
    return res.status(400).json({
      success: false,
      mode: "chat",
      error: "Missing command.",
    });
  }

  try {
    const conversationHistory = normalizeConversationHistory(req.body?.conversationHistory);
    const result = await aiEngine.chat(command, {
      conversationHistory,
      pageContext: req.body?.pageContext || null,
      debug: CONFIG.debug,
    });

    return res.json({
      success: true,
      mode: "chat",
      command,
      reply: result.reply,
      model: result.model,
      offlineFallback: Boolean(result.offlineFallback),
      timestamp: Date.now(),
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      mode: "chat",
      command,
      error: err?.message || "Chat AI failed.",
    });
  }
});

app.post("/agent/plan", async (req, res) => {
  const command = String(req.body?.command || "").trim();
  if (!command) {
    return res.status(400).json({ success: false, error: "Missing command." });
  }
  if (command.length > 2000) {
    return res.status(413).json({ success: false, error: "Agent requests must be 2,000 characters or fewer." });
  }

  const page = req.body?.page && typeof req.body.page === "object" && !Array.isArray(req.body.page)
    ? req.body.page
    : {};
  const pageContext = req.body?.pageContext && typeof req.body.pageContext === "object" &&
    typeof req.body.pageContext.content === "string"
    ? {
        title: String(req.body.pageContext.title || "").slice(0, 200),
        url: String(req.body.pageContext.url || "").slice(0, 2048),
        content: req.body.pageContext.content.slice(0, 10000),
      }
    : null;

  try {
    const result = await aiEngine.planBrowserAction(command, {
      currentUrl: String(req.body?.currentUrl || "").slice(0, 2048),
      conversationHistory: normalizeConversationHistory(req.body?.conversationHistory),
      page: {
        url: String(page.url || "").slice(0, 2048),
        title: String(page.title || "").slice(0, 200),
        text: String(page.text || "").slice(0, 8000),
        elements: Array.isArray(page.elements) ? page.elements.slice(0, 40) : [],
      },
      pageContext,
      debug: CONFIG.debug,
    });
    return res.json({
      success: true,
      mode: "browser-agent",
      plan: result.plan,
      model: result.model,
      timestamp: Date.now(),
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      mode: "browser-agent",
      error: err?.message || "Unable to plan the browser action.",
    });
  }
});

//==========================================================
// PAGE INTELLIGENCE (CAPTURE / OCR / DOM ANALYSIS)
//==========================================================

app.post("/api/page-intelligence/analyze", async (req, res) => {
  try {
    const {
      action = "ask",
      content = "",
      question = "",
      targetLanguage = "English",
      metadata = {},
      tables = [],
      links = [],
    } = req.body || {};

    if (!String(content || "").trim()) {
      return res.status(400).json({
        success: false,
        error: "Extracted webpage content is required.",
      });
    }

    const result = await aiEngine.analyzePageContent({
      action,
      content,
      question,
      targetLanguage,
      metadata,
      tables,
      links,
      debug: CONFIG.debug,
    });

    return res.json(result);
  } catch (err) {
    return res.status(500).json({
      success: false,
      error: err?.message || "Page intelligence analysis failed.",
    });
  }
});

//==========================================================
// OFFICE TIMER & ATTENDANCE (FIREBASE)
//==========================================================

app.get("/api/office-timer/config", async (_req, res) => {
  const result = await getOfficeTimerConfig();
  return res.status(result.success ? 200 : 500).json(result);
});

app.post("/api/office-timer/config", async (req, res) => {
  const result = await saveOfficeTimerConfig(req.body || {});
  return res.status(result.success ? 200 : 500).json(result);
});

app.get("/api/office-timer/attendance", async (req, res) => {
  const { date, start, end } = req.query || {};
  if (start || end) {
    const result = await getOfficeAttendanceRange(start, end);
    return res.status(result.success ? 200 : 500).json(result);
  }
  const result = await getOfficeAttendance(date);
  return res.status(result.success ? 200 : 500).json(result);
});

app.post("/api/office-timer/attendance", async (req, res) => {
  const { date, ...payload } = req.body || {};
  const result = await saveOfficeAttendance(date, payload);
  return res.status(result.success ? 200 : 500).json(result);
});

app.use((req, res) => {
  return res.status(404).json({
    success: false,
    error: `Route '${req.originalUrl}' not found.`,
    timestamp: Date.now(),
  });
});

app.use((err, _req, res, _next) => {
  return res.status(500).json({
    success: false,
    error: err?.message || "Internal Server Error",
    timestamp: Date.now(),
  });
});

const server = app.listen(PORT, HOST, () => {
  console.log("==========================================");
  console.log("Jarvis Local Backend Started");
  console.log(`http://${HOST}:${PORT} | Model: ${CONFIG.model}`);
  console.log("==========================================");
});

server.on("error", (err) => {
  console.error("HTTP server error:", err?.message || err);
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 4000).unref();
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

export { app, server };
