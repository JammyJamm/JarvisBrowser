"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs/promises");
const path = require("node:path");

const MAX_MESSAGES = 200;
const MAX_EXECUTION_HISTORY = 300;
const TERMINAL_TASK_STATES = new Set([
  "COMPLETED",
  "PARTIALLY_COMPLETED",
  "FAILED",
  "BLOCKED",
  "NEEDS_USER_INPUT",
  "CANCELLED",
  "READY_FOR_USER_ACTION",
  "INTERRUPTED",
]);

function createId() {
  return crypto.randomUUID();
}

function clone(value) {
  return structuredClone(value);
}

function normalizeText(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase();
}

function isYes(value) {
  return /^(?:yes|yeah|yep|sure|okay|ok|proceed|do it|confirm|approved)[.! ]*$/i.test(
    value,
  );
}

function isNo(value) {
  return /^(?:no|nope|nah|don't|do not|stop|decline|reject)[.! ]*$/i.test(
    value,
  );
}

function isCancel(value) {
  return /^(?:cancel|cancel it|cancel this|stop this task)[.! ]*$/i.test(
    value,
  );
}

function isContinue(value) {
  return /^(?:continue|keep going|resume|go on)[.! ]*$/i.test(value);
}

function isRetry(value) {
  return /^(?:try again|retry|repeat that)[.! ]*$/i.test(value);
}

function isAmendment(value) {
  return /\b(?:change|update|make|set|switch|replace|instead)\b/i.test(value) &&
    /\b(?:it|that|this|one|variant|option|size|color|quantity)\b/i.test(value);
}

function looksLikeFollowUp(value) {
  const words = value.split(/\s+/).filter(Boolean);
  return (
    words.length <= 12 &&
    (/\b(?:it|that|this|same|there|back|previous|again|continue|next|those|them)\b/i.test(
      value,
    ) ||
      isAmendment(value))
  );
}

function safeUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (!["http:", "https:"].includes(url.protocol)) return "";
    url.username = "";
    url.password = "";
    return url.href.slice(0, 2048);
  } catch {
    return "";
  }
}

function createInitialState(epoch = 0) {
  return {
    schema_version: 1,
    epoch,
    session_id: createId(),
    conversation_id: createId(),
    task_id: null,
    original_user_request: "",
    current_task_status: "IDLE",
    pending_action: null,
    pending_action_arguments: null,
    pending_confirmation: null,
    active_action: null,
    last_completed_action: null,
    current_browser_url: "",
    execution_history: [],
    messages: [],
    updated_at: new Date().toISOString(),
  };
}

function normalizeStoredState(parsed) {
  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.schema_version !== 1 ||
    typeof parsed.session_id !== "string" ||
    typeof parsed.conversation_id !== "string" ||
    !Array.isArray(parsed.messages) ||
    !Array.isArray(parsed.execution_history)
  ) {
    throw new Error("The stored Browser Agent conversation has an invalid format.");
  }
  return {
    ...createInitialState(Number.isSafeInteger(parsed.epoch) ? parsed.epoch : 0),
    ...parsed,
    pending_action:
      parsed.pending_action && typeof parsed.pending_action === "object"
        ? parsed.pending_action
        : null,
    pending_action_arguments:
      parsed.pending_action_arguments &&
      typeof parsed.pending_action_arguments === "object"
        ? parsed.pending_action_arguments
        : null,
    pending_confirmation:
      parsed.pending_confirmation &&
      typeof parsed.pending_confirmation === "object"
        ? parsed.pending_confirmation
        : null,
    active_action:
      parsed.active_action && typeof parsed.active_action === "object"
        ? parsed.active_action
        : null,
    current_browser_url: safeUrl(parsed.current_browser_url),
    execution_history: parsed.execution_history
      .filter((entry) => entry && typeof entry === "object")
      .slice(-MAX_EXECUTION_HISTORY),
    messages: parsed.messages
      .filter(
        (message) =>
          message &&
          ["user", "assistant"].includes(message.role) &&
          typeof message.content === "string",
      )
      .slice(-MAX_MESSAGES),
  };
}

