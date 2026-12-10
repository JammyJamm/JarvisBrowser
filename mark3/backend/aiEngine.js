//==========================================================
//
// backend/aiEngine.js
//
// AI Engine
//
// Responsibilities
// ----------------
// 1. Send user chat to Ollama
// 2. Stream Ollama response
// 3. Return final text response
// 4. Support live response streaming to UI
//
// IMPORTANT
// ----------
// This module is used ONLY for Chat AI.
//
// Browser action planning is handled separately by:
//
// CommandRouter
//      ↓
// Planner
//      ↓
// ToolMap
//      ↓
// Resolver
//      ↓
// Playwright MCP
//
//==========================================================

import {
  buildGroundedAiPrompt,
  buildOfflinePageAnalysis,
} from "../packages/page-intelligence/src/index.js";

//==========================================================
// CONFIGURATION
//==========================================================

const OLLAMA_ENDPOINT =
  process.env.OLLAMA_ENDPOINT || "http://localhost:11434/api/generate";

const AI_MODEL = process.env.AI_MODEL || "qwen3:8b";
const MAX_TOKENS = Number(process.env.AI_MAX_TOKENS || 256);

async function streamOllamaPrompt(prompt, { maxTokens = MAX_TOKENS, debug = false, onStream = null } = {}) {
  const response = await fetch(OLLAMA_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: AI_MODEL,
      prompt,
      stream: true,
      think: false,
      keep_alive: "10m",
      options: { temperature: 0, num_predict: maxTokens },
    }),
  });

  if (!response.ok) {
    let errorText = "";
    try {
      errorText = await response.text();
    } catch {}
    throw new Error(`Ollama returned HTTP ${response.status}${errorText ? `: ${errorText}` : ""}`);
  }

  if (!response.body || typeof response.body[Symbol.asyncIterator] !== "function") {
    throw new Error("Ollama response stream is unavailable.");
  }

  let finalText = "";
  let buffer = "";
  let streamFinished = false;

  for await (const chunk of response.body) {
    if (streamFinished) break;
    buffer += Buffer.from(chunk).toString("utf8");
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let json;
      try {
        json = JSON.parse(trimmed);
      } catch (parseError) {
        if (debug) console.warn("[AI Engine] Invalid Ollama chunk:", parseError.message);
        continue;
      }

      if (typeof json.response === "string") {
        finalText += json.response;
        if (typeof onStream === "function") {
          try {
            await onStream(json.response);
          } catch {}
        }
      }
      if (json.done === true) {
        streamFinished = true;
        break;
      }
    }
  }

  if (!streamFinished && buffer.trim()) {
    try {
      const json = JSON.parse(buffer.trim());
      if (typeof json.response === "string") {
        finalText += json.response;
        if (typeof onStream === "function") {
          try {
            await onStream(json.response);
          } catch {}
        }
      }
    } catch {}
  }

  return finalText.trim();
}

//==========================================================
// CHAT
//==========================================================
//
// Example:
//
// const result = await aiEngine.chat("hi");
//
// Returns:
//
// {
//   success: true,
//   reply: "Hello! How can I help you?",
//   model: "qwen3:8b"
// }
//
//==========================================================

