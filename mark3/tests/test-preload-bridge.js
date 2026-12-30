import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

globalThis.__jarvisValidationMarkInitialized?.();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const preloadPath = path.join(root, "main", "preload.js");
const source = await fs.readFile(preloadPath, "utf8");
const exposed = {};
const invocations = [];
const electron = {
  contextBridge: {
    exposeInMainWorld(name, api) {
      exposed[name] = api;
    },
  },
  ipcRenderer: {
    invoke(channel, ...args) {
      invocations.push({ channel, args });
      return Promise.resolve(true);
    },
    on() {},
    removeListener() {},
  },
};

vm.runInNewContext(source, {
  require(moduleName) {
    assert.equal(moduleName, "electron");
    return electron;
  },
});

assert.equal(typeof exposed.electronAPI.resizeBrowser, "function");
assert.equal(typeof exposed.captureAPI.runOcr, "function");
assert.equal(typeof exposed.myDocumentsAPI.uploadFile, "function");
assert.equal(typeof exposed.myDocumentsAPI.downloadFile, "function");
assert.equal(typeof exposed.myDocumentsAPI.onUploadProgress, "function");
assert.equal(typeof exposed.pageAgentAPI.getOllamaConfig, "function");
assert.equal(typeof exposed.pageAgentAPI.checkOllama, "function");
assert.equal(typeof exposed.pageAgentAPI.getConversationState, "function");
assert.equal(typeof exposed.pageAgentAPI.clearConversation, "function");
assert.equal(typeof exposed.pageAgentAPI.runTask, "function");
assert.equal(typeof exposed.pageAgentAPI.cancelTask, "function");
assert.equal(typeof exposed.pageAgentAPI.respondToActionApproval, "function");
assert.equal(typeof exposed.pageAgentAPI.respondToPaymentApproval, "function");
assert.equal(typeof exposed.pageAgentAPI.onTaskProgress, "function");
assert.equal(typeof exposed.pageAgentAPI.respondToHumanVerification, "function");
assert.equal(typeof exposed.pageAgentAPI.onHumanVerificationRequired, "function");
assert.equal(typeof exposed.pageAgentAPI.onActionApprovalRequired, "function");
assert.equal(typeof exposed.pageAgentAPI.onPaymentApprovalRequired, "function");

await exposed.electronAPI.resizeBrowser();
await exposed.captureAPI.runOcr({ language: "eng" });
await exposed.myDocumentsAPI.uploadFile({ fileName: "plan.pdf" });
await exposed.myDocumentsAPI.downloadFile("file-1");
await exposed.pageAgentAPI.getOllamaConfig();
await exposed.pageAgentAPI.checkOllama();
await exposed.pageAgentAPI.getConversationState();
await exposed.pageAgentAPI.clearConversation();
await exposed.pageAgentAPI.runTask({ command: "Inspect this page" });
await exposed.pageAgentAPI.cancelTask("task-1");
await exposed.pageAgentAPI.respondToHumanVerification("verification-1", true);
await exposed.pageAgentAPI.respondToActionApproval("approval-1", false);
await exposed.pageAgentAPI.respondToPaymentApproval("payment-1", false);

assert.deepEqual(
  invocations.map(({ channel }) => channel),
  [
    "resize-browser",
    "capture:run-ocr",
    "my-documents:upload-file",
    "my-documents:download-file",
    "agent:ollama-config",
    "agent:ollama-health",
    "agent:conversation-state",
    "agent:clear-conversation",
    "agent:run-task",
    "agent:cancel-task",
    "agent:human-verification-response",
    "agent:action-approval-response",
    "agent:payment-approval-response",
  ],
);
console.log("Electron preload bridge syntax and IPC tests passed");
