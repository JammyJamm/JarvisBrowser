//==========================================================
//
// tests/run-all-tests.js
//
// Master Test Runner for Jarvis Agentic Browser Test Suite
//
//==========================================================

import { spawn } from "child_process";
import { randomUUID } from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { createInterface } from "readline";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const testFiles = [
  "test-preload-bridge.js",
  "test-conversation-manager.js",
  "test-shared-packages.js",
  "test-shared-ui-smoke.js",
  "test-project-documents.js",
  "test-my-doc-supabase.js",
  "test-ollama-model-lifecycle.js",
  "test-camofox-browser-provider.js",
  "test-human-verification.js",
  "test-ai-engine.js",
  "test-playwright-mcp-agent.js",
  "test-browser-agent.js",
  "test-page-agent.js",
  "test-capture-ocr.js",
  "test-tab-manager.js",
];

function positiveInteger(value, fallback, maximum) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0
    ? Math.min(parsed, maximum)
    : fallback;
}

function emitLine(line, metrics) {
  if (line.startsWith("[ValidationMetric]")) {
    try {
      metrics.push(JSON.parse(line.slice("[ValidationMetric]".length)));
    } catch (error) {
      console.warn("[Validation] Ignoring malformed timing record:", error.message);
    }
  } else {
    const stage = line.match(
      /^\[Browser Agent\]\s+([\w_]+)\s+completed\b.*?\bduration=(\d+)ms\b/,
    );
    if (stage) {
      metrics.push({
        name: `browser_agent.${stage[1]}`,
        durationMs: Number(stage[2]),
      });
    }
    console.log(line);
  }
}

async function runTest(file, runId, metrics) {
  const fullPath = path.join(__dirname, file);
  const startedAt = performance.now();
  console.log(`\n========================================`);
  console.log(`RUNNING: ${file}`);
  console.log(`========================================`);

  const proc = spawn(
    process.execPath,
    ["--require", path.join(__dirname, "validation-bootstrap.cjs"), fullPath],
    {
      env: {
        ...process.env,
        JARVIS_VALIDATION_RUN_ID: runId,
        JARVIS_VALIDATION_SUITE: file,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const outputStreams = [proc.stdout, proc.stderr].map((stream) =>
    createInterface({ input: stream }),
  );
  for (const stream of outputStreams) {
    stream.on("line", (line) => emitLine(line, metrics));
  }

  const outcome = await new Promise((resolve) => {
    proc.once("error", (error) => resolve({ code: 1, error }));
    proc.once("close", (code, signal) =>
      resolve({ code: code ?? 1, signal }),
    );
  });
  for (const stream of outputStreams) stream.close();
  if (outcome.error) {
    console.error(`[Validation] Could not start ${file}:`, outcome.error);
  }
  return {
    file,
    success: outcome.code === 0,
    durationMs: performance.now() - startedAt,
  };
}

function percentile(values, ratio) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(ratio * sorted.length) - 1];
}

function summarizeMetricSamples(metrics) {
  const grouped = new Map();
  for (const metric of metrics) {
    if (!Number.isFinite(metric.durationMs)) continue;
    const samples = grouped.get(metric.name) || [];
    samples.push(metric.durationMs);
    grouped.set(metric.name, samples);
  }

  const rows = [...grouped.entries()]
    .map(([name, samples]) => ({
      name,
      count: samples.length,
      average: samples.reduce((sum, sample) => sum + sample, 0) / samples.length,
      p50: percentile(samples, 0.5),
      p95: percentile(samples, 0.95),
      enoughSamples: samples.length >= 5,
    }))
    .sort((a, b) => b.average - a.average);

  console.log("\nVALIDATION OPERATION PROFILE");
  console.log("Operation                          n      avg        P50        P95");
  for (const row of rows) {
    const p50 = row.enoughSamples ? `${row.p50.toFixed(1)} ms` : "n/a";
    const p95 = row.enoughSamples ? `${row.p95.toFixed(1)} ms` : "n/a";
    console.log(
      `${row.name.padEnd(32)} ${String(row.count).padStart(3)}  ${row.average.toFixed(1).padStart(8)} ms  ${p50.padStart(9)}  ${p95.padStart(9)}`,
    );
  }
  console.log("P50/P95 are omitted for operation groups with fewer than 5 samples.");
}

async function main() {
  const validationStartedAt = performance.now();
  const runId = randomUUID();
  const concurrency = positiveInteger(
    process.env.VALIDATION_CONCURRENCY,
    4,
    4,
  );
  console.log("Starting Jarvis Browser Test Suite...\n");
  console.log(`Running ${testFiles.length} independent suites with concurrency ${concurrency}.`);
  const results = new Array(testFiles.length);
  const metrics = [];
  let nextTestIndex = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, testFiles.length) },
    async () => {
      while (nextTestIndex < testFiles.length) {
        const index = nextTestIndex;
        nextTestIndex += 1;
        results[index] = await runTest(testFiles[index], runId, metrics);
      }
    },
  );
  await Promise.all(workers);

  console.log("\n========================================");
  console.log("TEST RUN SUMMARY");
  console.log("========================================");

  let allPassed = true;
  for (const r of results) {
    console.log(`${r.success ? "✅ PASSED" : "❌ FAILED"}: ${r.file}`);
    console.log(`   suite duration: ${r.durationMs.toFixed(0)} ms`);
    if (!r.success) allPassed = false;
  }

  const buildDurationMs = Number(process.env.JARVIS_VALIDATION_BUILD_MS);
  if (Number.isFinite(buildDurationMs) && buildDurationMs > 0) {
    metrics.push({ name: "ui_build", durationMs: buildDurationMs });
  }
  summarizeMetricSamples(metrics);
  console.log(
    `Total test validation duration: ${(performance.now() - validationStartedAt).toFixed(0)} ms`,
  );
  if (allPassed) {
    console.log(`\n🎉 ALL ${testFiles.length} TEST SUITES PASSED!`);
    process.exit(0);
  } else {
    console.error(`\n❌ SOME TESTS FAILED`);
    process.exit(1);
  }
}

main();
