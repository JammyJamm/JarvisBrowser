const { contextBridge, ipcRenderer } = require("electron");

function createEventSubscriber(channel) {
  return (callback) => {
    if (typeof callback !== "function") {
      throw new TypeError(`${channel} expects a callback`);
    }
    const listener = (_, data) => callback(data);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld("electronAPI", {
  resizeBrowser: () => ipcRenderer.invoke("resize-browser"),
  minimizeWindow: () => ipcRenderer.invoke("window-minimize"),
  toggleMaximizeWindow: () => ipcRenderer.invoke("window-toggle-maximize"),
  closeWindow: () => ipcRenderer.invoke("window-close"),
  isWindowMaximized: () => ipcRenderer.invoke("window-is-maximized"),
  getSavedHomeLocation: () =>
    ipcRenderer.invoke("traffic:get-saved-home-location"),
  resolveTrafficDestination: (mapLink) =>
    ipcRenderer.invoke("traffic:resolve-destination", mapLink),
  reverseGeocode: (latitude, longitude) =>
    ipcRenderer.invoke("location-reverse-geocode", latitude, longitude),
  secureStorageGet: (key) => ipcRenderer.invoke("secure-storage:get", key),
  secureStorageSet: (key, value) =>
    ipcRenderer.invoke("secure-storage:set", key, value),
  secureStorageRemove: (key) =>
    ipcRenderer.invoke("secure-storage:remove", key),
  onWindowMaximized: createEventSubscriber("window-maximized"),
});

contextBridge.exposeInMainWorld("browserAPI", {
  // Navigation
  navigate: (url) => ipcRenderer.invoke("navigate", url),
  back: () => ipcRenderer.invoke("back"),
  forward: () => ipcRenderer.invoke("forward"),
  reload: () => ipcRenderer.invoke("reload"),
  stop: () => ipcRenderer.invoke("tab-stop"),

  // Tab Management
  createTab: (url, options) => ipcRenderer.invoke("tab-create", url, options),
  closeTab: (tabId) => ipcRenderer.invoke("tab-close", tabId),
  reopenClosedTab: () => ipcRenderer.invoke("tab-reopen-closed"),
  switchTab: (tabId) => ipcRenderer.invoke("tab-switch", tabId),
  getTabs: () => ipcRenderer.invoke("tab-list"),
  getActiveTab: () => ipcRenderer.invoke("tab-active"),
  setViewVisible: (visible) => ipcRenderer.invoke("tab-set-visible", visible),
  applySettings: (settings) =>
    ipcRenderer.invoke("browser-apply-settings", settings),

  // Chrome Browser Features
  findInPage: (text, options) =>
    ipcRenderer.invoke("browser-find", text, options),
  stopFindInPage: () => ipcRenderer.invoke("browser-find-stop"),
  stepZoom: (delta) => ipcRenderer.invoke("browser-zoom-step", delta),
  resetZoom: () => ipcRenderer.invoke("browser-zoom-reset"),
  getZoom: () => ipcRenderer.invoke("browser-zoom-get"),
  printPage: () => ipcRenderer.invoke("browser-print"),
  saveAsPdf: () => ipcRenderer.invoke("browser-save-pdf"),
  toggleDevTools: () => ipcRenderer.invoke("browser-devtools"),
  clearBrowsingData: () => ipcRenderer.invoke("browser-clear-data"),

  // Downloads & Permissions
  cancelDownload: (id) => ipcRenderer.invoke("download-cancel", id),
  openDownload: (id, savePath) =>
    ipcRenderer.invoke("download-open", id, savePath),

  // Page Inspection (read-only DOM extraction)
  getHTML: () => ipcRenderer.invoke("browser-html"),
  getURL: () => ipcRenderer.invoke("browser-url"),
  executeScript: (script) => ipcRenderer.invoke("browser-execute", script),

  // Real-time Event Listeners
  onURLChanged: (callback) => {
    if (typeof callback !== "function") {
      throw new TypeError("onURLChanged expects a callback");
    }

    const listener = (_, data) => {
      if (typeof data === "string") {
        callback(data, { url: data });
      } else if (data && typeof data === "object") {
        callback(data.url, data);
      }
    };
    ipcRenderer.on("url-changed", listener);
    return () => ipcRenderer.removeListener("url-changed", listener);
  },

  onTabsUpdated: createEventSubscriber("tabs-updated"),
  onTabLoadingState: createEventSubscriber("tab-loading-state"),
  onDownloadUpdated: createEventSubscriber("download-updated"),
  onPermissionRequested: createEventSubscriber("permission-requested"),
  onFindResult: createEventSubscriber("find-in-page-result"),
  onBrowserShortcut: createEventSubscriber("browser-shortcut"),
});

contextBridge.exposeInMainWorld("officeTimerAPI", {
  getNetwork: () => ipcRenderer.invoke("office-timer:get-network"),
  getConfig: () => ipcRenderer.invoke("office-timer:get-config"),
  saveConfig: (config) =>
    ipcRenderer.invoke("office-timer:save-config", config),
  getDay: (dateStr) => ipcRenderer.invoke("office-timer:get-day", dateStr),
  getRange: (startDateStr, endDateStr) =>
    ipcRenderer.invoke("office-timer:get-range", startDateStr, endDateStr),
  saveDay: (dateStr, payload) =>
    ipcRenderer.invoke("office-timer:save-day", dateStr, payload),
  onNetworkChanged: createEventSubscriber("office-network-changed"),
  onPowerEvent: createEventSubscriber("office-power-event"),
});

contextBridge.exposeInMainWorld("financeKadanAPI", {
  list: () => ipcRenderer.invoke("finance-kadan:list"),
  add: (record) => ipcRenderer.invoke("finance-kadan:add", record),
  update: (id, record) =>
    ipcRenderer.invoke("finance-kadan:update", id, record),
  delete: (id) => ipcRenderer.invoke("finance-kadan:delete", id),
});

contextBridge.exposeInMainWorld("myDocumentsAPI", {
  listFolders: () => ipcRenderer.invoke("my-documents:list-folders"),
  listFiles: () => ipcRenderer.invoke("my-documents:list-files"),
  createFolder: (folderName) =>
    ipcRenderer.invoke("my-documents:create-folder", folderName),
  uploadFile: (file) => ipcRenderer.invoke("my-documents:upload-file", file),
  getFile: (fileId) => ipcRenderer.invoke("my-documents:get-file", fileId),
  onUploadProgress: createEventSubscriber("my-documents:upload-progress"),
  downloadFile: (fileId) =>
    ipcRenderer.invoke("my-documents:download-file", fileId),
  deleteFile: (fileId) =>
    ipcRenderer.invoke("my-documents:delete-file", fileId),
});

contextBridge.exposeInMainWorld("captureAPI", {
  captureFullPage: (options) =>
    ipcRenderer.invoke("capture:full-page", options),
  extractPage: (options) => ipcRenderer.invoke("capture:extract-page", options),
  runOcr: (options) => ipcRenderer.invoke("capture:run-ocr", options),
  cancelJob: (jobId) => ipcRenderer.invoke("capture:cancel", jobId),
  getState: () => ipcRenderer.invoke("capture:get-state"),
  clearCapture: () => ipcRenderer.invoke("capture:clear"),
  saveScreenshot: () => ipcRenderer.invoke("capture:save-screenshot"),
  exportText: (options) => ipcRenderer.invoke("capture:export-text", options),
  exportCsv: (options) => ipcRenderer.invoke("capture:export-csv", options),
  onProgress: createEventSubscriber("capture-progress"),
});

contextBridge.exposeInMainWorld("pageAgentAPI", {
  inspectPage: (options) => ipcRenderer.invoke("agent:inspect-page", options),
  getCurrentPage: () => ipcRenderer.invoke("agent:get-current-page"),
  executeAction: (request) =>
    ipcRenderer.invoke("agent:execute-action", request),
  getOllamaConfig: () => ipcRenderer.invoke("agent:ollama-config"),
  checkOllama: () => ipcRenderer.invoke("agent:ollama-health"),
  getConversationState: () => ipcRenderer.invoke("agent:conversation-state"),
  clearConversation: () => ipcRenderer.invoke("agent:clear-conversation"),
  runTask: (request) => ipcRenderer.invoke("agent:run-task", request),
  cancelTask: (taskId) =>
    ipcRenderer.invoke("agent:cancel-task", { taskId }),
  respondToHumanVerification: (requestId, verified) =>
    ipcRenderer.invoke("agent:human-verification-response", {
      requestId,
      verified,
    }),
  openHumanVerificationViewer: (requestId) =>
    ipcRenderer.invoke("agent:open-human-verification-viewer", {
      requestId,
    }),
  respondToActionApproval: (requestId, approved) =>
    ipcRenderer.invoke("agent:action-approval-response", {
      requestId,
      approved,
    }),
  respondToPaymentApproval: (requestId, approved) =>
    ipcRenderer.invoke("agent:payment-approval-response", {
      requestId,
      approved,
    }),
  onTaskProgress: createEventSubscriber("agent:task-progress"),
  onHumanVerificationRequired: createEventSubscriber(
    "agent:human-verification-required",
  ),
  onActionApprovalRequired: createEventSubscriber(
    "agent:action-approval-required",
  ),
  onPaymentApprovalRequired: createEventSubscriber(
    "agent:payment-approval-required",
  ),
});