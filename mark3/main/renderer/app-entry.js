import { initJarvisPlatform } from "@jarvis/shared-bridge";
import "./tabs.js";
import "./browser.js";
import "./capture-ocr.js";
import "./architecture.js";
import "./page-agent.js";
import "./dashboard.js";
import "./ai.js";

let projectBrowserPromise = null;
let myDocumentsPromise = null;
window.addEventListener("jarvis:page-changed", (event) => {
  if (event.detail?.page === "projects" && !projectBrowserPromise) {
    projectBrowserPromise = import("./project-browser.js").catch((error) => {
      projectBrowserPromise = null;
      const status = document.getElementById("projectBrowserStatus");
      if (status) {
        status.textContent = `Unable to open Project Browser: ${error.message}`;
        status.dataset.state = "error";
      }
      console.error("[Jarvis] Project Browser failed to load:", error);
    });
  }
  if (event.detail?.page === "projects" && !myDocumentsPromise) {
    myDocumentsPromise = import("./my-documents.js").catch((error) => {
      myDocumentsPromise = null;
      const status = document.getElementById("myDocStatus");
      if (status) {
        status.textContent = `Unable to open My Doc: ${error.message}`;
        status.dataset.state = "error";
      }
      console.error("[Jarvis] My Doc failed to load:", error);
    });
  }
});

initJarvisPlatform().catch((err) => {
  console.error("[Jarvis] Platform bootstrap failed:", err);
});
