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
    return configured || window.aiState?.backendUrl || "http://localhost:9000";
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

    const activeTab = core?.tabStore?.getActiveTab?.();
    if (!activeTab?.isPrivate) {
      notifyBackendActiveTab(formatted);
    }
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

  async function notifyBackendActiveTab(url, title = "", tabId = "") {
    const backendUrl = getBackendUrl();
    if (!window.electronAPI && /\/\/(localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(backendUrl)) {
      return;
    }
    if (window.jarvisCore?.isCapacitor && backendUrl.includes("localhost")) {
      return;
    }
    try {
      const token = window.jarvisCore?.settings?.getAllSync?.()?.aiAuthToken;
      await fetch(`${backendUrl}/active-tab`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ url, title, tabId }),
      });
    } catch {}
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

    const bindUrlListener = () => {
      const api = getBrowserAPI();
      if (api && typeof api.onURLChanged === "function") {
        api.onURLChanged((url, details) => {
          if (urlInput && document.activeElement !== urlInput) {
            urlInput.value = url;
          }
          if (!details?.isPrivate) {
            notifyBackendActiveTab(url, details?.title || "", details?.tabId || "");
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
  window.notifyBackendActiveTab = notifyBackendActiveTab;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setupNavigationUI);
  } else {
    setupNavigationUI();
  }
})();
