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
      respond: finish,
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
      onStatus,
    }).then(finish, (error) => {
      if (!settled && error?.name !== "AbortError") fail(error);
    });
  });
}

module.exports = { resolvePendingHumanVerification };
