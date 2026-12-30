import assert from "node:assert/strict";
import {
  createOllamaModelLifecycle,
  normalizeOllamaModelName,
} from "../backend/ollama-model-lifecycle.js";

const jsonResponse = (value, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const model = (name, sizeVram = 0) => ({
  name,
  size: 1000,
  size_vram: sizeVram,
  expires_at: "2099-01-01T00:00:00Z",
});

assert.equal(normalizeOllamaModelName("Example/Model"), "example/model:latest");
assert.equal(
  normalizeOllamaModelName("Example/Model:Q4_K_M"),
  "example/model:q4_k_m",
);

let config = {
  baseUrl: "http://ollama.test/proxy",
  model: "example/model",
  keepAlive: "45m",
  timeoutMs: 1000,
};
let residentModels = [];
const requests = [];
let loadDurationNs = 480_000_000;
const lifecycle = createOllamaModelLifecycle({
  getConfig: () => config,
  fetchImpl: async (url, request) => {
    const path = new URL(url).pathname;
    requests.push({
      url: String(url),
      path,
      method: request.method,
      body: request.body,
    });
    if (path.endsWith("/api/ps")) {
      return jsonResponse({ models: residentModels });
    }
    if (path.endsWith("/api/generate")) {
      const body = JSON.parse(request.body);
      assert.equal(body.prompt, "");
      assert.equal(body.stream, false);
      assert.equal(body.keep_alive, config.keepAlive);
      residentModels = [
        model(normalizeOllamaModelName(body.model), 600),
      ];
      return jsonResponse({ load_duration: loadDurationNs });
    }
    throw new Error(`Unexpected request: ${request.method} ${path}`);
  },
});

const coldStart = await lifecycle.ensureModelResident();
assert.equal(coldStart.coldStart, true);
assert.equal(coldStart.modelLoadMs, 480);
assert.equal(coldStart.residencyBefore.loaded, false);
assert.equal(coldStart.residencyAfterLoad.executionMode, "mixed CPU/GPU");
assert.equal(coldStart.residencyAfterLoad.memory.cpuBytes, 400);
assert.equal(
  requests.filter(({ path }) => path.endsWith("/api/generate")).length,
  1,
);

const warmStart = await lifecycle.ensureModelResident();
assert.equal(warmStart.coldStart, false);
assert.equal(warmStart.modelLoadMs, 0);
assert.equal(warmStart.residencyBefore.loaded, true);
assert.equal(
  requests.filter(({ path }) => path.endsWith("/api/generate")).length,
  1,
);

residentModels = [];
const afterEviction = await lifecycle.ensureModelResident();
assert.equal(afterEviction.coldStart, true);
assert.equal(
  requests.filter(({ path }) => path.endsWith("/api/generate")).length,
  2,
);

residentModels = [];
const afterServerRestart = await lifecycle.ensureModelResident();
assert.equal(afterServerRestart.coldStart, true);
assert.equal(
  requests.filter(({ path }) => path.endsWith("/api/generate")).length,
  3,
);

residentModels = [];
config = {
  ...config,
  baseUrl: "http://other-ollama.test",
  model: "another/model:8b",
  keepAlive: "2h",
};
loadDurationNs = 125_000_000;
const afterServerRestartAndConfigChange = await lifecycle.ensureModelResident();
assert.equal(afterServerRestartAndConfigChange.coldStart, true);
assert.equal(afterServerRestartAndConfigChange.modelLoadMs, 125);
const latestLoadRequest = requests
  .filter(({ path }) => path.endsWith("/api/generate"))
  .at(-1);
assert.equal(
  JSON.parse(latestLoadRequest.body).model,
  "another/model:8b",
);
assert.equal(
  latestLoadRequest.url,
  "http://other-ollama.test/api/generate",
);
assert.equal(JSON.parse(latestLoadRequest.body).keep_alive, "2h");
assert.equal(
  requests.filter(({ path }) => path.endsWith("/api/ps")).length,
  9,
);

const incompleteAllocation = createOllamaModelLifecycle({
  getConfig: () => config,
  fetchImpl: async () =>
    jsonResponse({ models: [{ name: "another/model:8b", size_vram: 600 }] }),
});
const allocationWithoutTotalSize =
  await incompleteAllocation.inspectResidency();
assert.equal(allocationWithoutTotalSize.executionMode, "unknown");
assert.equal(allocationWithoutTotalSize.memory.gpuBytes, 600);
assert.equal(allocationWithoutTotalSize.memory.cpuBytes, null);

let releaseResidencyCheck;
const residencyCheckBlocked = new Promise((resolve) => {
  releaseResidencyCheck = resolve;
});
residentModels = [];
let concurrentPsCalls = 0;
let concurrentLoads = 0;
const concurrentLifecycle = createOllamaModelLifecycle({
  getConfig: () => config,
  fetchImpl: async (url, request) => {
    if (new URL(url).pathname.endsWith("/api/ps")) {
      concurrentPsCalls += 1;
      if (concurrentPsCalls === 1) await residencyCheckBlocked;
      return jsonResponse({ models: residentModels });
    }
    concurrentLoads += 1;
    residentModels = [model("another/model:8b", 1000)];
    return jsonResponse({ load_duration: 100_000_000 });
  },
});
const concurrentResults = [
  concurrentLifecycle.ensureModelResident(),
  concurrentLifecycle.ensureModelResident(),
];
while (concurrentPsCalls === 0) {
  await new Promise((resolve) => setImmediate(resolve));
}
releaseResidencyCheck();
const concurrentPrepared = await Promise.all(concurrentResults);
assert.equal(concurrentLoads, 1);
assert(concurrentPrepared.every(({ coldStart: cold }) => cold));

const memoryFailure = createOllamaModelLifecycle({
  getConfig: () => config,
  fetchImpl: async (url) =>
    new URL(url).pathname.endsWith("/api/ps")
      ? jsonResponse({ models: [] })
      : jsonResponse(
          { error: "insufficient memory to allocate model" },
          500,
        ),
});
await assert.rejects(
  () => memoryFailure.ensureModelResident(),
  (error) => error.code === "MODEL_MEMORY_INSUFFICIENT",
);

console.log("Ollama model lifecycle regression tests passed");
