//==========================================================
//
// main/renderer/browser.js
//
// Cross-Platform Browser Navigation Controller
//
//==========================================================

import { formatNavigationTarget } from "@jarvis/browser-core";

(() => {
  function getBackendUrl() {
    const configured = window.jarvisCore?.settings?.getAllSync?.()?.aiBackendUrl;
    return configured || window.aiState?.backendUrl || "http://127.0.0.1:9000";
  }

  function getBrowserAPI() {
    return window.browserAPI || null;
  }

  function formatURL(raw) {
    const settings = window.jarvisCore?.settings?.getAllSync?.() || {};
    return formatNavigationTarget(raw, {
      engineId: settings.defaultSearchEngine || "google",
      customSearchUrl: settings.customSearchUrl || "",
      defaultUrl: settings.homepage || "https://example.com",
      allowFile: false,
    });
  }

  async function navigate(targetUrl) {
    const input = document.getElementById("url");
    const raw = targetUrl || (input ? input.value : "");
    let formatted;
    try {
      formatted = formatURL(raw);
    } catch (err) {
      console.warn("Navigation blocked:", err.message);
      return;
    }

    if (input) {
      input.value = formatted;
    }

    const core = window.jarvisCore;
    if (core?.tabStore) {
      try {
        await core.tabStore.navigate(formatted);
      } catch (err) {
        console.error("Navigation error:", err);
      }
    } else {
      const api = getBrowserAPI();
      if (api && typeof api.navigate === "function") {
        try {
          await api.navigate(formatted);
        } catch (err) {
          console.error("Navigation error:", err);
        }
      }
    }
    updateUrlSecurityBadge(formatted);
  }

  function updateUrlSecurityBadge(url) {
    const badge = document.getElementById("urlSecurityBadge");
    if (!badge) return;
    const raw = String(url || "").trim().toLowerCase();
    const isSecure = raw.startsWith("https://") || raw.startsWith("file://") || raw === "" || raw === "about:blank";
    badge.classList.toggle("insecure", !isSecure);
    badge.title = isSecure ? "Connection is secure (HTTPS)" : "Connection is not secure (HTTP)";
  }

  function openFindBar() {
    const bar = document.getElementById("browserFindBar");
    const input = document.getElementById("browserFindInput");
    if (!bar) return;
    bar.hidden = false;
    window.resizeBrowser?.();
    if (input) {
      input.focus();
      input.select();
    }
  }

  function closeFindBar() {
    const bar = document.getElementById("browserFindBar");
    const countEl = document.getElementById("browserFindCount");
    if (bar) bar.hidden = true;
    if (countEl) countEl.textContent = "0/0";
    getBrowserAPI()?.stopFindInPage?.().catch(() => {});
    window.resizeBrowser?.();
  }

  function toggleFindInPageBar() {
    const bar = document.getElementById("browserFindBar");
    if (!bar) return;
    if (bar.hidden) openFindBar();
    else closeFindBar();
  }

  async function goBack() {
    const api = getBrowserAPI();
    if (api && typeof api.back === "function") {
      await api.back();
    }
  }

  async function goForward() {
    const api = getBrowserAPI();
    if (api && typeof api.forward === "function") {
      await api.forward();
    }
  }

  async function reloadPage() {
    const api = getBrowserAPI();
    if (!api) return;
    const active = window.tabsController?.getTabs?.().find((t) => t.id === window.tabsController.getActiveTabId());
    if (active?.isLoading && typeof api.stop === "function") {
      await api.stop();
      return;
    }
    if (typeof api.reload === "function") {
      await api.reload();
    }
  }

  let uiBound = false;
  function setupNavigationUI() {
    if (uiBound) return;
    uiBound = true;

    const urlInput = document.getElementById("url");
    const navBtn = document.getElementById("navigateButton");
    const backBtn = document.getElementById("backButton");
    const forwardBtn = document.getElementById("forwardButton");
    const reloadBtn = document.getElementById("reloadButton");

    if (urlInput) {
      urlInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          navigate();
        }
      });
      urlInput.addEventListener("focus", () => urlInput.select());
    }

    if (navBtn) navBtn.addEventListener("click", () => navigate());
    if (backBtn) backBtn.onclick = goBack;
    if (forwardBtn) forwardBtn.onclick = goForward;
    if (reloadBtn) reloadBtn.onclick = reloadPage;

    const findInput = document.getElementById("browserFindInput");
    const findPrevBtn = document.getElementById("browserFindPrevBtn");
    const findNextBtn = document.getElementById("browserFindNextBtn");
    const findCloseBtn = document.getElementById("browserFindCloseBtn");
    const zoomBtn = document.getElementById("browserZoomButton");

    const triggerFind = (forward = true, findNext = false) => {
      const query = findInput?.value || "";
      if (!query) {
        getBrowserAPI()?.stopFindInPage?.().catch(() => {});
        const countEl = document.getElementById("browserFindCount");
        if (countEl) countEl.textContent = "0/0";
        return;
      }
      getBrowserAPI()?.findInPage?.(query, { forward, findNext }).catch(() => {});
    };

    findInput?.addEventListener("input", () => triggerFind(true, false));
    findInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        triggerFind(!e.shiftKey, true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeFindBar();
      }
    });
    findNextBtn?.addEventListener("click", () => triggerFind(true, true));
    findPrevBtn?.addEventListener("click", () => triggerFind(false, true));
    findCloseBtn?.addEventListener("click", closeFindBar);
    zoomBtn?.addEventListener("click", () => {
      getBrowserAPI()?.resetZoom?.().catch(() => {});
    });

    const bindUrlListener = () => {
      const api = getBrowserAPI();
      if (api && typeof api.onURLChanged === "function") {
        api.onURLChanged((url) => {
          if (urlInput && document.activeElement !== urlInput) {
            urlInput.value = url;
          }
          updateUrlSecurityBadge(url);
        });
      }
      if (api && typeof api.onFindResult === "function") {
        api.onFindResult((res) => {
          const countEl = document.getElementById("browserFindCount");
          if (countEl) {
            countEl.textContent = `${res.activeMatchOrdinal || 0}/${res.matches || 0}`;
          }
        });
      }
      if (api && typeof api.onBrowserShortcut === "function") {
        api.onBrowserShortcut((ev) => {
          if (ev?.action === "focus-url" && urlInput) {
            urlInput.focus();
            urlInput.select();
          } else if (ev?.action === "find-in-page") {
            openFindBar();
          }
        });
      }
    };

    if (getBrowserAPI()) bindUrlListener();
    else window.addEventListener("jarvis:ready", bindUrlListener, { once: true });
  }

  window.navigate = navigate;
  window.goBack = goBack;
  window.goForward = goForward;
  window.reloadPage = reloadPage;
  window.formatURL = formatURL;
  window.updateUrlSecurityBadge = updateUrlSecurityBadge;
  window.toggleFindInPageBar = toggleFindInPageBar;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setupNavigationUI);
  } else {
    setupNavigationUI();
  }
})();
