(() => {
  const STORAGE_KEY = "jarvis.architecture.activity";
  const MAX_ACTIVITY_ITEMS = 100;
  const list = document.getElementById("architectureActivityList");
  const clearButton = document.getElementById("architectureClearActivity");
  const flow = document.getElementById("architectureFlow");
  const conditionStatus = document.getElementById("architectureConditionStatus");
  if (!list || !clearButton) return;

  let activity = [];
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    if (Array.isArray(saved)) {
      activity = saved.filter(
        (item) =>
          item &&
          typeof item.message === "string" &&
          typeof item.timestamp === "number",
      ).slice(0, MAX_ACTIVITY_ITEMS);
    }
  } catch (error) {
    console.error("[Architecture] Unable to load local activity:", error);
  }

  function renderActivity() {
    list.replaceChildren();
    if (!activity.length) {
      const empty = document.createElement("li");
      empty.className = "architecture-activity-empty";
      empty.textContent = "Agent activity will appear here when you run a browser task or use the Page Agent.";
      list.append(empty);
      return;
    }

    activity.forEach((item) => {
      const row = document.createElement("li");
      row.className = "architecture-activity-item";
      const time = document.createElement("time");
      time.dateTime = new Date(item.timestamp).toISOString();
      time.textContent = new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      }).format(item.timestamp);
      const message = document.createElement("span");
      message.className = "architecture-activity-message";
      message.textContent = item.message;
      const meta = document.createElement("span");
      meta.className = `architecture-activity-meta is-${item.state}`;
      meta.textContent = item.source;
      row.append(time, message, meta);
      list.append(row);
    });
  }

  window.addEventListener("jarvis:architecture-condition", (event) => {
    if (!flow || !conditionStatus) return;
    const detail = event.detail || {};
    const state = ["planning", "blocked", "answer", "executing", "approval", "approval-declined", "complete", "cancelled", "error", "offline-answer"].includes(detail.state)
      ? detail.state
      : "error";
    const step = Number.isInteger(detail.step) && detail.step >= 1 && detail.step <= 6
      ? detail.step
      : 2;
    const branch = ["yes", "no"].includes(detail.branch) ? detail.branch : "";
    const terminal = ["answer", "approval-declined", "complete", "cancelled", "offline-answer"].includes(state);
    const currentNodeState = state === "planning" || state === "executing"
      ? "active"
      : state === "blocked" || state === "error"
        ? "error"
        : terminal
          ? "completed"
          : "active";

    conditionStatus.textContent = typeof detail.message === "string" && detail.message.trim()
      ? detail.message.trim()
      : "Condition updated.";
    conditionStatus.dataset.state = state === "planning" || state === "executing" || state === "approval"
      ? "working"
      : state === "blocked" || state === "error"
        ? "error"
        : terminal
          ? "success"
          : "idle";

    flow.querySelectorAll(".architecture-flow-step").forEach((node) => {
      const nodeStep = Number(node.dataset.flowStep);
      let nodeState = nodeStep < step ? "completed" : nodeStep > step ? "pending" : currentNodeState;
      if (branch === "no" && nodeStep > step && nodeStep <= 5 && step <= 3) {
        nodeState = "skipped";
      }
      if (branch === "no" && [4, 5].includes(nodeStep) && ["answer", "offline-answer"].includes(state)) {
        nodeState = "skipped";
      }
      if (state === "cancelled" && nodeStep === 5) nodeState = "skipped";
      if (state === "offline-answer" && nodeStep === 2) nodeState = "error";
      if (state === "offline-answer" && nodeStep === 3) nodeState = "skipped";
      node.dataset.state = nodeState;
      if (nodeStep === step && ["active", "error"].includes(nodeState)) {
        node.setAttribute("aria-current", "step");
      } else {
        node.removeAttribute("aria-current");
      }
      const details = node.querySelector(".architecture-node");
      if (details) details.open = nodeStep === step;
    });

    flow.querySelectorAll("[data-condition-branch]").forEach((option) => {
      option.dataset.state = option.dataset.conditionBranch === branch ? "active" : "inactive";
    });
  });

  window.addEventListener("jarvis:agent-activity", (event) => {
    const detail = event.detail || {};
    if (typeof detail.message !== "string" || !detail.message.trim()) return;
    const allowedStates = ["info", "working", "success", "error", "ready"];
    activity.unshift({
      timestamp: Number.isFinite(detail.timestamp) ? detail.timestamp : Date.now(),
      source: typeof detail.source === "string" ? detail.source.slice(0, 40) : "Agent",
      state: allowedStates.includes(detail.state) ? detail.state : "info",
      message: detail.message.trim().slice(0, 240),
    });
    activity = activity.slice(0, MAX_ACTIVITY_ITEMS);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(activity));
    } catch (error) {
      console.error("[Architecture] Unable to save local activity:", error);
    }
    renderActivity();
  });

  clearButton.addEventListener("click", () => {
    activity = [];
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (error) {
      console.error("[Architecture] Unable to clear local activity:", error);
    }
    renderActivity();
  });

  renderActivity();
})();
