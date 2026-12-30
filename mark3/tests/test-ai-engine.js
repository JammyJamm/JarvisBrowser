import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { waitForChallengeClear } = require("../main/browser-provider.js");

const ollamaEnvironmentKeys = [
  "OLLAMA_BASE_URL",
  "OLLAMA_ENDPOINT",
  "OLLAMA_MODEL",
  "OLLAMA_TIMEOUT",
  "OLLAMA_API_KEY",
  "OLLAMA_USERNAME",
  "OLLAMA_PASSWORD",
  "OLLAMA_KEEP_ALIVE",
  "OLLAMA_PRELOAD_ENABLED",
  "BROWSER_INTERACTION_RETRY_LIMIT",
  "AI_MODEL",
];
const originalOllamaEnvironment = Object.fromEntries(
  ollamaEnvironmentKeys.map((key) => [key, process.env[key]]),
);
for (const key of ollamaEnvironmentKeys) delete process.env[key];
process.env.AI_MODEL = "qwen3.5:4b";
process.env.OLLAMA_KEEP_ALIVE = "10m";

const originalFetch = globalThis.fetch;
const originalFetchDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "fetch",
);
let testFetch = originalFetch;
let lifecycleTestResidentModels = null;
let lifecycleTestLoadDurationNs = 0;
Object.defineProperty(globalThis, "fetch", {
  configurable: true,
  enumerable: originalFetchDescriptor?.enumerable ?? false,
  get() {
    return async (url, request = {}) => {
      const endpoint = new URL(url);
      if (
        endpoint.pathname.endsWith("/api/ps") &&
        request.cache === "no-store"
      ) {
        return new Response(
          JSON.stringify({
            models: lifecycleTestResidentModels ?? [
              { name: "qwen3.5:4b", size: 1000, size_vram: 1000 },
              { name: "remote-qwen:4b", size: 1000, size_vram: 1000 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (endpoint.pathname.endsWith("/api/generate") && request.body) {
        const body = JSON.parse(request.body);
        if (body.prompt === "" && body.stream === false) {
          await new Promise((resolve) => setTimeout(resolve, 20));
          lifecycleTestResidentModels = [
            { name: body.model, size: 1000, size_vram: 1000 },
          ];
          return new Response(
            JSON.stringify({ load_duration: lifecycleTestLoadDurationNs }),
            {
            status: 200,
            headers: { "Content-Type": "application/json" },
            },
          );
        }
      }
      return testFetch(url, request);
    };
  },
  set(fetchImpl) {
    testFetch = fetchImpl;
  },
});
const {
  default: aiEngine,
  verifyBrowserTask,
} = await import("../backend/aiEngine.js");
const {
  InteractionRetryManager,
  readInteractionRetryLimit,
} = await import("../backend/interaction-retry-manager.js");
globalThis.__jarvisValidationMarkInitialized?.();

const retryWarnings = [];
assert.equal(readInteractionRetryLimit({}, { warn: (message) => retryWarnings.push(message) }), 3);
assert.equal(
  readInteractionRetryLimit(
    { BROWSER_INTERACTION_RETRY_LIMIT: "2" },
    { warn: (message) => retryWarnings.push(message) },
  ),
  2,
);
assert.equal(
  readInteractionRetryLimit(
    { BROWSER_INTERACTION_RETRY_LIMIT: "4" },
    { warn: (message) => retryWarnings.push(message) },
  ),
  3,
);
assert.equal(retryWarnings.length, 1);
const retryManager = new InteractionRetryManager({
  actionId: "interaction-regression",
  attemptLimit: 2,
});
const firstRetryAttempt = retryManager.beginAttempt("playwright-dom");
retryManager.recordFailure(
  firstRetryAttempt,
  new Error("Click failed at https://private.example/path"),
);
const secondRetryAttempt = retryManager.beginAttempt("refreshed-dom");
retryManager.recordFailure(secondRetryAttempt, new Error("Not found"));
assert.equal(retryManager.isVisualRecoveryReady, true);
assert.equal(retryManager.attempts[0].failureReason, "Click failed at [URL]");
const successfulRetryManager = new InteractionRetryManager({
  actionId: "separate-action",
});
successfulRetryManager.recordSuccess(
  successfulRetryManager.beginAttempt("playwright-dom"),
);
assert.equal(successfulRetryManager.hasAttemptsRemaining, false);
assert.equal(successfulRetryManager.isVisualRecoveryReady, false);

const healthyRuntimeDiagnostics = async () => ({
  status: "connected",
  connected: true,
  modelAvailable: true,
  baseUrl: "http://127.0.0.1:11434",
  model: "qwen3.5:4b",
  latencyMs: 2,
  checkedAt: new Date().toISOString(),
  loaded: true,
  keepAlive: "10m",
  accelerator: "GPU VRAM allocated: 1024 bytes",
});
const ollamaResponse = (value) =>
  new Response(
    `${JSON.stringify({
      response: JSON.stringify(value),
      done: true,
    })}\n`,
    { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
  );
const ollamaChatResponse = (value) =>
  new Response(
    JSON.stringify({
      message: { role: "assistant", content: JSON.stringify(value) },
      done: true,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
const ollamaDestinationNameResponse = (
  canonicalName,
  confidence = "high",
  candidateUrl = "",
) =>
  ollamaChatResponse({
    canonicalName,
    confidence,
    ...(candidateUrl ? { candidateUrl } : {}),
  });
const isDestinationNameRequest = (body) =>
  Boolean(
    body.format?.properties?.canonicalName &&
      body.format?.properties?.confidence,
  );
const getRequestPrompt = (body) =>
  body.prompt ??
  body.messages
    ?.filter(({ role }) => role === "user")
    .map(({ content }) => content)
    .join("\n") ??
  "";
const isTaskVerificationRequest = (body) =>
  Boolean(body.format?.properties?.status);
const completedTaskVerification = (evidence, reply = "Successfully completed the requested task.") => ({
  status: "completed",
  reply,
  evidence: [evidence],
  remaining: [],
  canContinue: false,
});

async function runAnswerScenario(command, page, verification) {
  const progress = [];
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    return ollamaResponse(
      isTaskVerificationRequest(body)
        ? verification
        : { action: "answer", answer: "The current page may satisfy the request." },
    );
  };
  const result = await aiEngine.runBrowserTask(command, {
    getRuntimeDiagnostics: healthyRuntimeDiagnostics,
    getPageSnapshot: async () => page,
    executeAction: async () => {
      throw new Error("An answer-only scenario should not execute browser actions.");
    },
    onProgress: async (event) => progress.push(event),
  });
  return { result, progress };
}

try {
  globalThis.fetch = async () =>
    new Response(
      `${JSON.stringify({ response: "Hello from Ollama.", done: false })}\n${JSON.stringify({ response: "", done: true })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );

  const result = await aiEngine.chat("Say hello");
  assert.equal(result.success, true);
  assert.equal(result.reply, "Hello from Ollama.");
  assert.equal(result.model, "qwen3.5:4b");

  lifecycleTestResidentModels = [];
  lifecycleTestLoadDurationNs = 800_000_000;
  let coldInferenceLog = "";
  const originalConsoleInfo = console.info;
  console.info = (message, ...args) => {
    if (String(message).startsWith("[Ollama] inference ")) {
      coldInferenceLog = String(message);
    } else {
      originalConsoleInfo(message, ...args);
    }
  };
  globalThis.fetch = async (url, request) => {
    assert.equal(String(url), "http://127.0.0.1:11434/api/generate");
    const body = JSON.parse(request.body);
    assert.equal(body.keep_alive, "10m");
    assert.notEqual(body.prompt, "");
    return new Response(
      `${JSON.stringify({
        model: "qwen3.5:4b",
        response: "metrics response",
        done: true,
        load_duration: 0,
        prompt_eval_count: 12,
        eval_count: 4,
        prompt_eval_duration: 25_000_000,
        eval_duration: 50_000_000,
        total_duration: 75_000_000,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };
  try {
    const coldMetricsReply = await aiEngine.chat("Return a short response");
    assert.equal(coldMetricsReply.reply, "metrics response");
  } finally {
    console.info = originalConsoleInfo;
    lifecycleTestResidentModels = null;
    lifecycleTestLoadDurationNs = 0;
  }
  assert.match(coldInferenceLog, /start=cold/);
  assert.match(coldInferenceLog, /resident_before=false resident_after=true/);
  assert.match(coldInferenceLog, /execution_after=GPU/);
  assert.match(coldInferenceLog, /load_ms=800/);
  assert.match(coldInferenceLog, /prompt_eval_ms=25/);
  assert.match(coldInferenceLog, /generated_tokens=4 generation_ms=50/);
  assert.match(coldInferenceLog, /tokens_per_second=80/);
  const modelPreparationMs = Number(
    coldInferenceLog.match(/model_preparation_ms=(\d+)/)?.[1],
  );
  const totalInferenceLatencyMs = Number(
    coldInferenceLog.match(/total_ms=(\d+)/)?.[1],
  );
  assert(Number.isFinite(modelPreparationMs));
  assert(totalInferenceLatencyMs >= modelPreparationMs);

  let verificationSnapshotCount = 0;
  let verificationRequestCount = 0;
  const verificationProgress = [];
  const plannerPrompts = [];
  const verifiedPage = {
    url: "https://verification.example/welcome",
    title: "Welcome",
    text: "The page is ready.",
    elements: [],
  };
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    plannerPrompts.push(getRequestPrompt(body));
    return ollamaResponse(
      isTaskVerificationRequest(body)
        ? completedTaskVerification("The page is ready.")
        : { action: "answer", answer: "The page is ready." },
    );
  };
  const resumedVerificationTask = await aiEngine.runBrowserTask(
    "Summarize the current page",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => {
        verificationSnapshotCount += 1;
        return verificationSnapshotCount === 1
          ? {
              url: "https://verification.example/challenge",
              title: "Security verification",
              text: "Complete the CAPTCHA verification to continue. private-marker",
              elements: [],
            }
          : verifiedPage;
      },
      executeAction: async () => {
        throw new Error("The resumed answer task should not execute actions.");
      },
      requestHumanVerification: async (details) => {
        verificationRequestCount += 1;
        assert.equal(details.type, "human_verification");
        assert.equal(details.url, "https://verification.example/challenge");
      },
      onProgress: async (event) => verificationProgress.push(event),
    },
  );
  assert.equal(resumedVerificationTask.taskState, "COMPLETED");
  assert.equal(verificationRequestCount, 1);
  assert.equal(verificationSnapshotCount, 3);
  assert(
    verificationProgress.some(
      ({ taskState }) => taskState === "WAITING_FOR_HUMAN_VERIFICATION",
    ),
  );
  assert(
    verificationProgress.some(({ taskState }) => taskState === "RESUMING"),
  );
  let automaticChallengeActive = true;
  let automaticSnapshotCount = 0;
  const automaticallyResumedTask = await aiEngine.runBrowserTask(
    "Summarize the current page",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => {
        automaticSnapshotCount += 1;
        return automaticChallengeActive
          ? {
              url: "https://verification.example/challenge",
              title: "Security verification",
              text: "Complete the CAPTCHA verification to continue.",
              elements: [],
            }
          : verifiedPage;
      },
      executeAction: async () => {
        throw new Error("The automatically resumed answer task should not execute actions.");
      },
      requestHumanVerification: async (_details, { signal } = {}) => {
        setTimeout(() => {
          automaticChallengeActive = false;
        }, 10);
        return waitForChallengeClear({
          isChallengeActive: async () => automaticChallengeActive,
          signal,
          timeoutMs: 1000,
          pollIntervalMs: 2,
        });
      },
    },
  );
  assert.equal(automaticallyResumedTask.taskState, "COMPLETED");
  assert.equal(automaticSnapshotCount, 3);
  assert(
    plannerPrompts.every((prompt) => !prompt.includes("private-marker")),
    "Challenge content must not be sent to the planner.",
  );
  let blockedSnapshotCount = 0;
  let rateLimitWaitCount = 0;
  const rateLimitProgress = [];
  const blockedTask = await aiEngine.runBrowserTask(
    "Summarize the current page",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => {
        blockedSnapshotCount += 1;
        return blockedSnapshotCount === 1
          ? {
              url: "https://limited.example/",
              title: "Too many requests",
              text: "Rate limit exceeded.",
              httpStatus: 429,
              elements: [],
            }
          : verifiedPage;
      },
      executeAction: async () => {
        throw new Error("A rate-limited page must not reach action execution.");
      },
      requestHumanVerification: async (details) => {
        rateLimitWaitCount += 1;
        assert.equal(details.type, "rate_limit");
      },
      onProgress: async (event) => rateLimitProgress.push(event),
    },
  );
  assert.equal(blockedTask.taskState, "COMPLETED");
  assert.equal(rateLimitWaitCount, 1);
  assert.equal(blockedSnapshotCount, 3);
  assert(
    rateLimitProgress.some(({ taskState }) => taskState === "TEMPORARILY_BLOCKED"),
  );

  const verificationAbortController = new AbortController();
  let verificationWaitStarted;
  const verificationWaitReady = new Promise((resolve) => {
    verificationWaitStarted = resolve;
  });
  const stoppedDuringVerification = aiEngine.runBrowserTask(
    "Read the current page",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => ({
        url: "https://verification.example/challenge",
        title: "Human verification",
        text: "Confirm that you are human.",
        elements: [],
      }),
      executeAction: async () => {
        throw new Error("A paused verification task must not execute actions.");
      },
      requestHumanVerification: async (_details, { signal }) =>
        await new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              const error = new Error("Browser task cancelled.");
              error.name = "AbortError";
              reject(error);
            },
            { once: true },
          );
          verificationWaitStarted();
        }),
      signal: verificationAbortController.signal,
    },
  );
  await verificationWaitReady;
  verificationAbortController.abort();
  await assert.rejects(
    stoppedDuringVerification,
    (error) => error?.name === "AbortError",
  );

  assert.deepEqual(aiEngine.getOllamaConfig(), {
    baseUrl: "http://127.0.0.1:11434",
    model: "qwen3.5:4b",
    keepAlive: "10m",
    preloadEnabled: true,
    timeoutMs: 120000,
  });
  process.env.OLLAMA_ENDPOINT =
    "https://legacy-ollama.example.invalid/custom/api/generate";
  const { default: legacyEndpointEngine } = await import(
    "../backend/aiEngine.js?legacy-endpoint-test"
  );
  assert.equal(
    legacyEndpointEngine.getOllamaConfig().baseUrl,
    "https://legacy-ollama.example.invalid/custom",
  );
  delete process.env.OLLAMA_ENDPOINT;
  const runtimeEndpoints = [];
  globalThis.fetch = async (url) => {
    runtimeEndpoints.push(String(url));
    if (String(url).endsWith("/api/tags")) {
      return new Response(
        JSON.stringify({ models: [{ name: "qwen3.5:4b" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        models: [
          {
            name: "qwen3.5:4b",
            size_vram: 1024,
            expires_at: "2026-12-15T12:20:00Z",
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const runtimeDiagnostics = await aiEngine.getOllamaRuntimeDiagnostics();
  assert.deepEqual(runtimeEndpoints, [
    "http://127.0.0.1:11434/api/tags",
  ]);
  assert.equal(runtimeDiagnostics.status, "connected");
  assert.equal(runtimeDiagnostics.modelAvailable, true);
  assert.equal(runtimeDiagnostics.model, "qwen3.5:4b");
  assert.equal(runtimeDiagnostics.loaded, true);
  assert.match(runtimeDiagnostics.accelerator, /GPU VRAM allocated/);

  const plannerMetrics = [];
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    const actionSchemas = body.format.properties.actions.items.oneOf;
    assert.equal(body.format.properties.actions.maxItems, 1);
    assert.deepEqual(
      actionSchemas.map((schema) => schema.properties.action.enum[0]),
      ["chat", "answer", "ask_user", "search", "navigate", "back", "scroll", "click", "type", "select", "upload"],
    );
    assert.deepEqual(
      actionSchemas.find((schema) => schema.properties.action.enum[0] === "search").required,
      ["action", "query"],
    );
    assert.deepEqual(
      actionSchemas.find((schema) => schema.properties.action.enum[0] === "navigate").required,
      ["action", "url"],
    );
    assert.deepEqual(
      actionSchemas.find((schema) => schema.properties.action.enum[0] === "ask_user").required,
      ["action", "question"],
    );
    assert.deepEqual(
      actionSchemas.find((schema) => schema.properties.action.enum[0] === "type").required,
      ["action", "targetId", "value"],
    );
    assert.equal(
      actionSchemas.find((schema) => schema.properties.action.enum[0] === "type").properties.value.maxLength,
      500,
    );
    assert.deepEqual(
      actionSchemas.find((schema) => schema.properties.action.enum[0] === "click").required,
      ["action", "targetId"],
    );
    return new Response(
      `${JSON.stringify({
        model: "qwen3.5:4b",
        response: JSON.stringify({
          action: "click",
          targetId: 0,
          answer: "Open the Home link?",
        }),
        done: true,
        prompt_eval_count: 123,
        eval_count: 20,
        eval_duration: 1_000_000_000,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };
  const plan = await aiEngine.planBrowserAction("Open the Home link", {
    page: {
      elements: [{ id: 0, ref: "e1", kind: "link", label: "Home", href: "https://owned.test/", placeholder: "" }],
      text: '- link "Home" [ref=e1]',
    },
    onProgress: async (progress) => plannerMetrics.push(progress),
  });
  assert.deepEqual(plan.plan, {
    type: "click",
    targetId: 0,
    answer: "Open the Home link?",
  });
  assert(
    plannerMetrics.some(
      (progress) =>
        progress.state === "trace" &&
        progress.stage === "llm_generation" &&
        progress.phase === "metrics" &&
        progress.promptTokens === 123 &&
        progress.generatedTokens === 20,
    ),
  );

  const confirmedActionCalls = [];
  const confirmedActionPage = {
    url: "https://example.test/review",
    title: "Review changes",
    text: "Review the changes before publishing.",
    elements: [
      {
        id: 0,
        ref: "publish-ref",
        kind: "button",
        label: "Publish changes",
        href: "",
        placeholder: "",
      },
    ],
  };
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    return ollamaResponse(
      isTaskVerificationRequest(body)
        ? completedTaskVerification("The changes were published successfully.")
        : { action: "answer", answer: "No additional action is needed." },
    );
  };
  const confirmedActionResult = await aiEngine.runBrowserTask(
    "Publish the requested changes.",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => confirmedActionPage,
      executeAction: async ({ plan, target }) => {
        confirmedActionCalls.push({ plan, target });
        confirmedActionPage.text = "The changes were published successfully.";
        return {
          success: true,
          description: "Published the changes.",
        };
      },
      requestUserApproval: async () => true,
      confirmedPendingAction: {
        action_id: "confirmed-publish",
        confirmation_status: "confirmed",
        plan: {
          type: "click",
          targetId: 99,
          answer: "Publish these changes.",
        },
        target: {
          kind: "button",
          label: "Publish changes",
          ref: "publish-ref",
          href: "",
          placeholder: "",
        },
        pageUrl: confirmedActionPage.url,
        arguments: { targetId: 99 },
      },
      maxSteps: 1,
    },
  );
  assert.equal(confirmedActionCalls.length, 1);
  assert.equal(confirmedActionCalls[0].plan.targetId, 0);
  assert.equal(confirmedActionCalls[0].target.ref, "publish-ref");
  assert.equal(confirmedActionResult.taskState, "COMPLETED");

  let staleConfirmedActionCalls = 0;
  const staleConfirmedActionResult = await aiEngine.runBrowserTask(
    "Publish the requested changes.",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => ({
        ...confirmedActionPage,
        url: "https://example.test/changed",
      }),
      executeAction: async () => {
        staleConfirmedActionCalls += 1;
        return { success: true };
      },
      confirmedPendingAction: {
        action_id: "stale-confirmed-publish",
        confirmation_status: "confirmed",
        plan: { type: "click", targetId: 0 },
        target: confirmedActionPage.elements[0],
        pageUrl: confirmedActionPage.url,
      },
      maxSteps: 1,
    },
  );
  assert.equal(staleConfirmedActionCalls, 0);
  assert.equal(staleConfirmedActionResult.taskState, "NEEDS_USER_INPUT");

  let destinationResolutionCalls = 0;
  const destinationResolutionProgress = [];
  globalThis.fetch = async (_url, request) => {
    destinationResolutionCalls += 1;
    assert(isDestinationNameRequest(JSON.parse(request.body)));
    return ollamaDestinationNameResponse(
      "Sample Shop",
      "high",
      "https://www.sampleshop.com/",
    );
  };
  const namedWebsiteNavigation = await aiEngine.planBrowserAction(
    "visit the sample shop, then find a travel mug",
    {
      page: {
        url: "https://example.test/",
        title: "Example",
        text: "Example page",
        elements: [],
      },
      onProgress: async (progress) =>
        destinationResolutionProgress.push(progress),
    },
  );
  assert.equal(destinationResolutionCalls, 1);
  assert.equal(namedWebsiteNavigation.plan.type, "navigate");
  assert.equal(namedWebsiteNavigation.plan.url, "https://sampleshop.com/");
  assert.equal(
    namedWebsiteNavigation.plan.destinationResolution.stage,
    "destination",
  );
  assert(
    destinationResolutionProgress.some(
      ({ state }) => state === "planner_deterministic",
    ),
  );
  globalThis.fetch = async (_url, request) => {
    assert(isDestinationNameRequest(JSON.parse(request.body)));
    return ollamaDestinationNameResponse(
      "Sample Portal",
      "high",
      "https://www.sampleportal.com/",
    );
  };
  const directSemanticDestination = await aiEngine.planBrowserAction(
    "Open Sample Portal",
    { page: { url: "https://unrelated.example/", elements: [] } },
  );
  assert.equal(
    directSemanticDestination.plan.url,
    "https://sampleportal.com/",
  );
  assert.equal(
    directSemanticDestination.plan.destinationResolution.stage,
    "destination",
  );

  globalThis.fetch = async (_url, request) => {
    assert(isDestinationNameRequest(JSON.parse(request.body)));
    return ollamaDestinationNameResponse(
      "Sample Portal",
      "high",
      "https://sampleportal.attacker.example/",
    );
  };
  const rejectedSemanticDestination = await aiEngine.planBrowserAction(
    "Open Sample Portal",
    { page: { url: "https://unrelated.example/", elements: [] } },
  );
  assert.equal(
    rejectedSemanticDestination.plan.destinationResolution.stage,
    "lookup",
    "A candidate URL that does not match the canonical name must not be navigated directly.",
  );
  globalThis.fetch = async (_url, request) => {
    assert(isDestinationNameRequest(JSON.parse(request.body)));
    return ollamaDestinationNameResponse(
      "Flipkart",
      "high",
      "https://www.flipkart.com/",
    );
  };
  const namedDestinationFromTask = await aiEngine.planBrowserAction(
    "Buy iPhone 18 Pro in Flipkart.",
    {
      page: {
        url: "https://example.com/",
        title: "Example Domain",
        elements: [],
      },
    },
  );
  assert.equal(
    namedDestinationFromTask.plan.url,
    "https://flipkart.com/",
  );
  assert.equal(
    namedDestinationFromTask.plan.destinationResolution.name,
    "flipkart",
  );
  assert.equal(
    namedDestinationFromTask.plan.destinationResolution.canonicalName,
    "Flipkart",
  );
  assert.equal(
    namedDestinationFromTask.plan.destinationResolution.stage,
    "destination",
  );

  globalThis.fetch = async () => {
    throw new Error("Native site search should not use the external search engine.");
  };
  const nativeSiteSearch = await aiEngine.planBrowserAction(
    "Buy iPhone 18 Pro in Flipkart.",
    {
      page: {
        url: "https://www.flipkart.com/",
        title: "Flipkart",
        elements: [
          { id: 0, kind: "input", label: "Search for products" },
          { id: 1, kind: "button", label: "Search" },
        ],
      },
      completedActions: [
        {
          action: "navigate",
          destinationUrl: "https://flipkart.com/",
          confirmedUrl: "https://www.flipkart.com/",
          destinationResolution: {
            name: "flipkart",
            canonicalName: "Flipkart",
            stage: "destination",
          },
        },
      ],
    },
  );
  assert.equal(nativeSiteSearch.plan.type, "type");
  assert.equal(nativeSiteSearch.plan.value, "iPhone 18 Pro");

  const nativeSiteSearchSubmit = await aiEngine.planBrowserAction(
    "Buy iPhone 18 Pro in Flipkart.",
    {
      page: {
        url: "https://www.flipkart.com/",
        title: "Flipkart",
        elements: [
          { id: 0, kind: "input", label: "Search for products" },
          { id: 1, kind: "button", label: "Search" },
        ],
      },
      completedActions: [
        {
          action: "type",
          target: "Search for products",
          value: "iPhone 18 Pro",
          url: "https://www.flipkart.com/",
        },
      ],
    },
  );
  assert.equal(nativeSiteSearchSubmit.plan.type, "click");
  assert.equal(nativeSiteSearchSubmit.plan.targetId, 1);

  let misspelledDestinationPrompt = "";
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    assert(isDestinationNameRequest(body));
    misspelledDestinationPrompt = getRequestPrompt(body);
    return ollamaDestinationNameResponse(
      "Flipkart",
      "high",
      "https://www.flipkart.com/",
    );
  };
  const misspelledDestination = await aiEngine.planBrowserAction(
    "Buy iPhone 18 from Flipcart",
    { page: { url: "https://example.com/", elements: [] } },
  );
  assert.equal(
    misspelledDestination.plan.url,
    "https://flipkart.com/",
  );
  assert.equal(
    misspelledDestination.plan.destinationResolution.name,
    "flipcart",
  );
  assert.equal(
    misspelledDestination.plan.destinationResolution.canonicalName,
    "Flipkart",
  );
  globalThis.fetch = async (_url, request) => {
    assert(isDestinationNameRequest(JSON.parse(request.body)));
    return ollamaDestinationNameResponse(
      "Sample Portal",
      "high",
      "https://sampleportal.com/",
    );
  };
  const unavailableNamedDestination = await aiEngine.planBrowserAction(
    "Open Sample Portal",
    {
      page: { url: "https://unrelated.example/", elements: [] },
      navigationFailures: [
        {
          url: "https://sampleportal.com/",
          category: "network",
          retryable: false,
        },
        {
          url: "https://sampleportal.com/",
          category: "network",
          retryable: false,
        },
      ],
    },
  );
  assert.equal(unavailableNamedDestination.plan.type, "ask_user");
  assert.match(unavailableNamedDestination.plan.question, /couldn't reach/i);

  assert.match(
    misspelledDestinationPrompt,
    /return its canonical public name instead of repeating the typo/i,
  );
  assert.match(
    misspelledDestinationPrompt,
    /independently of the current browser page/i,
  );

  let typoResolutionModelCalls = 0;
  globalThis.fetch = async () => {
    typoResolutionModelCalls += 1;
    throw new Error("Destination lookup recovery should not call Ollama.");
  };
  const broaderConfiguredSearch = await aiEngine.planBrowserAction(
    "Buy iPhone 18 from Flipcart",
    {
      page: {
        url: "https://www.google.com/sorry/index",
        title: "Sorry",
        text: "Your search did not match any documents.",
        elements: [],
      },
      searchEngineId: "google",
      completedActions: [
        {
          action: "navigate",
          destinationUrl:
            "https://www.google.com/search?q=flipcart%20official%20website",
          confirmedUrl:
            "https://www.google.com/search?q=flipcart%20official%20website",
          destinationResolution: {
            name: "flipcart",
            canonicalName: "Flipkart",
            query: "Flipkart official website",
            stage: "lookup",
            semanticResolved: true,
          },
        },
      ],
    },
  );
  assert.equal(
    broaderConfiguredSearch.plan.url,
    "https://www.google.com/search?q=Flipkart",
  );
  assert.equal(typoResolutionModelCalls, 0);

  const fuzzyDestinationMatch = await aiEngine.planBrowserAction(
    "Buy iPhone 18 from Flipcart",
    {
      page: {
        url: "https://www.google.com/search?q=Flipkart",
        title: "Search results",
        elements: [
          {
            id: 0,
            kind: "link",
            label: "Flipkart Online Shopping",
            href: "https://www.flipkart.com/",
          },
          {
            id: 1,
            kind: "link",
            label: "Example result",
            href: "https://example.com/",
          },
        ],
      },
      completedActions: [
        {
          action: "navigate",
          destinationUrl:
            "https://www.google.com/search?q=flipcart%20official%20website",
          confirmedUrl:
            "https://www.google.com/search?q=flipcart%20official%20website",
          destinationResolution: {
            name: "flipcart",
            canonicalName: "Flipkart",
            query: "Flipkart official website",
            stage: "lookup",
            semanticResolved: true,
          },
        },
        {
          action: "navigate",
          destinationUrl: "https://www.google.com/search?q=Flipkart",
          confirmedUrl: "https://www.google.com/search?q=Flipkart",
          destinationResolution: {
            name: "flipcart",
            canonicalName: "Flipkart",
            query: "Flipkart",
            stage: "lookup",
            semanticResolved: true,
            semanticRetry: true,
          },
        },
      ],
    },
  );
  assert.equal(fuzzyDestinationMatch.plan.url, "https://www.flipkart.com/");
  assert.equal(
    fuzzyDestinationMatch.plan.destinationResolution.stage,
    "destination",
  );
  assert.equal(typoResolutionModelCalls, 0);

  let ambiguousFuzzyPlannerCalls = 0;
  globalThis.fetch = async (_url, request) => {
    ambiguousFuzzyPlannerCalls += 1;
    assert(!isDestinationNameRequest(JSON.parse(request.body)));
    return ollamaChatResponse({
      action: "ask_user",
      question: "Which matching destination do you mean?",
    });
  };
  const nearMatchDestinationReview = await aiEngine.planBrowserAction(
    "Open Flipcart",
    {
      page: {
        url: "https://www.google.com/search?q=Flipkart%20official%20website",
        title: "Search results",
        elements: [
          {
            id: 0,
            kind: "link",
            label: "Flipkard",
            href: "https://flipkard.example/",
          },
        ],
      },
      completedActions: [
        {
          action: "navigate",
          destinationUrl:
            "https://www.google.com/search?q=Flipkart%20official%20website",
          confirmedUrl:
            "https://www.google.com/search?q=Flipkart%20official%20website",
          destinationResolution: {
            name: "flipcart",
            canonicalName: "Flipkart",
            query: "Flipkart official website",
            stage: "lookup",
            semanticResolved: true,
          },
        },
      ],
    },
  );
  assert.equal(nearMatchDestinationReview.plan.type, "ask_user");
  assert.equal(ambiguousFuzzyPlannerCalls, 1);
  assert.equal(typoResolutionModelCalls, 0);

  const deterministicProgress = [];
  globalThis.fetch = async () => {
    throw new Error("An explicit navigation URL should not call Ollama.");
  };
  const explicitNavigation = await aiEngine.planBrowserAction(
    "Go to https://docs.example.test/guide",
    {
      page: { url: "about:blank", elements: [] },
      onProgress: async (progress) => deterministicProgress.push(progress),
    },
  );
  assert.deepEqual(explicitNavigation.plan, {
    type: "navigate",
    url: "https://docs.example.test/guide",
    answer: "Navigate to docs.example.test.",
  });
  assert(
    deterministicProgress.some(
      ({ state }) => state === "planner_deterministic",
    ),
  );

  const protocolLessNavigation = await aiEngine.planBrowserAction(
    "Go to docs.example.test/guide",
    { page: { url: "https://unrelated.example/", elements: [] } },
  );
  assert.equal(
    protocolLessNavigation.plan.url,
    "https://docs.example.test/guide",
  );
  assert.equal(protocolLessNavigation.model, "qwen3.5:4b");

  globalThis.fetch = async (_url, request) => {
    assert(isDestinationNameRequest(JSON.parse(request.body)));
    return ollamaDestinationNameResponse("Northstar");
  };
  const configuredSearchNavigation = await aiEngine.planBrowserAction(
    "Open Northstar",
    {
      page: { url: "https://unrelated.example/", elements: [] },
      searchEngineId: "duckduckgo",
    },
  );
  assert.equal(
    configuredSearchNavigation.plan.url,
    "https://duckduckgo.com/?q=Northstar%20official%20website",
  );

  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    assert(
      body.format?.properties?.actions?.items?.oneOf?.some(
        (schema) => schema.properties.action.enum[0] === "search",
      ),
      "The planner schema should expose search-engine discovery without requiring a URL.",
    );
    return ollamaChatResponse({
      action: "search",
      query: "compare public guidance for native plant care",
    });
  };
  const discoveredSearchNavigation = await aiEngine.planBrowserAction(
    "Compare public guidance for native plant care",
    {
      page: {
        url: "https://unrelated.example/",
        title: "Unrelated page",
        text: "This page is unrelated to the request.",
        elements: [],
      },
      searchEngineId: "bing",
    },
  );
  assert.equal(discoveredSearchNavigation.plan.type, "navigate");
  assert.equal(
    discoveredSearchNavigation.plan.url,
    "https://www.bing.com/search?q=compare%20public%20guidance%20for%20native%20plant%20care",
  );
  assert.equal(
    discoveredSearchNavigation.plan.searchQuery,
    "compare public guidance for native plant care",
  );

  globalThis.fetch = async () =>
    ollamaChatResponse({
      action: "ask_user",
      question: "What website URL would you like me to use?",
    });
  const missingUrlDiscovery = await aiEngine.planBrowserAction(
    "Research public guidance on maintaining native plants",
    {
      page: {
        url: "https://unrelated.example/",
        title: "Unrelated page",
        text: "No information relevant to the request.",
        elements: [],
      },
      searchEngineId: "duckduckgo",
    },
  );
  assert.equal(
    missingUrlDiscovery.plan.url,
    "https://duckduckgo.com/?q=Research%20public%20guidance%20on%20maintaining%20native%20plants",
    "A clear research task should use the configured search engine instead of asking the user for a URL.",
  );

  let discoveredTaskPage = {
    url: "https://unrelated.example/",
    title: "Unrelated page",
    text: "No relevant information is visible.",
    elements: [],
  };
  const discoveredTaskPrompts = [];
  let discoveredTaskPlannerCalls = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    const prompt = getRequestPrompt(body);
    discoveredTaskPrompts.push(prompt);
    if (isTaskVerificationRequest(body)) {
      assert.match(prompt, /City bicycle services search results/);
      return ollamaChatResponse(
        completedTaskVerification("City bicycle services search results"),
      );
    }
    discoveredTaskPlannerCalls += 1;
    return ollamaChatResponse(
      discoveredTaskPlannerCalls === 1
        ? {
            action: "search",
            query: "city bicycle services information",
          }
        : {
            action: "answer",
            answer: "The observed page contains city bicycle services results.",
          },
    );
  };
  const discoveredTask = await aiEngine.runBrowserTask(
    "Find public information about city bicycle services",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => structuredClone(discoveredTaskPage),
      executeAction: async ({ plan }) => {
        assert.equal(plan.type, "navigate");
        discoveredTaskPage = {
          url: plan.url,
          title: "Search results",
          text: "City bicycle services search results",
          elements: [
            {
              id: 0,
              kind: "link",
              label: "City bicycle services information",
              href: "https://city.example/bicycle-services",
            },
          ],
        };
        return {
          success: true,
          description: "Opened the configured search results.",
        };
      },
    },
  );
  assert.equal(discoveredTask.taskState, "COMPLETED");
  assert.equal(discoveredTask.actions.length, 1);
  assert.equal(
    discoveredTask.actions[0].confirmedUrl,
    "https://www.google.com/search?q=city%20bicycle%20services%20information",
  );
  assert(
    discoveredTaskPrompts.some((prompt) =>
      prompt.includes("City bicycle services search results"),
    ),
    "The planner and verifier should receive fresh evidence after search navigation.",
  );

  let ambiguousDestinationCalls = 0;
  let ambiguousDestinationPrompt = "";
  globalThis.fetch = async (_url, request) => {
    ambiguousDestinationCalls += 1;
    ambiguousDestinationPrompt = getRequestPrompt(JSON.parse(request.body));
    return ollamaChatResponse({
      action: "ask_user",
      question: "Which Northstar result do you mean?",
    });
  };
  const ambiguousDestination = await aiEngine.planBrowserAction(
    "Open Northstar",
    {
      page: {
        url: "https://www.google.com/search?q=northstar%20official%20website",
        title: "Northstar official website - Search",
        text: "Several unrelated organizations use the Northstar name.",
        elements: [
          { id: 0, kind: "link", label: "Northstar Health", href: "https://health.example/" },
          { id: 1, kind: "link", label: "Northstar Software", href: "https://software.example/" },
        ],
      },
      completedActions: [
        {
          action: "navigate",
          destinationUrl:
            "https://www.google.com/search?q=northstar%20official%20website",
          confirmedUrl:
            "https://www.google.com/search?q=northstar%20official%20website",
          destinationResolution: {
            name: "northstar",
            query: "northstar official website",
            stage: "lookup",
          },
        },
      ],
    },
  );
  assert.equal(ambiguousDestinationCalls, 1);
  assert.equal(ambiguousDestination.plan.type, "ask_user");
  assert.match(ambiguousDestinationPrompt, /User request:\s+Open Northstar/);
  assert.match(ambiguousDestinationPrompt, /Northstar Health/);
  assert.match(ambiguousDestinationPrompt, /Northstar Software/);

  let hallucinatedDestinationAttempts = 0;
  let hallucinatedDestinationPrompt = "";
  globalThis.fetch = async (_url, request) => {
    hallucinatedDestinationAttempts += 1;
    if (hallucinatedDestinationAttempts === 2) {
      hallucinatedDestinationPrompt = getRequestPrompt(JSON.parse(request.body));
    }
    return ollamaResponse(
      hallucinatedDestinationAttempts === 1
        ? {
            action: "navigate",
            url: "https://not-listed.example/",
            answer: "Open the matching result.",
          }
        : {
            action: "ask_user",
            question: "Which visible Northstar result do you mean?",
          },
    );
  };
  const hallucinatedDestination = await aiEngine.planBrowserAction(
    "Open Northstar",
    {
      page: {
        url: "https://search-proxy.example/results?q=northstar",
        title: "Search results",
        elements: [
          {
            id: 0,
            kind: "link",
            label: "Other result",
            href: "https://other.example/",
          },
        ],
      },
      completedActions: [
        {
          action: "navigate",
          destinationUrl:
            "https://www.google.com/search?q=northstar%20official%20website",
          confirmedUrl:
            "https://www.google.com/search?q=northstar%20official%20website",
          destinationResolution: {
            name: "northstar",
            query: "northstar official website",
            stage: "lookup",
          },
        },
      ],
    },
  );
  assert.equal(hallucinatedDestinationAttempts, 2);
  assert.equal(hallucinatedDestination.plan.type, "ask_user");
  assert.match(hallucinatedDestinationPrompt, /visible search-result link/);
  assert.match(hallucinatedDestinationPrompt, /Task: Open Northstar/);

  globalThis.fetch = async () => {
    throw new Error("An invalid URL should not call Ollama.");
  };
  const invalidUrlNavigation = await aiEngine.planBrowserAction(
    "Open https://",
    { page: { url: "https://unrelated.example/", elements: [] } },
  );
  assert.equal(invalidUrlNavigation.plan.type, "ask_user");

  globalThis.fetch = async (_url, request) =>
    ollamaResponse({
      action: "scroll",
      direction: "down",
      pixels: 300,
      answer: "Continue on the current page.",
    });
  const continueCurrentPage = await aiEngine.planBrowserAction(
    "Continue on this website and review the page",
    {
      page: {
        url: "https://unrelated.example/",
        title: "Current application",
        elements: [],
      },
    },
  );
  assert.equal(continueCurrentPage.plan.type, "scroll");
  const noDestination = await aiEngine.planBrowserAction(
    "Review the visible page",
    {
      page: {
        url: "https://unrelated.example/",
        title: "Current application",
        elements: [],
      },
    },
  );
  assert.equal(noDestination.plan.type, "scroll");

  globalThis.fetch = async () => {
    throw new Error("A completed search entry should not need another model call.");
  };
  const deterministicSearchSubmit = await aiEngine.planBrowserAction(
    "go to the sample store website, buy a ceramic mug",
    {
      page: {
        url: "https://sample-store.example/",
        title: "Sample Store",
        elements: [
          { id: 0, kind: "input", label: "Search products" },
          { id: 1, kind: "button", label: "Search" },
        ],
      },
      completedActions: [
        {
          action: "type",
          target: "Search products",
          value: "ceramic mug",
          url: "https://sample-store.example/",
        },
      ],
      onProgress: async (progress) =>
        deterministicProgress.push(progress),
    },
  );
  assert.deepEqual(deterministicSearchSubmit.plan, {
    type: "click",
    targetId: 1,
    answer: "Submit the search for ceramic mug.",
  });

  globalThis.fetch = async () =>
    ollamaResponse({
      action: "type",
      targetId: 0,
      value: "Please search for the ceramic mug on this website.",
    });
  const normalizedSearchText = await aiEngine.planBrowserAction(
    "go to the sample store website, buy a ceramic mug",
    {
      page: {
        url: "https://sample-store.example/",
        title: "Sample Store",
        elements: [
          { id: 0, kind: "input", label: "Search products" },
        ],
      },
    },
  );
  assert.equal(normalizedSearchText.plan.value, "ceramic mug");

  let searchTaskPlannerCalls = 0;
  const searchTaskExecutions = [];
  let searchTaskPage = {
    url: "https://sample-store.example/",
    title: "Sample Store",
    text: "Sample Store home page",
    elements: [
      { id: 0, kind: "input", label: "Search products" },
      { id: 1, kind: "button", label: "Search" },
    ],
  };
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      return ollamaResponse(
        completedTaskVerification(
          "Results for ceramic mug",
          "The requested search results are open.",
        ),
      );
    }
    searchTaskPlannerCalls += 1;
    return ollamaResponse(
      searchTaskPlannerCalls === 1
        ? {
            action: "type",
            targetId: 0,
            value: "ceramic mug with unrelated explanation",
          }
        : {
            action: "answer",
            answer: "The ceramic mug search results are visible.",
          },
    );
  };
  const searchTask = await aiEngine.runBrowserTask(
    "go to the sample store website, buy a ceramic mug",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getCurrentPageUrl: () => searchTaskPage.url,
      getPageSnapshot: async () => searchTaskPage,
      executeAction: async ({ plan, target }) => {
        searchTaskExecutions.push({ plan, target });
        if (plan.type === "click") {
          searchTaskPage = {
            ...searchTaskPage,
            url: "https://sample-store.example/search?q=ceramic+mug",
            title: "Search results",
            text: "Results for ceramic mug",
            elements: [],
          };
        }
        return {
          success: true,
          description:
            plan.type === "type"
              ? "Entered the search query."
              : "Submitted the search.",
        };
      },
    },
  );
  assert.equal(searchTask.success, false);
  assert.equal(searchTask.taskState, "PARTIALLY_COMPLETED");
  assert.match(searchTask.reply, /couldn't verify|final state/i);
  assert.equal(searchTaskPlannerCalls, 3);
  assert.deepEqual(
    searchTaskExecutions.map(({ plan }) => plan.type),
    ["type", "click"],
  );
  assert.equal(searchTaskExecutions[0].plan.value, "ceramic mug");
  assert.equal(searchTask.actions[0].value, "ceramic mug");

  let textRepairAttempts = 0;
  const textRepairProgress = [];
  globalThis.fetch = async (_url, request) => {
    textRepairAttempts += 1;
    const body = JSON.parse(request.body);
    if (textRepairAttempts === 2) {
      assert.match(getRequestPrompt(body), /Validation error to correct/);
      assert.match(getRequestPrompt(body), /Previous invalid response/);
      assert.equal(body.messages[0].images, undefined);
      return ollamaResponse({
        action: "type",
        targetId: 0,
        value: "Call supplier tomorrow",
        answer: "Enter the note.",
      });
    }
    return ollamaResponse({
      action: "type",
      targetId: 0,
      value: "x".repeat(501),
      answer: "Enter the note.",
    });
  };
  const repairedTextEntry = await aiEngine.planBrowserAction(
    "Enter a short note in the comment field",
    {
      page: {
        url: "https://www.amazon.com/",
        title: "Amazon",
        text: "Amazon home page",
        elements: [
          {
            id: 0,
            kind: "input",
          label: "Comment",
          placeholder: "Add a note",
          },
        ],
      },
      onProgress: async (progress) => textRepairProgress.push(progress),
    },
  );
  assert.equal(textRepairAttempts, 2);
  assert.deepEqual(repairedTextEntry.plan, {
    type: "type",
    targetId: 0,
    value: "Call supplier tomorrow",
    answer: "Enter the note.",
  });
  assert(textRepairProgress.some(({ state }) => state === "planner_retry"));

  let invalidTextFallbackAttempts = 0;
  const invalidTextFallbackProgress = [];
  globalThis.fetch = async (_url, request) => {
    invalidTextFallbackAttempts += 1;
    return ollamaResponse({
      action: "type",
      targetId: 0,
      value: " ".repeat(501),
      answer: "Enter the requested product.",
    });
  };
  const taskDerivedSearchFallback = await aiEngine.planBrowserAction(
    "go to the sample store website, buy a ceramic mug",
    {
      page: {
        url: "https://sample-store.example/",
        title: "Sample Store",
        text: "Sample Store home page",
        elements: [
          {
            id: 0,
            kind: "input",
            label: "Search products",
            placeholder: "",
          },
        ],
      },
      onProgress: async (progress) =>
        invalidTextFallbackProgress.push(progress),
    },
  );
  assert.equal(invalidTextFallbackAttempts, 0);
  assert.deepEqual(taskDerivedSearchFallback.plan, {
    type: "type",
    targetId: 0,
    value: "ceramic mug",
    answer: "Search for ceramic mug in the visible search field.",
  });
  assert(
    invalidTextFallbackProgress.some(
      ({ message }) => /exact requested query/i.test(message || ""),
    ),
  );

  const visualScreenshotDataUrl = "data:image/png;base64,iVBORw0KGgo=";
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    assert.deepEqual(body.messages[0].images, ["iVBORw0KGgo="]);
    return ollamaResponse({
      action: "answer",
      answer: "The screenshot shows a product search page.",
    });
  };
  const visualContextPlan = await aiEngine.planBrowserAction(
    "What is shown on this page?",
    {
      page: {
        url: "https://shop.example/",
        text: "",
        elements: [],
      },
      visionImageDataUrl: visualScreenshotDataUrl,
    },
  );
  assert.equal(visualContextPlan.plan.type, "answer");

  let unsupportedImageAttempts = 0;
  const visualFallbackProgress = [];
  globalThis.fetch = async (_url, request) => {
    unsupportedImageAttempts += 1;
    const body = JSON.parse(request.body);
    if (unsupportedImageAttempts === 1) {
      assert.deepEqual(body.messages[0].images, ["iVBORw0KGgo="]);
      return new Response(
        JSON.stringify({ error: "This model does not support images." }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }
    assert.equal(body.messages[0].images, undefined);
    return ollamaResponse({
      action: "answer",
      answer: "The page text is available.",
    });
  };
  const textOnlyVisionFallback = await aiEngine.planBrowserAction(
    "Describe this page",
    {
      page: {
        url: "https://shop.example/",
        text: "Visible page text",
        elements: [],
      },
      visionImageDataUrl: visualScreenshotDataUrl,
      onProgress: async (progress) => visualFallbackProgress.push(progress),
    },
  );
  assert.equal(unsupportedImageAttempts, 2);
  assert.equal(textOnlyVisionFallback.plan.type, "answer");
  assert(
    visualFallbackProgress.some(
      ({ message }) => /rejected screenshot input/i.test(message || ""),
    ),
  );

  const taskScreenshotPage = {
    url: "https://shop.example/",
    title: "Shop",
    text: "",
    elements: [],
    visionImageDataUrl: visualScreenshotDataUrl,
  };
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    assert.deepEqual(body.messages[0].images, ["iVBORw0KGgo="]);
    return ollamaResponse({
      action: "chat",
      answer: "I can read the page screenshot.",
    });
  };
  const screenshotTaskResult = await aiEngine.runBrowserTask(
    "hi",
    {
      getPageSnapshot: async () => taskScreenshotPage,
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      executeAction: async () => {
        throw new Error("A chat response must not execute a browser action.");
      },
    },
  );
  assert.equal(screenshotTaskResult.success, true);
  assert.equal(
    Object.hasOwn(taskScreenshotPage, "visionImageDataUrl"),
    false,
  );

  let boundedPlannerPrompt = "";
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    boundedPlannerPrompt = getRequestPrompt(body);
    assert.deepEqual(body.messages, [
      { role: "user", content: boundedPlannerPrompt },
    ]);
    assert.equal(body.think, false);
    assert.equal(body.stream, false);
    assert.equal(body.options.num_predict, 160);
    assert.equal(body.options.num_ctx, 4096);
    return new Response(
      `${JSON.stringify({
        response: JSON.stringify({
          action: "answer",
          answer: "The current controls do not identify a safe target.",
        }),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };
  await aiEngine.planBrowserAction("Find a matching product", {
    page: {
      url: "https://shop.example/search",
      text: "page content ".repeat(1000),
      elements: Array.from({ length: 80 }, (_, id) => ({
        id,
        kind: "link",
        label: `Product result ${id} ${"label ".repeat(20)}`,
        href: `https://shop.example/product/${id}?session=${"secret-query-".repeat(100)}`,
        placeholder: "placeholder ".repeat(20),
      })),
    },
    conversationHistory: Array.from({ length: 8 }, (_, index) => ({
      role: index % 2 ? "assistant" : "user",
      content: "previous context ".repeat(100),
    })),
  });
  const promptControls = JSON.parse(
    boundedPlannerPrompt.match(/Page elements:\n([\s\S]*?)\n\nPage text:/)[1],
  );
  assert.equal(promptControls.length, 32);
  assert(boundedPlannerPrompt.length < 22000);
  assert.doesNotMatch(boundedPlannerPrompt, /secret-query/);
  assert(
    promptControls.every(
      (control) =>
        control.label.length <= 64 &&
        (!control.href || control.href.length <= 140),
    ),
  );

  let pageReferencePrompt = "";
  globalThis.fetch = async (_url, request) => {
    pageReferencePrompt = getRequestPrompt(JSON.parse(request.body));
    return new Response(
      `${JSON.stringify({
        response: JSON.stringify({
          action: "click",
          targetId: "e1",
          answer: "Open the Home link?",
        }),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };
  const mcpReferencePlan = await aiEngine.planBrowserAction(
    "Open the Home link",
    {
      page: {
        elements: [{ id: 0, ref: "e1", kind: "link", label: "Home" }],
        text: '- link "Home" [ref=e1]',
      },
    },
  );
  assert.equal(mcpReferencePlan.plan.targetId, 0);
  assert.doesNotMatch(pageReferencePrompt, /\[ref=e1\]/);
  assert.match(pageReferencePrompt, /never use Playwright refs/);

  globalThis.fetch = async () =>
    new Response(
      `${JSON.stringify({
        response: JSON.stringify({
          action: "click",
          targetId: "0",
          answer: "Open the Home link?",
        }),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  const stringReferencePlan = await aiEngine.planBrowserAction(
    "Open the Home link",
    {
      page: {
        elements: [
          { id: 0, kind: "link", label: "Home" },
          { id: 1, kind: "link", label: "Orders" },
        ],
      },
    },
  );
  assert.equal(stringReferencePlan.plan.targetId, 0);

  globalThis.fetch = async () =>
    new Response(
      `${JSON.stringify({
        response: JSON.stringify({
          action: "type",
          targetId: "Search Amazon",
          value: "iphone 18",
          answer: "Search for the requested item.",
        }),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  const uniqueControlPlan = await aiEngine.planBrowserAction(
    "Enter the requested phrase in the visible text field",
    {
      page: {
        elements: [{ id: 0, kind: "input", label: "Search Amazon" }],
      },
    },
  );
  assert.equal(uniqueControlPlan.plan.targetId, 0);

  let invalidReferenceCalls = 0;
  let repairPrompt = "";
  globalThis.fetch = async (_url, request) => {
    invalidReferenceCalls += 1;
    const body = JSON.parse(request.body);
    if (invalidReferenceCalls === 1) {
      return new Response(
        `${JSON.stringify({
          response: JSON.stringify({
            action: "click",
            targetId: 7,
            answer: "Open the Home link?",
          }),
          done: true,
        })}\n`,
        { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
      );
    }
    repairPrompt = getRequestPrompt(body);
    return new Response(
      `${JSON.stringify({
        response: JSON.stringify({
          action: "click",
          targetId: 0,
          answer: "Open the Home link?",
        }),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };
  const repairedReferencePlan = await aiEngine.planBrowserAction(
    "Open the Home link",
    {
      page: {
        elements: [
          { id: 0, kind: "link", label: "Home" },
          { id: 1, kind: "link", label: "Orders" },
        ],
      },
    },
  );
  assert.equal(invalidReferenceCalls, 2);
  assert.match(repairPrompt, /Available controls/);
  assert.equal(repairedReferencePlan.plan.targetId, 0);

  const savedWarn = console.warn;
  const savedLog = console.log;
  const plannerWarnings = [];
  console.warn = (...args) => plannerWarnings.push(args);
  console.log = () => {};
  let debugPlannerCalls = 0;
  let debugRepairPrompt = "";
  globalThis.fetch = async (_url, request) => {
    debugPlannerCalls += 1;
    if (debugPlannerCalls === 2) {
      debugRepairPrompt = getRequestPrompt(JSON.parse(request.body));
    }
    return ollamaResponse(
      debugPlannerCalls === 1
        ? {
            action: "click",
            targetId: 7,
            password: "local-only-secret",
            card: "4111 1111 1111 1111",
          }
        : { action: "click", targetId: 0 },
    );
  };
  try {
    await aiEngine.planBrowserAction("Open the Home link", {
      page: {
        elements: [
          { id: 0, kind: "link", label: "Home" },
          { id: 1, kind: "link", label: "Orders" },
        ],
      },
      debug: true,
    });
  } finally {
    console.warn = savedWarn;
    console.log = savedLog;
  }
  assert.equal(plannerWarnings.length, 1);
  assert.equal(plannerWarnings[0][0], "[Browser Agent] Planner response rejected");
  assert.doesNotMatch(plannerWarnings[0][1].responsePreview, /local-only-secret/);
  assert.doesNotMatch(plannerWarnings[0][1].responsePreview, /4111 1111/);
  assert(plannerWarnings[0][1].responsePreview.length <= 800);
  assert.doesNotMatch(debugRepairPrompt, /local-only-secret|4111 1111/);

  let unsupportedActionCalls = 0;
  let unsupportedActionRepairPrompt = "";
  const unsupportedActionProgress = [];
  globalThis.fetch = async (_url, request) => {
    unsupportedActionCalls += 1;
    const body = JSON.parse(request.body);
    if (unsupportedActionCalls === 1) {
      return new Response(
        `${JSON.stringify({
          response: JSON.stringify({
            action: "search",
            targetId: 0,
            value: "iphone 18",
          }),
          done: true,
        })}\n`,
        { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
      );
    }
    unsupportedActionRepairPrompt = getRequestPrompt(body);
    return new Response(
      `${JSON.stringify({
        response: JSON.stringify({
          action: "click",
          targetId: 0,
          answer: "Open the Home link.",
        }),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };
  const repairedUnsupportedActionPlan = await aiEngine.planBrowserAction(
    "Open the Home link",
    {
      page: {
        elements: [{ id: 0, kind: "link", label: "Home", href: "https://home.example/" }],
      },
      onProgress: async (progress) => unsupportedActionProgress.push(progress),
    },
  );
  assert.equal(unsupportedActionCalls, 2);
  assert.match(unsupportedActionRepairPrompt, /Validation error to correct/i);
  assert.deepEqual(
    repairedUnsupportedActionPlan.plan,
    {
      type: "click",
      targetId: 0,
      answer: "Open the Home link.",
    },
  );
  assert(
    unsupportedActionProgress.some(
      ({ state }) => state === "planner_retry",
    ),
  );

  let taskPlanIndex = 0;
  let taskPageText = "";
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      return ollamaResponse(
        completedTaskVerification("Added to cart.", "The item is in your cart."),
      );
    }
    const response = taskPlanIndex++ === 0
      ? { action: "click", targetId: 0, answer: "Add it to the cart." }
      : { action: "answer", answer: "The cart action is complete." };
    return ollamaResponse(response);
  };
  const taskExecutions = [];
  const taskProgress = [];
  let successfulDomClickCaptureCount = 0;
  const task = await aiEngine.runBrowserTask("Add the item to the cart", {
    getRuntimeDiagnostics: healthyRuntimeDiagnostics,
    getPageSnapshot: async () => ({
      url: "https://shop.example/",
      text: taskPageText,
      elements: [{ id: 0, kind: "button", label: "Add to cart" }],
    }),
    executeAction: async (request) => {
      taskExecutions.push(request);
      taskPageText = "Added to cart.";
      return { success: true, description: "Added to cart." };
    },
    captureVisualClickEvidence: async () => {
      successfulDomClickCaptureCount += 1;
      throw new Error("Visual recovery must not run after a successful DOM click.");
    },
    clickVisualCoordinates: async () => {
      throw new Error("Visual coordinates must not be used after a successful DOM click.");
    },
    onProgress: async (progress) => taskProgress.push(progress),
  });
  assert.equal(task.success, true);
  assert.equal(task.taskState, "COMPLETED");
  assert.equal(task.reply, "The item is in your cart.");
  assert.equal(taskExecutions[0].plan.type, "click");
  assert.equal(taskExecutions[0].target.label, "Add to cart");
  assert.equal(taskExecutions[0].interactionStrategy, "dom");
  assert.equal(successfulDomClickCaptureCount, 0);
  assert.equal(task.actions[0].result, "Added to cart.");
  assert.deepEqual(
    taskProgress
      .filter(({ state }) => state === "task_state")
      .map(({ taskState }) => taskState),
    [
      "UNDERSTANDING",
      "PLANNING",
      "IN_PROGRESS",
      "PLANNING",
      "VERIFYING",
      "COMPLETED",
    ],
  );
  const completedTraceStages = taskProgress.filter(
    ({ state, phase }) => state === "trace" && phase === "completed",
  );
  for (const stage of [
    "page_snapshot",
    "planner",
    "llm_generation",
    "plan_validation",
    "page_revalidation",
    "tool_execution",
    "page_snapshot",
    "result_processing",
    "task_verification",
  ]) {
    assert(
      completedTraceStages.some((trace) => trace.stage === stage),
      `Missing completed execution trace for ${stage}`,
    );
  }
  assert(
    completedTraceStages.every(
      ({ elapsedMs }) => Number.isFinite(elapsedMs) && elapsedMs >= 0,
    ),
  );

  let visualClickPlanIndex = 0;
  let visualDomAttempts = 0;
  let visualCaptureCount = 0;
  let visualSnapshotCount = 0;
  let visualClickCoordinates = null;
  let visualCaptureAfterThreeFailures = false;
  let visualTargetModelCalls = 0;
  const visualInteractionMethods = [];
  const visualInteractionTargets = [];
  let visualPageText = "The menu is closed.";
  const visualClickProgress = [];
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      return ollamaChatResponse(
        completedTaskVerification("The menu is open."),
      );
    }
    if (body.format?.properties?.found) {
      visualTargetModelCalls += 1;
      return ollamaChatResponse({
        found: true,
        confidence: 0.96,
        x: 100,
        y: 50,
        width: 100,
        height: 40,
      });
    }
    if (
      body.format?.properties?.success &&
      body.format?.properties?.evidence
    ) {
      return ollamaChatResponse({
        success: true,
        confidence: 0.94,
        evidence: "The navigation menu is visibly open.",
      });
    }
    const response = visualClickPlanIndex++ === 0
      ? { action: "click", targetId: 0, answer: "Open the navigation menu." }
      : { action: "answer", answer: "The navigation menu is open." };
    return ollamaResponse(response);
  };
  const visualClickTask = await aiEngine.runBrowserTask(
    "Open the navigation menu",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => {
        visualSnapshotCount += 1;
        return {
          url: "https://example.test/",
          title: "Example",
          text: visualPageText,
          hasSensitiveControl: false,
          hasSensitivePaymentControl: false,
          elements: [],
          visionImageDataUrl: "data:image/jpeg;base64,QUJD",
        };
      },
      executeAction: async ({ interactionStrategy, target }) => {
        visualDomAttempts += 1;
        visualInteractionMethods.push(interactionStrategy);
        visualInteractionTargets.push(target.ref);
        throw new Error("The DOM click target could not be activated.");
      },
      captureVisualClickEvidence: async () => {
        visualCaptureCount += 1;
        visualCaptureAfterThreeFailures ||= visualDomAttempts === 3;
        return {
          screenshotDataUrl: `data:image/jpeg;base64,${visualCaptureCount === 1 ? "QUJD" : "REVG"}`,
          imageWidth: 1000,
          imageHeight: 500,
          lineCount: 1,
          lines: [
            {
              text: "Open menu",
              confidence: 95,
              bbox: { x0: 100, y0: 50, x1: 200, y1: 90 },
              words: [
                {
                  text: "Open",
                  confidence: 96,
                  bbox: { x0: 100, y0: 50, x1: 140, y1: 90 },
                },
                {
                  text: "menu",
                  confidence: 94,
                  bbox: { x0: 145, y0: 50, x1: 200, y1: 90 },
                },
              ],
            },
          ],
          url: "https://example.test/",
          viewport: { width: 500, height: 250 },
          scrollPosition: { x: 0, y: 0 },
          devicePixelRatio: 2,
          capturedAt: Date.now(),
          ocrDurationMs: 8,
        };
      },
      clickVisualCoordinates: async (coordinates) => {
        visualClickCoordinates = coordinates;
        visualPageText = "The menu is open.";
        return { success: true, description: "Clicked the visual target." };
      },
      onProgress: async (progress) => visualClickProgress.push(progress),
    },
  );
  assert.equal(visualClickTask.success, true);
  assert.equal(visualDomAttempts, 3);
  assert.equal(visualCaptureCount, 2);
  assert.equal(visualCaptureAfterThreeFailures, true);
  assert.deepEqual(
    visualInteractionMethods,
    ["dom", "dom-inspection", "accessibility"],
  );
  assert.deepEqual(visualInteractionTargets, ["v0", "v0", "v0"]);
  assert.equal(visualTargetModelCalls, 1);
  assert.equal(visualClickCoordinates.x, 75);
  assert.equal(visualClickCoordinates.y, 35);
  assert.deepEqual(visualClickCoordinates.expectedTarget, {
    kind: "button",
    label: "Visual-only button target",
  });
  const visualActionIds = new Set(
    visualClickProgress
      .filter(({ state }) => state === "visual_click_dom_attempt")
      .map(({ actionId }) => actionId),
  );
  assert.equal(visualActionIds.size, 1);
  assert(
    visualClickProgress.some(
      ({ state, ocrDurationMs, screenshotCapturedAt }) =>
        state === "visual_click_screenshot" &&
        ocrDurationMs === 8 &&
        Number.isFinite(screenshotCapturedAt),
    ),
  );
  assert(
    visualClickProgress.some(
      ({ state, detectedText, boundingBox, selectedStrategy }) =>
        state === "visual_click_target" &&
        detectedText?.toLowerCase() === "open menu" &&
        boundingBox?.x === 100 &&
        selectedStrategy === "vision-coordinate",
    ),
  );
  assert(
    visualClickProgress.some(
      ({ state, attempt }) =>
        state === "visual_click_dom_attempt" && attempt === 3,
    ),
  );
  assert(
    visualClickProgress.some(
      ({ state, success }) =>
        state === "visual_click_verification" && success === true,
    ),
  );

  let visualTypePlanIndex = 0;
  let visualTypeAttempts = 0;
  let visualTypeCaptureCount = 0;
  let visualTypePageText = "The search field is empty.";
  let visuallyEnteredText = "";
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      return ollamaChatResponse(
        completedTaskVerification(
          "Search products: recovery query",
          "The search query is entered.",
        ),
      );
    }
    if (body.format?.properties?.success && body.format?.properties?.evidence) {
      return ollamaChatResponse({
        success: true,
        confidence: 0.93,
        evidence: "The requested query is visible in the search field.",
      });
    }
    const response =
      visualTypePlanIndex++ === 0
        ? {
            action: "type",
            targetId: 0,
            value: "recovery query",
            answer: "Enter the requested query.",
          }
        : { action: "answer", answer: "The query is entered." };
    return ollamaResponse(response);
  };
  const visualTypeProgress = [];
  const visualTypeTask = await aiEngine.runBrowserTask(
    "Search for recovery query",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => ({
        url: "https://example.test/search",
        title: "Search",
        text: visualTypePageText,
        hasSensitiveControl: false,
        hasSensitivePaymentControl: false,
        elements: [
          { id: 0, ref: "e1", kind: "input", label: "Search products" },
        ],
      }),
      executeAction: async () => {
        visualTypeAttempts += 1;
        throw new Error("The search field could not be interacted with.");
      },
      captureVisualClickEvidence: async () => {
        visualTypeCaptureCount += 1;
        return {
          screenshotDataUrl: `data:image/jpeg;base64,${visualTypeCaptureCount === 1 ? "QUJD" : "REVG"}`,
          imageWidth: 400,
          imageHeight: 200,
          lineCount: 1,
          lines: [
            {
              text: "Search products",
              confidence: 96,
              bbox: { x0: 30, y0: 40, x1: 180, y1: 80 },
              words: [
                {
                  text: "Search",
                  confidence: 96,
                  bbox: { x0: 30, y0: 40, x1: 95, y1: 80 },
                },
                {
                  text: "products",
                  confidence: 96,
                  bbox: { x0: 100, y0: 40, x1: 180, y1: 80 },
                },
              ],
            },
          ],
          url: "https://example.test/search",
          viewport: { width: 400, height: 200 },
          scrollPosition: { x: 0, y: 0 },
          devicePixelRatio: 1,
          capturedAt: Date.now(),
          ocrDurationMs: 5,
        };
      },
      clickVisualCoordinates: async ({ expectedTarget }) => {
        assert.deepEqual(expectedTarget, {
          kind: "input",
          label: "Search products",
        });
        return { success: true };
      },
      typeVisualText: async ({ text }) => {
        visuallyEnteredText = text;
        visualTypePageText = `Search products: ${text}`;
        return { success: true, description: "Entered recovery text." };
      },
      onProgress: async (progress) => visualTypeProgress.push(progress),
    },
  );
  assert.equal(visualTypeTask.success, true);
  assert.equal(visualTypeAttempts, 3);
  assert.equal(visualTypeCaptureCount, 2);
  assert.equal(visuallyEnteredText, "recovery query");
  assert(
    visualTypeProgress.some(
      ({ state, success }) =>
        state === "visual_type_verification" && success === true,
    ),
  );

  process.env.BROWSER_INTERACTION_RETRY_LIMIT = "2";
  let ambiguousDomAttempts = 0;
  let ambiguousCoordinateClicks = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (body.format?.properties?.found) {
      return ollamaChatResponse({
        found: false,
        confidence: 0.42,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
      });
    }
    return ollamaResponse({
      action: "click",
      targetId: 0,
      answer: "Open the navigation menu.",
    });
  };
  const ambiguousVisualClick = await aiEngine.runBrowserTask(
    "Open the navigation menu",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => ({
        url: "https://example.test/",
        title: "Example",
        text: "The menu is closed.",
        hasSensitiveControl: false,
        elements: [
          { id: 0, ref: "e1", kind: "button", label: "Open menu" },
        ],
      }),
      executeAction: async ({ interactionStrategy }) => {
        ambiguousDomAttempts += 1;
        assert.notEqual(interactionStrategy, "accessibility");
        throw new Error("The DOM click target could not be activated.");
      },
      captureVisualClickEvidence: async () => ({
        screenshotDataUrl: "data:image/jpeg;base64,QUJD",
        imageWidth: 1000,
        imageHeight: 500,
        lineCount: 2,
        lines: [
          {
            text: "Open menu",
            confidence: 96,
            bbox: { x0: 100, y0: 50, x1: 200, y1: 90 },
            words: [
              {
                text: "Open",
                confidence: 96,
                bbox: { x0: 100, y0: 50, x1: 140, y1: 90 },
              },
              {
                text: "menu",
                confidence: 96,
                bbox: { x0: 145, y0: 50, x1: 200, y1: 90 },
              },
            ],
          },
          {
            text: "Open menu",
            confidence: 95,
            bbox: { x0: 300, y0: 50, x1: 400, y1: 90 },
            words: [
              {
                text: "Open",
                confidence: 95,
                bbox: { x0: 300, y0: 50, x1: 340, y1: 90 },
              },
              {
                text: "menu",
                confidence: 95,
                bbox: { x0: 345, y0: 50, x1: 400, y1: 90 },
              },
            ],
          },
        ],
        url: "https://example.test/",
        viewport: { width: 500, height: 250 },
        scrollPosition: { x: 0, y: 0 },
        devicePixelRatio: 2,
        capturedAt: Date.now(),
      }),
      clickVisualCoordinates: async () => {
        ambiguousCoordinateClicks += 1;
        return { success: true };
      },
    },
  );
  delete process.env.BROWSER_INTERACTION_RETRY_LIMIT;
  assert.equal(ambiguousVisualClick.taskState, "NEEDS_USER_INPUT");
  assert.equal(ambiguousDomAttempts, 2);
  assert.equal(ambiguousCoordinateClicks, 0);

  let greetingVerificationCalls = 0;
  let greetingActionCalls = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      greetingVerificationCalls += 1;
      return ollamaChatResponse(
        completedTaskVerification("The page is open.", "The page is open."),
      );
    }
    return ollamaResponse({ action: "chat", answer: "Hi! How can I help?" });
  };
  const greetingProgress = [];
  const greeting = await aiEngine.runBrowserTask("hi", {
    getRuntimeDiagnostics: healthyRuntimeDiagnostics,
    getPageSnapshot: async () => ({
      url: "https://example.test/",
      title: "Example",
      text: "Example page",
      elements: [],
    }),
    executeAction: async () => {
      greetingActionCalls += 1;
      throw new Error("A conversational greeting must not execute a browser action.");
    },
    onProgress: async (event) => greetingProgress.push(event),
  });
  assert.equal(greeting.success, true);
  assert.equal(greeting.taskState, "COMPLETED");
  assert.equal(greeting.reply, "Hi! How can I help?");
  assert.equal(greetingVerificationCalls, 0);
  assert.equal(greetingActionCalls, 0);
  assert(
    !greetingProgress.some(
      ({ stage }) => stage === "goal_verification" || stage === "task_verification",
    ),
  );
  assert.deepEqual(
    greetingProgress
      .filter(({ state }) => state === "task_state")
      .map(({ taskState }) => taskState),
    ["UNDERSTANDING", "PLANNING", "COMPLETED"],
  );

  globalThis.fetch = async () =>
    ollamaResponse({
      action: "ask_user",
      question: "Which of these materially different options should I choose?",
    });
  let clarificationActionCalls = 0;
  const clarificationTask = await aiEngine.runBrowserTask(
    "Choose the best option for me",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => ({
        url: "https://example.test/results",
        title: "Results",
        text: "Several options are available.",
        elements: [],
      }),
      executeAction: async () => {
        clarificationActionCalls += 1;
        return { success: true };
      },
    },
  );
  assert.equal(clarificationTask.taskState, "NEEDS_USER_INPUT");
  assert.match(clarificationTask.reply, /which of these/i);
  assert.equal(clarificationActionCalls, 0);

  const searchScenario = await runAnswerScenario(
    "Search for current iPhone 16 Pro prices",
    {
      url: "https://example.test/search?q=iphone",
      title: "Search results",
      text: "Search results: iPhone 16 Pro from $999.",
      elements: [],
    },
    completedTaskVerification(
      "Search results: iPhone 16 Pro from $999.",
      "I found current iPhone 16 Pro search results.",
    ),
  );
  assert.equal(searchScenario.result.taskState, "COMPLETED");
  assert.equal(searchScenario.result.success, true);
  assert.match(searchScenario.result.reply, /search results/i);

  let deterministicSearchLlmCalls = 0;
  globalThis.fetch = async () => {
    deterministicSearchLlmCalls += 1;
    throw new Error("A deterministic search should not invoke Ollama.");
  };
  const verifiedSearch = await verifyBrowserTask(
    "Search for qwen performance test",
    {
      url: "https://example.test/search?q=qwen+performance+test",
      title: "Search results for qwen performance test",
      text: "Three matching results are shown.",
      elements: [
        {
          kind: "link",
          label: "Qwen performance test results",
          href: "https://example.test/result",
        },
      ],
    },
    [],
  );
  assert.equal(verifiedSearch.status, "completed");
  assert.equal(deterministicSearchLlmCalls, 0);

  let variantSearchVerificationCalls = 0;
  globalThis.fetch = async () => {
    variantSearchVerificationCalls += 1;
    return ollamaChatResponse({
      status: "partially_completed",
      reply: "Only a similar model is shown; the requested variant is not verified.",
      evidence: ["Series X 7000"],
      remaining: ["Confirm the exact requested model."],
      canContinue: false,
    });
  };
  const similarModelSearch = await verifyBrowserTask(
    "Search for Series X 700",
    {
      url: "https://example.test/search?q=series+x+700",
      title: "Search results",
      text: "Series X 7000",
      elements: [
        {
          kind: "link",
          label: "Series X 7000",
          href: "https://example.test/result",
        },
      ],
    },
    [],
  );
  assert.equal(similarModelSearch.status, "partially_completed");
  assert.equal(
    variantSearchVerificationCalls,
    1,
    "A longer model number must not satisfy a shorter requested model number.",
  );

  let purchaseResultVerificationCalls = 0;
  globalThis.fetch = async () => {
    purchaseResultVerificationCalls += 1;
    return ollamaChatResponse({
      status: "partially_completed",
      reply: "The requested item appears in search results but has not been purchased.",
      evidence: ["iPhone 18"],
      remaining: ["Select the matching item and complete checkout."],
      canContinue: true,
    });
  };
  const unpurchasedSearchResult = await verifyBrowserTask(
    "Buy iPhone 18",
    {
      url: "https://example.test/search?q=iphone+18",
      title: "Search results for iPhone 18",
      text: "iPhone 18. Search results.",
      elements: [
        { kind: "link", label: "iPhone 18", href: "https://example.test/item" },
        { kind: "button", label: "Add to cart" },
      ],
    },
    [],
  );
  assert.equal(unpurchasedSearchResult.status, "partially_completed");
  assert.equal(purchaseResultVerificationCalls, 1);

  let verifierRequest;
  const longVerificationPage = {
    url: "https://example.test/profile",
    title: "Profile settings",
    text: `${Array.from(
      { length: 180 },
      (_, index) => `Unrelated section ${index}: account preferences and display options.`,
    ).join("\n")}\nProfile updated successfully.`,
    elements: [
      { kind: "button", label: "Save profile" },
      { kind: "link", label: "Profile overview", href: "https://example.test/profile" },
    ],
  };
  globalThis.fetch = async (_url, request) => {
    verifierRequest = JSON.parse(request.body);
    return ollamaChatResponse(
      completedTaskVerification(
        "Profile updated successfully.",
        "The profile update is confirmed.",
      ),
    );
  };
  const compactVerification = await verifyBrowserTask(
    "Update the profile and confirm the saved state.",
    longVerificationPage,
    [],
  );
  const verifierPrompt = getRequestPrompt(verifierRequest);
  const observedPageJson = verifierPrompt.match(
    /Observed page:\n([\s\S]*?)\n\nVerified browser download events:/,
  )?.[1];
  assert(observedPageJson);
  assert(JSON.parse(observedPageJson).text.length <= 2400);
  assert.match(JSON.parse(observedPageJson).text, /section 90/i);
  assert(verifierRequest.options.num_ctx <= 4096);
  assert(verifierRequest.options.num_predict <= 160);
  assert.equal(compactVerification.status, "completed");

  let refreshSnapshotCount = 0;
  let refreshVerifierCalls = 0;
  const refreshProgress = [];
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      refreshVerifierCalls += 1;
      return ollamaChatResponse(
        refreshVerifierCalls === 1
          ? {
              status: "partially_completed",
              reply: "The updated page has not appeared yet.",
              evidence: [],
              remaining: ["Re-observe the updated page."],
              canContinue: false,
            }
          : completedTaskVerification(
              "Profile updated successfully.",
              "The profile update is confirmed.",
            ),
      );
    }
    return ollamaResponse({
      action: "answer",
      answer: "The current page may confirm the profile update.",
    });
  };
  const refreshedTask = await aiEngine.runBrowserTask(
    "Update the generic profile and confirm the saved state.",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async (options = {}) => {
        refreshSnapshotCount += 1;
        if (refreshSnapshotCount === 1) {
          return {
            url: "https://example.test/profile",
            title: "Profile",
            text: "Loading profile update.",
            elements: [],
          };
        }
        if (refreshSnapshotCount === 2) {
          assert.equal(options.purpose, "goal_verification_preflight");
          return {
            url: "https://example.test/profile",
            title: "Profile",
            text: "Loading profile update.",
            elements: [],
          };
        }
        assert.equal(options.purpose, "goal_verification_refresh");
        assert.equal("settleMs" in options, false);
        return {
          url: "https://example.test/profile",
          title: "Profile updated",
          text: "Profile updated successfully.",
          elements: [],
        };
      },
      executeAction: async () => {
        throw new Error("An answer-only scenario should not execute browser actions.");
      },
      onProgress: async (event) => refreshProgress.push(event),
    },
  );
  assert.equal(refreshedTask.success, true);
  assert.equal(refreshSnapshotCount, 3);
  assert.equal(refreshVerifierCalls, 2);
  assert.equal(refreshedTask.page.text, "Profile updated successfully.");
  assert(
    refreshProgress.some(
      ({ state, stage, phase }) =>
        state === "trace" &&
        stage === "verification_refresh" &&
        phase === "completed",
    ),
  );
  const taskOutcome = refreshProgress.find(
    ({ state }) => state === "task_outcome",
  );
  assert.equal(taskOutcome.taskState, "COMPLETED");
  assert.equal(taskOutcome.verificationAttempts, 2);
  assert.deepEqual(taskOutcome.evidence, ["Profile updated successfully."]);

  let unchangedVerifierCalls = 0;
  let unchangedSnapshotCalls = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      unchangedVerifierCalls += 1;
      return ollamaChatResponse({
        status: "partially_completed",
        reply: "The requested change is not yet observable.",
        evidence: [],
        remaining: ["Wait for observable confirmation."],
        canContinue: false,
      });
    }
    return ollamaResponse({
      action: "answer",
      answer: "The current page does not show confirmation.",
    });
  };
  const unchangedPage = {
    url: "https://example.test/profile",
    title: "Profile",
    text: "The profile save may still be processing.",
    elements: [],
  };
  const uncertainTask = await aiEngine.runBrowserTask(
    "Update the profile and confirm the saved state.",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => {
        unchangedSnapshotCalls += 1;
        return unchangedPage;
      },
      executeAction: async () => {
        throw new Error("An answer-only scenario should not execute a browser action.");
      },
    },
  );
  assert.equal(uncertainTask.taskState, "PARTIALLY_COMPLETED");
  assert.equal(uncertainTask.success, false);
  assert.equal(uncertainTask.verificationUncertain, true);
  assert.equal(unchangedSnapshotCalls, 3);
  assert.equal(unchangedVerifierCalls, 1);

  let unavailableSnapshotCalls = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    return isTaskVerificationRequest(body)
      ? ollamaChatResponse({
          status: "partially_completed",
          reply: "The result is not yet observable.",
          evidence: [],
          remaining: ["Re-observe the current page."],
          canContinue: false,
        })
      : ollamaResponse({
          action: "answer",
          answer: "The current page does not show confirmation.",
        });
  };
  const unavailableRefreshTask = await aiEngine.runBrowserTask(
    "Update the profile and confirm the saved state.",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => {
        unavailableSnapshotCalls += 1;
        if (unavailableSnapshotCalls > 2) {
          throw new Error("The browser snapshot service is unavailable.");
        }
        return unchangedPage;
      },
      executeAction: async () => {
        throw new Error("An answer-only scenario should not execute a browser action.");
      },
    },
  );
  assert.equal(unavailableRefreshTask.taskState, "PARTIALLY_COMPLETED");
  assert.equal(unavailableRefreshTask.verificationUncertain, true);
  assert.match(
    unavailableRefreshTask.verificationRefreshError,
    /snapshot service is unavailable/i,
  );

  let routePage = {
    url: "https://unrelated.example/",
    title: "Example Domain",
    text: "Example Domain",
    elements: [],
  };
  const routeActions = [];
  const routeProgress = [];
  let routePlannerCalls = 0;
  globalThis.fetch = async (_url, request) => {
    routePlannerCalls += 1;
    assert(isDestinationNameRequest(JSON.parse(request.body)));
    return ollamaDestinationNameResponse("Northstar");
  };
  const resolvedAndOpenedSite = await aiEngine.runBrowserTask(
    "Open Northstar",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => structuredClone(routePage),
      executeAction: async ({ plan }) => {
        if (plan.type !== "navigate") {
          throw new Error(`Unexpected route action: ${plan.type}`);
        }
        routeActions.push(plan.url);
        if (plan.url.includes("/search?")) {
          routePage = {
            url: plan.url,
            title: "Northstar official website - Search",
            text: "Northstar official website",
            elements: [
              {
                id: 0,
                ref: "e1",
                kind: "link",
                label: "Northstar Official Website",
                href: "https://northstar.example/",
              },
              {
                id: 1,
                ref: "e2",
                kind: "link",
                label: "Northstar Official Website",
                href: "https://www.northstar.example/",
              },
            ],
          };
        } else {
          routePage = {
            url: plan.url,
            title: "Northstar",
            text: "Northstar official home page",
            elements: [],
          };
        }
        return { success: true, description: "Navigation completed." };
      },
      onProgress: async (progress) => routeProgress.push(progress),
    },
  );
  assert.equal(resolvedAndOpenedSite.taskState, "COMPLETED");
  assert.equal(routePlannerCalls, 1);
  assert.equal(routeActions.length, 2);
  assert.match(routeActions[0], /Northstar%20official%20website/);
  assert.equal(routeActions[1], "https://northstar.example/");
  assert.equal(
    resolvedAndOpenedSite.actions.at(-1).confirmedUrl,
    "https://northstar.example/",
  );
  globalThis.fetch = async () => {
    throw new Error("A validated destination cache hit must not call Ollama.");
  };
  const cachedDestinationPlan = await aiEngine.planBrowserAction(
    "Open Northstar",
    { page: { url: "https://unrelated.example/", elements: [] } },
  );
  assert.equal(cachedDestinationPlan.plan.url, "https://northstar.example/");
  assert.equal(
    cachedDestinationPlan.plan.destinationResolution.stage,
    "destination",
  );
  assert(
    routeProgress.some(
      ({ state, purpose }) =>
        state === "trace" && purpose === "destination_name_resolution",
    ),
  );

  let typoRoutePage = {
    url: "https://example.com/",
    title: "Example Domain",
    elements: [],
  };
  const typoRouteActions = [];
  let typoRoutePlannerCalls = 0;
  globalThis.fetch = async () => {
    typoRoutePlannerCalls += 1;
    return ollamaDestinationNameResponse("Flipkart");
  };
  const resolvedTypoWebsite = await aiEngine.runBrowserTask("Open Flipcart", {
    getRuntimeDiagnostics: healthyRuntimeDiagnostics,
    getPageSnapshot: async () => structuredClone(typoRoutePage),
    executeAction: async ({ plan }) => {
      assert.equal(plan.type, "navigate");
      typoRouteActions.push(plan.url);
      if (plan.url.includes("google.com/search?")) {
        typoRoutePage = {
          url: plan.url,
          title: "Flipkart Online Shopping",
          text: "Flipkart official website",
          elements: [
            {
              id: 0,
              kind: "link",
              label: "Flipkart Online Shopping",
              href: "https://www.flipkart.com/",
            },
          ],
        };
      } else {
        typoRoutePage = {
          url: plan.url,
          title: "Flipkart",
          text: "Flipkart home page",
          elements: [],
        };
      }
      return { success: true, description: "Navigation completed." };
    },
  });
  assert.equal(resolvedTypoWebsite.taskState, "COMPLETED");
  assert.equal(typoRoutePlannerCalls, 1);
  assert.equal(typoRouteActions.length, 2);
  assert.equal(
    typoRouteActions[0],
    "https://www.google.com/search?q=Flipkart%20official%20website",
  );
  assert.equal(typoRouteActions[1], "https://www.flipkart.com/");
  globalThis.fetch = async () => {
    throw new Error("A semantically validated typo alias must use the cache.");
  };
  const cachedTypoResolution = await aiEngine.planBrowserAction(
    "Open Flipcart",
    { page: { url: "https://unrelated.example/", elements: [] } },
  );
  assert.equal(cachedTypoResolution.plan.url, "https://www.flipkart.com/");
  assert.equal(
    cachedTypoResolution.plan.destinationResolution.canonicalName,
    "Flipkart",
  );

  let failedNavigationPage = {
    url: "https://unrelated.example/",
    title: "Example Domain",
    text: "Example Domain",
    elements: [],
  };
  let failedNavigationAttempts = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      return ollamaChatResponse(
        completedTaskVerification("Unrelated page", "Task unexpectedly completed."),
      );
    }
    throw new Error("The failed navigation is recovered deterministically.");
  };
  const failedNavigation = await aiEngine.runBrowserTask(
    "Open https://unavailable.example/",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => structuredClone(failedNavigationPage),
      executeAction: async () => {
        failedNavigationAttempts += 1;
        throw new Error("net::ERR_NAME_NOT_RESOLVED");
      },
    },
  );
  assert.equal(failedNavigation.taskState, "NEEDS_USER_INPUT");
  assert.equal(failedNavigationAttempts, 2);
  assert.match(failedNavigation.reply, /navigation failed \(network\)/i);
  assert.equal(failedNavigation.actions.length, 0);

  let redirectedPage = {
    url: "https://unrelated.example/",
    title: "Example Domain",
    text: "Example Domain",
    elements: [],
  };
  let redirectNavigationCount = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      return ollamaChatResponse(
        completedTaskVerification(
          "Redirected destination title",
          "The redirected destination was inspected.",
        ),
      );
    }
    return ollamaResponse({
      action: "answer",
      answer: "The destination redirected to its current page.",
    });
  };
  const redirectedNavigation = await aiEngine.runBrowserTask(
    "Read the title after opening https://requested.example/start",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => structuredClone(redirectedPage),
      executeAction: async ({ plan }) => {
        assert.equal(plan.type, "navigate");
        redirectNavigationCount += 1;
        redirectedPage = {
          url: "https://www.requested.example/home",
          title: "Redirected destination",
          text: "Redirected destination title",
          elements: [],
        };
        return { success: true, description: "Navigation completed." };
      },
    },
  );
  assert.equal(redirectedNavigation.taskState, "COMPLETED");
  assert.equal(redirectNavigationCount, 1);
  assert.equal(redirectedNavigation.page.url, "https://www.requested.example/home");
  assert.equal(
    redirectedNavigation.actions[0].confirmedUrl,
    "https://www.requested.example/home",
  );

  const navigationScenario = await runAnswerScenario(
    "Open https://example.test/help",
    {
      url: "https://example.test/help",
      title: "Help center",
      text: "Help center",
      elements: [],
    },
    completedTaskVerification(
      "https://example.test/help",
      "The requested help page is open.",
    ),
  );
  assert.equal(navigationScenario.result.taskState, "COMPLETED");
  assert(
    navigationScenario.progress.some(
      (event) =>
        event.stage === "task_verification" &&
        event.verificationMode === "navigation" &&
        event.promptTokens === 0,
    ),
  );

  const formScenario = await runAnswerScenario(
    "Submit the profile form",
    {
      url: "https://example.test/profile",
      title: "Profile",
      text: "Name: Ada Lovelace. Email: ada@example.test. Submit profile button.",
      elements: [{ id: 0, kind: "button", label: "Submit profile" }],
    },
    {
      status: "partially_completed",
      reply: "The form is filled, but it has not been submitted.",
      evidence: ["Name: Ada Lovelace."],
      remaining: ["Submit the form and verify the response."],
      canContinue: false,
    },
  );
  assert.equal(formScenario.result.success, false);
  assert.equal(formScenario.result.taskState, "PARTIALLY_COMPLETED");
  assert.match(formScenario.result.reply, /has not been submitted/i);

  const purchaseScenario = await runAnswerScenario(
    "Buy the listed iPhone 16 Pro",
    {
      url: "https://shop.example/search?q=iphone",
      title: "Search results",
      text: "iPhone 16 Pro. $999. Add to cart.",
      elements: [{ id: 0, kind: "button", label: "Add to cart" }],
    },
    {
      status: "partially_completed",
      reply: "I found the iPhone 16 Pro, but it has not been purchased.",
      evidence: ["iPhone 16 Pro. $999."],
      remaining: ["Complete checkout and verify the order."],
      canContinue: false,
    },
  );
  assert.equal(purchaseScenario.result.success, false);
  assert.equal(purchaseScenario.result.taskState, "PARTIALLY_COMPLETED");
  assert.match(purchaseScenario.result.reply, /not been purchased/i);

  const emailDraftScenario = await runAnswerScenario(
    "Send the prepared email",
    {
      url: "https://mail.example/compose",
      title: "Compose",
      text: "To: team@example.test. Subject: Update. Draft saved.",
      elements: [{ id: 0, kind: "button", label: "Send" }],
    },
    {
      status: "partially_completed",
      reply: "The email is drafted, but it has not been sent.",
      evidence: ["Draft saved."],
      remaining: ["Send the email and verify it appears in Sent."],
      canContinue: false,
    },
  );
  assert.equal(emailDraftScenario.result.success, false);
  assert.equal(emailDraftScenario.result.taskState, "PARTIALLY_COMPLETED");
  assert.match(emailDraftScenario.result.reply, /not been sent/i);
  assert.equal(
    aiEngine.requiresUserApproval(
      { url: "https://mail.example/compose", text: "" },
      { type: "click" },
      { kind: "button", label: "Send" },
    ),
    true,
  );
  assert.equal(
    aiEngine.requiresUserApproval(
      { url: "https://mail.example/compose", text: "" },
      { type: "click" },
      { kind: "button", label: "Send" },
      { requireApprovalForExternalCommitments: false },
    ),
    false,
    "The configured policy may permit non-financial external commitments.",
  );
  let sendActionExecutions = 0;
  let sendApprovalRequests = 0;
  const approvalProgress = [];
  globalThis.fetch = async () =>
    ollamaResponse({
      action: "click",
      targetId: 0,
      answer: "Send the prepared email.",
    });
  const declinedEmailSend = await aiEngine.runBrowserTask(
    "Send the prepared email",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => ({
        url: "https://mail.example/compose",
        title: "Compose",
        text: "Draft saved.",
        elements: [{ id: 0, ref: "e1", kind: "button", label: "Send" }],
      }),
      executeAction: async () => {
        sendActionExecutions += 1;
        return { success: true };
      },
      requestPaymentApproval: async (details) => {
        sendApprovalRequests += 1;
        assert.equal(details.action, "Send");
        return false;
      },
      actionRiskPolicy: { requireApprovalForExternalCommitments: false },
      onProgress: async (event) => approvalProgress.push(event),
    },
  );
  assert.equal(declinedEmailSend.taskState, "READY_FOR_USER_ACTION");
  assert.equal(sendActionExecutions, 0);
  assert.equal(sendApprovalRequests, 0);
  assert(
    approvalProgress.some(({ state }) => state === "ready_for_user_action"),
  );
  assert.match(declinedEmailSend.reply, /stopped before the final consequential action/i);

  let expiredApprovalExecutions = 0;
  globalThis.fetch = async () =>
    ollamaResponse({
      action: "click",
      targetId: 0,
      answer: "Send the prepared message.",
    });
  const expiredApprovalTask = await aiEngine.runBrowserTask(
    "Send the prepared message",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => ({
        url: "https://example.test/compose",
        title: "Compose",
        text: "Message ready to send.",
        elements: [{ id: 0, ref: "e1", kind: "button", label: "Send" }],
      }),
      requestUserApproval: async () => null,
      executeAction: async () => {
        expiredApprovalExecutions += 1;
        return { success: true };
      },
    },
  );
  assert.equal(expiredApprovalTask.taskState, "READY_FOR_USER_ACTION");
  assert.equal(expiredApprovalExecutions, 0);

  let uploadPrompt = "";
  let uploadSelections = 0;
  let uploadExecutions = 0;
  globalThis.fetch = async (_url, request) => {
    uploadPrompt = getRequestPrompt(JSON.parse(request.body));
    return ollamaResponse({
      action: "upload",
      targetId: 0,
      answer: "Upload the requested document.",
    });
  };
  const declinedUpload = await aiEngine.runBrowserTask(
    "Upload the requested document",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => ({
        url: "https://example.test/upload",
        title: "Upload document",
        text: "Choose a file.",
        elements: [
          { id: 0, ref: "e1", kind: "button", label: "Choose file" },
        ],
      }),
      selectUploadFiles: async () => {
        uploadSelections += 1;
        return ["C:\\Users\\tester\\private-report.pdf"];
      },
      requestPaymentApproval: async (details) => {
        assert.equal(details.action, "Upload private-report.pdf");
        return false;
      },
      executeAction: async () => {
        uploadExecutions += 1;
        return { success: true };
      },
    },
  );
  assert.equal(declinedUpload.taskState, "READY_FOR_USER_ACTION");
  assert.equal(uploadSelections, 0);
  assert.equal(uploadExecutions, 0);
  assert.doesNotMatch(uploadPrompt, /private-report\.pdf|C:\\Users/);

  const fabricatedEvidence = aiEngine.validateBrowserTaskVerification(
    JSON.stringify(
      completedTaskVerification(
        "The order confirmation is visible.",
        "The order is complete.",
      ),
    ),
    {
      url: "https://shop.example/cart",
      title: "Cart",
      text: "A phone is in your cart.",
    },
  );
  assert.equal(fabricatedEvidence.status, "partially_completed");
  assert.equal(fabricatedEvidence.canContinue, true);
  const purchaseSearchEvidence = aiEngine.validateBrowserTaskVerification(
    JSON.stringify(
      completedTaskVerification(
        "iPhone 18",
        "The requested purchase is complete.",
      ),
    ),
    {
      url: "https://shop.example/search?q=iphone+18",
      title: "Search results",
      text: "iPhone 18",
    },
    [],
    "Buy iPhone 18",
  );
  assert.equal(
    purchaseSearchEvidence.status,
    "partially_completed",
    "Matching search results alone cannot verify an external action.",
  );

  const unrelatedEvidence = aiEngine.validateBrowserTaskVerification(
    JSON.stringify(
      completedTaskVerification(
        "Help center is open.",
        "The profile update is complete.",
      ),
    ),
    {
      url: "https://example.test/help",
      title: "Help center",
      text: "Help center is open.",
    },
    [],
    "Update the profile",
  );
  assert.equal(unrelatedEvidence.status, "partially_completed");
  assert.deepEqual(unrelatedEvidence.evidence, []);

  const quotedEvidence = aiEngine.validateBrowserTaskVerification(
    JSON.stringify({
      status: "completed",
      reply: "The profile is updated.",
      evidence: ['"Profile updated successfully." in text'],
      remaining: [],
      canContinue: false,
    }),
    {
      url: "https://example.test/profile",
      title: "Profile",
      text: "Profile updated successfully.",
    },
    [],
    "Update the profile",
  );
  assert.equal(quotedEvidence.status, "completed");
  assert.deepEqual(quotedEvidence.evidence, ["Profile updated successfully."]);

  const ungroundedFailure = aiEngine.validateBrowserTaskVerification(
    JSON.stringify({
      status: "failed",
      reply: "The profile update failed.",
      evidence: [],
      remaining: [],
      canContinue: false,
    }),
    {
      url: "https://example.test/profile",
      title: "Profile",
      text: "The page is loading.",
    },
    [],
    "Update the profile",
  );
  assert.equal(ungroundedFailure.status, "partially_completed");
  assert.equal(ungroundedFailure.canContinue, true);

  let multiStepPlanIndex = 0;
  let multiStepVerificationIndex = 0;
  let multiStepReplanPrompt = "";
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      multiStepVerificationIndex += 1;
      return ollamaResponse(
        multiStepVerificationIndex === 1
          ? {
              status: "partially_completed",
              reply: "The item is in the cart, but checkout has not been reached.",
              evidence: ["Added to cart."],
              remaining: ["Continue to checkout."],
              canContinue: true,
            }
          : completedTaskVerification(
              "Checkout page",
              "The requested item is in the cart and checkout is open.",
            ),
      );
    }
    const plans = [
      { action: "click", targetId: 0, answer: "Add the item to the cart." },
      { action: "answer", answer: "The item is in the cart." },
      { action: "click", targetId: 0, answer: "Continue to checkout." },
      { action: "answer", answer: "Checkout is open." },
    ];
    if (multiStepPlanIndex === 2) {
      multiStepReplanPrompt = getRequestPrompt(body);
    }
    return ollamaResponse(plans[multiStepPlanIndex++]);
  };
  let multiStepPage = {
    url: "https://shop.example/product",
    title: "Product",
    text: "Product details.",
    elements: [{ id: 0, ref: "e1", kind: "button", label: "Add to cart" }],
  };
  const multiStepTask = await aiEngine.runBrowserTask(
    "Add the item to the cart and continue to checkout",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async (options = {}) => {
        if (options.target) {
          const target = multiStepPage.elements.find(
            (element) => element.ref === options.target,
          );
          return {
            ...multiStepPage,
            elements: target ? [{ ...target, id: 0 }] : [],
          };
        }
        return multiStepPage;
      },
      executeAction: async ({ target }) => {
        if (target.label === "Add to cart") {
          multiStepPage = {
            ...multiStepPage,
            text: "Added to cart.",
            elements: [
              {
                id: 0,
                ref: "e2",
                kind: "button",
                label: "Continue to checkout",
              },
            ],
          };
        } else {
          multiStepPage = {
            url: "https://shop.example/checkout",
            title: "Checkout",
            text: "Checkout page",
            elements: [],
          };
        }
        return { success: true, description: `${target.label} completed.` };
      },
    },
  );
  assert.equal(multiStepTask.taskState, "COMPLETED");
  assert.equal(multiStepTask.actions.length, 2);
  assert.equal(multiStepPlanIndex, 4);
  assert.equal(multiStepVerificationIndex, 2);
  assert.match(multiStepReplanPrompt, /Continue to checkout/i);

  const failedTaskScenario = await runAnswerScenario(
    "Find the requested support page",
    {
      url: "https://example.test/error",
      title: "Service unavailable",
      text: "The service returned HTTP 503.",
      elements: [],
    },
    {
      status: "failed",
      reply: "I couldn't complete the task because the website returned HTTP 503.",
      evidence: ["HTTP 503"],
      remaining: ["Retry after the service is available."],
      canContinue: false,
    },
  );
  assert.equal(failedTaskScenario.result.success, false);
  assert.equal(failedTaskScenario.result.taskState, "FAILED");
  assert.match(failedTaskScenario.result.reply, /HTTP 503/);

  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    return isTaskVerificationRequest(body)
      ? ollamaResponse({
          status: "partially_completed",
          reply: "I reached search results, but the requested destination is not open.",
          evidence: ["Search results"],
          remaining: ["Open the requested destination."],
          canContinue: true,
        })
      : ollamaResponse({ action: "click", targetId: 0 });
  };
  const limitedTask = await aiEngine.runBrowserTask(
    "Open the requested result",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => ({
        url: "https://example.test/search",
        title: "Search",
        text: "Search results",
        elements: [{ id: 0, ref: "e1", kind: "link", label: "Result" }],
      }),
      executeAction: async () => ({ success: true, description: "Clicked result." }),
      maxSteps: 1,
    },
  );
  assert.equal(limitedTask.success, false);
  assert.equal(limitedTask.taskState, "PARTIALLY_COMPLETED");
  assert.equal(limitedTask.limitReached, true);

  let batchPlanIndex = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      return ollamaResponse(
        completedTaskVerification(
          "First name: Ada. Last name: Lovelace.",
          "The requested form fields are filled.",
        ),
      );
    }
    const response =
      batchPlanIndex++ === 0
        ? {
            actions: [
              {
                action: "type",
                targetId: 0,
                value: "Ada",
                answer: "Enter the first name.",
              },
              {
                action: "type",
                targetId: 1,
                value: "Lovelace",
                answer: "Enter the last name.",
              },
            ],
          }
        : { action: "answer", answer: "The form fields are ready." };
    return ollamaResponse(response);
  };
  const batchPage = {
    url: "https://shop.example/profile",
    text: "",
    elements: [
      { id: 0, ref: "e1", kind: "input", label: "First name" },
      { id: 1, ref: "e2", kind: "input", label: "Last name" },
    ],
  };
  let fullBatchSnapshots = 0;
  let targetedBatchSnapshots = 0;
  const batchExecutions = [];
  const batchProgress = [];
  const batchTask = await aiEngine.runBrowserTask(
    "Fill in Ada Lovelace",
    {
      getPageSnapshot: async (options = {}) => {
        if (options.target) {
          targetedBatchSnapshots += 1;
          const target = batchPage.elements.find(
            (element) => element.ref === options.target,
          );
          return {
            ...batchPage,
            elements: target ? [{ ...target, id: 0 }] : [],
          };
        }
        fullBatchSnapshots += 1;
        return batchPage;
      },
      getRuntimeDiagnostics: async () => ({
        status: "connected",
        connected: true,
        modelAvailable: true,
        baseUrl: "http://127.0.0.1:11434",
        latencyMs: 2,
        checkedAt: new Date().toISOString(),
        model: "qwen3.5:4b",
        loaded: true,
        keepAlive: "10m",
        accelerator: "GPU VRAM allocated: 1024 bytes",
      }),
      executeAction: async (request) => {
        batchExecutions.push(request);
        batchPage.text = request.plan.value === "Ada"
          ? "First name: Ada."
          : `${batchPage.text} Last name: Lovelace.`;
        return { success: true, description: "Field updated." };
      },
      onProgress: async (progress) => batchProgress.push(progress),
    },
  );
  assert.equal(batchTask.success, true);
  assert.equal(batchTask.actions.length, 2);
  assert.equal(batchPlanIndex, 2);
  assert.equal(fullBatchSnapshots, 3);
  assert.equal(targetedBatchSnapshots, 2);
  assert(
    batchProgress.some(
      (progress) =>
        progress.stage === "ollama_runtime" &&
        progress.phase === "metrics" &&
        progress.loaded === true,
    ),
  );
  assert.deepEqual(
    batchExecutions.map(({ plan }) => plan.value),
    ["Ada", "Lovelace"],
  );

  let longTaskPlanIndex = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      return ollamaResponse(
        completedTaskVerification(
          "Multi-step task completed.",
          "I reached the requested page.",
        ),
      );
    }
    const response =
      longTaskPlanIndex++ < 7
        ? { action: "click", targetId: 0, answer: "Continue the task." }
        : { action: "answer", answer: "The long task is complete." };
    return ollamaResponse(response);
  };
  let longTaskExecutions = 0;
  const longTask = await aiEngine.runBrowserTask("Complete this multi-step task", {
    getRuntimeDiagnostics: healthyRuntimeDiagnostics,
    getPageSnapshot: async () => ({
      url: "https://shop.example/catalog",
      text: "Product catalog. Multi-step task completed.",
      elements: [{ id: 0, kind: "button", label: "Continue" }],
    }),
    executeAction: async () => {
      longTaskExecutions += 1;
      return { success: true, description: "Continued." };
    },
    maxSteps: 8,
  });
  assert.equal(longTask.success, true);
  assert.equal(longTaskExecutions, 7);
  assert.equal(longTaskPlanIndex, 8);

  let ambiguousActionExecutions = 0;
  let ambiguousActionPrompt = "";
  let ambiguousPage = {
    url: "https://example.test/submit",
    title: "Submission",
    text: "Ready to submit.",
    elements: [{ id: 0, ref: "e1", kind: "button", label: "Submit request" }],
  };
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      ambiguousActionPrompt = getRequestPrompt(body);
      return ollamaResponse(
        completedTaskVerification(
          "Request confirmation: RQ-4821",
          "The request was submitted and its confirmation is visible.",
        ),
      );
    }
    return ollamaResponse({
      action: "click",
      targetId: 0,
      answer: "Submit the request.",
    });
  };
  const ambiguousActionTask = await aiEngine.runBrowserTask(
    "Submit the request",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async (options = {}) => {
        if (options.target) {
          return { ...ambiguousPage, elements: [{ ...ambiguousPage.elements[0], id: 0 }] };
        }
        return ambiguousPage;
      },
      requestPaymentApproval: async () => true,
      executeAction: async () => {
        ambiguousActionExecutions += 1;
        ambiguousPage = {
          ...ambiguousPage,
          text: "Request confirmation: RQ-4821",
          elements: [],
        };
        throw Object.assign(new Error("Browser tool timed out."), {
          mayHaveCompleted: true,
        });
      },
    },
  );
  assert.equal(ambiguousActionTask.taskState, "READY_FOR_USER_ACTION");
  assert.equal(ambiguousActionTask.actionOutcomeUncertain, undefined);
  assert.equal(
    ambiguousActionExecutions,
    0,
    "A final submission must be left to the user without attempting or retrying it.",
  );
  assert.equal(ambiguousActionPrompt, "");

  const paymentPage = {
    url: "https://shop.example/checkout/payment",
    text: "Order total: ₹1,234.00. Choose payment method.",
    elements: [{ id: 0, kind: "button", label: "Pay now" }],
  };
  const paymentPlan = {
    action: "click",
    targetId: 0,
    answer: "Submit the payment.",
  };
  assert.equal(
    aiEngine.requiresUserApproval(
      paymentPage,
      { type: "click" },
      { kind: "button", label: "Pay now" },
      { requireApprovalForExternalCommitments: false },
    ),
    true,
    "Financial actions always require approval regardless of policy.",
  );
  const unclearPaymentDetails = aiEngine.getPaymentApprovalDetails(
    {
      ...paymentPage,
      text: "Subtotal: ₹1,234. Discount: ₹100. Choose payment method.",
    },
    paymentPlan,
    paymentPage.elements[0],
  );
  assert.equal(
    unclearPaymentDetails.amount,
    "",
    "Do not present an unrelated price as the payment amount.",
  );
  assert.equal(
    aiEngine.requiresPaymentApproval(paymentPage, { type: "click" }, paymentPage.elements[0]),
    true,
  );
  assert.equal(
    aiEngine.requiresPaymentApproval(
      {
        url: "https://shop.example/product/phone",
        text: "Product details. Secure payment options.",
      },
      { type: "click" },
      { kind: "button", label: "Add to cart" },
    ),
    false,
  );
  assert.equal(
    aiEngine.requiresUserApproval(
      {
        url: "https://shop.example/product/phone",
        text: "Product details.",
      },
      { type: "click" },
      { kind: "button", label: "Add to cart" },
    ),
    false,
    "Reversible selection actions should not require approval by default.",
  );
  assert.equal(
    aiEngine.requiresUserApproval(
      {
        url: "https://shop.example/product/phone",
        text: "Product details. No payment method is shown.",
      },
      { type: "click" },
      { kind: "button", label: "Buy now" },
    ),
    false,
    "A non-final buy-now control should not trigger premature approval.",
  );
  assert.equal(
    aiEngine.requiresUserApproval(
      { url: "https://example.test/", text: "" },
      { type: "click", answer: "Submit the request." },
      { kind: "button", label: "Submit" },
    ),
    true,
  );
  assert.equal(
    aiEngine.requiresUserApproval(
      { url: "https://example.test/", text: "" },
      { type: "click", answer: "Submit the search query." },
      { kind: "button", label: "Search" },
    ),
    false,
  );
  const searchWithPurchaseContext = {
    url: "https://shop.example/search",
    title: "Product search",
    text: "Order total: $999. Confirm your purchase after selecting an item.",
  };
  const searchControl = { kind: "button", label: "Search products" };
  const searchPlanMentioningPurchase = {
    type: "click",
    answer: "Submit the search query to find the requested item for purchase.",
  };
  assert.equal(
    aiEngine.requiresUserApproval(
      searchWithPurchaseContext,
      searchPlanMentioningPurchase,
      searchControl,
    ),
    false,
    "A search control remains routine when the task or page mentions a later purchase.",
  );
  assert.equal(
    aiEngine.requiresManualFinalAction(
      searchWithPurchaseContext,
      searchPlanMentioningPurchase,
      searchControl,
    ),
    false,
  );
  assert.equal(
    aiEngine.requiresUserApproval(
      paymentPage,
      { type: "click", answer: "Place the order." },
      { kind: "button", label: "Place order" },
    ),
    true,
    "Placing an order still requires explicit confirmation.",
  );
  assert.equal(
    aiEngine.requiresManualFinalAction(
      paymentPage,
      { type: "click", answer: "Place the order." },
      { kind: "button", label: "Place order" },
    ),
    true,
  );
  assert.equal(
    aiEngine.requiresUserApproval(
      { url: "https://example.test/", text: "" },
      { type: "navigate", answer: "Open the payment page." },
      null,
    ),
    false,
    "Navigation is safe even if its description mentions a consequential page.",
  );
  assert.equal(
    aiEngine.requiresManualFinalAction(
      { url: "https://shop.example/product", text: "Product details." },
      { type: "click" },
      { kind: "button", label: "Add to cart" },
    ),
    false,
  );
  assert.equal(
    aiEngine.requiresManualFinalAction(
      { url: "https://shop.example/product", text: "Product details." },
      { type: "click" },
      { kind: "button", label: "Buy now" },
    ),
    true,
  );
  assert.equal(
    aiEngine.requiresManualFinalAction(
      {
        url: "https://example.test/settings",
        title: "Confirm account change",
        text: "This will permanently delete the account and cannot be undone.",
      },
      { type: "click" },
      { kind: "button", label: "Continue" },
    ),
    true,
    "Generic confirmation controls should be held when page context describes an irreversible effect.",
  );
  assert.equal(
    aiEngine.requiresManualFinalAction(
      { url: "https://example.test/search", text: "Search results" },
      { type: "click", answer: "Submit the search query." },
      { kind: "button", label: "Search" },
    ),
    false,
  );
  assert.equal(
    aiEngine.requiresPaymentApproval(
      {
        url: "https://shop.example/product/phone",
        text: "Product details",
      },
      { type: "click" },
      { kind: "button", label: "Buy now" },
    ),
    false,
  );

  let browsingPage = {
    url: "https://www.flipkart.com/",
    title: "Search products",
    text: "Order total: $999. Confirm your purchase after selecting an item.",
    elements: [
      { id: 0, kind: "input", label: "Search products" },
      { id: 1, kind: "button", label: "Search products" },
      { id: 2, kind: "button", label: "Find products" },
    ],
  };
  let browsingPlannerCalls = 0;
  let browsingVerificationCalls = 0;
  let browsingApprovalCalls = 0;
  const browsingExecutions = [];
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      browsingVerificationCalls += 1;
      return ollamaResponse({
        status: "partially_completed",
        reply: "The product details are visible; the purchase has not been placed.",
        evidence: ["iPhone 18 Pro. Price: $999. In stock."],
        remaining: ["Confirm the purchase before placing an order."],
        canContinue: false,
      });
    }
    browsingPlannerCalls += 1;
    return ollamaResponse(
      browsingPlannerCalls === 1
        ? {
            action: "click",
            targetId: 1,
            answer:
              "Submit the search query to find the requested item for purchase.",
          }
        : browsingPlannerCalls === 2
          ? {
              action: "click",
              targetId: 0,
              answer: "Open the matching product details.",
            }
          : {
              action: "answer",
              answer: "The requested product details are visible.",
            },
    );
  };
  const browsingTask = await aiEngine.runBrowserTask(
    "Buy iPhone 18 Pro in Flipkart",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      maxSteps: 4,
      getPageSnapshot: async () => structuredClone(browsingPage),
      executeAction: async ({ plan, target }) => {
        browsingExecutions.push({ type: plan.type, target: target?.label || "" });
        if (plan.type === "click") {
          if (target.label === "Search products") {
            browsingPage = {
              url: "https://www.flipkart.com/search?q=iPhone%2018%20Pro",
              title: "Search results",
              text: "Results for iPhone 18 Pro. Compare model and price before selecting.",
              elements: [
                {
                  id: 0,
                  kind: "link",
                  label: "iPhone 18 Pro",
                  href: "https://www.flipkart.com/product/iphone-18-pro",
                },
              ],
            };
          } else {
            assert.equal(target.label, "iPhone 18 Pro");
            browsingPage = {
              url: "https://www.flipkart.com/product/iphone-18-pro",
              title: "iPhone 18 Pro details",
              text: "iPhone 18 Pro. Price: $999. In stock. Merchant: Example Shop.",
              elements: [],
            };
          }
        } else if (plan.type === "type") {
          assert.equal(plan.value, "iPhone 18 Pro");
        }
        return { success: true, description: "The browser action completed." };
      },
      requestUserApproval: async () => {
        browsingApprovalCalls += 1;
        return false;
      },
    },
  );
  assert.equal(browsingTask.taskState, "PARTIALLY_COMPLETED");
  assert.deepEqual(
    browsingExecutions.map(({ type }) => type),
    ["type", "click", "click"],
    "Search entry, search submission, and product navigation should run automatically.",
  );
  assert.equal(browsingExecutions[0].target, "Search products");
  assert.equal(browsingExecutions[1].target, "Search products");
  assert.equal(browsingExecutions[2].target, "iPhone 18 Pro");
  assert.match(browsingTask.page.url, /\/product\/iphone-18-pro$/);
  assert.equal(browsingApprovalCalls, 0);
  assert.equal(browsingPlannerCalls, 3);
  assert.equal(browsingVerificationCalls, 1);

  let paymentActionExecutions = 0;
  let approvalDetails;
  const paymentTaskProgress = [];
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    return isTaskVerificationRequest(body)
      ? ollamaResponse(
          completedTaskVerification(
            "Order confirmed. Thank you for your order.",
            "Your order is confirmed.",
          ),
        )
      : ollamaResponse(paymentPlan);
  };
  const declinedPaymentTask = await aiEngine.runBrowserTask("Buy this item", {
    getRuntimeDiagnostics: healthyRuntimeDiagnostics,
    getPageSnapshot: async () => paymentPage,
    executeAction: async () => {
      paymentActionExecutions += 1;
      return { success: true };
    },
    requestPaymentApproval: async (details) => {
      approvalDetails = details;
      return false;
    },
    onProgress: async (progress) => paymentTaskProgress.push(progress),
  });
  assert.equal(declinedPaymentTask.taskState, "READY_FOR_USER_ACTION");
  assert.equal(paymentActionExecutions, 0);
  assert.equal(approvalDetails, undefined);
  assert(
    paymentTaskProgress.some(({ state }) => state === "ready_for_user_action"),
  );
  assert.match(declinedPaymentTask.reply, /complete it manually in the browser/i);

  let approvedPage = { ...paymentPage };
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    return isTaskVerificationRequest(body)
      ? ollamaResponse(
          completedTaskVerification(
            "Order confirmed. Thank you for your order.",
            "Your order is confirmed.",
          ),
        )
      : ollamaResponse(paymentPlan);
  };
  const approvedPaymentTask = await aiEngine.runBrowserTask("Buy this item", {
    getRuntimeDiagnostics: healthyRuntimeDiagnostics,
    getPageSnapshot: async () => approvedPage,
    executeAction: async () => {
      paymentActionExecutions += 1;
      approvedPage = {
        ...paymentPage,
        text: "Order confirmed. Thank you for your order.",
      };
      return { success: true, description: "Payment submitted." };
    },
    requestPaymentApproval: async () => true,
  });
  assert.equal(approvedPaymentTask.taskState, "READY_FOR_USER_ACTION");
  assert.equal(approvedPaymentTask.paymentApproved, undefined);
  assert.match(approvedPaymentTask.reply, /stopped before the final consequential action/i);
  assert.equal(paymentActionExecutions, 0);

  let continuingPage = {
    url: "https://example.test/requests",
    title: "Request",
    text: "Request ready.",
    elements: [{ id: 0, kind: "button", label: "Submit request" }],
  };
  let continuingPlannerCalls = 0;
  let continuingVerifierCalls = 0;
  const continuingExecutions = [];
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      continuingVerifierCalls += 1;
      return ollamaResponse(
        continuingVerifierCalls === 1
          ? {
              status: "partially_completed",
              reply: "The request was submitted; its status still needs checking.",
              evidence: ["Request submitted."],
              remaining: ["Open the request status."],
              canContinue: true,
            }
          : completedTaskVerification(
              "Status: complete. Request submitted.",
              "The submitted request is complete.",
            ),
      );
    }
    continuingPlannerCalls += 1;
    return ollamaResponse(
      continuingPlannerCalls === 1
        ? {
            action: "click",
            targetId: 0,
            answer: "Submit the request.",
          }
        : continuingPlannerCalls === 2
          ? {
              action: "click",
              targetId: 0,
              answer: "View the request status.",
            }
          : {
              action: "answer",
              answer: "The request status is complete.",
            },
    );
  };
  const heldBeforeSubmission = await aiEngine.runBrowserTask(
    "Submit the request and verify its status",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => continuingPage,
      requestUserApproval: async () => true,
      executeAction: async ({ plan }) => {
        continuingExecutions.push(plan.type);
        continuingPage =
          plan.type === "click" && continuingExecutions.length === 1
            ? {
                ...continuingPage,
                text: "Request submitted. Status is pending.",
                elements: [{ id: 0, kind: "link", label: "View status" }],
              }
            : {
                ...continuingPage,
                text: "Status: complete. Request submitted.",
                elements: [],
              };
        return { success: true };
      },
    },
  );
  assert.equal(heldBeforeSubmission.taskState, "READY_FOR_USER_ACTION");
  assert.deepEqual(continuingExecutions, []);
  assert.equal(continuingPlannerCalls, 1);
  assert.equal(continuingVerifierCalls, 0);
  assert.match(heldBeforeSubmission.reply, /complete it manually in the browser/i);

  globalThis.fetch = async () =>
    new Response(
      `${JSON.stringify({
        response: JSON.stringify({ action: "navigate", url: "javascript:alert(1)" }),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  await assert.rejects(
    () => aiEngine.planBrowserAction("Run a script"),
    /HTTP or HTTPS navigation/i,
  );

  globalThis.fetch = async () => {
    throw new TypeError("fetch failed", {
      cause: Object.assign(new Error("Connection refused"), { code: "ECONNREFUSED" }),
    });
  };

  await assert.rejects(
    () => aiEngine.chat("Say hello"),
    (error) =>
      error.message.includes(
        "Cannot connect to the configured Ollama server at http://127.0.0.1:11434",
      ) &&
      error.message.includes("VPN/private network"),
  );

  globalThis.fetch = async () =>
    new Response('{"error":"model \\"qwen3.5:4b\\" not found"}', {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });

  await assert.rejects(
    () => aiEngine.chat("Say hello"),
    (error) =>
      error.message.includes(
        'The configured Ollama server (http://127.0.0.1:11434) does not have model "qwen3.5:4b"',
      ),
  );

  process.env.OLLAMA_BASE_URL = "https://user:pass@ollama.example.invalid/proxy";
  process.env.OLLAMA_MODEL = "remote-qwen:4b";
  process.env.OLLAMA_TIMEOUT = "250";
  process.env.OLLAMA_API_KEY = "remote-test-secret";
  const { default: remoteAiEngine } = await import(
    "../backend/aiEngine.js?remote-ollama-tests"
  );
  assert.deepEqual(remoteAiEngine.getOllamaConfig(), {
    baseUrl: "https://ollama.example.invalid/proxy",
    model: "remote-qwen:4b",
    keepAlive: "10m",
    preloadEnabled: true,
    timeoutMs: 250,
  });
  assert.doesNotMatch(
    JSON.stringify(remoteAiEngine.getOllamaConfig()),
    /remote-test-secret|user|pass/,
  );

  const remoteHealthRequests = [];
  globalThis.fetch = async (url, request = {}) => {
    remoteHealthRequests.push({
      url: String(url),
      authorization: request.headers?.Authorization,
    });
    if (String(url).endsWith("/api/tags")) {
      return new Response(
        JSON.stringify({ models: [{ name: "remote-qwen:4b" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(
      JSON.stringify({
        models: [{ name: "remote-qwen:4b", size_vram: 0 }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const remoteHealth = await remoteAiEngine.getOllamaRuntimeDiagnostics();
  assert.equal(remoteHealth.status, "connected");
  assert.equal(remoteHealth.modelAvailable, true);
  assert.deepEqual(
    remoteHealthRequests.map(({ url }) => url),
    ["https://ollama.example.invalid/proxy/api/tags"],
  );
  assert(
    remoteHealthRequests.every(
      ({ authorization }) => authorization === "Bearer remote-test-secret",
    ),
  );

  let remoteStream = "";
  globalThis.fetch = async (url, request) => {
    assert.equal(
      String(url),
      "https://ollama.example.invalid/proxy/api/generate",
    );
    assert.equal(request.headers.Authorization, "Bearer remote-test-secret");
    const body = JSON.parse(request.body);
    assert.equal(body.model, "remote-qwen:4b");
    assert.equal(body.keep_alive, "10m");
    assert.equal(body.stream, true);
    return new Response(
      `${JSON.stringify({ response: "Remote ", done: false })}\n${JSON.stringify({ response: "reply", done: false })}\n${JSON.stringify({ response: "", done: true })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };
  const remoteChat = await remoteAiEngine.chat("Say hello remotely", {
    onStream: async (chunk) => {
      remoteStream += chunk;
    },
  });
  assert.equal(remoteChat.reply, "Remote reply");
  assert.equal(remoteStream, "Remote reply");
  assert.equal(remoteChat.model, "remote-qwen:4b");

  globalThis.fetch = async () =>
    new Response("not-json\n", {
      status: 200,
      headers: { "Content-Type": "application/x-ndjson" },
    });
  await assert.rejects(
    () => remoteAiEngine.chat("Handle an invalid stream"),
    /invalid JSON in its response stream/i,
  );

  globalThis.fetch = async () =>
    new Response("not-json", {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  const invalidRemoteHealth =
    await remoteAiEngine.getOllamaRuntimeDiagnostics();
  assert.equal(invalidRemoteHealth.status, "disconnected");
  assert.match(invalidRemoteHealth.error, /invalid JSON from \/api\/tags/i);

  let remotePlannerRequests = 0;
  globalThis.fetch = async (url, request) => {
    assert.equal(
      String(url),
      "https://ollama.example.invalid/proxy/api/chat",
    );
    assert.equal(request.headers.Authorization, "Bearer remote-test-secret");
    const body = JSON.parse(request.body);
    assert.equal(body.model, "remote-qwen:4b");
    assert.deepEqual(body.messages, [
      {
        role: "user",
        content: getRequestPrompt(body),
      },
    ]);
    assert.equal(body.think, false);
    assert.equal(body.stream, false);
    assert.equal(
      body.format.properties.actions.items.oneOf.length,
      11,
    );
    remotePlannerRequests += 1;
    const planResponse =
      remotePlannerRequests === 1
        ? { action: "search", targetId: 0 }
        : {
            actions: [
              {
                action: "type",
                targetId: 0,
                value: "private network",
              },
            ],
          };
    return ollamaChatResponse(planResponse);
  };
  const remotePlan = await remoteAiEngine.planBrowserAction(
    "Enter the host name in the endpoint field",
    {
      page: {
        elements: [{ id: 0, kind: "input", label: "Endpoint" }],
      },
    },
  );
  assert.equal(remotePlannerRequests, 2);
  assert.equal(remotePlan.plan.type, "type");

  globalThis.fetch = async () => {
    throw new TypeError("fetch failed", {
      cause: Object.assign(new Error("Connection refused"), {
        code: "ECONNREFUSED",
      }),
    });
  };
  const remoteDisconnected =
    await remoteAiEngine.getOllamaRuntimeDiagnostics();
  assert.equal(remoteDisconnected.status, "disconnected");
  assert.equal(
    remoteDisconnected.baseUrl,
    "https://ollama.example.invalid/proxy",
  );
  assert.match(remoteDisconnected.error, /ollama\.example\.invalid/);

  globalThis.fetch = async (url) => {
    assert.equal(
      String(url),
      "https://ollama.example.invalid/proxy/api/tags",
    );
    return new Response(
      JSON.stringify({ models: [{ name: "another-model:latest" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const remoteModelMissing =
    await remoteAiEngine.getOllamaRuntimeDiagnostics();
  assert.equal(remoteModelMissing.status, "model_unavailable");
  assert.equal(remoteModelMissing.connected, true);
  assert.equal(remoteModelMissing.modelAvailable, false);

  let taskInferenceStarted = false;
  const remoteTaskHealthStates = [];
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/api/chat")) taskInferenceStarted = true;
    return new Response(
      JSON.stringify({ models: [{ name: "another-model:latest" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const unavailableModelTask = await remoteAiEngine.runBrowserTask(
    "Search for a page",
    {
        getPageSnapshot: async () => ({
          url: "https://example.test/",
          elements: [],
        }),
        executeAction: async () => ({ success: true }),
        onProgress: async ({ state, status }) => {
          if (state === "ollama_health") remoteTaskHealthStates.push(status);
        },
      },
  );
  assert.equal(unavailableModelTask.success, false);
  assert.equal(unavailableModelTask.taskState, "FAILED");
  assert.match(unavailableModelTask.reply, /not installed on the configured Ollama server/i);
  assert.equal(taskInferenceStarted, false);
  assert.deepEqual(remoteTaskHealthStates, ["checking", "model_unavailable"]);

  let timedOutVerificationActionCount = 0;
  let timedOutVerificationPlanCount = 0;
  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    if (isTaskVerificationRequest(body)) {
      return await new Promise((_resolve, reject) => {
        request.signal.addEventListener(
          "abort",
          () => reject(new DOMException("Aborted", "AbortError")),
          { once: true },
        );
      });
    }
    timedOutVerificationPlanCount += 1;
    return ollamaChatResponse(
      timedOutVerificationPlanCount === 1
        ? { action: "click", targetId: 0, answer: "Open the result." }
        : { action: "answer", answer: "The result is open." },
    );
  };
  const timedOutVerificationTask = await remoteAiEngine.runBrowserTask(
    "Click the Example result link.",
    {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => ({
        url: "https://example.test/search",
        title: "Search results",
        text: "Example result",
        elements: [
          {
            id: 0,
            ref: "e1",
            kind: "link",
            label: "Example result",
            href: "https://example.test/result",
          },
        ],
      }),
      executeAction: async () => {
        timedOutVerificationActionCount += 1;
        return { success: true, description: "Clicked the result." };
      },
    },
  );
  assert.equal(timedOutVerificationTask.taskState, "PARTIALLY_COMPLETED");
  assert.equal(timedOutVerificationTask.verificationUncertain, true);
  assert.equal(timedOutVerificationTask.actions.length, 1);
  assert.equal(timedOutVerificationActionCount, 1);

  globalThis.fetch = async (_url, request) =>
    await new Promise((_resolve, reject) => {
      request.signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        { once: true },
      );
    });
  await assert.rejects(
    () => remoteAiEngine.chat("This request should time out"),
    /timed out after 250 ms/i,
  );

  delete process.env.OLLAMA_API_KEY;
  process.env.OLLAMA_BASE_URL =
    "https://basic-user:basic-pass@ollama-basic.example.invalid/reverse";
  process.env.OLLAMA_MODEL = "qwen3.5:4b";
  const { default: basicAuthAiEngine } = await import(
    "../backend/aiEngine.js?basic-auth-ollama-tests"
  );
  globalThis.fetch = async (_url, request) => {
    assert.equal(
      request.headers.Authorization,
      `Basic ${Buffer.from("basic-user:basic-pass").toString("base64")}`,
    );
    return new Response(
      JSON.stringify({ models: [{ name: "qwen3.5:4b" }] }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };
  const basicAuthHealth =
    await basicAuthAiEngine.getOllamaRuntimeDiagnostics();
  assert.equal(basicAuthHealth.status, "connected");
  assert.equal(
    basicAuthHealth.baseUrl,
    "https://ollama-basic.example.invalid/reverse",
  );
  assert.doesNotMatch(basicAuthHealth.baseUrl, /basic-user|basic-pass/);

  console.log("Ollama chat connection and model diagnostics tests passed");
} finally {
  if (originalFetchDescriptor) {
    Object.defineProperty(globalThis, "fetch", originalFetchDescriptor);
  } else {
    delete globalThis.fetch;
  }
  for (const [key, value] of Object.entries(originalOllamaEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
