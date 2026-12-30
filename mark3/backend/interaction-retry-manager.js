const DEFAULT_INTERACTION_RETRY_LIMIT = 3;
const MAX_INTERACTION_RETRY_LIMIT = 3;

export function readInteractionRetryLimit(
  env = process.env,
  logger = console,
) {
  const raw = env.BROWSER_INTERACTION_RETRY_LIMIT;
  if (raw === undefined) return DEFAULT_INTERACTION_RETRY_LIMIT;

  const value = Number(raw);
  if (
    !Number.isInteger(value) ||
    value < 1 ||
    value > MAX_INTERACTION_RETRY_LIMIT
  ) {
    logger.warn(
      `[Browser Agent] Ignoring invalid BROWSER_INTERACTION_RETRY_LIMIT; expected an integer from 1 to ${MAX_INTERACTION_RETRY_LIMIT}.`,
    );
    return DEFAULT_INTERACTION_RETRY_LIMIT;
  }
  return value;
}

function safeFailureReason(error) {
  return String(error?.message || "The interaction failed.")
    .replace(/https?:\/\/\S+/gi, "[URL]")
    .replace(/\s+/g, " ")
    .slice(0, 240);
}

export class InteractionRetryManager {
  constructor({ actionId, attemptLimit = DEFAULT_INTERACTION_RETRY_LIMIT } = {}) {
    if (typeof actionId !== "string" || !actionId.trim()) {
      throw new TypeError("An interaction action ID is required.");
    }
    if (
      !Number.isInteger(attemptLimit) ||
      attemptLimit < 1 ||
      attemptLimit > MAX_INTERACTION_RETRY_LIMIT
    ) {
      throw new RangeError(
        `The interaction attempt limit must be an integer from 1 to ${MAX_INTERACTION_RETRY_LIMIT}.`,
      );
    }

    this.actionId = actionId;
    this.attemptLimit = attemptLimit;
    this.attempts = [];
    this.status = "pending";
  }

  get hasAttemptsRemaining() {
    return (
      ["pending", "retrying"].includes(this.status) &&
      this.attempts.length < this.attemptLimit
    );
  }

  get isVisualRecoveryReady() {
    return (
      this.status === "visual_recovery" &&
      this.attempts.length === this.attemptLimit &&
      this.attempts.every((attempt) => attempt.success === false)
    );
  }

  beginAttempt(method) {
    if (!this.hasAttemptsRemaining) {
      throw new Error("The interaction retry limit has been reached.");
    }
    if (typeof method !== "string" || !method.trim()) {
      throw new TypeError("An interaction method is required.");
    }

    const attempt = {
      actionId: this.actionId,
      attempt: this.attempts.length + 1,
      attemptLimit: this.attemptLimit,
      method,
      startedAt: Date.now(),
      finishedAt: null,
      durationMs: null,
      success: null,
      failureReason: null,
    };
    this.attempts.push(attempt);
    return attempt;
  }

  recordSuccess(attempt) {
    const current = this.#getPendingAttempt(attempt);
    current.finishedAt = Date.now();
    current.durationMs = current.finishedAt - current.startedAt;
    current.success = true;
    this.status = "completed";
    return { ...current };
  }

  recordFailure(attempt, error) {
    const current = this.#getPendingAttempt(attempt);
    current.finishedAt = Date.now();
    current.durationMs = current.finishedAt - current.startedAt;
    current.success = false;
    current.failureReason = safeFailureReason(error);
    this.status =
      this.attempts.length === this.attemptLimit
        ? "visual_recovery"
        : "retrying";
    return { ...current };
  }

  #getPendingAttempt(attempt) {
    const current = this.attempts.at(-1);
    if (
      !current ||
      current !== attempt ||
      current.finishedAt !== null
    ) {
      throw new Error("The interaction attempt is no longer active.");
    }
    return current;
  }
}
