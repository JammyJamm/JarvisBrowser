import assert from "node:assert/strict";
import { chromium } from "playwright";
import {
  classifyAccessRestriction,
  executeBrowserAction,
  getBrowserPageSnapshot,
} from "../backend/browser-agent.js";

globalThis.__jarvisValidationMarkInitialized?.();

async function main() {
  assert.equal(
    classifyAccessRestriction({
      title: "Security verification",
      text: "Please confirm you are human to continue.",
    })?.type,
    "human_verification",
  );
  assert.equal(
    classifyAccessRestriction({
      httpStatus: 429,
      title: "Request blocked",
      text: "Too many requests. Try again later.",
    })?.type,
    "rate_limit",
  );
  assert.equal(
    classifyAccessRestriction({
      httpStatus: 403,
      text: "Access denied. Automated access is not allowed.",
    })?.type,
    "access_restricted",
  );
  assert.equal(
    classifyAccessRestriction({
      title: "CAPTCHA implementation guide",
      text: "This documentation explains how websites use CAPTCHA challenges.",
    }),
    null,
    "Ordinary content mentioning CAPTCHA should not pause the agent.",
  );

  const browser = globalThis.__jarvisMeasureValidation
    ? await globalThis.__jarvisMeasureValidation("browser_initialization", () =>
        chromium.launch({ headless: true }),
      )
    : await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <a href="https://owned.test/next">Open next</a>
      <button id="action">Do thing</button>
      <form>
        <button type="submit">Submit form</button>
        <input type="password" aria-label="Password">
        <input type="text" name="email" placeholder="Email">
        <input type="text" name="query" placeholder="Search">
      </form>
      <textarea id="message" placeholder="Message"></textarea>
      <output id="result"></output>
      <script>
        document.querySelector("#action").addEventListener("click", () => {
          document.querySelector("#result").textContent = "clicked";
        });
      </script>
    `);

    const webContents = {
      isDestroyed: () => false,
      getURL: () => page.url(),
      executeJavaScript: (script) => page.evaluate(script),
    };
    const snapshot = globalThis.__jarvisMeasureValidation
      ? await globalThis.__jarvisMeasureValidation(
          "dom_validation",
          () => getBrowserPageSnapshot(webContents),
        )
      : await getBrowserPageSnapshot(webContents);
    assert.ok(snapshot.elements.some((element) => element.kind === "link" && element.label === "Open next"));
    assert.ok(snapshot.elements.some((element) => element.kind === "button" && element.label === "Do thing"));
    assert.ok(snapshot.elements.some((element) => element.kind === "input" && element.placeholder === "Search"));
    assert.ok(snapshot.elements.some((element) => element.kind === "textarea"));
    assert.equal(snapshot.elements.some((element) => element.label === "Submit form"), false);
    assert.equal(snapshot.elements.some((element) => element.placeholder === "Email"), false);
    assert.equal(snapshot.elements.some((element) => element.label === "Password"), false);

    const button = snapshot.elements.find((element) => element.label === "Do thing");
    await assert.rejects(
      () => executeBrowserAction({
        webContents,
        expectedUrl: "https://stale.test/",
        action: { type: "click" },
        target: button,
      }),
      /active page changed/i,
    );

    const clicked = globalThis.__jarvisMeasureValidation
      ? await globalThis.__jarvisMeasureValidation(
          "action_result_validation",
          () =>
            executeBrowserAction({
              webContents,
              expectedUrl: snapshot.url,
              action: { type: "click" },
              target: button,
            }),
        )
      : await executeBrowserAction({
          webContents,
          expectedUrl: snapshot.url,
          action: { type: "click" },
          target: button,
        });
    assert.equal(clicked.success, true);
    assert.equal(await page.locator("#result").textContent(), "clicked");

    const search = snapshot.elements.find((element) => element.placeholder === "Search");
    const typed = await executeBrowserAction({
      webContents,
      expectedUrl: snapshot.url,
      action: { type: "type", value: "Jarvis test" },
      target: search,
    });
    assert.equal(typed.success, true);
    assert.equal(await page.locator('input[name="query"]').inputValue(), "Jarvis test");

    let navigatedTo = "";
    await executeBrowserAction({
      webContents,
      expectedUrl: snapshot.url,
      action: { type: "navigate", url: "https://owned.test/page" },
      navigate: async (url) => {
        navigatedTo = url;
      },
    });
    assert.equal(navigatedTo, "https://owned.test/page");
    await assert.rejects(
      () => executeBrowserAction({
        webContents,
        expectedUrl: snapshot.url,
        action: { type: "navigate", url: "javascript:alert(1)" },
        navigate: async () => {},
      }),
      /HTTP or HTTPS/i,
    );

    console.log("Browser agent execution and safe-control tests passed");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error("Browser agent tests failed:", error);
  process.exitCode = 1;
});
