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
      elements: [{ id: 0, kind: "link", label: "Home", href: "https://owned.test/", placeholder: "" }],
    },
  });
  assert.deepEqual(plan.plan, {
    type: "click",
    targetId: 0,
    answer: "Open the Home link?",
  });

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
