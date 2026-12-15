"use strict";

globalThis.__jarvisValidationStartedAt = performance.now();

globalThis.__jarvisValidationMetric = (name, durationMs, details = {}) => {
  if (!process.env.JARVIS_VALIDATION_RUN_ID) return;
  process.stdout.write(
    `[ValidationMetric]${JSON.stringify({
      name,
      durationMs: Math.max(0, Number(durationMs) || 0),
      suite: process.env.JARVIS_VALIDATION_SUITE || "unknown",
      ...details,
    })}\n`,
  );
};

globalThis.__jarvisValidationMarkInitialized = () => {
  if (globalThis.__jarvisValidationInitialized) return;
  globalThis.__jarvisValidationInitialized = true;
  globalThis.__jarvisValidationMetric(
    "test_initialization",
    performance.now() - globalThis.__jarvisValidationStartedAt,
  );
};

globalThis.__jarvisMeasureValidation = async (name, operation, details = {}) => {
  const startedAt = performance.now();
  try {
    return await operation();
  } finally {
    globalThis.__jarvisValidationMetric(
      name,
      performance.now() - startedAt,
      details,
    );
  }
};
