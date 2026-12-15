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
  const taskLog = document.getElementById("assistantConversation");
  const approvalPanel = document.getElementById("paymentApprovalPanel");
  const approvalMerchant = document.getElementById("paymentApprovalMerchant");
  const approvalAmount = document.getElementById("paymentApprovalAmount");
  const approvalAction = document.getElementById("paymentApprovalAction");
  const approveButton = document.getElementById("approvePaymentButton");
  const denyButton = document.getElementById("denyPaymentButton");

  let isExecuting = false;
  let activeTaskId = "";
  let pendingApproval = null;
  const taskCards = new Map();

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

  function logToPanel(message, details = null) {
    const logs = document.getElementById("logs");
    recordArchitectureActivity(message);
    if (logs) {
      const entry = document.createElement("div");
      entry.className = "log-entry";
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

    card.append(heading, request, status, steps);
    taskLog.appendChild(card);
    taskLog.scrollTop = taskLog.scrollHeight;

    const task = { card, status, steps, stepItems: new Map() };
    taskCards.set(taskId, task);
    return task;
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

    if (progress.state === "planned") {
      addTaskStep(task, progress.message, progress.step, "planned");
      task.status.textContent = "Plan ready. Waiting to execute the next step…";
    } else if (progress.state === "planner_retry") {
      addTaskStep(task, progress.message);
    } else if (progress.state === "working") {
      task.status.textContent = progress.message || "Working on the page…";
      updateArchitectureCondition(
        "executing",
        4,
        "Playwright MCP is carrying out a validated browser action.",
        "yes",
      );
    } else if (progress.state === "waiting_for_payment_approval") {
      task.status.textContent = "Waiting for your approval before payment or order submission.";
      updateArchitectureCondition(
        "approval",
        5,
        "Payment approval is required before the final submission.",
        "yes",
      );
    } else if (progress.state === "step_complete") {
      addTaskStep(
        task,
        progress.message || `Completed step ${progress.step}.`,
        progress.step,
        "complete",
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

  function showPaymentApproval(request) {
    if (!request || request.taskId !== activeTaskId || !approvalPanel) return;
    pendingApproval = request;
    if (approvalMerchant) {
      approvalMerchant.textContent = request.merchant || "Current merchant";
    }
    if (approvalAmount) {
      approvalAmount.textContent = request.amount || "Amount not detected";
    }
    if (approvalAction) {
      approvalAction.textContent =
        request.action || "Submit this payment or order";
    }
    approvalPanel.hidden = false;
    approveButton?.focus();
    setStatus("The task is paused for payment approval.", "working");
  }

  async function respondToPaymentApproval(approved) {
    const request = pendingApproval;
    if (!request) return;
    pendingApproval = null;
    if (approvalPanel) approvalPanel.hidden = true;

    try {
      await window.pageAgentAPI.respondToPaymentApproval(
        request.requestId,
        approved,
      );
      setStatus(
        approved
          ? "Approval received for this one payment/order action."
          : "Stopped before payment or order submission.",
        approved ? "working" : "ready",
      );
    } catch (error) {
      setStatus(error?.message || "Could not send the approval decision.", "error");
      logToPanel("Payment approval response failed", error?.message || error);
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

    const taskId = createTaskId();
    activeTaskId = taskId;
    isExecuting = true;
    clearStatus();
    const task = appendTaskCard(taskId, command);
    if (submitButton) submitButton.disabled = true;
    if (stopButton) stopButton.hidden = false;
    updateArchitectureCondition(
      "planning",
      2,
      "Inspecting the current browser page and planning the next task action.",
    );
    setStatus("Working on your browser task…", "working");
    logToPanel(`Task started: ${command}`);

    try {
      const result = await window.pageAgentAPI.runTask({ taskId, command });
      if (!result?.success) {
        throw new Error(result?.error || "The browser task did not complete.");
      }

      if (task) {
        task.status.textContent = result.cancelled
          ? "Task stopped."
          : result.limitReached
          ? "Stopped at the browser-task safety limit."
          : result.paymentDeclined
            ? "Stopped before payment or order submission."
            : "Task complete.";
        const reply = document.createElement("p");
        reply.className = "agent-task-result";
        reply.textContent = result.reply || "Task complete.";
        task.card.appendChild(reply);
        if (result.paymentDeclined) markPendingSteps(task, "paused");
      }
      updateArchitectureCondition(
        result.cancelled
          ? "cancelled"
          : result.paymentDeclined
            ? "approval-declined"
            : "complete",
        6,
        result.paymentApproved
          ? "The approved payment action was submitted; verify the page confirmation."
          : result.reply || "Browser task complete.",
        "yes",
      );
      setStatus(
        result.cancelled
          ? "Browser task stopped."
          : result.limitReached
          ? "Safety limit reached — review the current page."
          : result.paymentDeclined
            ? "Stopped before payment."
            : "Task complete.",
        result.limitReached ? "error" : "ready",
      );
      logToPanel(
        result.cancelled ? "Task stopped" : "Task finished",
        result.reply || "Task complete.",
      );
    } catch (error) {
      const cancelled = error?.name === "AbortError";
      if (task) {
        task.status.textContent = cancelled ? "Task stopped." : "Task failed.";
        markPendingSteps(task, cancelled ? "paused" : "failed");
        const failure = document.createElement("p");
        failure.className = "agent-task-result agent-task-error";
        failure.textContent = cancelled
          ? "Stopped by user."
          : error?.message || "The browser task failed.";
        task.card.appendChild(failure);
      }
      updateArchitectureCondition(
        cancelled ? "cancelled" : "error",
        4,
        error?.message || "The browser task failed.",
      );
      setStatus(
        cancelled ? "Browser task stopped." : "Unable to complete browser task.",
        cancelled ? "ready" : "error",
      );
      logToPanel(cancelled ? "Task stopped" : "Task failed", error?.message || error);
    } finally {
      pendingApproval = null;
      if (approvalPanel) approvalPanel.hidden = true;
      if (submitButton) submitButton.disabled = false;
      if (stopButton) stopButton.hidden = true;
      isExecuting = false;
      activeTaskId = "";
      if (input) input.focus();
      if (taskLog) taskLog.scrollTop = taskLog.scrollHeight;
    }
  }

  async function stopCurrentTask() {
    if (!activeTaskId || typeof window.pageAgentAPI?.cancelTask !== "function") {
      return;
    }
    const taskId = activeTaskId;
    pendingApproval = null;
    if (approvalPanel) approvalPanel.hidden = true;
    setStatus("Stopping the browser task…", "working");
    try {
      await window.pageAgentAPI.cancelTask(taskId);
    } catch (error) {
      setStatus(error?.message || "Could not stop the browser task.", "error");
    }
  }

  window.pageAgentAPI?.onTaskProgress?.(handleTaskProgress);
  window.pageAgentAPI?.onPaymentApprovalRequired?.(showPaymentApproval);

  submitButton?.addEventListener("click", () => {
    const command = input?.value.trim();
    if (!command) return;
    input.value = "";
    handleUserTask(command);
  });

  stopButton?.addEventListener("click", stopCurrentTask);
  approveButton?.addEventListener("click", () => {
    respondToPaymentApproval(true);
  });
  denyButton?.addEventListener("click", () => {
    respondToPaymentApproval(false);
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

  if (window.aiState) {
    window.aiState.ready = true;
    window.aiState.backendReady = true;
  }
})();
