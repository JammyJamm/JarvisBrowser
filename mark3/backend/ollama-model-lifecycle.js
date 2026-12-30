function createLifecycleError(message, code, cause) {
  const error = new Error(message, cause ? { cause } : undefined);
  error.name = "OllamaModelLifecycleError";
  error.code = code;
  return error;
}

export function normalizeOllamaModelName(name) {
  const normalized = String(name || "").trim().toLowerCase();
  if (!normalized) return "";
  const lastSlash = normalized.lastIndexOf("/");
  const lastColon = normalized.lastIndexOf(":");
  return lastColon > lastSlash ? normalized : `${normalized}:latest`;
}

function getModelName(model) {
  return normalizeOllamaModelName(model?.name || model?.model);
}

function getModelAllocation(model) {
  const totalBytes = Number.isFinite(model?.size) ? model.size : null;
  const gpuBytes = Number.isFinite(model?.size_vram)
    ? model.size_vram
    : null;
  const cpuBytes =
    totalBytes !== null && gpuBytes !== null
      ? Math.max(0, totalBytes - gpuBytes)
      : gpuBytes === 0
        ? totalBytes
        : null;
  const executionMode =
    gpuBytes === null
      ? "unknown"
      : gpuBytes === 0
        ? "CPU"
        : totalBytes === null
          ? "unknown"
          : cpuBytes === 0
            ? "GPU"
            : "mixed CPU/GPU";

  return {
    executionMode,
    memory: {
      totalBytes,
      cpuBytes,
      gpuBytes,
    },
  };
}

export function createOllamaModelLifecycle({
  getConfig,
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  if (typeof getConfig !== "function") {
    throw new TypeError("Ollama lifecycle requires a configuration provider.");
  }
  if (typeof fetchImpl !== "function") {
    throw new TypeError("Ollama lifecycle requires a fetch implementation.");
  }

  const preparationByConfiguration = new Map();

  const createRequestSignal = (signal, timeoutMs) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort(signal.reason);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    return {
      signal: controller.signal,
      cleanup() {
        clearTimeout(timeout);
        signal?.removeEventListener("abort", onAbort);
      },
    };
  };

  const requestJson = async (config, endpoint, init = {}, signal) => {
    const request = createRequestSignal(signal, config.timeoutMs);
    try {
      let response;
      try {
        response = await fetchImpl(endpoint, {
          ...init,
          signal: request.signal,
        });
      } catch (cause) {
        throw createLifecycleError(
          "Unable to reach the configured Ollama runtime.",
          "OLLAMA_UNAVAILABLE",
          cause,
        );
      }

      const responseText = await response.text();
      let body;
      try {
        body = responseText ? JSON.parse(responseText) : {};
      } catch (cause) {
        throw createLifecycleError(
          "The Ollama runtime returned invalid JSON.",
          "OLLAMA_INVALID_RESPONSE",
          cause,
        );
      }

      if (!response.ok || body.error) {
        const details = String(body.error || responseText || response.statusText);
        if (/out of memory|insufficient memory|failed to allocate|allocation failed|cuda.*(?:memory|alloc)|out of vram/i.test(details)) {
          throw createLifecycleError(
            `Ollama could not load the configured model because available memory is insufficient: ${details.slice(0, 300)}`,
            "MODEL_MEMORY_INSUFFICIENT",
          );
        }
        throw createLifecycleError(
          `Ollama runtime request failed${response.status ? ` with HTTP ${response.status}` : ""}: ${details.slice(0, 300)}`,
          "OLLAMA_RUNTIME_REQUEST_FAILED",
        );
      }
      return body;
    } finally {
      request.cleanup();
    }
  };

  const getEndpoint = (config, path) => {
    let base;
    try {
      base = new URL(config.baseUrl);
    } catch (cause) {
      throw createLifecycleError(
        "The configured Ollama base URL is invalid.",
        "OLLAMA_INVALID_CONFIGURATION",
        cause,
      );
    }
    const basePath = base.pathname.replace(/\/+$/, "");
    return new URL(`${basePath}${path}`, base.origin);
  };

  const getHeaders = (config) => ({
    ...(config.authorization
      ? { Authorization: config.authorization }
      : {}),
    "Content-Type": "application/json",
  });

  const inspectResidency = async (config = getConfig(), signal) => {
    const response = await requestJson(
      config,
      getEndpoint(config, "/api/ps"),
      {
        method: "GET",
        cache: "no-store",
        headers: getHeaders(config),
      },
      signal,
    );
    if (!Array.isArray(response.models)) {
      throw createLifecycleError(
        "Ollama returned an invalid model-residency response.",
        "OLLAMA_INVALID_RESPONSE",
      );
    }
    const loadedModel = response.models.find(
      (model) => getModelName(model) === normalizeOllamaModelName(config.model),
    );
    if (!loadedModel) {
      return {
        loaded: false,
        model: config.model,
        expiresAt: null,
        executionMode: "not loaded",
        memory: {
          totalBytes: null,
          cpuBytes: null,
          gpuBytes: null,
        },
      };
    }
    const allocation = getModelAllocation(loadedModel);
    return {
      loaded: true,
      model: config.model,
      expiresAt: loadedModel.expires_at || null,
      ...allocation,
    };
  };

  const prepareModel = async (config, signal) => {
    const before = await inspectResidency(config, signal);
    if (before.loaded) {
      return {
        residencyBefore: before,
        modelLoadMs: 0,
        coldStart: false,
      };
    }

    const startedAt = performance.now();
    const warmup = await requestJson(
      config,
      getEndpoint(config, "/api/generate"),
      {
        method: "POST",
        headers: getHeaders(config),
        body: JSON.stringify({
          model: config.model,
          prompt: "",
          stream: false,
          ...(config.keepAlive ? { keep_alive: config.keepAlive } : {}),
          options: {
            num_predict: 1,
            temperature: 0,
          },
        }),
      },
      signal,
    );
    const after = await inspectResidency(config, signal);
    if (!after.loaded) {
      throw createLifecycleError(
        "Ollama accepted the model-load request but the model is not resident.",
        "MODEL_RESIDENCY_UNCONFIRMED",
      );
    }
    const providerLoadMs = Number(warmup.load_duration) / 1_000_000;
    return {
      residencyBefore: before,
      residencyAfterLoad: after,
      coldStart: true,
      modelLoadMs:
        Number.isFinite(providerLoadMs) && providerLoadMs > 0
          ? Math.round(providerLoadMs)
          : Math.round(performance.now() - startedAt),
    };
  };

  const ensureModelResident = async (signal) => {
    const config = getConfig();
    const key = JSON.stringify([
      config.baseUrl,
      config.model,
      config.keepAlive || "",
      config.authorization || "",
    ]);
    let preparation = preparationByConfiguration.get(key);
    if (!preparation) {
      preparation = prepareModel(config, signal);
      preparationByConfiguration.set(key, preparation);
    }
    try {
      return await preparation;
    } finally {
      if (preparationByConfiguration.get(key) === preparation) {
        preparationByConfiguration.delete(key);
      }
    }
  };

  return {
    ensureModelResident,
    inspectResidency,
    preload: ensureModelResident,
  };
}
