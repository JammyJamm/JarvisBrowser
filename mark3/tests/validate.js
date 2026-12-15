import { spawn } from "child_process";
import { performance } from "perf_hooks";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function run(command, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env || process.env,
      stdio: "inherit",
      shell: options.shell || false,
    });
    child.once("error", (error) => {
      console.error(`[Validation] Could not start ${command}:`, error.message);
      resolve(1);
    });
    child.once("close", (code) => resolve(code ?? 1));
  });
}

async function main() {
  const startedAt = performance.now();
  const buildStartedAt = performance.now();
  let buildExitCode;

  if (process.env.npm_execpath) {
    buildExitCode = await run(process.execPath, [
      process.env.npm_execpath,
      "run",
      "build:ui",
    ]);
  } else {
    buildExitCode = await run(
      process.execPath,
      [path.resolve(__dirname, "../node_modules/vite/bin/vite.js"), "build"],
      { cwd: path.resolve(__dirname, "../packages/shared-ui") },
    );
  }

  const buildDurationMs = performance.now() - buildStartedAt;
  console.log(
    `\n[Validation] UI build duration: ${buildDurationMs.toFixed(0)} ms (1 sample; P50/P95 require at least 5 samples).`,
  );
  if (buildExitCode !== 0) {
    console.error("[Validation] UI build failed; tests were not run.");
    process.exitCode = buildExitCode;
    return;
  }

  const testExitCode = await run(
    process.execPath,
    [path.join(__dirname, "run-all-tests.js")],
    {
      env: {
        ...process.env,
        JARVIS_VALIDATION_BUILD_MS: String(buildDurationMs),
      },
    },
  );
  const totalDurationMs = performance.now() - startedAt;
  console.log(
    `\n[Validation] End-to-end build + test duration: ${totalDurationMs.toFixed(0)} ms.`,
  );
  if (testExitCode !== 0) process.exitCode = testExitCode;
}

main().catch((error) => {
  console.error("[Validation] Pipeline failed:", error);
  process.exitCode = 1;
});
