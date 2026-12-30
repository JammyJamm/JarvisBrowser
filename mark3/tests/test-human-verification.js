import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  waitForChallengeClear,
} = require("../main/browser-provider.js");
const {
  resolvePendingHumanVerification,
} = require("../main/human-verification.js");

let checks = 0;
const recovered = await waitForChallengeClear({
  isChallengeActive: async () => {
    checks += 1;
    return checks < 3;
  },
  timeoutMs: 100,
  pollIntervalMs: 1,
});
assert.equal(recovered, true);
assert.equal(checks, 3);

let transientChecks = 0;
await waitForChallengeClear({
  isChallengeActive: async () => {
    transientChecks += 1;
    if (transientChecks === 1) throw new Error("temporary connection loss");
    return false;
  },
  timeoutMs: 100,
  pollIntervalMs: 1,
});
assert.equal(transientChecks, 2);

let requestedCheck;
let immediateChecks = 0;
const immediateCheck = waitForChallengeClear({
  isChallengeActive: async () => {
    immediateChecks += 1;
    return immediateChecks === 1;
  },
  timeoutMs: 100,
  pollIntervalMs: 1000,
  onCheckNow: (requestCheckNow) => {
    requestedCheck = requestCheckNow;
  },
});
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(immediateChecks, 1);
assert.equal(requestedCheck(), true);
await immediateCheck;
assert.equal(immediateChecks, 2);

await assert.rejects(
  waitForChallengeClear({
    isChallengeActive: async () => true,
    timeoutMs: 10,
    pollIntervalMs: 1,
  }),
  { code: "HUMAN_VERIFICATION_TIMEOUT" },
);

const pendingRequests = new Map();
let sentEvent;
let viewerOpened = false;
const sender = {
  isDestroyed: () => false,
  send: (_channel, payload) => {
    sentEvent = payload;
  },
};
const gate = resolvePendingHumanVerification(
  sender,
  "task-resume-test",
  {
    type: "human_verification",
    url: "https://challenge.example/",
    message: "Manual verification required.",
  },
  undefined,
  {
    pendingRequests,
    isChallengeActive: async () => false,
    providerName: "camofox",
    interactiveViewerAvailable: true,
    openInteractiveViewer: async () => {
      viewerOpened = true;
    },
    timeoutMs: 100,
    pollIntervalMs: 1,
  },
);
const viewerPending = [...pendingRequests.values()][0];
await viewerPending.openInteractiveViewer();
assert.equal(viewerOpened, true);
await gate;
assert.equal(sentEvent.providerName, "camofox");
assert.equal(sentEvent.interactiveViewerAvailable, true);
assert.equal(pendingRequests.size, 0);

let manualChecks = 0;
const manualLifecycle = [];
const manualGate = resolvePendingHumanVerification(
  sender,
  "task-manual-test",
  { url: "https://challenge.example/" },
  undefined,
  {
    pendingRequests,
    isChallengeActive: async () => {
      manualChecks += 1;
      return manualChecks < 2;
    },
    providerName: "playwright-mcp",
    tabId: "tab-manual",
    interactiveViewerAvailable: false,
    openInteractiveViewer: null,
    timeoutMs: 100,
    pollIntervalMs: 1,
    onStatus: (status) => manualLifecycle.push(status),
  },
);
const pending = [...pendingRequests.values()][0];
assert.equal(typeof pending.respond, "function");
assert.equal(pending.respond(), true);
assert.equal(pending.respond(), true);
await manualGate;
assert.equal(manualChecks, 2, "Manual resume requests fresh evidence; it does not resolve the pause.");
assert.equal(pendingRequests.size, 0);
assert(manualLifecycle.some((status) => status.lifecycleState === "VERIFICATION_REQUIRED"));
assert(manualLifecycle.some((status) => status.lifecycleState === "WAITING_FOR_HUMAN"));
assert(manualLifecycle.some((status) => status.lifecycleState === "VERIFICATION_CLEARED"));
assert.equal(
  manualLifecycle.filter((status) => status.lifecycleState === "VERIFICATION_CLEARED").length,
  1,
);
assert(manualLifecycle.every((status) => status.executionId === "task-manual-test"));
assert(manualLifecycle.every((status) => status.tabId === "tab-manual"));

let activeManualChecks = 0;
const activeManualGate = resolvePendingHumanVerification(
  sender,
  "task-still-active-test",
  { url: "https://challenge.example/" },
  undefined,
  {
    pendingRequests,
    isChallengeActive: async () => {
      activeManualChecks += 1;
      return true;
    },
    providerName: "playwright-mcp",
    interactiveViewerAvailable: false,
    openInteractiveViewer: null,
    timeoutMs: 100,
    pollIntervalMs: 1,
  },
);
const activePending = [...pendingRequests.values()][0];
assert.equal(activePending.respond(), true);
await assert.rejects(activeManualGate, { code: "HUMAN_VERIFICATION_TIMEOUT" });
assert(activeManualChecks > 1, "The pause remains active while verification evidence says it is unresolved.");
assert.equal(pendingRequests.size, 0);

console.log("[Tests] Human verification monitoring and resumption passed");
