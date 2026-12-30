//==========================================================
//
// main/renderer/ai.js
//
// Task-oriented browser agent controller (#cmd).
//
//==========================================================

(() => {
  const form = document.getElementById("ai-form");
  const input = document.getElementById("cmd");
  const submitButton = document.getElementById("submitCmdBtn");
  const stopButton = document.getElementById("stopAgentTaskBtn");
  const clearHistoryButton = document.getElementById("clearAgentHistoryBtn");
  const taskTimer = document.getElementById("agentTaskTimer");
  const taskLog = document.getElementById("assistantConversation");
  const ollamaConnectionStatus = document.getElementById("ollamaConnectionStatus");
  const ollamaConnectionState = document.getElementById("ollamaConnectionState");
  const ollamaConnectionDetails = document.getElementById("ollamaConnectionDetails");
  const ollamaConnectionLastResult = document.getElementById("ollamaConnectionLastResult");
  const checkOllamaConnectionButton = document.getElementById(
    "checkOllamaConnectionButton",
  );
  const approvalPanel = document.getElementById("paymentApprovalPanel");
  const approvalMerchant = document.getElementById("paymentApprovalMerchant");
  const approvalTarget = document.getElementById("paymentApprovalTarget");
  const approvalAmount = document.getElementById("paymentApprovalAmount");
  const approvalAmountRow = document.getElementById("approvalAmountRow");
  const approvalAction = document.getElementById("paymentApprovalAction");
  const approvalConsequence = document.getElementById("paymentApprovalConsequence");
  const approveButton = document.getElementById("approvePaymentButton");
  const denyButton = document.getElementById("denyPaymentButton");
  const humanVerificationPanel = document.getElementById(
    "humanVerificationPanel",
  );
  const humanVerificationMessage = document.getElementById(
    "humanVerificationMessage",
  );
  const humanVerificationTitle = document.getElementById(
    "humanVerificationTitle",
  );
  const resumeHumanVerificationButton = document.getElementById(
    "resumeHumanVerificationBtn",
  );
  const openHumanVerificationViewerButton = document.getElementById(
    "openHumanVerificationViewerBtn",
  );

  let isExecuting = false;
  let activeTaskId = "";
  let taskStartedAt = 0;
  let taskTimerInterval = null;
  let pendingApproval = null;
  let pendingHumanVerification = null;
  let lastOllamaHealthResult = "";
  let uiGeneration = 0;
  const taskCards = new Map();

  function formatTaskDuration(milliseconds) {
    const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;
    const pad = (value) => String(value).padStart(2, "0");
    return hours
      ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
      : `${pad(minutes)}:${pad(seconds)}`;
  }

  function renderTaskTimer() {
    if (!taskTimer || !taskStartedAt) return;
    taskTimer.textContent = formatTaskDuration(performance.now() - taskStartedAt);
    taskTimer.hidden = false;
  }

  function startTaskTimer() {
    if (taskTimerInterval) clearInterval(taskTimerInterval);
    taskStartedAt = performance.now();
    renderTaskTimer();
    taskTimerInterval = setInterval(renderTaskTimer, 1000);
  }

  function stopTaskTimer() {
    if (taskTimerInterval) clearInterval(taskTimerInterval);
    taskTimerInterval = null;
    renderTaskTimer();
  }

  function recordArchitectureActivity(message, state = "info") {
    window.dispatchEvent(
      new CustomEvent("jarvis:agent-activity", {
        detail: {
          message,
          state,
          source: "Browser Agent",
          timestamp: Date.now(),
        },
      }),
    );
  }

  function updateArchitectureCondition(state, step, message, branch) {
    window.dispatchEvent(
      new CustomEvent("jarvis:architecture-condition", {
        detail: { state, step, message, branch },
      }),
    );
  }

  function setStatus(text, state = "ready") {
    recordArchitectureActivity(text, state);
    const status = document.getElementById("statusText");
    const block = status?.closest(".statusBlock");
    if (!status || !block) return;
    status.textContent = text;
    block.hidden = false;
    block.dataset.state = state;
  }

  function clearStatus() {
    const status = document.getElementById("statusText");
    const block = status?.closest(".statusBlock");
    if (block) block.hidden = true;
    if (status) status.textContent = "";
  }

  function setOllamaConnectionStatus(result = {}) {
    if (!ollamaConnectionStatus) return;
    const state = String(result.status || "disconnected");
    const stateLabels = {
      checking: "Checking",
      connected: "Connected",
      disconnected: "Disconnected",
      model_unavailable: "Model unavailable",
    };
    const serverUrl = String(result.baseUrl || result.serverUrl || "Configured server");
    const model = String(result.model || "Configured model");
    const latency = Number.isFinite(result.latencyMs)
      ? ` · ${result.latencyMs} ms`
      : "";
    ollamaConnectionStatus.dataset.state = state;
    if (ollamaConnectionState) {
      ollamaConnectionState.textContent = stateLabels[state] || "Disconnected";
    }
    if (ollamaConnectionDetails) {
      ollamaConnectionDetails.textContent = `Server ${serverUrl} · Model ${model}${latency}`;
    }
    if (state === "checking") {
      if (ollamaConnectionLastResult && !lastOllamaHealthResult) {
        ollamaConnectionLastResult.textContent = "Health check in progress…";
      }
    } else {
      const checkedAt = result.checkedAt
        ? new Date(result.checkedAt).toLocaleString()
        : new Date().toLocaleString();
      lastOllamaHealthResult =
        result.error ||
        (state === "connected"
          ? "Server reachable; configured model is available."
          : "The configured Ollama server is unavailable.");
      if (ollamaConnectionLastResult) {
        ollamaConnectionLastResult.textContent =
          `Last check ${checkedAt}: ${lastOllamaHealthResult}`;
      }
    }
    if (checkOllamaConnectionButton) {
      checkOllamaConnectionButton.disabled = state === "checking";
    }
  }

  async function checkOllamaConnection() {
    setOllamaConnectionStatus({ status: "checking" });
    try {
      if (typeof window.pageAgentAPI?.checkOllama !== "function") {
        throw new Error("Ollama connection checks are unavailable in this window.");
      }
      if (typeof window.pageAgentAPI.getOllamaConfig === "function") {
        const config = await window.pageAgentAPI.getOllamaConfig();
        setOllamaConnectionStatus({ status: "checking", ...config });
      }
      const result = await window.pageAgentAPI.checkOllama();
      setOllamaConnectionStatus(result);
      return result;
    } catch (error) {
      const result = {
        status: "disconnected",
        error: error?.message || "Ollama health check failed.",
      };
      setOllamaConnectionStatus(result);
      return result;
    }
  }

  function logToPanel(message, details = null) {
    const logs = document.getElementById("logs");
    recordArchitectureActivity(message);
    if (logs) {
      const entry = document.createElement("div");
      entry.className = "log-entry";
      entry.dataset.source = "browser-agent";
      entry.textContent = `[${new Date().toLocaleTimeString()}] ${message}`;
      if (details) {
        const pre = document.createElement("pre");
        pre.className = "log-details";
        pre.textContent =
          typeof details === "string" ? details : JSON.stringify(details, null, 2);
        entry.appendChild(pre);
      }
      logs.appendChild(entry);
      logs.scrollTop = logs.scrollHeight;
    }
    if (typeof window.jarvisLog === "function") {
      window.jarvisLog(`[Browser Agent] ${message}`);
    }
  }

  function createTaskId() {
    if (typeof globalThis.crypto?.randomUUID === "function") {
      return globalThis.crypto.randomUUID();
    }
    return `task-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function appendTaskCard(taskId, command) {
    if (!taskLog) return null;

    const card = document.createElement("article");
    card.className = "agent-task-card";
    card.dataset.taskId = taskId;

    const heading = document.createElement("h3");
    heading.className = "agent-task-heading";
    heading.textContent = "Browser task";

    const request = document.createElement("p");
    request.className = "agent-task-request";
    request.textContent = command;

    const status = document.createElement("p");
    status.className = "agent-task-progress";
    status.setAttribute("role", "status");
    status.textContent = "Starting…";

    const steps = document.createElement("ol");
    steps.className = "agent-task-steps";

    const trace = document.createElement("details");
    trace.className = "agent-task-trace";
    trace.hidden = true;
    const traceHeading = document.createElement("summary");
    traceHeading.textContent = "Execution timings";
    const traceEntries = document.createElement("ol");
    trace.append(traceHeading, traceEntries);

    card.append(heading, request, status, steps, trace);
    taskLog.appendChild(card);
    taskLog.scrollTop = taskLog.scrollHeight;

    const task = {
      card,
      status,
      steps,
      stepItems: new Map(),
      trace,
      traceEntries,
      traceItems: new Map(),
    };
    taskCards.set(taskId, task);
    return task;
  }

  function renderConversationState(state) {
    if (!taskLog) return;
    taskLog.replaceChildren();
    taskCards.clear();
    for (const message of state?.messages || []) {
      if (!["user", "assistant"].includes(message.role)) continue;
      const article = document.createElement("article");
      article.className =
        `agent-conversation-message agent-conversation-message-${message.role}`;
      article.dataset.messageId = String(message.id || "");
      const paragraph = document.createElement("p");
      paragraph.textContent = String(message.content || "");
      article.appendChild(paragraph);
      taskLog.appendChild(article);
    }
    taskLog.scrollTop = taskLog.scrollHeight;
  }

  async function restoreConversationState() {
    if (typeof window.pageAgentAPI?.getConversationState !== "function") return;
    try {
      const state = await window.pageAgentAPI.getConversationState();
      if (!isExecuting && taskCards.size === 0) renderConversationState(state);
    } catch (error) {
      logToPanel("Could not restore Browser Agent conversation history", error?.message || error);
    }
  }

  function addTaskOcrEvidence(task, progress) {
    task.card
      .querySelectorAll(".agent-task-ocr-evidence")
      .forEach((details) => {
        details.open = false;
      });

    const details = document.createElement("details");
    details.className = "agent-task-ocr-evidence";
    details.open = true;

    const summary = document.createElement("summary");
    const lineCount = Number.isFinite(progress.lineCount)
      ? ` · ${progress.lineCount} OCR lines`
      : "";
    summary.textContent = `OCR screenshot and recognized text${lineCount}`;
    details.appendChild(summary);

    const imageDataUrl =
      typeof progress.screenshotDataUrl === "string" &&
      /^data:image\/(?:jpeg|png);base64,/i.test(progress.screenshotDataUrl)
        ? progress.screenshotDataUrl
        : "";
    if (imageDataUrl) {
      const imageContainer = document.createElement("div");
      imageContainer.className = "agent-task-ocr-image-container";
      const image = document.createElement("img");
      image.className = "agent-task-ocr-image";
      image.src = imageDataUrl;
      image.alt = "Screenshot used for local OCR";
      image.loading = "lazy";
      imageContainer.appendChild(image);
      details.appendChild(imageContainer);
    } else {
      const unavailable = document.createElement("p");
      unavailable.className = "agent-task-ocr-unavailable";
      unavailable.textContent = "Screenshot preview is unavailable.";
      details.appendChild(unavailable);
    }

    const text = document.createElement("pre");
    text.className = "agent-task-ocr-text";
    text.textContent = String(progress.text || "No readable text was detected.");
    details.appendChild(text);
    task.card.insertBefore(details, task.trace);
    if (taskLog) taskLog.scrollTop = taskLog.scrollHeight;
  }

  function updateTaskTrace(task, progress) {
    const stageNames = {
      ollama_runtime: "Ollama runtime",
      page_snapshot: "Page snapshot",
      planner: "Planner total",
      llm_generation: "LLM response",
      plan_validation: "Plan validation",
      payment_approval_wait: "User approval wait",
      user_approval_wait: "User approval wait",
      upload_file_selection: "File selection",
      page_revalidation: "Page revalidation",
      tool_execution: "Browser tool execution",
      page_verification: "Page verification",
      verification_refresh: "Fresh verification snapshot",
      goal_verification: "Goal verification",
      task_verification: "Task outcome check",
      result_processing: "Result processing",
    };
    const step = Number.isInteger(progress.step) ? progress.step : 0;
    const attempt = Number.isInteger(progress.attempt) ? progress.attempt : 1;
    const key = `${step}:${progress.stage}:${attempt}:${progress.purpose || ""}`;
    let record = task.traceItems.get(key);
    if (!record) {
      const item = document.createElement("li");
      record = { item, metrics: "" };
      item.textContent = `Step ${step} · ${stageNames[progress.stage] || progress.stage}: running…`;
      task.traceItems.set(key, record);
      task.traceEntries.appendChild(item);
    }

    task.trace.hidden = false;
    if (progress.phase === "metrics") {
      if (progress.stage === "ollama_runtime") {
        const memory = progress.memory || {};
        const residency =
          progress.loaded === true
            ? "resident"
            : progress.loaded === false
              ? "not resident"
              : "residency unknown";
        record.metrics = [
          `${progress.model || "Configured model"} ${residency}`,
          `keep-alive ${progress.keepAlive || "unknown"}`,
          progress.expiresAt
            ? `expires ${new Date(progress.expiresAt).toLocaleTimeString()}`
            : "",
          `execution ${progress.executionMode || "unknown"}`,
          Number.isFinite(memory.cpuBytes)
            ? `CPU ${memory.cpuBytes} bytes`
            : "",
          Number.isFinite(memory.gpuBytes)
            ? `GPU ${memory.gpuBytes} bytes`
            : "",
          progress.accelerator || "",
        ]
          .filter(Boolean)
          .join(" · ");
      } else {
        const tokenCount =
          Number.isFinite(progress.promptTokens) &&
          Number.isFinite(progress.generatedTokens)
            ? `${progress.promptTokens} prompt / ${progress.generatedTokens} generated tokens`
            : `${progress.promptChars || 0} prompt characters; token counts unavailable`;
        const timings = [
          progress.coldStart === true
            ? "cold start"
            : progress.coldStart === false
              ? "warm start"
              : "",
          Number.isFinite(progress.modelLoadMs)
            ? `load ${progress.modelLoadMs} ms`
            : "",
          Number.isFinite(progress.modelPreparationMs)
            ? `residency check ${progress.modelPreparationMs} ms`
            : "",
          Number.isFinite(progress.promptEvalMs)
            ? `prompt eval ${progress.promptEvalMs} ms`
            : "",
          Number.isFinite(progress.generationMs)
            ? `generation ${progress.generationMs} ms`
            : "",
          Number.isFinite(progress.tokensPerSecond)
            ? `${progress.tokensPerSecond} tokens/s`
            : "",
          Number.isFinite(progress.totalInferenceLatencyMs)
            ? `total inference ${progress.totalInferenceLatencyMs} ms`
            : "",
          progress.residencyBefore
            ? `resident before ${progress.residencyBefore.loaded}`
            : "",
          progress.residencyAfter
            ? `resident after ${progress.residencyAfter.loaded}`
            : "",
        ].filter(Boolean);
        record.metrics = `${progress.model || "Ollama"} · ${tokenCount}${timings.length ? ` · ${timings.join(" · ")}` : ""}`;
      }
      record.item.textContent = `Step ${step} · ${stageNames[progress.stage] || progress.stage}: ${record.metrics}`;
      record.item.dataset.state = "success";
    } else if (progress.phase === "unavailable") {
      record.item.textContent = `${stageNames[progress.stage] || progress.stage}: ${progress.message || "Diagnostics unavailable."}`;
      record.item.dataset.state = "unavailable";
    } else if (progress.phase === "completed") {
      const duration = Number.isFinite(progress.elapsedMs)
        ? progress.elapsedMs >= 1000
          ? `${(progress.elapsedMs / 1000).toFixed(2)} s`
          : `${progress.elapsedMs} ms`
        : "duration unavailable";
      const outcome = progress.outcome && progress.outcome !== "success"
        ? ` (${progress.outcome})`
        : "";
      const metrics = record.metrics ? ` · ${record.metrics}` : "";
      record.item.textContent = `Step ${step} · ${stageNames[progress.stage] || progress.stage}: ${duration}${outcome}${metrics}`;
      record.item.dataset.state = progress.outcome || "success";
    } else {
      record.item.dataset.state = "running";
      if (progress.stage === "llm_generation") {
        task.status.textContent = "Planner is generating an action sequence…";
      } else if (progress.stage === "tool_execution") {
        task.status.textContent = "Waiting for the browser action to finish…";
      }
    }
    if (taskLog) taskLog.scrollTop = taskLog.scrollHeight;
  }

  function addTaskStep(task, message, step = null, state = "info") {
    if (!task || !message) return;
    let record = Number.isInteger(step) ? task.stepItems.get(step) : null;
    if (!record) {
      const item = document.createElement("li");
      record = { item, plannedMessage: "" };
      task.steps.appendChild(item);
      if (Number.isInteger(step)) task.stepItems.set(step, record);
    }
    if (state === "planned") record.plannedMessage = message;
    record.item.dataset.state = state;
    record.item.textContent =
      state === "complete" && record.plannedMessage
        ? `${record.plannedMessage} ${message}`
        : message;
    if (taskLog) taskLog.scrollTop = taskLog.scrollHeight;
  }

  function markPendingSteps(task, state) {
    for (const { item } of task?.stepItems.values() || []) {
      if (item.dataset.state === "planned") item.dataset.state = state;
    }
  }

  function handleTaskProgress(progress) {
    if (!progress || progress.taskId !== activeTaskId) return;
    const task = taskCards.get(progress.taskId);
    if (!task) return;

    if (progress.state === "browser_provider_connecting") {
      addTaskStep(task, progress.message || "Connecting to the browser provider.");
      task.status.textContent = progress.message || "Connecting to the browser provider…";
    } else if (progress.state === "browser_provider_connected") {
      addTaskStep(task, progress.message || "Browser provider connected.", null, "complete");
    } else if (progress.state === "verification_cleared") {
      if (pendingHumanVerification?.taskId === progress.taskId) {
        pendingHumanVerification = null;
        if (humanVerificationPanel) humanVerificationPanel.hidden = true;
      }
      addTaskStep(task, progress.message, null, "complete");
    } else if (progress.state === "verification_timeout") {
      pendingHumanVerification = null;
      if (humanVerificationPanel) humanVerificationPanel.hidden = true;
      addTaskStep(
        task,
        "Human verification timed out; the task was not restarted.",
        null,
        "skipped",
      );
    } else if (progress.state === "verification_connection_retry") {
      task.status.textContent =
        "The browser connection was interrupted; checking the same session again…";
      addTaskStep(
        task,
        "Verification status check failed; retrying without restarting the browser task.",
        null,
        "skipped",
      );
    } else if (progress.state === "verification_connection_recovered") {
      addTaskStep(
        task,
        "The browser connection recovered; verification monitoring continued.",
        null,
        "complete",
      );
    } else if (progress.state === "verification_connection_failed") {
      pendingHumanVerification = null;
      if (humanVerificationPanel) humanVerificationPanel.hidden = true;
      addTaskStep(
        task,
        `Verification monitoring stopped: ${progress.message || "the provider session is unavailable."}`,
        null,
        "skipped",
      );
    } else if (progress.state === "ollama_health") {
      setOllamaConnectionStatus(progress);
      if (progress.status === "checking") {
        task.status.textContent = "Checking the configured Ollama server…";
      }
    } else if (progress.state === "trace") {
      updateTaskTrace(task, progress);
    } else if (progress.state === "planned") {
      addTaskStep(task, progress.message, progress.step, "planned");
      task.status.textContent =
        progress.planLength > 1
          ? `Plan ready (${progress.planLength} actions). Waiting to execute…`
          : "Plan ready. Waiting to execute the next step…";
    } else if (
      progress.state === "planner_retry" ||
      progress.state === "planner_deterministic"
    ) {
      addTaskStep(task, progress.message);
    } else if (progress.state === "verification_result") {
      const evidence = Array.isArray(progress.evidence)
        ? progress.evidence.filter(Boolean).join(" · ")
        : "";
      addTaskStep(
        task,
        `Outcome check (${progress.verificationMode || "unknown"}): ${progress.status || "uncertain"}${evidence ? ` · Evidence: “${evidence}”` : ""}`,
        null,
        progress.status === "completed" ? "complete" : "info",
      );
    } else if (progress.state === "verification_observation_unavailable") {
      addTaskStep(
        task,
        `Could not refresh evidence: ${progress.message || "the page snapshot was unavailable."}`,
        null,
        "skipped",
      );
    } else if (progress.state === "task_outcome") {
      const evidence = Array.isArray(progress.evidence)
        ? progress.evidence.filter(Boolean).join(" · ")
        : "";
      const metrics = [
        `${progress.durationMs || 0} ms total`,
        `${progress.totalLlmInferenceMs || 0} ms LLM`,
        `${progress.totalPromptTokens || 0} prompt / ${progress.totalGeneratedTokens || 0} generated tokens`,
        `${progress.completedActions || 0} browser actions`,
        `${progress.verificationAttempts || 0} verifier calls`,
        `${progress.verificationRefreshCount || 0} evidence refreshes`,
        `${progress.plannerRetryCount || 0} planner retries`,
        `${progress.actionRecoveryCount || 0} action recoveries`,
      ].join(" · ");
      addTaskStep(
        task,
        `${progress.taskState || "UNKNOWN"}: ${progress.message || "Task finished."} (${metrics})${evidence ? ` · Evidence: “${evidence}”` : ""}${progress.verificationUncertain ? " · Verification remains uncertain." : ""}`,
        null,
        progress.success ? "complete" : "info",
      );
    } else if (progress.state === "ocr_evidence") {
      addTaskOcrEvidence(task, progress);
    } else if (progress.state === "working") {
      task.status.textContent = progress.message || "Working on the page…";
      updateArchitectureCondition(
        "executing",
        4,
        `${progress.provider || "The browser provider"} is carrying out a validated browser action.`,
        "yes",
      );
    } else if (String(progress.state || "").startsWith("visual_click_")) {
      const details = [];
      if (Number.isInteger(progress.attempt)) {
        details.push(
          `attempt ${progress.attempt}/${progress.attemptLimit || 3}`,
        );
      }
      if (Number.isFinite(progress.confidence)) {
        details.push(`${Math.round(progress.confidence * 100)}% confidence`);
      }
      if (Number.isFinite(progress.x) && Number.isFinite(progress.y)) {
        details.push(`viewport ${progress.x.toFixed(1)}, ${progress.y.toFixed(1)}`);
      }
      if (
        Number.isFinite(progress.width) &&
        Number.isFinite(progress.height)
      ) {
        details.push(`image ${progress.width}x${progress.height}`);
      }
      addTaskStep(
        task,
        `${progress.message || "Visual click recovery"}${details.length ? ` (${details.join(" · ")})` : ""}`,
        null,
        progress.success === false ? "skipped" : "info",
      );
    } else if (progress.state === "waiting_for_user_approval") {
      task.status.textContent = progress.message || "Waiting for your approval before continuing.";
      updateArchitectureCondition(
        "approval",
        5,
        "User approval is required before this action.",
        "yes",
      );
    } else if (progress.state === "ready_for_user_action") {
      addTaskStep(task, progress.message, null, "info");
      task.status.hidden = true;
      updateArchitectureCondition(
        "approval",
        5,
        "The task is prepared; complete the final consequential action manually.",
        "yes",
      );
    } else if (progress.state === "task_state") {
      if (
        [
          "COMPLETED",
          "PARTIALLY_COMPLETED",
          "FAILED",
          "BLOCKED",
          "NEEDS_USER_INPUT",
          "READY_FOR_USER_ACTION",
        ].includes(
          progress.taskState,
        )
      ) {
        task.status.hidden = true;
      } else {
        task.status.textContent = progress.message || "Working on the requested task…";
      }
      if (progress.taskState === "WAITING_FOR_HUMAN_VERIFICATION") {
        updateArchitectureCondition(
          "blocked",
          4,
          progress.message || "Waiting for manual human verification.",
          "yes",
        );
      } else if (progress.taskState === "TEMPORARILY_BLOCKED") {
        updateArchitectureCondition(
          "blocked",
          4,
          progress.message || "Temporarily blocked by the destination.",
          "yes",
        );
      } else if (progress.taskState === "RESUMING") {
        updateArchitectureCondition(
          "planning",
          4,
          progress.message || "Rechecking the page before resuming.",
          "yes",
        );
      }
    } else if (progress.state === "access_restriction") {
      addTaskStep(
        task,
        progress.message || "Automation paused because the destination restricted access.",
        null,
        "skipped",
      );
    } else if (progress.state === "step_complete") {
      addTaskStep(
        task,
        progress.message || `Completed step ${progress.step}.`,
        progress.step,
        "complete",
      );
    } else if (progress.state === "step_skipped") {
      addTaskStep(
        task,
        progress.message || "Deferred until the page is re-planned.",
        progress.step,
        "skipped",
      );
    } else if (
      progress.state === "ocr_running" ||
      progress.state === "ocr_used" ||
      progress.state === "ocr_no_text"
    ) {
      addTaskStep(task, progress.message);
    } else if (
      progress.state === "ocr_unavailable" ||
      progress.state === "ocr_skipped_sensitive"
    ) {
      addTaskStep(task, progress.message);
    } else if (progress.state === "complete") {
      task.status.textContent = progress.message || "Task complete.";
    }
  }

  function showActionApproval(request) {
    if (!request || request.taskId !== activeTaskId || !approvalPanel) return;
    pendingApproval = request;
    if (approvalMerchant) {
      approvalMerchant.textContent = request.merchant || "Current merchant";
    }
    if (approvalTarget) {
      approvalTarget.textContent = request.target || request.merchant || "Current page";
    }
    if (approvalAmount) {
      approvalAmount.textContent = request.amount || "Amount not detected";
    }
    if (approvalAmountRow) approvalAmountRow.hidden = !request.amount;
    if (approvalAction) {
      approvalAction.textContent =
        request.action || "Continue with this action";
    }
    if (approvalConsequence) {
      approvalConsequence.textContent =
        request.consequence || "This action may make an external change.";
    }
    approvalPanel.hidden = false;
    approveButton?.focus();
    setStatus(
      `The task is paused for approval before ${request.action || "this action"}.`,
      "working",
    );
  }

  function showHumanVerification(request) {
    if (
      !request ||
      request.taskId !== activeTaskId ||
      !humanVerificationPanel
    ) {
      return;
    }
    pendingHumanVerification = request;
    const humanCheck = request.type === "human_verification";
    const site = request.hostname ? ` Current site: ${request.hostname}.` : "";
    if (humanVerificationTitle) {
      humanVerificationTitle.textContent = humanCheck
        ? "Manual verification required"
        : "Browser temporarily paused";
    }
    if (humanVerificationMessage) {
      const providerInstruction =
        request.providerName === "camofox"
          ? request.interactiveViewerAvailable
            ? " Use the configured Camofox session viewer to complete it."
            : " No interactive Camofox viewer is configured; set CAMOFOX_VNC_URL to the secured viewer for this service."
          : " Resolve it in the active browser tab.";
      humanVerificationMessage.textContent =
        `${request.message || "The page requires manual attention."}${site}${providerInstruction} Jarvis will not solve or bypass verification challenges. The task session is preserved and will resume automatically when the challenge clears.`;
    }
    if (openHumanVerificationViewerButton) {
      openHumanVerificationViewerButton.hidden =
        !request.interactiveViewerAvailable;
      openHumanVerificationViewerButton.disabled = false;
    }
    if (resumeHumanVerificationButton) {
      resumeHumanVerificationButton.textContent = humanCheck
        ? "I finished verification — resume"
        : "Access is restored — resume";
    }
    humanVerificationPanel.hidden = false;
    setStatus(
      humanCheck
        ? "Browser task paused for manual verification."
        : "Browser task temporarily blocked.",
      "working",
    );
    recordArchitectureActivity(
      request.message || "Waiting for manual browser verification.",
      "warning",
    );
  }

  async function resumeAfterHumanVerification() {
    const request = pendingHumanVerification;
    if (!request || request.recheckRequested) return;
    request.recheckRequested = true;
    if (resumeHumanVerificationButton) {
      resumeHumanVerificationButton.disabled = true;
      resumeHumanVerificationButton.textContent = "Checking page…";
    }

    async function openHumanVerificationViewer() {
      const request = pendingHumanVerification;
      if (!request || !request.interactiveViewerAvailable) return;
      if (openHumanVerificationViewerButton) {
        openHumanVerificationViewerButton.disabled = true;
      }
      try {
        const openViewer = window.pageAgentAPI?.openHumanVerificationViewer;
        if (typeof openViewer !== "function") {
          throw new Error("The configured browser viewer cannot be opened.");
        }
        await openViewer(request.requestId);
        setStatus("Opened the configured verification session.", "working");
      } catch (error) {
        setStatus(
          error?.message || "Could not open the verification session.",
          "error",
        );
        logToPanel("Verification viewer failed", error?.message || error);
      } finally {
        if (openHumanVerificationViewerButton) {
          openHumanVerificationViewerButton.disabled = false;
        }
      }
    }
    try {
      const respond = window.pageAgentAPI?.respondToHumanVerification;
      if (typeof respond !== "function") {
        throw new Error("Manual verification resume is unavailable.");
      }
      await respond(request.requestId, true);
      request.recheckRequested = false;
      if (resumeHumanVerificationButton) {
        resumeHumanVerificationButton.disabled = false;
        resumeHumanVerificationButton.textContent =
          request.type === "human_verification"
            ? "I finished verification — check again"
            : "Access is restored — check again";
      }
      setStatus("Checking fresh page evidence before continuing…", "working");
    } catch (error) {
      request.recheckRequested = false;
      setStatus(
        error?.message || "Could not resume after manual verification.",
        "error",
      );
      logToPanel(
        "Verification resume failed",
        error?.message || error,
      );
      if (resumeHumanVerificationButton) {
        resumeHumanVerificationButton.disabled = false;
        resumeHumanVerificationButton.textContent =
          request.type === "human_verification"
            ? "I finished verification — resume"
            : "Access is restored — resume";
      }
    }
  }

  async function respondToActionApproval(approved) {
    const request = pendingApproval;
    if (!request) return;
    pendingApproval = null;
    if (approvalPanel) approvalPanel.hidden = true;

    try {
      const respond =
        window.pageAgentAPI.respondToActionApproval ||
        window.pageAgentAPI.respondToPaymentApproval;
      if (typeof respond !== "function") {
        throw new Error("Action approval is unavailable in this window.");
      }
      await respond(
        request.requestId,
        approved,
      );
      setStatus(
        approved
          ? "Approval received for this action."
          : "Stopped before this action.",
        approved ? "working" : "ready",
      );
    } catch (error) {
      setStatus(error?.message || "Could not send the approval decision.", "error");
      logToPanel("Action approval response failed", error?.message || error);
    }
  }

  async function handleUserTask(commandText) {
    const command = String(commandText || "").trim();
    if (!command) return;
    if (isExecuting) {
      setStatus("A browser task is already running. Stop it before starting another.", "working");
      return;
    }
    if (typeof window.pageAgentAPI?.runTask !== "function") {
      setStatus("Playwright MCP browser tasks are unavailable in this window.", "error");
      return;
    }

    const generation = uiGeneration;
    const taskId = createTaskId();
    activeTaskId = taskId;
    isExecuting = true;
    clearStatus();
    const task = appendTaskCard(taskId, command);
    if (submitButton) submitButton.disabled = true;
    if (stopButton) stopButton.hidden = false;
    startTaskTimer();
    updateArchitectureCondition(
      "planning",
      2,
      "Inspecting the current browser page and planning the next task action.",
    );
    setStatus("Working on your browser task…", "working");
    logToPanel(`Task started: ${command}`);

    try {
      const settings = window.jarvisCore?.settings?.getAllSync?.() || {};
      const result = await window.pageAgentAPI.runTask({
        taskId,
        command,
        searchEngineId: String(settings.defaultSearchEngine || "google"),
        customSearchUrl: String(settings.customSearchUrl || "").slice(0, 2048),
      });
      if (generation !== uiGeneration) return;
      if (!result || (!result.success && !result.taskState)) {
        throw new Error(result?.error || "The browser task did not complete.");
      }

      if (task) {
        task.status.hidden = true;
        if (
          [
            "PARTIALLY_COMPLETED",
            "BLOCKED",
            "NEEDS_USER_INPUT",
            "READY_FOR_USER_ACTION",
          ].includes(
            result.taskState,
          ) ||
          result.paymentDeclined
        ) {
          markPendingSteps(task, "paused");
        } else if (result.taskState === "FAILED") {
          markPendingSteps(task, "failed");
        }
        const reply = document.createElement("p");
        reply.className = "agent-task-result";
        reply.textContent = result.reply || "I couldn't verify the requested outcome.";
        task.card.appendChild(reply);
      }
      updateArchitectureCondition(
        result.cancelled
          ? "cancelled"
          : result.taskState === "COMPLETED" || (!result.taskState && result.success)
            ? "complete"
            : [
                "BLOCKED",
                "NEEDS_USER_INPUT",
                "READY_FOR_USER_ACTION",
              ].includes(result.taskState)
              ? "partial"
              : result.taskState === "FAILED"
                ? "error"
                : "partial",
        6,
        result.reply || "The requested outcome could not be verified.",
        "yes",
      );
      setStatus(
        result.reply || "The requested outcome could not be verified.",
        result.success ||
          result.taskState === "NEEDS_USER_INPUT" ||
          result.taskState === "READY_FOR_USER_ACTION"
          ? "ready"
          : "error",
      );
      logToPanel(
        result.cancelled ? "Task stopped" : "Task result",
        result.reply || "The requested outcome could not be verified.",
      );
    } catch (error) {
      if (generation !== uiGeneration) return;
      const cancelled = error?.name === "AbortError";
      if (task) {
        task.status.textContent = cancelled ? "Task stopped." : "Task failed.";
        markPendingSteps(task, cancelled ? "paused" : "failed");
        const failure = document.createElement("p");
        failure.className = "agent-task-result agent-task-error";
        failure.textContent = cancelled
          ? "Stopped by user."
          : `I couldn't complete the requested task because ${error?.message || "the browser encountered an unexpected error."}`;
        task.card.appendChild(failure);
      }
      updateArchitectureCondition(
        cancelled ? "cancelled" : "error",
        4,
        error?.message || "The browser task failed.",
      );
      setStatus(
        cancelled
          ? "Browser task stopped."
          : `I couldn't complete the requested task because ${error?.message || "the browser encountered an unexpected error."}`,
        cancelled ? "ready" : "error",
      );
      logToPanel(cancelled ? "Task stopped" : "Task failed", error?.message || error);
    } finally {
      if (generation === uiGeneration) {
        stopTaskTimer();
        pendingApproval = null;
        if (approvalPanel) approvalPanel.hidden = true;
        pendingHumanVerification = null;
        if (humanVerificationPanel) humanVerificationPanel.hidden = true;
        if (submitButton) submitButton.disabled = false;
        if (stopButton) stopButton.hidden = true;
        isExecuting = false;
        activeTaskId = "";
        if (input) input.focus();
        if (taskLog) taskLog.scrollTop = taskLog.scrollHeight;
      }
    }
  }

  async function stopCurrentTask() {
    if (!activeTaskId || typeof window.pageAgentAPI?.cancelTask !== "function") {
      return;
    }
    const taskId = activeTaskId;
    pendingApproval = null;
    if (approvalPanel) approvalPanel.hidden = true;
    pendingHumanVerification = null;
    if (humanVerificationPanel) humanVerificationPanel.hidden = true;
    setStatus("Stopping the browser task…", "working");
    try {
      await window.pageAgentAPI.cancelTask(taskId);
    } catch (error) {
      setStatus(error?.message || "Could not stop the browser task.", "error");
    }
  }

  async function clearConversationHistory() {
    if (
      typeof window.pageAgentAPI?.clearConversation !== "function" ||
      !window.confirm("Clear conversation and history? This cannot be undone.")
    ) {
      return;
    }
    const generation = ++uiGeneration;
    if (clearHistoryButton) clearHistoryButton.disabled = true;
    if (submitButton) submitButton.disabled = true;
    if (input) input.disabled = true;
    isExecuting = true;
    setStatus("Stopping the agent and clearing conversation history…", "working");
    try {
      const result = await window.pageAgentAPI.clearConversation();
      if (generation !== uiGeneration) return;
      taskLog?.replaceChildren();
      taskCards.clear();
      document
        .querySelectorAll('#logs .log-entry[data-source="browser-agent"]')
        .forEach((entry) => entry.remove());
      pendingApproval = null;
      pendingHumanVerification = null;
      if (approvalPanel) approvalPanel.hidden = true;
      if (humanVerificationPanel) humanVerificationPanel.hidden = true;
      if (input) input.value = "";
      activeTaskId = "";
      isExecuting = false;
      if (input) input.disabled = false;
      taskStartedAt = 0;
      stopTaskTimer();
      if (taskTimer) {
        taskTimer.hidden = true;
        taskTimer.textContent = "";
      }
      if (stopButton) stopButton.hidden = true;
      if (submitButton) submitButton.disabled = false;
      setStatus(
        result?.warnings?.length
          ? `Conversation cleared. ${result.warnings.join(" ")}`
          : "Ready when you are",
        result?.warnings?.length ? "error" : "ready",
      );
      input?.focus();
    } catch (error) {
      if (generation !== uiGeneration) return;
      activeTaskId = "";
      isExecuting = false;
      if (input) input.disabled = false;
      if (stopButton) stopButton.hidden = true;
      if (submitButton) submitButton.disabled = false;
      setStatus(
        error?.message || "Could not clear conversation and history.",
        "error",
      );
      logToPanel("Conversation history could not be cleared", error?.message || error);
    } finally {
      if (generation === uiGeneration && clearHistoryButton) {
        clearHistoryButton.disabled = false;
      }
    }
  }

  window.pageAgentAPI?.onTaskProgress?.(handleTaskProgress);
  window.pageAgentAPI?.onHumanVerificationRequired?.(showHumanVerification);
  const subscribeToApproval =
    window.pageAgentAPI?.onActionApprovalRequired ||
    window.pageAgentAPI?.onPaymentApprovalRequired;
  subscribeToApproval?.(showActionApproval);

  submitButton?.addEventListener("click", () => {
    const command = input?.value.trim();
    if (!command) return;
    input.value = "";
    handleUserTask(command);
  });

  stopButton?.addEventListener("click", stopCurrentTask);
  clearHistoryButton?.addEventListener("click", () => {
    void clearConversationHistory();
  });
  checkOllamaConnectionButton?.addEventListener("click", () => {
    void checkOllamaConnection();
  });
  approveButton?.addEventListener("click", () => {
    respondToActionApproval(true);
  });
  denyButton?.addEventListener("click", () => {
    respondToActionApproval(false);
  });
  resumeHumanVerificationButton?.addEventListener("click", () => {
    void resumeAfterHumanVerification();
  });
  openHumanVerificationViewerButton?.addEventListener("click", () => {
    void openHumanVerificationViewer();
  });

  input?.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    const command = input.value.trim();
    if (!command) return;
    input.value = "";
    handleUserTask(command);
  });

  form?.addEventListener("submit", (event) => {
    event.preventDefault();
  });

  window.handleAISubmit = handleUserTask;
  window.executeUserCommand = handleUserTask;
  void restoreConversationState();
  void checkOllamaConnection();

  if (window.aiState) {
    window.aiState.ready = true;
    window.aiState.backendReady = true;
  }
})();
