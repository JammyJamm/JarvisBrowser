//==========================================================
//
// main/renderer/ai.js
//
// Jarvis Chat & Page Q&A Controller (#cmd)
//
// Provides conversational Q&A and grounded question-answering
// over extracted webpage content without browser automation.
//
//==========================================================

import { buildOfflinePageAnalysis } from "@jarvis/page-intelligence";

(() => {
  function getBackendUrl() {
    const configured = window.jarvisCore?.settings?.getAllSync?.()?.aiBackendUrl;
    return configured || window.aiState?.backendUrl || "http://127.0.0.1:9000";
  }

  function getAuthHeaders() {
    const token = window.jarvisCore?.settings?.getAllSync?.()?.aiAuthToken;
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }

  const form = document.getElementById("ai-form");
  const input = document.getElementById("cmd");
  const submitBtn = document.getElementById("submitCmdBtn");
  const CONVERSATION_HISTORY_KEY = "jarvisConversationHistory";
  const MAX_CONVERSATION_TURNS = 24;
  const MAX_CONVERSATION_TURN_CHARS = 1400;

  let isExecuting = false;
  let activeAbortController = null;
  let conversationHistory = loadConversationHistory();

  function recordArchitectureActivity(message, state = "info") {
    window.dispatchEvent(
      new CustomEvent("jarvis:agent-activity", {
        detail: {
          message,
          state,
          source: "Ask Jarvis",
          timestamp: Date.now(),
        },
      }),
    );
  }

  function loadConversationHistory() {
    try {
      const saved = JSON.parse(localStorage.getItem(CONVERSATION_HISTORY_KEY) || "[]");
      if (!Array.isArray(saved)) return [];
      return saved
        .filter((turn) => ["user", "assistant"].includes(turn?.role) && typeof turn.content === "string")
        .slice(-MAX_CONVERSATION_TURNS)
        .map((turn) => ({
          role: turn.role,
          content: turn.content.slice(0, MAX_CONVERSATION_TURN_CHARS),
        }));
    } catch (err) {
      console.warn("Could not load Jarvis conversation history:", err);
      return [];
    }
  }

  function rememberConversationTurn(role, content) {
    const text = String(content || "").trim();
    if (!text || !["user", "assistant"].includes(role)) return;
    conversationHistory.push({
      role,
      content: text.slice(0, MAX_CONVERSATION_TURN_CHARS),
    });
    conversationHistory = conversationHistory.slice(-MAX_CONVERSATION_TURNS);
    try {
      localStorage.setItem(CONVERSATION_HISTORY_KEY, JSON.stringify(conversationHistory));
    } catch (err) {
      console.warn("Could not save Jarvis conversation history:", err);
    }
  }

  function getPriorConversation() {
    return conversationHistory.slice(0, -1);
  }

  function escapeHTML(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function setStatus(text, state = "ready") {
    recordArchitectureActivity(text, state);
    const statusEl = document.getElementById("statusText");
    if (statusEl) {
      statusEl.innerText = text;
      const statusBlock = statusEl.closest(".statusBlock");
      if (statusBlock) {
        statusBlock.dataset.state = state;
      }
    }
  }

  function scrollConversationToBottom() {
    const conversation = document.getElementById("assistantConversation");
    if (conversation) {
      conversation.scrollTop = conversation.scrollHeight;
    }
  }

  function logToPanel(message, details = null) {
    recordArchitectureActivity(
      /^Question submitted:/.test(message) ? "Request submitted" : message,
    );
    const logs = document.getElementById("logs");
    if (logs) {
      const timeStr = new Date().toLocaleTimeString();
      const div = document.createElement("div");
      div.className = "log-entry";
      div.innerHTML = `<span class="log-time">[${timeStr}]</span> ${escapeHTML(message)}`;
      if (details) {
        const pre = document.createElement("pre");
        pre.className = "log-details";
        pre.textContent = typeof details === "string" ? details : JSON.stringify(details, null, 2);
        div.appendChild(pre);
      }
      logs.appendChild(div);
      logs.scrollTop = logs.scrollHeight;
    }

    if (typeof window.jarvisLog === "function") {
      window.jarvisLog(`[#cmd] ${message}`);
    }
  }

  function appendUserMessage(text) {
    const conversation = document.getElementById("assistantConversation");
    if (!conversation) return null;

    const block = document.createElement("div");
    block.className = "msg-block";

    const user = document.createElement("div");
    user.className = "user-msg";
    user.innerText = text;

    block.appendChild(user);
    conversation.appendChild(block);
    scrollConversationToBottom();

    return block;
  }

  function appendReplyCard(parentBlock, initialStatus = "Thinking...") {
    const conversation = document.getElementById("assistantConversation");
    if (!conversation) return null;

    const aiMsg = document.createElement("div");
    aiMsg.className = "ai-msg agent-plan-card";

    const header = document.createElement("div");
    header.className = "agent-card-header";
    header.innerHTML = `
      <span class="agent-avatar"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"></path></svg></span>
      <span class="agent-title">${escapeHTML(initialStatus)}</span>
    `;

    const body = document.createElement("div");
    body.className = "agent-card-body";

    aiMsg.appendChild(header);
    aiMsg.appendChild(body);

    if (parentBlock) {
      parentBlock.appendChild(aiMsg);
    } else {
      conversation.appendChild(aiMsg);
    }

    scrollConversationToBottom();
    return { container: aiMsg, header, body };
  }

  function showAgentPlan(card, plan, pageSnapshot, currentUrl) {
    if (!card?.body) return;
    card.body.replaceChildren();

    if (plan.type === "answer") {
      const reply = document.createElement("div");
      reply.className = "agent-chat-reply";
      reply.textContent = plan.answer || "I don't have a response for that.";
      card.body.append(reply);
      rememberConversationTurn("assistant", plan.answer || "Done.");
      return;
    }

    const target = Number.isInteger(plan.targetId)
      ? pageSnapshot?.elements?.find((element) => element.id === plan.targetId)
      : null;
    const summary = document.createElement("div");
    summary.className = "agent-chat-reply";
    summary.textContent = plan.answer || "Jarvis proposes one browser action.";

    const details = document.createElement("p");
    details.className = "agent-action-detail";
    if (plan.type === "navigate") {
      details.textContent = plan.url;
    } else if (plan.type === "scroll") {
      details.textContent = `Scroll ${plan.direction} ${plan.pixels}px`;
    } else if (target) {
      details.textContent = plan.type === "click"
        ? `${target.label}${target.href ? ` — ${target.href}` : ""}`
        : `${target.label || target.placeholder || "Text field"}: ${plan.value}`;
    } else {
      details.textContent = "The target is no longer available on this page.";
    }

    const controls = document.createElement("div");
    controls.className = "agent-action-controls";
    const approveButton = document.createElement("button");
    approveButton.type = "button";
    approveButton.className = "primary-button";
    approveButton.textContent = "Approve this action";
    const cancelButton = document.createElement("button");
    cancelButton.type = "button";
    cancelButton.className = "subtle-button";
    cancelButton.textContent = "Cancel";
    const outcome = document.createElement("p");
    outcome.className = "agent-action-outcome";
    outcome.setAttribute("role", "status");

    const executable = typeof window.pageAgentAPI?.executeAction === "function" &&
      (plan.type === "navigate" || plan.type === "scroll" || Boolean(target));
    approveButton.disabled = !executable;
    if (!executable) {
      outcome.textContent = "This action cannot be executed in the current browser context.";
      outcome.dataset.state = "error";
    }

    approveButton.addEventListener("click", async () => {
      if (isExecuting || !executable) return;
      isExecuting = true;
      approveButton.disabled = true;
      cancelButton.disabled = true;
      setStatus("Waiting for action confirmation...", "working");
      outcome.textContent = "Confirming the approved action…";
      try {
        const result = await window.pageAgentAPI.executeAction({
          expectedUrl: pageSnapshot?.url || currentUrl,
          action: plan,
          ...(target ? { target } : {}),
        });
        outcome.textContent = result?.description || "Action completed.";
        outcome.dataset.state = "success";
        setStatus("Action complete. Review the page, then tell Jarvis what to do next.", "ready");
        logToPanel("Browser action completed", result);
      } catch (error) {
        outcome.textContent = error?.message || "The action could not be completed.";
        outcome.dataset.state = "error";
        setStatus("Browser action failed", "error");
        logToPanel("Browser action failed", error?.message || error);
      } finally {
        isExecuting = false;
        approveButton.disabled = true;
        scrollConversationToBottom();
      }
    });

    cancelButton.addEventListener("click", () => {
      approveButton.disabled = true;
      cancelButton.disabled = true;
      outcome.textContent = "Action cancelled. No browser action was taken.";
      outcome.dataset.state = "ready";
      setStatus("Action cancelled", "ready");
    });

    controls.append(approveButton, cancelButton);
    card.body.append(summary, details, controls, outcome);
    rememberConversationTurn("assistant", `Proposed browser action: ${plan.answer || plan.type}.`);
  }

  async function handleUserQuestion(commandText) {
    if (!commandText || typeof commandText !== "string") return;

    if (isExecuting) {
      if (activeAbortController) {
        activeAbortController.abort();
      }
      isExecuting = false;
      setStatus("Cancelled previous question", "ready");
      return;
    }

    isExecuting = true;
    setStatus("Thinking...", "working");

    const messageBlock = appendUserMessage(commandText);
    const card = appendReplyCard(messageBlock, "Thinking...");
    rememberConversationTurn("user", commandText);
    const priorConversation = getPriorConversation().slice(-MAX_CONVERSATION_TURNS);

    logToPanel(`Question submitted: "${commandText}"`);
    activeAbortController = new AbortController();

    let currentUrl = "";
    let pageContext = null;
    let pageSnapshot = null;

    try {
      if (window.browserAPI && typeof window.browserAPI.getActiveTab === "function") {
        const activeTab = await window.browserAPI.getActiveTab();
        currentUrl = activeTab?.url || "";
      }

      if (typeof window.pageAgentAPI?.getCurrentPage === "function") {
        try {
          pageSnapshot = await window.pageAgentAPI.getCurrentPage();
          currentUrl = pageSnapshot?.url || currentUrl;
        } catch (error) {
          logToPanel("Could not inspect the active page; continuing without its DOM.", error?.message || error);
        }
      }

      pageContext =
        typeof window.getJarvisPageContextForAI === "function"
          ? window.getJarvisPageContextForAI(currentUrl, pageSnapshot?.text || "")
          : null;
      const pageForAI = pageContext ? pageSnapshot : null;
      const urlForAI = pageContext ? currentUrl : "";

      const res = await fetch(`${getBackendUrl()}/agent/plan`, {
        method: "POST",
        signal: activeAbortController.signal,
        headers: getAuthHeaders(),
        body: JSON.stringify({
          command: commandText,
          currentUrl: urlForAI,
          page: pageForAI,
          conversationHistory: pageContext ? priorConversation : [],
          ...(pageContext ? { pageContext } : {}),
        }),
      });

      const data = await res.json();
      logToPanel(`/agent/plan HTTP ${res.status}`, data);

      if (!res.ok || !data.success) {
        throw new Error(data.error || "Unable to get a response from Jarvis.");
      }

      if (card?.header) {
        const modelLabel = data.model ? `Jarvis Agent (${data.model})` : "Jarvis Agent";
        card.header.querySelector(".agent-title").innerText = modelLabel;
      }
      showAgentPlan(card, data.plan || { type: "answer", answer: "Jarvis returned no plan." }, pageForAI, currentUrl);
      if (data.plan?.type === "answer") setStatus("Ready", "ready");
      else setStatus("Action awaits your approval", "ready");
    } catch (err) {
      if (err.name === "AbortError") {
        setStatus("Cancelled", "ready");
        if (card?.header) card.header.querySelector(".agent-title").innerText = "Cancelled";
      } else if (pageContext?.content) {
        const offlineReply = buildOfflinePageAnalysis({
          action: "ask",
          content: pageContext.content,
          question: commandText,
          metadata: { title: pageContext.title || "Current Page", url: pageContext.url || currentUrl },
        });
        setStatus("Offline mode — browser actions require Ollama", "error");
        if (card?.header) {
          card.header.querySelector(".agent-title").innerText = "Jarvis (offline; actions unavailable)";
        }
        if (card?.body) {
          card.body.innerHTML = `<div class="agent-error-banner">${escapeHTML(err.message)}</div><div class="agent-chat-reply">${escapeHTML(offlineReply)}</div>`;
        }
        rememberConversationTurn("assistant", offlineReply);
      } else {
        setStatus("Unable to complete request", "error");
        if (card?.header) card.header.querySelector(".agent-title").innerText = "Error";
        const message = err instanceof TypeError && /fetch failed|failed to fetch/i.test(err.message)
          ? `Cannot reach the Jarvis backend at ${getBackendUrl()}. Start it with \`npm run backend\` and try again.`
          : err.message;
        if (card?.body) {
          card.body.innerHTML = `<div class="agent-error-banner">${escapeHTML(message)}</div>`;
        }
      }
    } finally {
      isExecuting = false;
      activeAbortController = null;
      scrollConversationToBottom();
    }
  }

  if (input) {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        const cmd = input.value.trim();
        if (cmd) {
          input.value = "";
          handleUserQuestion(cmd);
        }
      }
    });
  }

  if (submitBtn) {
    submitBtn.addEventListener("click", () => {
      const cmd = input ? input.value.trim() : "";
      if (cmd) {
        if (input) input.value = "";
        handleUserQuestion(cmd);
      }
    });
  }

  if (form) {
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const cmd = input ? input.value.trim() : "";
      if (cmd) {
        if (input) input.value = "";
        handleUserQuestion(cmd);
      }
    });
  }

  window.handleAISubmit = handleUserQuestion;
  window.executeUserCommand = handleUserQuestion;

  if (window.aiState) {
    window.aiState.ready = true;
    window.aiState.backendReady = true;
  }
})();
