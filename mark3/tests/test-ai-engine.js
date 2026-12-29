import assert from "node:assert/strict";

const ollamaEnvironmentKeys = [
  "OLLAMA_BASE_URL",
  "OLLAMA_ENDPOINT",
  "OLLAMA_MODEL",
  "OLLAMA_TIMEOUT",
  "OLLAMA_API_KEY",
  "OLLAMA_USERNAME",
  "OLLAMA_PASSWORD",
  "AI_MODEL",
];
const originalOllamaEnvironment = Object.fromEntries(
  ollamaEnvironmentKeys.map((key) => [key, process.env[key]]),
);
for (const key of ollamaEnvironmentKeys) delete process.env[key];
process.env.AI_MODEL = "qwen3.5:4b";

const originalFetch = globalThis.fetch;
const {
  default: aiEngine,
  verifyBrowserTask,
} = await import("../backend/aiEngine.js");
globalThis.__jarvisValidationMarkInitialized?.();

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

  assert.deepEqual(aiEngine.getOllamaConfig(), {
    baseUrl: "http://127.0.0.1:11434",
    model: "qwen3.5:4b",
    keepAlive: "10m",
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
    "http://127.0.0.1:11434/api/ps",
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
      ["chat", "answer", "ask_user", "navigate", "scroll", "click", "type", "select", "upload"],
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

  let navigationRepairAttempts = 0;
  let navigationRepairPrompt = "";
  const navigationRepairProgress = [];
  globalThis.fetch = async (_url, request) => {
    navigationRepairAttempts += 1;
    const body = JSON.parse(request.body);
    if (navigationRepairAttempts === 2) {
      navigationRepairPrompt = getRequestPrompt(body);
      return ollamaResponse({
        action: "navigate",
        url: "www.sample-shop.example",
        answer: "Open the requested shop.",
      });
    }
    return ollamaResponse({
      action: "navigate",
      answer: "Navigate to the requested shop.",
    });
  };
  const repairedNavigation = await aiEngine.planBrowserAction(
    "visit the sample shop, then find a travel mug",
    {
      page: {
        url: "https://example.test/",
        title: "Example",
        text: "Example page",
        elements: [],
      },
      onProgress: async (progress) => navigationRepairProgress.push(progress),
    },
  );
  assert.equal(navigationRepairAttempts, 2);
  assert.match(navigationRepairPrompt, /Validation error to correct/);
  assert.match(navigationRepairPrompt, /Previous invalid response/);
  assert.doesNotMatch(navigationRepairPrompt, /amazon/i);
  assert.deepEqual(repairedNavigation.plan, {
    type: "navigate",
    url: "https://www.sample-shop.example/",
    answer: "Open the requested shop.",
  });
  assert(
    navigationRepairProgress.some(({ state }) => state === "planner_retry"),
  );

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
    onProgress: async (progress) => taskProgress.push(progress),
  });
  assert.equal(task.success, true);
  assert.equal(task.taskState, "COMPLETED");
  assert.equal(task.reply, "The item is in your cart.");
  assert.equal(taskExecutions[0].plan.type, "click");
  assert.equal(taskExecutions[0].target.label, "Add to cart");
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
        assert.equal(options.purpose, "goal_verification_refresh");
        assert.equal(options.settleMs, 500);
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
  assert.equal(refreshSnapshotCount, 2);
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
  assert.equal(unchangedSnapshotCalls, 2);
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
        if (unavailableSnapshotCalls > 1) {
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
        assert.equal(details.action, "Send");
        return false;
      },
      onProgress: async (event) => approvalProgress.push(event),
    },
  );
  assert.equal(declinedEmailSend.taskState, "NEEDS_USER_INPUT");
  assert.equal(sendActionExecutions, 0);
  assert(
    approvalProgress.some(({ state }) => state === "waiting_for_user_approval"),
  );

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
  assert.equal(expiredApprovalTask.taskState, "NEEDS_USER_INPUT");
  assert.equal(expiredApprovalTask.approvalExpired, true);
  assert.equal(expiredApprovalTask.approvalDeclined, false);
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
  assert.equal(declinedUpload.taskState, "NEEDS_USER_INPUT");
  assert.equal(uploadSelections, 1);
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
  assert.equal(fullBatchSnapshots, 2);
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
  assert.equal(ambiguousActionTask.taskState, "COMPLETED");
  assert.equal(ambiguousActionTask.actionOutcomeUncertain, true);
  assert.equal(ambiguousActionExecutions, 1, "An ambiguous submit must never be repeated.");
  assert.match(ambiguousActionPrompt, /Ambiguous browser action/);
  assert.match(ambiguousActionPrompt, /"retried":false/);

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
  const runApprovalSnapshotScenario = async (approvalText) => {
    let currentPage = paymentPage;
    let actionExecutions = 0;
    const approvals = [];
    globalThis.fetch = async (_url, request) => {
      const body = JSON.parse(request.body);
      return isTaskVerificationRequest(body)
        ? ollamaResponse(
            completedTaskVerification("Order confirmed. Thank you for your order."),
          )
        : ollamaResponse(paymentPlan);
    };
    const result = await aiEngine.runBrowserTask("Buy this item", {
      getRuntimeDiagnostics: healthyRuntimeDiagnostics,
      getPageSnapshot: async () => currentPage,
      requestPaymentApproval: async (details) => {
        approvals.push(details);
        currentPage = { ...paymentPage, text: approvalText };
        return approvals.length === 1;
      },
      executeAction: async () => {
        actionExecutions += 1;
        currentPage = {
          ...paymentPage,
          text: "Order confirmed. Thank you for your order.",
        };
        return { success: true, description: "Payment submitted." };
      },
    });
    return { result, actionExecutions, approvals };
  };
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
  assert.equal(declinedPaymentTask.paymentDeclined, true);
  assert.equal(paymentActionExecutions, 0);
  assert(
    paymentTaskProgress.some(
      (progress) =>
        progress.state === "trace" &&
        progress.stage === "user_approval_wait" &&
        progress.phase === "completed",
    ),
  );
  const { actionFingerprint, ...visibleApprovalDetails } = approvalDetails;
  assert.deepEqual(visibleApprovalDetails, {
    merchant: "shop.example",
    amount: "₹1,234.00",
    action: "Pay now",
    target: "Pay now",
    risk: "financial",
    consequence: "This may charge ₹1,234.00 and submit a financial transaction.",
  });
  assert.equal(typeof actionFingerprint, "string");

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
  assert.equal(approvedPaymentTask.paymentApproved, true);
  assert.match(approvedPaymentTask.reply, /order is confirmed/i);
  assert.equal(paymentActionExecutions, 1);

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
  const continuedAfterApproval = await aiEngine.runBrowserTask(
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
  assert.equal(continuedAfterApproval.taskState, "COMPLETED");
  assert.deepEqual(continuingExecutions, ["click", "click"]);
  assert.equal(continuingPlannerCalls, 3);
  assert.equal(continuingVerifierCalls, 2);

  const stableTotalApproval = await runApprovalSnapshotScenario(
    "Order total INR 1234. Payment method. Discount: ₹100.00.",
  );
  assert.equal(stableTotalApproval.result.taskState, "COMPLETED");
  assert.equal(
    stableTotalApproval.actionExecutions,
    1,
    "A changing unrelated price must not invalidate approval of an unchanged order total.",
  );

  const changedTotalApproval = await runApprovalSnapshotScenario(
    "Order total: ₹2,000.00. Payment method.",
  );
  assert.equal(changedTotalApproval.result.taskState, "NEEDS_USER_INPUT");
  assert.equal(
    changedTotalApproval.actionExecutions,
    0,
    "A genuinely changed order total must still prevent the approved action.",
  );
  assert.equal(changedTotalApproval.approvals.length, 2);
  assert.equal(changedTotalApproval.approvals[1].amount, "₹2,000.00");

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
    [
      "https://ollama.example.invalid/proxy/api/tags",
      "https://ollama.example.invalid/proxy/api/ps",
    ],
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
      9,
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
  globalThis.fetch = originalFetch;
  for (const [key, value] of Object.entries(originalOllamaEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