class ConversationManager {
  #filePath;
  #state = null;
  #queue = Promise.resolve();
  #initializationPromise = null;

  constructor({ filePath }) {
    if (typeof filePath !== "string" || !path.isAbsolute(filePath)) {
      throw new TypeError("Conversation storage requires an absolute file path.");
    }
    this.#filePath = filePath;
  }

  async initialize() {
    if (this.#state) return this.getSnapshot();
    if (!this.#initializationPromise) {
      this.#initializationPromise = (async () => {
        let contents;
        try {
          contents = await fs.readFile(this.#filePath, "utf8");
        } catch (error) {
          if (error?.code !== "ENOENT") {
            throw new Error(
              `Could not load Browser Agent conversation history: ${error?.message || "storage read failed"}`,
              { cause: error },
            );
          }
          this.#state = createInitialState();
          await this.#persist();
          return;
        }
        try {
          this.#state = normalizeStoredState(JSON.parse(contents));
        } catch (error) {
          throw new Error(
            `Could not load Browser Agent conversation history: ${error?.message || "invalid stored data"}`,
            { cause: error },
          );
        }
        const interrupted =
          this.#state.current_task_status !== "IDLE" &&
          !TERMINAL_TASK_STATES.has(this.#state.current_task_status);
        if (interrupted) {
          this.#state.current_task_status = "INTERRUPTED";
          if (this.#state.active_action) {
            this.#recordUncertainAction(this.#state.active_action);
            this.#state.active_action = null;
          }
          if (
            this.#state.pending_action?.confirmation_status === "confirmed"
          ) {
            this.#state.pending_action.confirmation_status = "interrupted";
            if (this.#state.pending_confirmation) {
              this.#state.pending_confirmation.status = "interrupted";
            }
            const actionId = this.#state.pending_action.action_id;
            if (
              typeof actionId === "string" &&
              !this.#state.execution_history.some(
                (entry) => entry.action_id === actionId,
              )
            ) {
              this.#recordUncertainAction({
                action_id: actionId,
                task_id: this.#state.task_id,
                action: this.#state.pending_action.type,
                target: this.#state.pending_action.target?.label,
                arguments: this.#state.pending_action_arguments,
                url: this.#state.pending_action.pageUrl,
              });
            }
          }
          this.#appendMessage(
            "assistant",
            "The Browser Agent restarted before the task finished. A confirmed action may already have occurred, so I will not repeat it automatically. Review the current page before asking me to continue.",
            this.#state.task_id,
          );
          this.#state.updated_at = new Date().toISOString();
          await this.#persist();
        }
      })();
    }
    try {
      await this.#initializationPromise;
      return this.getSnapshot();
    } finally {
      this.#initializationPromise = null;
    }
  }

  get epoch() {
    return this.#state?.epoch ?? 0;
  }

  isCurrentEpoch(epoch) {
    return Number.isSafeInteger(epoch) && this.#state?.epoch === epoch;
  }

  getSnapshot() {
    if (!this.#state) {
      throw new Error("ConversationManager has not been initialized.");
    }
    return clone(this.#state);
  }

  getPlannerHistory(limit = 40) {
    if (!this.#state) {
      throw new Error("ConversationManager has not been initialized.");
    }
    return this.#state.messages.slice(-limit).map(({ role, content }) => ({
      role,
      content,
    }));
  }

  resolveUserMessage(content, taskId) {
    const requestEpoch = this.epoch;
    return this.#enqueue(async () => {
      this.#assertInitialized();
      this.#assertCurrentEpoch(requestEpoch);
      const message = String(content || "").trim();
      if (!message || message.length > 2000) {
        throw new Error("Conversation messages must contain 1–2000 characters.");
      }
      this.#appendMessage("user", message, taskId);
      const normalized = normalizeText(message);
      const pending = this.#state.pending_action;
      const currentTaskId = this.#state.task_id;
      const taskIsActive =
        currentTaskId &&
        !TERMINAL_TASK_STATES.has(this.#state.current_task_status);
      let route;

      if (isYes(normalized)) {
        if (
          pending?.confirmation_status === "interrupted"
        ) {
          route = {
            type: "needs_clarification",
            reply: "The previous execution was interrupted and that action may already have occurred. I won't repeat it. Review the current page and tell me what you want checked next.",
          };
        } else if (
          pending?.confirmation_status === "pending" &&
          this.#state.pending_confirmation?.status === "pending"
        ) {
          pending.confirmation_status = "confirmed";
          pending.confirmed_at = new Date().toISOString();
          this.#state.pending_confirmation = {
            action_id: pending.action_id,
            status: "confirmed",
            message_id: this.#state.messages.at(-1).id,
            updated_at: pending.confirmed_at,
          };
          this.#state.current_task_status = "IN_PROGRESS";
          route = {
            type: "confirm_pending_action",
            command: this.#state.original_user_request,
            taskId: currentTaskId,
            pendingAction: clone(pending),
            completedActions: this.#getTaskExecutionHistory(currentTaskId),
          };
        } else if (pending?.confirmation_status === "confirmed") {
          route = {
            type: "duplicate_confirmation",
            reply: "That action has already been confirmed and is being handled; I won't repeat it.",
          };
        } else {
          route = {
            type: "needs_clarification",
            reply: "I don't have a pending action to confirm. What would you like me to do?",
          };
        }
      } else if (isNo(normalized)) {
        if (pending?.confirmation_status === "pending") {
          pending.confirmation_status = "rejected";
          this.#state.pending_confirmation = {
            action_id: pending.action_id,
            status: "rejected",
            message_id: this.#state.messages.at(-1).id,
            updated_at: new Date().toISOString(),
          };
          this.#state.pending_action = null;
          this.#state.pending_action_arguments = null;
          this.#state.current_task_status = "ACTION_REJECTED";
          route = {
            type: "rejected_pending_action",
            reply: "Understood. I did not carry out the pending action.",
          };
        } else if (pending?.confirmation_status === "interrupted") {
          route = {
            type: "needs_clarification",
            reply: "The previous execution was interrupted and the action may already have occurred. I won't repeat or claim to undo it; review the current page before deciding what to do next.",
          };
        } else {
          route = {
            type: "needs_clarification",
            reply: "There isn't a pending action to reject.",
          };
        }
      } else if (isCancel(normalized)) {
        if (pending) {
          pending.confirmation_status = "cancelled";
          this.#state.pending_action = null;
          this.#state.pending_action_arguments = null;
          this.#state.pending_confirmation = null;
        }
        this.#state.current_task_status = "CANCELLED";
        route = {
          type: "cancel",
          taskId: currentTaskId,
          reply: "Cancelled the pending operation. No additional action will be taken.",
        };
      } else if (pending?.confirmation_status === "interrupted") {
        route = looksLikeFollowUp(message)
          ? {
              type: "needs_clarification",
              reply: "The previous execution was interrupted and its outcome is uncertain. Review the current page before continuing; I will not repeat the confirmed action.",
            }
          : { type: "new_task", command: message, taskId };
      } else if (pending?.confirmation_status === "pending") {
        if (isAmendment(message)) {
          pending.confirmation_status = "superseded";
          this.#state.pending_action = null;
          this.#state.pending_action_arguments = null;
          this.#state.pending_confirmation = null;
          route = this.#continueRoute(
            message,
            taskId,
            "The user changed the request; re-evaluate the updated task without executing the old pending action.",
          );
        } else {
          route = {
            type: "needs_clarification",
            reply: `There is an unconfirmed action: ${pending.prompt} Reply yes to confirm it, no to reject it, or cancel to stop.`,
          };
        }
      } else if (isContinue(normalized)) {
        route = currentTaskId && this.#hasUncertainTaskAction(currentTaskId)
          ? {
              type: "needs_clarification",
              reply: "A browser action may have completed before the task was interrupted. I won't repeat it; review the current page before deciding how to proceed.",
            }
          : currentTaskId
          ? this.#continueRoute(message, taskId, "Continue the existing task from the current browser state.")
          : {
              type: "needs_clarification",
              reply: "There isn't an existing task to continue.",
            };
      } else if (isRetry(normalized)) {
        route = currentTaskId && this.#hasUncertainTaskAction(currentTaskId)
          ? {
              type: "needs_clarification",
              reply: "The last browser action may already have completed. Review the current page before retrying so I don't perform it twice.",
            }
          : currentTaskId
          ? this.#continueRoute(message, taskId, "Retry only the last unsuccessful operation; do not repeat completed actions.")
          : {
              type: "needs_clarification",
              reply: "There isn't a previous browser operation to retry.",
            };
      } else if (taskIsActive) {
        route = {
          type: "needs_clarification",
          reply: "A browser task is still running. Wait for it to finish or stop it before starting another.",
        };
      } else if (this.#state.pending_action?.confirmation_status === "confirmed") {
        route = {
          type: "duplicate_confirmation",
          reply: "That action has already been confirmed and is being handled; I won't repeat it.",
        };
      } else if (currentTaskId && looksLikeFollowUp(message)) {
        route = this.#hasUncertainTaskAction(currentTaskId)
          ? {
              type: "needs_clarification",
              reply: "A browser action may have completed before the task was interrupted. Review the current page before asking me to continue.",
            }
          : this.#continueRoute(
              message,
              taskId,
              "Interpret the latest message as a follow-up to the existing task, using the conversation and current page state.",
            );
      } else {
        route = { type: "new_task", command: message, taskId };
      }

      this.#state.updated_at = new Date().toISOString();
      await this.#persist();
      this.#assertCurrentEpoch(requestEpoch);
      return {
        route,
        epoch: this.#state.epoch,
        conversationId: this.#state.conversation_id,
        state: this.getSnapshot(),
      };
    });
  }

  beginTask({ route, taskId, currentUrl = "", epoch = this.epoch } = {}) {
    return this.#enqueue(async () => {
      this.#assertCurrentEpoch(epoch);
      if (!route || !["new_task", "continue_task", "confirm_pending_action"].includes(route.type)) {
        throw new TypeError("A valid conversation task route is required.");
      }
      if (route.type === "new_task") {
        this.#state.task_id = route.taskId || taskId;
        this.#state.original_user_request = route.command;
        this.#state.current_task_status = "IN_PROGRESS";
        this.#state.pending_action = null;
        this.#state.pending_action_arguments = null;
        this.#state.pending_confirmation = null;
      } else {
        this.#state.current_task_status = "IN_PROGRESS";
      }
      this.#state.current_browser_url = safeUrl(currentUrl) || this.#state.current_browser_url;
      this.#state.updated_at = new Date().toISOString();
      await this.#persist();
      return this.getSnapshot();
    });
  }

  recordProgress(progress, epoch = this.epoch) {
    if (
      !progress ||
      !["task_state", "working", "step_complete"].includes(progress.state)
    ) {
      return Promise.resolve(false);
    }
    return this.#enqueue(async () => {
      if (!this.#isCurrentEpoch(epoch)) return false;
      if (progress.state === "task_state" && progress.taskState) {
        this.#state.current_task_status = String(progress.taskState).slice(0, 40);
      }
      if (progress.state === "working" && progress.action_id) {
        if (
          this.#state.active_action &&
          this.#state.active_action.action_id !== progress.action_id
        ) {
          this.#recordUncertainAction(this.#state.active_action);
        }
        this.#state.active_action = {
          action_id: String(progress.action_id),
          task_id: this.#state.task_id,
          action: String(progress.action || "").slice(0, 32),
          target: String(progress.target || "").slice(0, 240),
          arguments: progress.arguments && typeof progress.arguments === "object"
            ? clone(progress.arguments)
            : null,
          url: safeUrl(progress.url),
          started_at: new Date().toISOString(),
        };
      }
      if (
        progress.state === "step_complete" &&
        typeof progress.action_id === "string" &&
        !this.#state.execution_history.some(
          (entry) => entry.action_id === progress.action_id,
        )
      ) {
        this.#state.execution_history.push({
          action_id: progress.action_id,
          task_id: this.#state.task_id,
          action: String(progress.action || "").slice(0, 32),
          target: String(progress.target || "").slice(0, 240),
          arguments: null,
          result: String(progress.message || "").slice(0, 500),
          url: safeUrl(progress.url),
          completed_at: new Date().toISOString(),
        });
        this.#state.execution_history =
          this.#state.execution_history.slice(-MAX_EXECUTION_HISTORY);
        this.#state.last_completed_action =
          clone(this.#state.execution_history.at(-1));
        if (this.#state.active_action?.action_id === progress.action_id) {
          this.#state.active_action = null;
        }
      }
      this.#state.updated_at = new Date().toISOString();
      await this.#persist();
      return true;
    });
  }

  recordTaskResult(taskId, result, epoch = this.epoch) {
    return this.#enqueue(async () => {
      if (!this.#isCurrentEpoch(epoch)) return false;
      if (this.#state.task_id && this.#state.task_id !== taskId) return false;
      const actions = Array.isArray(result?.actions) ? result.actions : [];
      if (
        result?.taskState === "CANCELLED" &&
        this.#state.active_action?.task_id === taskId
      ) {
        this.#recordUncertainAction(this.#state.active_action);
      }
      const seenActionIds = new Set(
        this.#state.execution_history
          .map((entry) => entry.action_id)
          .filter(Boolean),
      );
      for (const action of actions) {
        const actionId = String(action?.action_id || createId());
        if (seenActionIds.has(actionId)) continue;
        seenActionIds.add(actionId);
        this.#state.execution_history.push({
          action_id: actionId,
          task_id: taskId,
          action: String(action?.action || action?.type || "").slice(0, 32),
          target: String(action?.target || "").slice(0, 240),
          arguments: action?.arguments && typeof action.arguments === "object"
            ? clone(action.arguments)
            : null,
          ...(action?.outcome === "uncertain" ? { outcome: "uncertain" } : {}),
          result: String(action?.result || "").slice(0, 500),
          url: safeUrl(action?.url),
          completed_at: new Date().toISOString(),
        });
      }
      this.#state.execution_history =
        this.#state.execution_history.slice(-MAX_EXECUTION_HISTORY);
      const completedAction = [...actions]
        .reverse()
        .find((action) => action?.outcome !== "uncertain");
      if (completedAction) {
        this.#state.last_completed_action = clone(
          this.#state.execution_history.find(
            (entry) => entry.action_id === completedAction.action_id,
          ) || this.#state.execution_history.at(-1),
        );
      }
      this.#state.current_task_status = String(
        result?.taskState || (result?.success ? "COMPLETED" : "FAILED"),
      ).slice(0, 40);
      this.#state.current_browser_url = safeUrl(
        result?.page?.url || result?.currentBrowserUrl,
      ) || this.#state.current_browser_url;
      this.#state.active_action = null;

      const pendingAction = result?.pendingAction;
      if (
        result?.taskState === "READY_FOR_USER_ACTION" &&
        pendingAction &&
        typeof pendingAction === "object" &&
        typeof pendingAction.action_id === "string"
      ) {
        this.#state.pending_action = clone(pendingAction);
        this.#state.pending_action_arguments = clone(
          pendingAction.arguments || pendingAction.plan || {},
        );
        this.#state.pending_confirmation = {
          action_id: pendingAction.action_id,
          status: pendingAction.confirmation_status || "pending",
          prompt: String(pendingAction.prompt || "").slice(0, 800),
          created_at: new Date().toISOString(),
        };
      } else {
        this.#state.pending_action = null;
        this.#state.pending_action_arguments = null;
        this.#state.pending_confirmation = null;
      }
      this.#state.updated_at = new Date().toISOString();
      await this.#persist();
      return true;
    });
  }

  appendAssistantReply(content, { taskId = this.#state?.task_id, epoch = this.epoch } = {}) {
    return this.#enqueue(async () => {
      if (!this.#isCurrentEpoch(epoch)) return false;
      this.#appendMessage("assistant", String(content || "").slice(0, 8000), taskId);
      this.#state.updated_at = new Date().toISOString();
      await this.#persist();
      return true;
    });
  }

  updateBrowserUrl(url, epoch = this.epoch) {
    return this.#enqueue(async () => {
      if (!this.#isCurrentEpoch(epoch)) return false;
      this.#state.current_browser_url = safeUrl(url);
      this.#state.updated_at = new Date().toISOString();
      await this.#persist();
      return true;
    });
  }

  invalidate() {
    this.#assertInitialized();
    this.#state.epoch += 1;
    return this.#state.epoch;
  }

  clear() {
    const epoch = this.invalidate();
    return this.#enqueue(async () => {
      this.#state = createInitialState(epoch);
      await this.#persist();
      return this.getSnapshot();
    });
  }

  #continueRoute(message, requestTaskId, guidance) {
    const original = this.#state.original_user_request;
    const amendment = isContinue(normalizeText(message)) ||
      isRetry(normalizeText(message))
      ? ""
      : `\n\nFollow-up instruction: ${String(message).slice(0, 1000)}`;
    return {
      type: "continue_task",
      command: `${original}${amendment}`.slice(0, 3000),
      taskId: this.#state.task_id,
      requestTaskId,
      userMessage: message,
      guidance,
      completedActions: this.#getTaskExecutionHistory(this.#state.task_id),
    };
  }

  #getTaskExecutionHistory(taskId) {
    return this.#state.execution_history
      .filter((entry) => entry.task_id === taskId)
      .slice(-60)
      .map((entry) => ({
        action: entry.action,
        target: entry.target,
        result: entry.result,
        ...(entry.outcome ? { outcome: entry.outcome } : {}),
        url: entry.url,
        action_id: entry.action_id,
      }));
  }

  #hasUncertainTaskAction(taskId) {
    return this.#state.execution_history.some(
      (entry) => entry.task_id === taskId && entry.outcome === "uncertain",
    );
  }

  #appendMessage(role, content, taskId) {
    this.#state.messages.push({
      id: createId(),
      role,
      content: String(content).slice(0, 8000),
      task_id: taskId || this.#state.task_id || null,
      created_at: new Date().toISOString(),
    });
    this.#state.messages = this.#state.messages.slice(-MAX_MESSAGES);
  }

  #recordUncertainAction(action) {
    if (
      !action ||
      typeof action.action_id !== "string" ||
      this.#state.execution_history.some(
        (entry) => entry.action_id === action.action_id,
      )
    ) {
      return;
    }
    this.#state.execution_history.push({
      action_id: action.action_id,
      task_id: action.task_id || this.#state.task_id,
      action: String(action.action || "").slice(0, 32),
      target: String(action.target || "").slice(0, 240),
      arguments: action.arguments && typeof action.arguments === "object"
        ? clone(action.arguments)
        : null,
      result:
        "Outcome uncertain after application restart; action was not repeated.",
      outcome: "uncertain",
      url: safeUrl(action.url),
      completed_at: new Date().toISOString(),
    });
    this.#state.execution_history =
      this.#state.execution_history.slice(-MAX_EXECUTION_HISTORY);
  }

  #isCurrentEpoch(epoch) {
    return this.#state && this.#state.epoch === epoch;
  }

  #assertCurrentEpoch(epoch) {
    this.#assertInitialized();
    if (!this.#isCurrentEpoch(epoch)) {
      throw new Error("This conversation was cleared before the operation could continue.");
    }
  }

  #assertInitialized() {
    if (!this.#state) {
      throw new Error("ConversationManager has not been initialized.");
    }
  }

  #enqueue(operation) {
    const result = this.#queue.then(operation, operation);
    this.#queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async #persist() {
    const directory = path.dirname(this.#filePath);
    await fs.mkdir(directory, { recursive: true });
    const tempPath = `${this.#filePath}.${process.pid}.${createId()}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(this.#state, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      await fs.rename(tempPath, this.#filePath);
    } catch (error) {
      await fs.rm(tempPath, { force: true });
      throw new Error(
        `Could not persist Browser Agent conversation history: ${error?.message || "file replacement failed"}`,
        { cause: error },
      );
    }
  }
}

module.exports = {
  ConversationManager,
  classifyConversationFollowUp: (message) => {
    const normalized = normalizeText(message);
    return {
      yes: isYes(normalized),
      no: isNo(normalized),
      cancel: isCancel(normalized),
      continue: isContinue(normalized),
      retry: isRetry(normalized),
      amendment: isAmendment(message),
    };
  },
};
