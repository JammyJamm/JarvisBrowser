import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { ConversationManager } = require("../main/conversation-manager.js");

const directory = await fs.mkdtemp(path.join(os.tmpdir(), "jarvis-conversation-"));
async function createManager(name = "conversation") {
  const manager = new ConversationManager({
    filePath: path.join(directory, `${name}.json`),
  });
  await manager.initialize();
  return manager;
}

try {
  let manager = await createManager();
  const initial = await manager.resolveUserMessage(
    "Review this page and add the selected item to my cart.",
    "task-initial",
  );
  assert.equal(initial.route.type, "new_task");
  await manager.beginTask({
    route: initial.route,
    taskId: "task-initial",
    epoch: initial.epoch,
  });
  await manager.recordProgress(
    {
      state: "step_complete",
      action_id: "completed-search",
      action: "search",
      target: "Page search",
      url: "https://example.test/results?query=private",
      message: "Submitted a search.",
    },
    initial.epoch,
  );
  await manager.recordTaskResult(
    "task-initial",
    {
      success: true,
      taskState: "READY_FOR_USER_ACTION",
      reply: "Do you want to add the item to your cart?",
      page: { url: "https://example.test/product?id=private" },
      actions: [
        {
          action_id: "completed-search",
          action: "search",
          target: "Page search",
          result: "Submitted a search.",
        },
      ],
      pendingAction: {
        action_id: "pending-add",
        type: "click",
        plan: { type: "click", targetId: 3, answer: "Add the selected item." },
        target: {
          kind: "button",
          label: "Add to cart",
          ref: "cart-ref",
          href: "",
          placeholder: "",
        },
        arguments: { targetId: 3 },
        pageUrl: "https://example.test/product?id=private",
        prompt: "Do you want to add the item to your cart?",
        confirmation_status: "pending",
      },
    },
    initial.epoch,
  );
  const secondPendingAttempt = await manager.resolveUserMessage(
    "Open a different destination.",
    "task-second-pending",
  );
  assert.equal(secondPendingAttempt.route.type, "needs_clarification");
  assert.equal(
    manager.getSnapshot().pending_action.action_id,
    "pending-add",
  );
  await manager.appendAssistantReply(
    "Do you want to add the selected item to your cart?",
    { taskId: "task-initial", epoch: initial.epoch },
  );

  manager = await createManager();
  const restored = manager.getSnapshot();
  assert.equal(restored.pending_action.action_id, "pending-add");
  assert.equal(restored.pending_action_arguments.targetId, 3);
  assert.equal(
    restored.current_browser_url,
    "https://example.test/product?id=private",
  );
  assert.deepEqual(
    manager.getPlannerHistory().map(({ role }) => role),
    ["user", "user", "assistant"],
  );
  assert.equal(restored.execution_history.length, 1);

  const [confirmation, duplicate] = await Promise.all([
    manager.resolveUserMessage("yes", "task-confirmation"),
    manager.resolveUserMessage("yes", "task-duplicate"),
  ]);
  assert.equal(confirmation.route.type, "confirm_pending_action");
  assert.equal(confirmation.route.pendingAction.action_id, "pending-add");
  assert.equal(confirmation.route.pendingAction.confirmation_status, "confirmed");
  assert.equal(duplicate.route.type, "duplicate_confirmation");

  await manager.recordTaskResult(
    "task-initial",
    { success: true, taskState: "COMPLETED", actions: [] },
    confirmation.epoch,
  );
  const completed = await manager.resolveUserMessage("yes", "task-late-yes");
  assert.equal(completed.route.type, "needs_clarification");

  const noManager = await createManager("no-action");
  const noTask = await noManager.resolveUserMessage("Inspect a page", "task-no");
  await noManager.beginTask({
    route: noTask.route,
    taskId: noTask.route.taskId,
    epoch: noTask.epoch,
  });
  await noManager.recordTaskResult(
    noTask.route.taskId,
    {
      taskState: "READY_FOR_USER_ACTION",
      pendingAction: {
        action_id: "reject-action",
        type: "click",
        confirmation_status: "pending",
        prompt: "Confirm the requested action?",
        plan: { type: "click", targetId: 0 },
        arguments: {},
        target: { kind: "button", label: "Confirm" },
        pageUrl: "https://example.test/",
      },
    },
    noTask.epoch,
  );
  const rejected = await noManager.resolveUserMessage("no", "task-reject");
  assert.equal(rejected.route.type, "rejected_pending_action");
  assert.equal(noManager.getSnapshot().pending_action, null);

  const preRestart = await createManager("restart");
  const restartTask = await preRestart.resolveUserMessage(
    "Publish the selected update.",
    "task-restart",
  );
  await preRestart.beginTask({
    route: restartTask.route,
    taskId: restartTask.route.taskId,
    epoch: restartTask.epoch,
  });
  await preRestart.recordTaskResult(
    restartTask.route.taskId,
    {
      taskState: "READY_FOR_USER_ACTION",
      pendingAction: {
        action_id: "restart-pending",
        type: "click",
        confirmation_status: "pending",
        prompt: "Confirm publishing?",
        plan: { type: "click", targetId: 0 },
        arguments: { targetId: 0 },
        target: { kind: "button", label: "Publish" },
        pageUrl: "https://example.test/review",
      },
    },
    restartTask.epoch,
  );
  const restartConfirmation = await preRestart.resolveUserMessage(
    "yes",
    "task-restart-confirmation",
  );
  await preRestart.beginTask({
    route: restartConfirmation.route,
    taskId: restartConfirmation.route.taskId,
    epoch: restartConfirmation.epoch,
  });
  await preRestart.recordProgress(
    {
      state: "working",
      action_id: "restart-pending",
      action: "click",
      target: "Publish",
      url: "https://example.test/review",
      arguments: { targetId: 0 },
    },
    restartConfirmation.epoch,
  );
  const postRestart = await createManager("restart");
  assert.equal(postRestart.getSnapshot().current_task_status, "INTERRUPTED");
  assert.equal(
    postRestart.getSnapshot().pending_action.confirmation_status,
    "interrupted",
  );
  assert.equal(
    postRestart.getSnapshot().execution_history.at(-1).outcome,
    "uncertain",
  );
  const interruptedYes = await postRestart.resolveUserMessage(
    "yes",
    "task-restart-duplicate",
  );
  assert.equal(interruptedYes.route.type, "needs_clarification");
  assert.match(interruptedYes.route.reply, /won't repeat/i);

  const followupManager = await createManager("followup");
  const task = await followupManager.resolveUserMessage(
    "Open the current page and inspect it.",
    "task-followup",
  );
  await followupManager.beginTask({
    route: task.route,
    taskId: task.route.taskId,
    epoch: task.epoch,
  });
  await followupManager.recordTaskResult(
    task.route.taskId,
    { taskState: "COMPLETED", success: true },
    task.epoch,
  );
  assert.equal(
    (await followupManager.resolveUserMessage("continue", "task-continue")).route
      .type,
    "continue_task",
  );
  const goBack = await followupManager.resolveUserMessage(
    "go back",
    "task-back",
  );
  assert.equal(goBack.route.type, "continue_task");
  assert.match(goBack.route.command, /go back/i);
  assert.equal(
    (await followupManager.resolveUserMessage("try again", "task-retry")).route
      .type,
    "continue_task",
  );
  const amendment = await followupManager.resolveUserMessage(
    "change it to 1 TB",
    "task-amend",
  );
  assert.equal(amendment.route.type, "continue_task");
  assert.match(amendment.route.command, /change it to 1 TB/i);

  const cancellable = await followupManager.resolveUserMessage(
    "cancel",
    "task-cancel",
  );
  assert.equal(cancellable.route.type, "cancel");
  assert.equal(followupManager.getSnapshot().current_task_status, "CANCELLED");

  const oldEpoch = followupManager.epoch;
  const cleared = await followupManager.clear();
  assert.equal(cleared.messages.length, 0);
  assert.equal(cleared.pending_action, null);
  assert.equal(cleared.task_id, null);
  assert.equal(cleared.session_id.length > 0, true);
  assert.equal(
    await followupManager.recordTaskResult(
      "task-followup",
      { taskState: "COMPLETED", success: true },
      oldEpoch,
    ),
    false,
  );
  assert.equal(
    (await followupManager.resolveUserMessage("yes", "task-fresh")).route.type,
    "needs_clarification",
  );
  const freshTask = await followupManager.resolveUserMessage(
    "Open a new unrelated page.",
    "task-after-clear",
  );
  assert.equal(freshTask.route.type, "new_task");
  assert.equal(freshTask.route.command, "Open a new unrelated page.");
  manager = await createManager("followup");
  assert.equal(manager.getSnapshot().messages.length, 2);
  assert.equal(manager.getSnapshot().task_id, null);
  console.log("Conversation manager persistence, routing, confirmation, and clear tests passed");
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
