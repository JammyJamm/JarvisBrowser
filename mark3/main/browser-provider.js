"use strict";

const BROWSER_PROVIDER_METHODS = [
  "openSession",
  "getPageSnapshot",
  "captureViewportScreenshot",
  "clickViewportCoordinates",
  "typeAtFocusedElement",
  "executeAction",
  "getTaskDownloads",
  "closeSession",
  "checkConnectionHealth",
];

function resolveBrowserProvider(configuredName, providers) {
  const name = String(configuredName || "playwright-mcp")
    .trim()
    .toLowerCase();
  const providerFactory = providers[name];
  if (typeof providerFactory !== "function") {
    throw new Error(
      `Unsupported browser provider "${name}". Choose one of: ${Object.keys(providers).join(", ")}.`,
    );
  }

  const provider = providerFactory();
  const missingMethods = BROWSER_PROVIDER_METHODS.filter(
    (method) => typeof provider?.[method] !== "function",
  );
  if (missingMethods.length) {
    throw new Error(
      `Browser provider "${name}" is missing required methods: ${missingMethods.join(", ")}.`,
    );
  }

  return { name, provider };
}

function readVerificationWaitSettings(environment = process.env) {
  const readInteger = (name, fallback, maximum) => {
    const raw = environment[name];
    if (raw === undefined) return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > maximum) {
      console.warn(
        `[Browser verification] Ignoring invalid ${name}; expected an integer from 1 to ${maximum}.`,
      );
      return fallback;
    }
    return value;
  };

  return {
    timeoutMs: readInteger(
      "BROWSER_VERIFICATION_TIMEOUT_MS",
      5 * 60 * 1000,
      60 * 60 * 1000,
    ),
    pollIntervalMs: readInteger(
      "BROWSER_VERIFICATION_POLL_INTERVAL_MS",
      1500,
      60 * 1000,
    ),
  };
}

function createAbortError() {
  const error = new Error("Browser verification monitoring was cancelled.");
  error.name = "AbortError";
  return error;
}

function waitForChallengeClear({
  isChallengeActive,
  shouldRetryError = () => true,
  signal,
  timeoutMs,
  pollIntervalMs,
  onStatus = () => {},
  onCheckNow = () => {},
}) {
  if (typeof isChallengeActive !== "function") {
    return Promise.reject(new TypeError("A challenge-state callback is required."));
  }
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    !Number.isInteger(pollIntervalMs) ||
    pollIntervalMs < 1
  ) {
    return Promise.reject(new RangeError("Verification wait limits must be positive integers."));
  }
  if (signal?.aborted) return Promise.reject(createAbortError());

  return new Promise((resolve, reject) => {
    const monitorController = new AbortController();
    let settled = false;
    let consecutiveErrors = 0;
    let pollInProgress = false;
    let checkRequested = false;
    let pollTimer;
    let timeout;

    const cleanup = () => {
      clearTimeout(pollTimer);
      clearTimeout(timeout);
      signal?.removeEventListener("abort", onAbort);
      if (!monitorController.signal.aborted) monitorController.abort();
    };
    const settle = (callback, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      callback(value);
    };
    const onAbort = () => settle(reject, createAbortError());
    const reportStatus = (status) => {
      try {
        onStatus(status);
      } catch (error) {
        console.error(
          "[Browser verification] Status reporting failed.",
          error,
        );
      }
    };

    const schedulePoll = (delay) => {
      clearTimeout(pollTimer);
      pollTimer = setTimeout(poll, delay);
    };
    const checkNow = () => {
      if (settled) return false;
      if (pollInProgress) {
        checkRequested = true;
      } else {
        schedulePoll(0);
      }
      return true;
    };

    const poll = async () => {
      if (settled || pollInProgress) return;
      pollInProgress = true;
      try {
        const active = await isChallengeActive({
          signal: monitorController.signal,
        });
        if (!active) {
          reportStatus({ state: "cleared" });
          settle(resolve, true);
          return;
        }
        if (consecutiveErrors) {
          reportStatus({ state: "connection_recovered" });
          consecutiveErrors = 0;
        }
      } catch (error) {
        if (settled || monitorController.signal.aborted) return;
        let retry;
        try {
          retry = shouldRetryError(error);
        } catch (policyError) {
          reportStatus({ state: "failed", error: policyError });
          settle(reject, policyError);
          return;
        }
        if (!retry) {
          reportStatus({ state: "failed", error });
          settle(reject, error);
          return;
        }
        consecutiveErrors += 1;
        if (consecutiveErrors === 1 || consecutiveErrors % 5 === 0) {
          reportStatus({
            state: "connection_retry",
            consecutiveErrors,
            error,
          });
        }
      } finally {
        pollInProgress = false;
      }
      if (!settled) {
        if (checkRequested) {
          checkRequested = false;
          schedulePoll(0);
        } else {
          schedulePoll(pollIntervalMs);
        }
      }
    };

    try {
      onCheckNow(checkNow);
    } catch (error) {
      settle(reject, error);
      return;
    }
    signal?.addEventListener("abort", onAbort, { once: true });
    timeout = setTimeout(() => {
      const error = new Error(
        `Human verification was not cleared within ${timeoutMs} ms.`,
      );
      error.code = "HUMAN_VERIFICATION_TIMEOUT";
      settle(reject, error);
      reportStatus({ state: "timeout", timeoutMs });
    }, timeoutMs);
    schedulePoll(0);
    if (signal?.aborted) onAbort();
  });
}

module.exports = {
  BROWSER_PROVIDER_METHODS,
  readVerificationWaitSettings,
  resolveBrowserProvider,
  waitForChallengeClear,
};
