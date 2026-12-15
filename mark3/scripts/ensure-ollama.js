"use strict";

const { spawn } = require("node:child_process");

const DEFAULT_BASE_URL = "http://127.0.0.1:11434";
const CHECK_TIMEOUT_MS = 1500;

function getConfiguredServer() {
  let base;
  try {
    base = new URL(
      process.env.OLLAMA_BASE_URL ||
        process.env.OLLAMA_ENDPOINT ||
        DEFAULT_BASE_URL,
    );
  } catch (error) {
    throw new Error(`Invalid Ollama server URL: ${error.message}`);
  }

  if (!["http:", "https:"].includes(base.protocol)) {
    throw new Error("Ollama server URL must use HTTP or HTTPS.");
  }
  const username = decodeURIComponent(base.username);
  const password = decodeURIComponent(base.password);
  base.username = "";
  base.password = "";
  base.search = "";
  base.hash = "";
  if (
    !process.env.OLLAMA_BASE_URL &&
    base.pathname.replace(/\/+$/, "").endsWith("/api/generate")
  ) {
    base.pathname = base.pathname
      .replace(/\/+$/, "")
      .slice(0, -"/api/generate".length);
  }
  base.pathname = base.pathname.replace(/\/+$/, "");

  const host = base.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return {
    base,
    username: process.env.OLLAMA_USERNAME || username,
    password: process.env.OLLAMA_PASSWORD || password,
    apiKey: process.env.OLLAMA_API_KEY || "",
    isRemote: !["localhost", "127.0.0.1", "::1"].includes(host),
  };
}

function getTagsUrl(server = getConfiguredServer()) {
  const basePath = server.base.pathname.replace(/\/+$/, "");
  return new URL(`${basePath}/api/tags`, server.base.origin);
}

async function isOllamaAvailable() {
  const server = getConfiguredServer();
  const url = getTagsUrl(server);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
  const headers = {};
  if (server.apiKey) {
    headers.Authorization = `Bearer ${server.apiKey}`;
  } else if (server.username || server.password) {
    headers.Authorization = `Basic ${Buffer.from(
      `${server.username}:${server.password}`,
    ).toString("base64")}`;
  }
  try {
    const response = await fetch(url, { signal: controller.signal, headers });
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
  const configuredServer = getConfiguredServer();
  if (configuredServer.isRemote) {
    console.log(
      `[Ollama] Remote server configured at ${configuredServer.base.origin}${configuredServer.base.pathname}; local Ollama startup is disabled.`,
    );
    await waitForShutdown();
    return;
  }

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
