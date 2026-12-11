(() => {
  const STORAGE_KEY = "jarvis.architecture.activity";
  const MAX_ACTIVITY_ITEMS = 100;
  const list = document.getElementById("architectureActivityList");
  const clearButton = document.getElementById("architectureClearActivity");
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
      empty.textContent = "Agent activity will appear here when you use Ask Jarvis or the Page Agent.";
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
