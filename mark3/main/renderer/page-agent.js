(() => {
  const form = document.getElementById("pageAgentForm");
  if (!form) return;

  const urlInput = document.getElementById("pageAgentUrl");
  const questionInput = document.getElementById("pageAgentQuestion");
  const submitButton = document.getElementById("pageAgentSubmit");
  const status = document.getElementById("pageAgentStatus");
  const results = document.getElementById("pageAgentResults");
  const resultTitle = document.getElementById("pageAgentResultTitle");
  const resultUrl = document.getElementById("pageAgentResultUrl");
  const answer = document.getElementById("pageAgentAnswer");
  const blocked = document.getElementById("pageAgentBlocked");
  const screenshot = document.getElementById("pageAgentScreenshot");
  const text = document.getElementById("pageAgentText");
  const headingsSection = document.getElementById("pageAgentHeadingsSection");
  const headingsList = document.getElementById("pageAgentHeadings");
  const linksSection = document.getElementById("pageAgentLinksSection");
  const linksList = document.getElementById("pageAgentLinks");

  function setStatus(message, state = "idle") {
    status.textContent = message;
    status.dataset.state = state;
    window.dispatchEvent(
      new CustomEvent("jarvis:agent-activity", {
        detail: {
          message,
          state: state === "busy" ? "working" : state === "idle" ? "info" : state,
          source: "Read-only Page Agent",
          timestamp: Date.now(),
        },
      }),
    );
  }

  function renderList(container, values, formatValue) {
    container.replaceChildren();
    for (const value of values) {
      const item = document.createElement("li");
      item.textContent = formatValue(value);
      container.append(item);
    }
  }

  function renderResult(result) {
    const page = result.page || {};
    resultTitle.textContent = page.title || "Untitled page";
    resultUrl.textContent = page.url || "";
    answer.textContent = result.answer || "Page inspection completed.";
    text.textContent = page.text || "";
    blocked.textContent = result.blockedRequests?.length
      ? `${result.blockedRequests.length} request(s) were blocked by the read-only and same-origin policy.`
      : "No cross-origin or write requests needed to be blocked.";

    const screenshotDataUrl = result.screenshotDataUrl;
    if (typeof screenshotDataUrl === "string" && screenshotDataUrl.startsWith("data:image/png;base64,")) {
      screenshot.src = screenshotDataUrl;
      screenshot.hidden = false;
    } else {
      screenshot.removeAttribute("src");
      screenshot.hidden = true;
    }

    const headings = Array.isArray(page.headings) ? page.headings : [];
    renderList(headingsList, headings, (heading) => heading);
    headingsSection.hidden = headings.length === 0;

    const links = Array.isArray(page.links) ? page.links : [];
    renderList(linksList, links, (link) => `${link.text}: ${link.path}`);
    linksSection.hidden = links.length === 0;
    results.hidden = false;
  }

  if (typeof window.pageAgentAPI?.inspectPage !== "function") {
    submitButton.disabled = true;
    setStatus(
      "Page agent is available in the desktop app only. A packaged build also needs Playwright Chromium installed.",
      "error",
    );
    return;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submitButton.disabled = true;
    results.hidden = true;
    setStatus("Opening the allowlisted page and extracting its visible content…", "busy");

    try {
      const result = await window.pageAgentAPI.inspectPage({
        url: urlInput.value.trim(),
        question: questionInput.value.trim(),
      });
      if (!result?.success) {
        setStatus(result?.error || "The page could not be inspected.", "error");
        return;
      }

      renderResult(result);
      setStatus(
        `Inspection complete${result.durationMs ? ` in ${(result.durationMs / 1000).toFixed(1)} seconds` : ""}.`,
        "success",
      );
    } catch (error) {
      console.error("[Page Agent] Inspection request failed:", error);
      setStatus(error?.message || "The page could not be inspected.", "error");
    } finally {
      submitButton.disabled = false;
    }
  });
})();
