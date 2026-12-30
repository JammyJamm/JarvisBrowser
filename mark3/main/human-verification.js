"use strict";

function resolvePendingHumanVerification(
  sender,
  taskId,
  details,
  signal,
  {
    pendingRequests,
    isChallengeActive,
    shouldRetryError,
    providerName,
    tabId,
    interactiveViewerAvailable,
    openInteractiveViewer,
    timeoutMs,
    pollIntervalMs,
    onStatus = () => {},
  },
) {
  if (typeof isChallengeActive !== "function") {
    return Promise.reject(
      new TypeError("A browser challenge-state check is required."),
    );
  }
  if (signal?.aborted) {
    const error = new Error("Browser task cancelled.");
    error.name = "AbortError";
    return Promise.reject(error);
  }
  if (!sender || sender.isDestroyed()) {
    return Promise.reject(
      new Error("The task window is no longer available for verification."),
    );
  }

  const requestId = `verification_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  let hostname = "";
  try {
    hostname = new URL(String(details?.url || "")).hostname;
  } catch {
    hostname = "";
  }

  return new Promise((resolve, reject) => {
    const monitorController = new AbortController();
    let settled = false;
    let checkNow = null;
    let checkRequested = false;
    const reportLifecycle = (state, lifecycleState) =>
      onStatus({
        state,
        lifecycleState,
        executionId: String(taskId),
        requestId,
        providerName,
        tabId: String(tabId || ""),
      });
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      pendingRequests.delete(requestId);
      if (!monitorController.signal.aborted) monitorController.abort();
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(true);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const onAbort = () => {
      const error = new Error("Browser task cancelled.");
      error.name = "AbortError";
      fail(error);
    };

    pendingRequests.set(requestId, {
      sender,
      taskId,
      providerName,
      respond: () => {
        if (settled) return false;
        if (checkNow) return checkNow();
        checkRequested = true;
        return true;
      },
      openInteractiveViewer:
        typeof openInteractiveViewer === "function"
          ? openInteractiveViewer
          : null,
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) {
      onAbort();
      return;
    }
    reportLifecycle("required", "VERIFICATION_REQUIRED");
    reportLifecycle("waiting_for_human", "WAITING_FOR_HUMAN");

    try {
      sender.send("agent:human-verification-required", {
        requestId,
        taskId,
        type: details?.type || "access_restricted",
        hostname,
        providerName,
        interactiveViewerAvailable: Boolean(interactiveViewerAvailable),
        message: String(
          details?.message ||
            "Complete the verification in the browser. Jarvis will not solve or bypass verification challenges.",
        ),
      });
    } catch (error) {
      fail(error);
      return;
    }

    const { waitForChallengeClear } = require("./browser-provider.js");
    waitForChallengeClear({
      isChallengeActive: ({ signal: monitorSignal }) =>
        isChallengeActive({ signal: monitorSignal }),
      shouldRetryError,
      signal: monitorController.signal,
      timeoutMs,
      pollIntervalMs,
      onCheckNow: (requestCheckNow) => {
        checkNow = requestCheckNow;
        if (checkRequested) {
          checkRequested = false;
          checkNow();
        }
      },
      onStatus: (status) =>
        onStatus({
          ...status,
          lifecycleState:
            status.lifecycleState ||
            ({
              cleared: "VERIFICATION_CLEARED",
              timeout: "FAILED",
              failed: "FAILED",
              connection_retry: "WAITING_FOR_HUMAN",
              connection_recovered: "WAITING_FOR_HUMAN",
            }[status.state] || "WAITING_FOR_HUMAN"),
          executionId: String(taskId),
          requestId,
          providerName,
          tabId: String(tabId || ""),
        }),
    }).then(finish, (error) => {
      if (!settled && error?.name !== "AbortError") fail(error);
    });
  });
}

module.exports = { resolvePendingHumanVerification };
