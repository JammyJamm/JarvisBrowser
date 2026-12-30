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

const manualGate = resolvePendingHumanVerification(
  sender,
  "task-manual-test",
  { url: "https://challenge.example/" },
  undefined,
  {
    pendingRequests,
    isChallengeActive: async () => true,
    providerName: "playwright-mcp",
    interactiveViewerAvailable: false,
    openInteractiveViewer: null,
    timeoutMs: 100,
    pollIntervalMs: 1,
  },
);
const pending = [...pendingRequests.values()][0];
assert.equal(typeof pending.respond, "function");
await pending.openInteractiveViewer?.();
pending.respond();
await manualGate;
assert.equal(pendingRequests.size, 0);

console.log("[Tests] Human verification monitoring and resumption passed");
