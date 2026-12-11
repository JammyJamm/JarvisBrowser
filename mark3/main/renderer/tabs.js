//==========================================================
//
// main/renderer/tabs.js
//
// Cross-Platform Tab Bar Controller
//
// Handles tab strip rendering, private-tab indicators,
// loading animations, close buttons, and tab lifecycle events.
//
//==========================================================

(() => {
  let currentTabs = [];
  let currentActiveTabId = null;
  let listenersAttached = false;

  function getBrowserAPI() {
    return window.browserAPI || null;
  }

  function renderTabs(tabs, activeTabId) {
    currentTabs = tabs || [];
    currentActiveTabId = activeTabId;

    const container = document.getElementById("tabs");
    if (!container) return;

    container.innerHTML = "";

    currentTabs.forEach((tab) => {
      const tabEl = document.createElement("div");
      tabEl.className =
        "browser-tab " +
        (tab.id === currentActiveTabId ? "active " : "") +
        (tab.isPrivate ? "is-private" : "");
      tabEl.dataset.tabId = tab.id;
      tabEl.setAttribute("role", "tab");
      tabEl.setAttribute("aria-selected", tab.id === currentActiveTabId ? "true" : "false");
      tabEl.title = `${tab.isPrivate ? "[Private] " : ""}${tab.title || tab.url || "New Tab"}`;

      const iconWrap = document.createElement("span");
      iconWrap.className = "tab-icon";
      const globeSvg = `<svg class="feather-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>`;
      if (tab.isLoading) {
        iconWrap.innerHTML = `<span class="tab-spinner"></span>`;
      } else if (tab.isPrivate) {
        iconWrap.innerHTML = `<svg class="feather-icon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;
      } else if (tab.favicon && /^https?:\/\//i.test(tab.favicon)) {
        const img = document.createElement("img");
        img.className = "tab-favicon";
        img.src = tab.favicon;
        img.alt = "";
        img.addEventListener("error", () => {
          iconWrap.innerHTML = globeSvg;
        });
        iconWrap.appendChild(img);
      } else {
        iconWrap.innerHTML = globeSvg;
      }
      tabEl.appendChild(iconWrap);

      const titleEl = document.createElement("span");
      titleEl.className = "tab-title";
      titleEl.textContent = tab.title || (tab.isPrivate ? "Private Tab" : "New Tab");
      tabEl.appendChild(titleEl);

      const closeBtn = document.createElement("button");
      closeBtn.className = "tab-close-btn";
      closeBtn.type = "button";
      closeBtn.title = "Close tab";
      closeBtn.setAttribute("aria-label", "Close tab");
      closeBtn.innerHTML = `&times;`;

      closeBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const api = getBrowserAPI();
        if (api && typeof api.closeTab === "function") {
          await api.closeTab(tab.id);
        }
      });

      tabEl.appendChild(closeBtn);

      tabEl.addEventListener("click", async () => {
        if (tab.id !== currentActiveTabId) {
          const api = getBrowserAPI();
          if (api && typeof api.switchTab === "function") {
            await api.switchTab(tab.id);
          }
        }
      });

      tabEl.addEventListener("auxclick", async (e) => {
        if (e.button === 1) {
          e.preventDefault();
          const api = getBrowserAPI();
          if (api && typeof api.closeTab === "function") {
            await api.closeTab(tab.id);
          }
        }
      });

      container.appendChild(tabEl);
    });

    const activeTab = currentTabs.find((t) => t.id === currentActiveTabId);
    if (activeTab) {
      const urlInput = document.getElementById("url");
      if (urlInput && document.activeElement !== urlInput) {
        urlInput.value = activeTab.url || "";
      }

      if (typeof window.updateUrlSecurityBadge === "function") {
        window.updateUrlSecurityBadge(activeTab.url || "");
      }

      const zoomBtn = document.getElementById("browserZoomButton");
      if (zoomBtn) {
        const pct = Math.round((activeTab.zoomFactor || 1.0) * 100);
        zoomBtn.textContent = `${pct}%`;
        zoomBtn.hidden = pct === 100;
      }

      updateNavButtons(activeTab);
    }
  }

  function updateNavButtons(activeTab) {
    const backBtn = document.getElementById("backButton");
    const forwardBtn = document.getElementById("forwardButton");
    const reloadBtn = document.getElementById("reloadButton");

    if (backBtn) {
      backBtn.disabled = !activeTab.canGoBack;
      backBtn.style.opacity = activeTab.canGoBack ? "1" : "0.5";
    }

    if (forwardBtn) {
      forwardBtn.disabled = !activeTab.canGoForward;
      forwardBtn.style.opacity = activeTab.canGoForward ? "1" : "0.5";
    }

    if (reloadBtn) {
      reloadBtn.title = activeTab.isLoading ? "Stop" : "Reload";
      reloadBtn.classList.toggle("loading", Boolean(activeTab.isLoading));
    }
  }

  function setupTabListeners() {
    if (listenersAttached) return;
    const api = getBrowserAPI();
    if (!api) return;
    listenersAttached = true;

    const newTabBtn = document.getElementById("newTabButton");
    if (newTabBtn) {
      newTabBtn.addEventListener("click", async () => {
        const homepage = (await window.jarvisCore?.settings?.get?.("homepage")) || "https://example.com";
        await api.createTab(homepage, { makeActive: true, isPrivate: false });
      });
    }

    if (typeof api.onTabsUpdated === "function") {
      api.onTabsUpdated(({ tabs, activeTabId }) => {
        renderTabs(tabs, activeTabId);
      });
    }

    if (typeof api.onTabLoadingState === "function") {
      api.onTabLoadingState(({ tabId, isLoading }) => {
        const tab = currentTabs.find((t) => t.id === tabId);
        if (tab) {
          tab.isLoading = isLoading;
          renderTabs(currentTabs, currentActiveTabId);
        }
      });
    }

    if (typeof api.getTabs === "function") {
      api.getTabs().then((tabs) => {
        if (Array.isArray(tabs) && tabs.length) {
          const active = tabs.find((t) => t.isActive);
          renderTabs(tabs, active ? active.id : tabs[0].id);
        }
      });
    }
  }

  window.addEventListener("keydown", async (e) => {
    const api = getBrowserAPI();
    if (!api) return;

    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      if (typeof api.createTab === "function") {
        await api.createTab("https://example.com", { makeActive: true, isPrivate: true });
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "t") {
      e.preventDefault();
      if (typeof api.createTab === "function") {
        const homepage = (await window.jarvisCore?.settings?.get?.("homepage")) || "https://example.com";
        await api.createTab(homepage, { makeActive: true, isPrivate: false });
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "w") {
      e.preventDefault();
      if (currentActiveTabId && typeof api.closeTab === "function") {
        await api.closeTab(currentActiveTabId);
      }
    }

    if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r") || e.key === "F5") {
      e.preventDefault();
      if (typeof api.reload === "function") {
        await api.reload();
      }
    }
  });

  window.tabsController = {
    renderTabs,
    getTabs: () => currentTabs,
    getActiveTabId: () => currentActiveTabId,
  };

  window.addEventListener("jarvis:ready", setupTabListeners);
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setupTabListeners);
  } else {
    setupTabListeners();
  }
})();
