import assert from "node:assert/strict";

process.env.OLLAMA_ENDPOINT = "http://127.0.0.1:11434/api/generate";
process.env.AI_MODEL = "qwen3.5:4b";

const originalFetch = globalThis.fetch;
const { default: aiEngine } = await import("../backend/aiEngine.js");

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

  globalThis.fetch = async (_url, request) => {
    const body = JSON.parse(request.body);
    assert.equal(body.format, "json");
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
  const plan = await aiEngine.planBrowserAction("Open the Home link", {
    page: {
      elements: [{ id: 0, ref: "e1", kind: "link", label: "Home", href: "https://owned.test/", placeholder: "" }],
      text: '- link "Home" [ref=e1]',
    },
  });
  assert.deepEqual(plan.plan, {
    type: "click",
    targetId: 0,
    answer: "Open the Home link?",
  });

  let pageReferencePrompt = "";
  globalThis.fetch = async (_url, request) => {
    pageReferencePrompt = JSON.parse(request.body).prompt;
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
        elements: [{ id: 0, kind: "link", label: "Home" }],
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
    "Search for iPhone 18",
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
    repairPrompt = body.prompt;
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
  assert.match(repairPrompt, /exact integer targetId values/);
  assert.equal(repairedReferencePlan.plan.targetId, 0);

  let taskPlanIndex = 0;
  globalThis.fetch = async () => {
    const response = taskPlanIndex++ === 0
      ? { action: "click", targetId: 0, answer: "Add it to the cart." }
      : { action: "answer", answer: "The cart action is complete." };
    return new Response(
      `${JSON.stringify({ response: JSON.stringify(response), done: true })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };
  const taskExecutions = [];
  const taskProgress = [];
  const task = await aiEngine.runBrowserTask("Add the item to the cart", {
    getPageSnapshot: async () => ({
      url: "https://shop.example/",
      elements: [{ id: 0, kind: "button", label: "Add to cart" }],
    }),
    executeAction: async (request) => {
      taskExecutions.push(request);
      return { success: true, description: "Added to cart." };
    },
    onProgress: async (progress) => taskProgress.push(progress),
  });
  assert.equal(task.success, true);
  assert.equal(task.reply, "The cart action is complete.");
  assert.equal(taskExecutions[0].plan.type, "click");
  assert.equal(taskExecutions[0].target.label, "Add to cart");
  assert.equal(task.actions[0].result, "Added to cart.");
  assert.deepEqual(
    taskProgress.map(({ state }) => state),
    ["planned", "working", "step_complete", "complete"],
  );

  let longTaskPlanIndex = 0;
  globalThis.fetch = async () => {
    const response =
      longTaskPlanIndex++ < 7
        ? { action: "click", targetId: 0, answer: "Continue the task." }
        : { action: "answer", answer: "The long task is complete." };
    return new Response(
      `${JSON.stringify({ response: JSON.stringify(response), done: true })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  };
  let longTaskExecutions = 0;
  const longTask = await aiEngine.runBrowserTask("Complete this multi-step task", {
    getPageSnapshot: async () => ({
      url: "https://shop.example/catalog",
      text: "Product catalog",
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
  globalThis.fetch = async () =>
    new Response(
      `${JSON.stringify({
        response: JSON.stringify(paymentPlan),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  const declinedPaymentTask = await aiEngine.runBrowserTask("Buy this item", {
    getPageSnapshot: async () => paymentPage,
    executeAction: async () => {
      paymentActionExecutions += 1;
      return { success: true };
    },
    requestPaymentApproval: async (details) => {
      approvalDetails = details;
      return false;
    },
  });
  assert.equal(declinedPaymentTask.paymentDeclined, true);
  assert.equal(paymentActionExecutions, 0);
  assert.deepEqual(approvalDetails, {
    merchant: "shop.example",
    amount: "₹1,234.00",
    action: "Pay now",
  });

  let approvedPage = { ...paymentPage };
  globalThis.fetch = async () =>
    new Response(
      `${JSON.stringify({
        response: JSON.stringify(paymentPlan),
        done: true,
      })}\n`,
      { status: 200, headers: { "Content-Type": "application/x-ndjson" } },
    );
  const approvedPaymentTask = await aiEngine.runBrowserTask("Buy this item", {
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
  assert.match(approvedPaymentTask.reply, /order confirmation/i);
  assert.equal(paymentActionExecutions, 1);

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
      error.message.includes("Cannot connect to Ollama at http://127.0.0.1:11434/api/generate") &&
      error.message.includes("ollama serve") &&
      error.message.includes("ollama pull qwen3.5:4b"),
  );

  globalThis.fetch = async () =>
    new Response('{"error":"model \\"qwen3.5:4b\\" not found"}', {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });

  await assert.rejects(
    () => aiEngine.chat("Say hello"),
    (error) =>
      error.message.includes('Ollama does not have model "qwen3.5:4b"') &&
      error.message.includes("ollama pull qwen3.5:4b"),
  );

  console.log("Ollama chat connection and model diagnostics tests passed");
} finally {
  globalThis.fetch = originalFetch;
}
