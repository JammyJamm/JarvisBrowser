"use strict";

const { spawn } = require("node:child_process");

const DEFAULT_ENDPOINT = "http://127.0.0.1:11434/api/generate";
const CHECK_TIMEOUT_MS = 1500;

function getTagsUrl() {
  let endpoint;
  try {
    endpoint = new URL(process.env.OLLAMA_ENDPOINT || DEFAULT_ENDPOINT);
  } catch (error) {
    throw new Error(`Invalid OLLAMA_ENDPOINT: ${error.message}`);
  }

  endpoint.pathname = "/api/tags";
  endpoint.search = "";
  endpoint.hash = "";
  return endpoint;
}

async function isOllamaAvailable() {
  const url = getTagsUrl();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function waitForShutdown() {
  return new Promise((resolve) => {
    const keepAlive = setInterval(() => {}, 60_000);
    const shutdown = () => {
      clearInterval(keepAlive);
      process.removeListener("SIGINT", shutdown);
      process.removeListener("SIGTERM", shutdown);
      resolve();
    };

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
}

async function startOllama() {
  if (await isOllamaAvailable()) {
    console.log("[Ollama] Reusing the server already running at the configured endpoint.");
    await waitForShutdown();
    return;
  }

  console.log("[Ollama] No server found; starting `ollama serve`.");
  const server = spawn("ollama", ["serve"], {
    stdio: "inherit",
    windowsHide: true,
  });
  let stopping = false;

  const forwardSignal = (signal) => {
    stopping = true;
    if (server.exitCode === null && !server.killed) {
      server.kill(signal);
    }
  };
  const onInterrupt = () => forwardSignal("SIGINT");
  const onTerminate = () => forwardSignal("SIGTERM");

  process.on("SIGINT", onInterrupt);
  process.on("SIGTERM", onTerminate);

  server.on("error", (error) => {
    console.error(`[Ollama] Could not start Ollama: ${error.message}`);
    process.exitCode = 1;
  });

  server.on("exit", async (code, signal) => {
    process.removeListener("SIGINT", onInterrupt);
    process.removeListener("SIGTERM", onTerminate);

    if (!stopping && (code !== 0 || signal) && (await isOllamaAvailable())) {
      console.log("[Ollama] Another server became available; reusing it.");
      return;
    }
    if (!stopping) {
      process.exitCode = code === 0 && !signal ? 1 : code || 1;
    }
  });
}

startOllama().catch((error) => {
  console.error(`[Ollama] ${error.message}`);
  process.exitCode = 1;
});