async function chat(command, context = {}) {
  const input = String(command || "").trim();

  //--------------------------------------------------------
  // VALIDATE INPUT
  //--------------------------------------------------------

  if (!input) {
    return {
      success: false,

      reply: "Please enter a message.",
    };
  }

  //--------------------------------------------------------
  // DEBUG
  //--------------------------------------------------------

  if (context.debug) {
    console.log("[AI Engine] Chat request:", input);

    console.log("[AI Engine] Model:", AI_MODEL);

    console.log("[AI Engine] Endpoint:", OLLAMA_ENDPOINT);
  }

  //--------------------------------------------------------
  // CHAT PROMPT
  //--------------------------------------------------------

  const pageContextBlock = context.pageContext?.content
    ? `\nExtracted webpage context (${context.pageContext.title || "Current page"} - ${context.pageContext.url || ""}):\n${String(context.pageContext.content).slice(0, 8000)}\nUse ONLY facts present in this extracted context when answering questions about the page. If something is not in the extracted context, say so clearly.\n`
    : "";

  const prompt = `You are svgJarvis, an intelligent browser automation and interactive assistant inside Jarvis Browser.
You follow PLAN -> OBSERVE -> ACT -> VERIFY -> UPDATE -> REPLAN using actual browser state as the source of truth.
You CAN interact with live websites (including e-commerce sites like Flipkart or Amazon, forms, search, variants, cart/checkout with explicit user permission) through browser automation AND access the local project folder, check system tools, and auto-install software/CLIs/packages (winget, pip, npm, cli-anything-hub, or GitHub repositories) with user approval.
Never claim you cannot interact with external websites. Answer the user directly and concisely, or tell them how to phrase an action if they asked a general question.
Never guess ambiguous selections or independently authorize financial/payment transactions.
Never fabricate command outputs, verification evidence, or pretend an installation or purchase happened if it was not verified in the browser.
${pageContextBlock}Recent conversation:
${(Array.isArray(context.conversationHistory) ? context.conversationHistory : [])
  .slice(-16)
  .map((turn) => `${turn.role}: ${String(turn.content || "").slice(0, 1200)}`)
  .join("\n") || "(no previous conversation)"}
User: ${input}
Answer:`

  //--------------------------------------------------------
  // OLLAMA REQUEST
  //--------------------------------------------------------

  try {
    const reply = await streamOllamaPrompt(prompt, {
      maxTokens: MAX_TOKENS,
      debug: context.debug,
      onStream: context.onStream,
    });

    if (!reply) {
      return {
        success: true,
        reply: "I don't have a response for that.",
        model: AI_MODEL,
      };
    }

    if (context.debug) {
      console.log("[AI Engine] Chat response:", reply);
    }

    return {
      success: true,
      reply,
      model: AI_MODEL,
    };
  } catch (err) {
    console.error("[AI Engine] Error:", err);
    throw new Error(`Ollama Chat failed: ${err?.message || String(err)}`);
  }
}

async function analyzePageContent({
  action = "ask",
  content = "",
  question = "",
  targetLanguage = "English",
  metadata = {},
  tables = [],
  links = [],
  debug = false,
  onStream = null,
} = {}) {
  const cleanContent = String(content || "").trim();
  if (!cleanContent) {
    throw new Error("No extracted webpage content provided for analysis.");
  }

  try {
    // If page is very large and user asked for summarize/notes, process chunks cleanly first
    const CHUNK_LIMIT = 12000;
    if (cleanContent.length > CHUNK_LIMIT && ["summarize", "notes"].includes(action)) {
      const chunks = [];
      for (let i = 0; i < cleanContent.length && chunks.length < 4; i += CHUNK_LIMIT) {
        chunks.push(cleanContent.slice(i, i + CHUNK_LIMIT));
      }

      const partialSummaries = [];
      for (let idx = 0; idx < chunks.length; idx += 1) {
        const partPrompt = buildGroundedAiPrompt({
          action: "summarize",
          content: chunks[idx],
          metadata: {
            ...metadata,
            title: `${metadata?.title || "Page"} (Section ${idx + 1}/${chunks.length})`,
          },
          maxContextChars: CHUNK_LIMIT,
        });
        const partReply = await streamOllamaPrompt(partPrompt, { maxTokens: 512, debug });
        if (partReply) partialSummaries.push(partReply);
      }

      const finalPrompt = buildGroundedAiPrompt({
        action,
        content: partialSummaries.join("\n\n"),
        question,
        targetLanguage,
        metadata,
        tables,
        links,
        maxContextChars: CHUNK_LIMIT,
      });
      const reply = await streamOllamaPrompt(finalPrompt, {
        maxTokens: 1024,
        debug,
        onStream,
      });
      return {
        success: true,
        action,
        reply: reply || partialSummaries.join("\n\n"),
        model: AI_MODEL,
        chunksAnalyzed: chunks.length,
      };
    }

    const prompt = buildGroundedAiPrompt({
      action,
      content: cleanContent,
      question,
      targetLanguage,
      metadata,
      tables,
      links,
      maxContextChars: 14000,
    });

    const reply = await streamOllamaPrompt(prompt, {
      maxTokens: 1024,
      debug,
      onStream,
    });

    return {
      success: true,
      action,
      reply: reply || "No matching answer found in the extracted page content.",
      model: AI_MODEL,
      chunksAnalyzed: 1,
    };
  } catch (err) {
    console.warn("[AI Engine] Ollama unavailable for page intelligence; using offline fallback:", err?.message || err);
    const offlineReply = buildOfflinePageAnalysis({
      action,
      content: cleanContent,
      question,
      targetLanguage,
      metadata,
      tables,
      links,
    });
    return {
      success: true,
      action,
      reply: offlineReply,
      model: "offline-extractive",
      offlineFallback: true,
      chunksAnalyzed: 1,
    };
  }
}

const aiEngine = {
  chat,
  analyzePageContent,
};

export default aiEngine;

export { chat, analyzePageContent };
