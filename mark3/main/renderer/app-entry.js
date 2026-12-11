import { initJarvisPlatform } from "@jarvis/shared-bridge";
import "./tabs.js";
import "./browser.js";
import "./capture-ocr.js";
import "./architecture.js";
import "./page-agent.js";
import "./dashboard.js";
import "./ai.js";

initJarvisPlatform().catch((err) => {
  console.error("[Jarvis] Platform bootstrap failed:", err);
});
