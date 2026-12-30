//==========================================================
//
// backend/server.js
//
// Jarvis Local AI, Page Intelligence & Office Timer Backend
//
//==========================================================

import "./loadEnv.js";
import express from "express";
import cors from "cors";
import crypto from "crypto";

import aiEngine from "./aiEngine.js";
import {
  createMyDocFolder,
  deleteMyDocument,
  getMyDocumentContent,
  listMyDocFolders,
  listMyDocuments,
  uploadMyDocument,
} from "./myDocumentsSupabaseService.js";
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

const MY_DOC_API_TOKEN = process.env.JARVIS_API_TOKEN || "";
app.use("/api/my-documents", (req, res, next) => {
  const remoteAddress = String(req.socket.remoteAddress || "").replace(
    /^::ffff:/,
    "",
  );
  if (!["127.0.0.1", "::1"].includes(remoteAddress)) {
    return res.status(403).json({ success: false, error: "Local access only." });
  }
  if (!MY_DOC_API_TOKEN) {
    return res.status(503).json({
      success: false,
      error: "Set JARVIS_API_TOKEN in the root .env file to enable My Doc.",
    });
  }
  const header = String(req.headers.authorization || "");
  const provided = header.startsWith("Bearer ") ? header.slice(7) : "";
  const actual = Buffer.from(provided);
  const expected = Buffer.from(MY_DOC_API_TOKEN);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    return res.status(401).json({ success: false, error: "Unauthorized." });
  }
  res.set("Cache-Control", "private, no-store");
  return next();
});

function respondToMyDocError(res, error) {
  const status =
    Number.isInteger(error?.status) && error.status >= 400 && error.status < 600
      ? error.status
      : 500;
  if (status >= 500) {
    console.error("[My Doc] Supabase operation failed:", error?.message || error);
  }
  return res.status(status).json({
    success: false,
    error:
      status === 500
        ? "Supabase document operation failed. Check the backend logs."
        : error.message,
  });
}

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
  model: process.env.OLLAMA_MODEL || process.env.AI_MODEL || "qwen3.5:4b",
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

app.get("/api/my-documents/folders", async (_req, res) => {
  try {
    return res.json({ success: true, folders: await listMyDocFolders() });
  } catch (error) {
    return respondToMyDocError(res, error);
  }
});

app.post("/api/my-documents/folders", async (req, res) => {
  try {
    const folder = await createMyDocFolder(req.body?.folderName);
    return res.status(201).json({ success: true, folder });
  } catch (error) {
    return respondToMyDocError(res, error);
  }
});

app.get("/api/my-documents/files", async (req, res) => {
  try {
    return res.json({
      success: true,
      files: await listMyDocuments(
        typeof req.query.folderId === "string" ? req.query.folderId : undefined,
      ),
    });
  } catch (error) {
    return respondToMyDocError(res, error);
  }
});

app.post(
  "/api/my-documents/files",
  express.raw({ type: () => true, limit: "25mb" }),
  async (req, res) => {
    try {
      const file = await uploadMyDocument({
        fileName: req.get("X-File-Name"),
        fileType: String(req.get("Content-Type") || "").split(";")[0].trim(),
        bytes: req.body,
        folderId: req.get("X-Folder-Id") || "root",
      });
      return res.status(201).json({ success: true, file });
    } catch (error) {
      return respondToMyDocError(res, error);
    }
  },
);

app.get("/api/my-documents/files/:fileId/content", async (req, res) => {
  try {
    const file = await getMyDocumentContent(req.params.fileId);
    res.set({
      "Cache-Control": "private, no-store",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      "Content-Type": file.fileType,
      "X-Content-Type-Options": "nosniff",
      "X-File-Name": encodeURIComponent(file.fileName),
    });
    return res.status(200).send(file.bytes);
  } catch (error) {
    return respondToMyDocError(res, error);
  }
});

app.delete("/api/my-documents/files/:fileId", async (req, res) => {
  try {
    return res.json(await deleteMyDocument(req.params.fileId));
  } catch (error) {
    return respondToMyDocError(res, error);
  }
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
      actions: result.actions,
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
  const status =
    Number.isInteger(err?.status) && err.status >= 400 && err.status < 600
      ? err.status
      : 500;
  return res.status(status).json({
    success: false,
    error:
      status === 413
        ? "Uploads must be 25 MB or smaller."
        : status >= 500
          ? "Internal Server Error"
          : err?.message || "Bad Request",
    timestamp: Date.now(),
  });
});

const server = app.listen(PORT, HOST, () => {
  console.log("==========================================");
  console.log("Jarvis Local Backend Started");
  console.log(`http://${HOST}:${PORT} | Model: ${CONFIG.model}`);
  console.log("==========================================");
  if (typeof aiEngine.preloadOllamaModel === "function") {
    aiEngine.preloadOllamaModel().catch((error) => {
      console.warn(
        "[Ollama] Asynchronous startup preload failed; the next inference will check residency and recover:",
        error?.message || error,
      );
    });
  }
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
