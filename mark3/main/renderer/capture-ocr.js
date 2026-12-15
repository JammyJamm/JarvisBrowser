//==========================================================
//
// main/renderer/capture-ocr.js
//
// Renderer controller for Full-Page Capture, Hybrid DOM + OCR
// Extraction, Local Search, CSV/Text/PNG Exports, and
// Grounded Jarvis AI Page Intelligence.
//
//==========================================================

import {
  buildOfflinePageAnalysis,
  getDomExtractionScript,
  mergeDomAndOcr,
  searchExtractedContent,
  tablesToCsv,
} from "@jarvis/page-intelligence";

(() => {
  let currentState = null;
  let isBusy = false;
  let activeJobId = null;
  let activeTabName = "text";
  let remoteAiConsentGranted = false;
  let activeTabUrl = "";
  let activeTabId = null;
  let browserListenersBound = false;

  const $ = (id) => document.getElementById(id);

  function getBackendUrl() {
    const configured = window.jarvisCore?.settings?.getAllSync?.()?.aiBackendUrl;
    return configured || window.aiState?.backendUrl || "http://127.0.0.1:9000";
  }

  function isLocalBackendUrl(url) {
    try {
      const parsed = new URL(url);
      return ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname);
    } catch {
      return false;
    }
  }

  function getAuthHeaders() {
    const token = window.jarvisCore?.settings?.getAllSync?.()?.aiAuthToken;
    return {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  }

  function notifyHostResize() {
    if (typeof window.resizeJarvisBrowserHost === "function") {
      requestAnimationFrame(() => window.resizeJarvisBrowserHost());
    } else if (window.electronAPI?.resizeBrowser) {
      requestAnimationFrame(() => window.electronAPI.resizeBrowser().catch(() => {}));
    }
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function setBusy(busy, label = "") {
    isBusy = busy;
    if (busy) setFooterStatus(label || "Working…", "busy");
    const cancelBtn = $("captureCancelBtn");
    if (cancelBtn) cancelBtn.hidden = !busy;

    [
      "captureFullPageBtn",
      "captureExtractTextBtn",
      "captureRunOcrBtn",
      "captureAskJarvisBtn",
      "captureSummarizeBtn",
      "captureExplainBtn",
      "captureNotesBtn",
      "captureTranslateBtn",
    ].forEach((id) => {
      const el = $(id);
      if (el) el.disabled = busy;
    });

    if (busy && label) {
      updateProgress({ percent: 5, message: label });
    }
  }

  function setFooterStatus(message, state = "ready") {
    const footerStatus = $("captureFooterStatus");
    if (!footerStatus) return;
    footerStatus.textContent = message;
    footerStatus.dataset.state = state;
  }

  function updateProgress({ jobId = null, stage = "", percent = 0, message = "" } = {}) {
    if (jobId) activeJobId = jobId;
    const row = $("captureProgressRow");
    const labelEl = $("captureProgressLabel");
    const pctEl = $("captureProgressPercent");
    const fillEl = $("captureProgressFill");
    if (message) {
      setFooterStatus(message, stage === "done" ? "ready" : stage === "cancelled" ? "error" : "busy");
    }
    if (!row) return;

    if (stage === "done" || stage === "cancelled") {
      if (labelEl) labelEl.textContent = message || (stage === "done" ? "Complete" : "Cancelled");
      if (pctEl) pctEl.textContent = `${stage === "done" ? 100 : 0}%`;
      if (fillEl) fillEl.style.width = `${stage === "done" ? 100 : 0}%`;
      setTimeout(() => {
        if (!isBusy && row) row.hidden = true;
        notifyHostResize();
      }, 900);
      return;
    }

    row.hidden = false;
    if (labelEl) labelEl.textContent = message || "Processing...";
    const safePct = Math.max(0, Math.min(100, Math.round(percent || 0)));
    if (pctEl) pctEl.textContent = `${safePct}%`;
    if (fillEl) fillEl.style.width = `${safePct}%`;
  }

  function showError(message) {
    const banner = $("captureErrorBanner");
    const msgEl = $("captureErrorMessage");
    if (!banner || !msgEl) return;
    msgEl.textContent = String(message || "Capture or OCR failed.");
    setFooterStatus(String(message || "Capture or OCR failed."), "error");
    banner.hidden = false;
    notifyHostResize();
  }

  function clearError() {
    const banner = $("captureErrorBanner");
    if (banner) banner.hidden = true;
    notifyHostResize();
  }

  function switchResultTab(tabName) {
    activeTabName = tabName;
    document.querySelectorAll(".capture-result-tab").forEach((btn) => {
      const isSelected = btn.dataset.captureTab === tabName;
      btn.classList.toggle("active", isSelected);
      btn.setAttribute("aria-selected", String(isSelected));
    });

    const map = {
      text: "captureTabText",
      ocr: "captureTabOcr",
      tables: "captureTabTables",
      outline: "captureTabOutline",
      search: "captureTabSearch",
      ai: "captureTabAi",
    };
    Object.entries(map).forEach(([key, id]) => {
      const el = $(id);
      if (el) el.hidden = key !== tabName;
    });
  }

  function isStateStale(state = currentState) {
    if (!state) return false;
    if (activeTabId && state.tabId && activeTabId !== state.tabId) return true;
    if (
      activeTabUrl &&
      state.url &&
      activeTabUrl !== "about:blank" &&
      activeTabUrl !== state.url
    ) {
      return true;
    }
    return false;
  }

  function formatBadgeLabel(state) {
    const shot = state.screenshot;
    const parts = [];
    if (shot?.method) parts.push(shot.method);
    if (state.usedOcr) parts.push("OCR");
    if (state.metadata?.isPdfViewer) parts.push("PDF");
    if (state.isPrivate) parts.push("Private");
    return parts.join(" · ") || "Extracted";
  }

  function formatDimsLabel(state) {
    const shot = state.screenshot;
    if (shot?.previewDataUrl) {
      const kb = Math.round((shot.fileSize || 0) / 1024);
      const tiles = shot.tileCount > 1 ? ` · ${shot.tileCount} tiles` : "";
      return `${shot.width}×${shot.height}px (${kb} KB${tiles})`;
    }
    return state.metadata?.isPdfViewer
      ? `PDF (${state.metadata.pageCount || "?"} pages)`
      : "DOM extracted (no screenshot)";
  }

  function refreshStaleIndicator() {
    const badge = $("captureMetaBadge");
    const dims = $("capturePreviewDims");
    if (!currentState) {
      if (badge) badge.classList.remove("stale");
      return;
    }
    const stale = isStateStale(currentState);
    const baseBadge = formatBadgeLabel(currentState);
    if (badge) {
      badge.classList.toggle("stale", stale);
      badge.textContent = stale ? `Stale · ${baseBadge}` : baseBadge;
    }
    if (dims) {
      const baseDims = formatDimsLabel(currentState);
      dims.textContent = stale ? `${baseDims} · outdated (page changed)` : baseDims;
    }
  }

  function renderState(state) {
    currentState = state;

    const badge = $("captureMetaBadge");
    const dims = $("capturePreviewDims");
    const img = $("capturePreviewImg");
    const emptyNote = $("capturePreviewBox")?.querySelector(".capture-empty-note");
    const textOut = $("captureTextOutput");
    const copyBtn = $("captureCopyTextBtn");
    const dlShotBtn = $("captureDownloadShotBtn");
    const exportTextBtn = $("captureExportTextBtn");
    const exportCsvBtn = $("captureExportCsvBtn");

    if (!state) {
      if (badge) {
        badge.textContent = "Ready";
        badge.classList.remove("stale");
      }
      if (dims) dims.textContent = "No capture yet";
      if (img) {
        img.hidden = true;
        img.removeAttribute("src");
      }
      if (emptyNote) emptyNote.hidden = false;
      if (textOut) textOut.value = "";
      if (copyBtn) copyBtn.disabled = true;
      if (dlShotBtn) dlShotBtn.disabled = true;
      if (exportTextBtn) exportTextBtn.disabled = true;
      if (exportCsvBtn) exportCsvBtn.disabled = true;
      setFooterStatus("Ready — capture or extract a page to begin.");
      return;
    }

    const shot = state.screenshot;
    if (shot?.previewDataUrl && img) {
      img.src = shot.previewDataUrl;
      img.hidden = false;
      if (emptyNote) emptyNote.hidden = true;
    } else if (img) {
      img.hidden = true;
      img.removeAttribute("src");
      if (emptyNote) emptyNote.hidden = false;
    }

    refreshStaleIndicator();

    const combined = state.combinedText || state.ocr?.text || "";
    if (textOut) textOut.value = combined;

    const hasText = Boolean(combined.trim());
    const hasShot = Boolean(shot?.hasImage || shot?.previewDataUrl);
    const hasTables = Array.isArray(state.tables) && state.tables.length > 0;

    if (copyBtn) copyBtn.disabled = !hasText;
    if (dlShotBtn) dlShotBtn.disabled = !hasShot;
    if (exportTextBtn) exportTextBtn.disabled = !hasText;
    if (exportCsvBtn) exportCsvBtn.disabled = !hasTables;
    setFooterStatus(
      state.usedOcr
        ? `OCR complete · ${state.ocr?.lineCount || 0} text lines found.`
        : hasText
          ? "Page text extracted. Open OCR & Boxes to review OCR output."
          : "Capture complete. No page text was found.",
    );

    renderOcrDetails(state.ocr);
    renderTables(state.tables || [], state.csvTables || "");
    renderOutline(state.headings || [], state.links || [], state.visualSignals);
    notifyHostResize();
  }

  function renderOcrDetails(ocr) {
    const el = $("captureOcrOutput");
    if (!el) return;
    if (!ocr) {
      el.innerHTML = `<p class="capture-empty-note">Run OCR or hybrid extraction on an image-heavy or scanned page to see bounding boxes and layout analysis.</p>`;
      return;
    }

    const linesHtml = (ocr.lines || [])
      .slice(0, 150)
      .map(
        (l) => `
          <div class="capture-ocr-line">
            <span class="capture-ocr-bbox">[${l.bbox?.x0 ?? 0},${l.bbox?.y0 ?? 0} → ${l.bbox?.x1 ?? 0},${l.bbox?.y1 ?? 0}] (${Math.round(l.confidence || 0)}%)</span>
            <span class="capture-ocr-text">${escapeHtml(l.text)}</span>
          </div>
        `,
      )
      .join("");

    el.innerHTML = `
      <div class="capture-ocr-stats">
        <span><strong>Language:</strong> ${escapeHtml(ocr.language)}</span>
        <span><strong>Lines:</strong> ${ocr.lineCount}</span>
        <span><strong>Columns:</strong> ${ocr.columnsDetected || 1}</span>
        <span><strong>Avg Confidence:</strong> ${ocr.avgConfidence}%</span>
        <span><strong>Time:</strong> ${(ocr.durationMs / 1000).toFixed(1)}s</span>
      </div>
      <div class="capture-ocr-lines">${linesHtml || "<p>No text blocks detected.</p>"}</div>
    `;
  }

  function renderTables(tables, csvText) {
    const el = $("captureTablesOutput");
    if (!el) return;
    if (!tables.length) {
      el.innerHTML = `<p class="capture-empty-note">No tables detected on this page.</p>`;
      return;
    }

    const htmlTables = tables
      .slice(0, 10)
      .map((tbl, idx) => {
        const headers = (tbl.headers || [])
          .map((h) => `<th>${escapeHtml(h)}</th>`)
          .join("");
        const rows = (tbl.rows || [])
          .slice(0, 40)
          .map(
            (r) =>
              `<tr>${(r || []).map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`,
          )
          .join("");
        return `
          <div class="capture-table-card">
            <div class="capture-table-title">${escapeHtml(tbl.caption || `Table ${idx + 1}`)} <small>(${escapeHtml(tbl.source || "dom")})</small></div>
            <div class="capture-table-scroll">
              <table class="capture-data-table">
                ${headers ? `<thead><tr>${headers}</tr></thead>` : ""}
                <tbody>${rows}</tbody>
              </table>
            </div>
          </div>
        `;
      })
      .join("");

    el.innerHTML = `
      ${htmlTables}
      <details class="capture-csv-details">
        <summary>Raw CSV Preview</summary>
        <pre class="capture-csv-pre">${escapeHtml(csvText || tablesToCsv(tables))}</pre>
      </details>
    `;
  }

  function renderOutline(headings, links, visualSignals) {
    const el = $("captureOutlineOutput");
    if (!el) return;

    const signalNote =
      visualSignals?.reasons?.length
        ? `<div class="capture-signal-note"><strong>Visual/OCR Signals:</strong> ${escapeHtml(visualSignals.reasons.join("; "))}</div>`
        : "";

    const headingsHtml = headings.length
      ? headings
          .slice(0, 80)
          .map(
            (h) =>
              `<div class="capture-outline-heading level-${h.level || 2}">H${h.level || 2}: ${escapeHtml(h.text)}</div>`,
          )
          .join("")
      : `<p class="capture-empty-note">No headings extracted.</p>`;

    const linksHtml = links.length
      ? links
          .slice(0, 80)
          .map(
            (l) =>
              `<div class="capture-outline-link"><strong>${escapeHtml(l.text)}</strong><small>${escapeHtml(l.href)}</small></div>`,
          )
          .join("")
      : `<p class="capture-empty-note">No external links extracted.</p>`;

    el.innerHTML = `
      ${signalNote}
      <div class="capture-outline-section"><h4>Headings (${headings.length})</h4>${headingsHtml}</div>
      <div class="capture-outline-section"><h4>Important Links (${links.length})</h4>${linksHtml}</div>
    `;
  }

  function runLocalSearch() {
    const query = ($("captureAiInput")?.value || "").trim();
    const out = $("captureSearchOutput");
    if (!out) return;
    if (!currentState?.combinedText && !currentState?.ocr?.text) {
      out.innerHTML = `<p class="capture-empty-note">Extract page text or run OCR first before searching.</p>`;
      switchResultTab("search");
      return;
    }

    const text = currentState.combinedText || currentState.ocr?.text || "";
    const res = searchExtractedContent(text, query);
    switchResultTab("search");

    if (!query) {
      out.innerHTML = `<p class="capture-empty-note">Type a search keyword in the box above and click <strong>Search Page</strong>.</p>`;
      return;
    }

    if (!res.totalMatches) {
      out.innerHTML = `<p class="capture-empty-note">No matches found for "<strong>${escapeHtml(query)}</strong>".</p>`;
      return;
    }

    const regex = new RegExp(`(${query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "gi");
    out.innerHTML = `
      <div class="capture-search-summary">Found <strong>${res.totalMatches}</strong> matching line(s) for "${escapeHtml(query)}":</div>
      <div class="capture-search-matches">
        ${res.matches
          .map((m) => {
            const highlighted = escapeHtml(m.text).replace(
              regex,
              "<mark>$1</mark>",
            );
            return `<div class="capture-search-row"><span class="capture-line-num">L${m.lineNumber}</span><span>${highlighted}</span></div>`;
          })
          .join("")}
      </div>
    `;
  }

  function getSharedEngine() {
    return window.jarvisCore?.adapters?.engine || null;
  }

  function sanitizeFilename(base, ext) {
    const clean = String(base || "jarvis-page")
      .replace(/[^a-z0-9-_]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "jarvis-page";
    return `${clean}.${ext}`;
  }

  async function saveTextFallback(filename, content, mimeType) {
    const filesAdapter = window.jarvisCore?.adapters?.files;
    if (filesAdapter?.saveText) {
      return await filesAdapter.saveText({ filename, content, mimeType });
    }
    const blob = new Blob([String(content || "")], { type: mimeType || "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return { saved: true, filename };
  }

  async function saveDataUrlFallback(filename, dataUrl) {
    const filesAdapter = window.jarvisCore?.adapters?.files;
    if (filesAdapter?.saveDataUrl) {
      return await filesAdapter.saveDataUrl({ filename, dataUrl });
    }
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    return { saved: true, filename };
  }

  async function extractViaSharedEngine({ includeSnapshot = true } = {}) {
    const engine = getSharedEngine();
    if (!engine?.executeScript) {
      throw new Error("Page extraction is only available in the Jarvis desktop or mobile app.");
    }
    updateProgress({ stage: "dom", percent: 25, message: "Extracting DOM from mobile WebView..." });
    const activeTab = (await engine.getActiveTab?.().catch(() => null)) || {};
    const dom = await engine.executeScript(getDomExtractionScript());
    if (!dom || !dom.metadata) {
      throw new Error("No readable webpage DOM was found in the active tab.");
    }

    let screenshot =
      currentState && !isStateStale(currentState) ? currentState.screenshot : null;
    if (includeSnapshot && !screenshot && typeof engine.captureSnapshot === "function") {
      try {
        updateProgress({ stage: "capturing", percent: 65, message: "Capturing WebView snapshot..." });
        const snap = await engine.captureSnapshot({ quality: 80, maxWidth: 1200 });
        if (snap?.dataUrl) {
          screenshot = {
            hasImage: true,
            width: snap.width,
            height: snap.height,
            fileSize: snap.fileSize || 0,
            method: "mobile-snapshot",
            tileCount: 1,
            previewDataUrl: snap.dataUrl,
          };
        }
      } catch {}
    }

    const merged = mergeDomAndOcr({ dom, ocr: null });
    const csvTables = tablesToCsv(merged.tables);
    const url = dom.metadata.url || activeTab.url || activeTabUrl || "";
    const title = dom.metadata.title || activeTab.title || "Untitled Page";

    activeTabUrl = url || activeTabUrl;
    if (activeTab.id) activeTabId = activeTab.id;

    updateProgress({ stage: "done", percent: 100, message: "Extracted structured DOM content" });
    return {
      tabId: activeTab.id || activeTabId || null,
      isPrivate: Boolean(activeTab.isPrivate),
      url,
      title,
      metadata: dom.metadata,
      visualSignals: dom.visualSignals,
      screenshot,
      dom,
      ocr: null,
      combinedText: merged.combinedText,
      domText: merged.domText,
      ocrUniqueText: "",
      tables: merged.tables,
      csvTables,
      headings: merged.headings,
      links: merged.links,
      usedOcr: false,
      extractedAt: Date.now(),
    };
  }

  async function ensureExtractedForAi() {
    if (currentState && !isStateStale(currentState) && (currentState.combinedText || currentState.ocr?.text)) {
      return currentState;
    }
    const lang = $("captureOcrLangSelect")?.value || "eng";
    setBusy(true, "Extracting page text before AI analysis...");
    try {
      const state = window.captureAPI?.extractPage
        ? await window.captureAPI.extractPage({ language: lang, autoOcr: true })
        : await extractViaSharedEngine({ includeSnapshot: true });
      renderState(state);
      return state;
    } finally {
      setBusy(false);
    }
  }

  function verifyAiPrivacyConsent() {
    const backendUrl = getBackendUrl();
    if (isLocalBackendUrl(backendUrl)) return true;
    if (remoteAiConsentGranted) return true;
    const approved = window.confirm(
      `Your AI backend (${backendUrl}) is external. Send extracted webpage content to this remote server?`,
    );
    if (approved) remoteAiConsentGranted = true;
    return approved;
  }

  function renderAiReplyCard(out, { model, action, reply }) {
    if (!out) return;
    out.innerHTML = `
      <div class="capture-ai-card">
        <div class="capture-ai-meta">Jarvis (${escapeHtml(model || "local")}) · ${escapeHtml(action)}</div>
        <pre class="capture-ai-reply">${escapeHtml(reply || "")}</pre>
      </div>
    `;
  }

  async function runAiAction(action, extra = {}) {
    clearError();
    const out = $("captureAiOutput");
    switchResultTab("ai");

    try {
      const state = await ensureExtractedForAi();
      const content = state?.combinedText || state?.ocr?.text || "";
      if (!content.trim()) {
        throw new Error("No readable text could be extracted from this page.");
      }

      if (!verifyAiPrivacyConsent()) {
        if (out) {
          out.innerHTML = `<p class="capture-empty-note">Cancelled: external AI transmission requires explicit consent.</p>`;
        }
        return;
      }

      const question = extra.question ?? ($("captureAiInput")?.value || "").trim();
      const targetLanguage = extra.targetLanguage || $("captureTranslateLang")?.value || "English";
      if (action === "ask" && !question) {
        if (out) {
          out.innerHTML = `<p class="capture-empty-note">Type a question in the input box above and click <strong>Ask Jarvis</strong>.</p>`;
        }
        return;
      }

      setBusy(true, `Running Jarvis ${action}...`);
      if (out) {
        out.innerHTML = `<div class="capture-ai-loading">Analyzing extracted webpage content locally...</div>`;
      }

      try {
        const res = await fetch(`${getBackendUrl()}/api/page-intelligence/analyze`, {
          method: "POST",
          headers: getAuthHeaders(),
          body: JSON.stringify({
            action,
            content,
            question,
            targetLanguage,
            metadata: state.metadata || {},
            tables: state.tables || [],
            links: state.links || [],
          }),
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          const err = new Error(data.error || `Backend returned HTTP ${res.status}`);
          err.status = res.status;
          throw err;
        }

        renderAiReplyCard(out, {
          model: data.model || "local",
          action,
          reply: data.reply || "",
        });
      } catch (backendErr) {
        if (backendErr?.status === 400) {
          throw backendErr;
        }
        const offlineReply = buildOfflinePageAnalysis({
          action,
          content,
          question,
          targetLanguage,
          metadata: state.metadata || {},
          tables: state.tables || [],
          links: state.links || [],
        });
        renderAiReplyCard(out, {
          model: "offline-extractive",
          action,
          reply: offlineReply,
        });
      }
    } catch (err) {
      showError(err.message);
      if (out) {
        out.innerHTML = `<div class="capture-ai-error">Unable to run AI analysis: ${escapeHtml(err.message)}</div>`;
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCaptureFullPage(options = {}) {
    clearError();
    if (window.captureAPI?.captureFullPage) {
      setBusy(true, "Starting full-page capture...");
      try {
        const state = await window.captureAPI.captureFullPage(options);
        if (state?.url) activeTabUrl = state.url;
        if (state?.tabId) activeTabId = state.tabId;
        renderState(state);
      } catch (err) {
        if (!String(err.message).toLowerCase().includes("cancel")) {
          showError(err.message);
        }
      } finally {
        setBusy(false);
        activeJobId = null;
      }
      return;
    }

    const engine = getSharedEngine();
    if (!engine?.captureSnapshot) {
      showError("Full-page capture is supported in the Jarvis desktop and mobile apps.");
      return;
    }

    setBusy(true, "Capturing WebView snapshot...");
    try {
      const activeTab = (await engine.getActiveTab?.().catch(() => null)) || {};
      const snap = await engine.captureSnapshot({ quality: 82, maxWidth: 1200 });
      const url = activeTab.url || activeTabUrl || "";
      const title = activeTab.title || "Current Page";
      activeTabUrl = url || activeTabUrl;
      if (activeTab.id) activeTabId = activeTab.id;

      const base =
        currentState && !isStateStale(currentState) && currentState.url === url ? currentState : {};
      const screenshot = {
        hasImage: true,
        width: snap.width,
        height: snap.height,
        fileSize: snap.fileSize || 0,
        method: "mobile-snapshot",
        tileCount: 1,
        previewDataUrl: snap.dataUrl,
      };
      updateProgress({
        stage: "done",
        percent: 100,
        message: `Snapshot ready (${snap.width}×${snap.height}px)`,
      });
      renderState({
        ...base,
        tabId: activeTab.id || activeTabId || null,
        isPrivate: Boolean(activeTab.isPrivate),
        url,
        title,
        metadata: { ...(base.metadata || {}), title, url, width: snap.width, height: snap.height },
        screenshot,
        capturedAt: Date.now(),
      });
    } catch (err) {
      showError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleExtractText(options = {}) {
    clearError();
    const language = $("captureOcrLangSelect")?.value || "eng";
    setBusy(true, "Extracting page text...");
    try {
      const state = window.captureAPI?.extractPage
        ? await window.captureAPI.extractPage({
            language,
            autoOcr: options.domOnly ? false : true,
            ...options,
          })
        : await extractViaSharedEngine({ includeSnapshot: !options.domOnly });
      if (state?.url) activeTabUrl = state.url;
      if (state?.tabId) activeTabId = state.tabId;
      renderState(state);
      switchResultTab("text");
    } catch (err) {
      if (!String(err.message).toLowerCase().includes("cancel")) {
        showError(err.message);
      }
    } finally {
      setBusy(false);
      activeJobId = null;
    }
  }

  async function handleRunOcr(options = {}) {
    clearError();
    if (!window.captureAPI?.runOcr) {
      const engine = getSharedEngine();
      if (engine?.executeScript) {
        await handleExtractText({ ...options, domOnly: false });
        showError("Full multi-tile Tesseract OCR runs on desktop; mobile extracted DOM + snapshot.");
        return;
      }
      showError("OCR is supported in the Jarvis Electron desktop browser.");
      return;
    }
    const language = $("captureOcrLangSelect")?.value || "eng";
    setBusy(true, `Running OCR (${language})...`);
    try {
      const state = await window.captureAPI.runOcr({ language, ...options });
      if (state?.url) activeTabUrl = state.url;
      if (state?.tabId) activeTabId = state.tabId;
      renderState(state);
      switchResultTab("ocr");
    } catch (err) {
      if (!String(err.message).toLowerCase().includes("cancel")) {
        showError(err.message);
      }
    } finally {
      setBusy(false);
      activeJobId = null;
    }
  }

  function bindBrowserNavigationListeners() {
    if (browserListenersBound) return;
    if (!window.browserAPI && !window.jarvisCore?.tabStore) return;
    browserListenersBound = true;

    window.browserAPI?.getActiveTab?.().then((tab) => {
      if (tab?.id) activeTabId = tab.id;
      if (tab?.url) activeTabUrl = tab.url;
      refreshStaleIndicator();
    }).catch(() => {});

    window.browserAPI?.onURLChanged?.((url, details) => {
      if (typeof url === "string" && url) {
        activeTabUrl = url;
      }
      if (details?.tabId) {
        activeTabId = details.tabId;
      }
      refreshStaleIndicator();
    });

    window.browserAPI?.onTabsUpdated?.((payload) => {
      const tabs = Array.isArray(payload) ? payload : payload?.tabs;
      const nextActiveId = payload?.activeTabId || tabs?.find((t) => t.isActive)?.id;
      const active = tabs?.find((t) => t.id === nextActiveId) || tabs?.find((t) => t.isActive);
      if (active?.id) activeTabId = active.id;
      if (active?.url) activeTabUrl = active.url;
      refreshStaleIndicator();
    });
  }

  function setPanelOpen(open) {
    const panel = $("captureOcrPanel");
    const button = $("browserCaptureButton");
    if (!panel) return;
    panel.hidden = !open;
    if (button) button.setAttribute("aria-expanded", String(open));
    if (open) bindBrowserNavigationListeners();
    notifyHostResize();
  }

  function togglePanel() {
    const panel = $("captureOcrPanel");
    if (!panel) return;
    setPanelOpen(panel.hidden);
  }

  function initCaptureOcrUI() {
    if (!$("captureOcrPanel")) return;

    $("closeCapturePanelBtn")?.addEventListener("click", () => setPanelOpen(false));
    $("captureFullPageBtn")?.addEventListener("click", () => handleCaptureFullPage());
    $("captureExtractTextBtn")?.addEventListener("click", () => handleExtractText());
    $("captureRunOcrBtn")?.addEventListener("click", () => handleRunOcr());
    $("captureCancelBtn")?.addEventListener("click", async () => {
      await window.captureAPI?.cancelJob?.(activeJobId);
    });

    $("captureRetryStitchBtn")?.addEventListener("click", () =>
      handleCaptureFullPage({ forceScrollStitch: true }),
    );
    $("captureDomOnlyBtn")?.addEventListener("click", () =>
      handleExtractText({ domOnly: true }),
    );
    $("captureDismissErrorBtn")?.addEventListener("click", clearError);

    $("captureDownloadShotBtn")?.addEventListener("click", async () => {
      try {
        if (window.captureAPI?.saveScreenshot) {
          await window.captureAPI.saveScreenshot();
        } else if (currentState?.screenshot?.previewDataUrl) {
          await saveDataUrlFallback(
            sanitizeFilename(currentState.title, "jpg"),
            currentState.screenshot.previewDataUrl,
          );
        }
      } catch (err) {
        showError(err.message);
      }
    });

    $("captureExportTextBtn")?.addEventListener("click", async () => {
      try {
        const content = $("captureTextOutput")?.value || "";
        if (window.captureAPI?.exportText) {
          await window.captureAPI.exportText({ format: "txt", content });
        } else {
          await saveTextFallback(
            sanitizeFilename(currentState?.title, "txt"),
            content,
            "text/plain;charset=utf-8",
          );
        }
      } catch (err) {
        showError(err.message);
      }
    });

    $("captureExportCsvBtn")?.addEventListener("click", async () => {
      try {
        const csvContent = currentState?.csvTables || "";
        if (window.captureAPI?.exportCsv) {
          await window.captureAPI.exportCsv({ csvContent });
        } else {
          await saveTextFallback(
            sanitizeFilename(currentState?.title || "jarvis-tables", "csv"),
            csvContent,
            "text/csv;charset=utf-8",
          );
        }
      } catch (err) {
        showError(err.message);
      }
    });

    $("captureCopyTextBtn")?.addEventListener("click", async () => {
      const text = $("captureTextOutput")?.value || "";
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        const btn = $("captureCopyTextBtn");
        if (btn) {
          btn.textContent = "Copied!";
          setTimeout(() => (btn.textContent = "Copy Text"), 1200);
        }
      } catch (err) {
        showError("Unable to copy text: " + err.message);
      }
    });

    $("captureAskJarvisBtn")?.addEventListener("click", () => runAiAction("ask"));
    $("captureSummarizeBtn")?.addEventListener("click", () => runAiAction("summarize"));
    $("captureSearchBtn")?.addEventListener("click", runLocalSearch);
    $("captureExplainBtn")?.addEventListener("click", () => runAiAction("explain"));
    $("captureNotesBtn")?.addEventListener("click", () => runAiAction("notes"));
    $("captureTranslateBtn")?.addEventListener("click", () => runAiAction("translate"));

    $("captureAiInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        runAiAction("ask");
      }
    });

    document.querySelectorAll(".capture-result-tab").forEach((tabBtn) => {
      tabBtn.addEventListener("click", () => {
        if (tabBtn.dataset.captureTab) {
          switchResultTab(tabBtn.dataset.captureTab);
        }
      });
    });

    if (typeof window.captureAPI?.onProgress === "function") {
      window.captureAPI.onProgress((prog) => updateProgress(prog));
    }

    bindBrowserNavigationListeners();
    window.addEventListener("jarvis:ready", () => bindBrowserNavigationListeners());

    if (typeof window.captureAPI?.getState === "function") {
      window.captureAPI.getState().then((state) => {
        if (state) renderState(state);
      }).catch(() => {});
    }
  }

  window.captureOcrController = {
    togglePanel,
    setPanelOpen,
    getState: () => currentState,
    isStale: () => isStateStale(currentState),
  };

  // Provide extracted page context to main Ask Jarvis (#cmd) when available & local/consented
  window.getJarvisPageContextForAI = (tabUrl = "", activePageText = "") => {
    let capturedText = "";
    if (currentState && !isStateStale(currentState) && (!tabUrl || !currentState.url || tabUrl === currentState.url)) {
      capturedText = (currentState.combinedText || currentState.ocr?.text || "").trim();
    }
    const text = capturedText || String(activePageText || "").trim();
    if (!isLocalBackendUrl(getBackendUrl()) && !remoteAiConsentGranted) return null;
    if (!text && !tabUrl) return null;
    return {
      title: currentState?.title || "",
      url: currentState?.url || tabUrl || "",
      content: text.slice(0, 10000),
    };
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initCaptureOcrUI);
  } else {
    initCaptureOcrUI();
  }
})();
