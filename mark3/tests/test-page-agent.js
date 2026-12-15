import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import {
  assertAllowedPageUrl,
  getAllowedPageOrigins,
  inspectAllowedPage,
} from "../backend/page-agent.js";

globalThis.__jarvisValidationMarkInitialized?.();

async function main() {
  const allowedOrigins = new Set(["http://127.0.0.1:4173"]);
  assert.throws(
    () => assertAllowedPageUrl("https://example.invalid/", allowedOrigins),
    (error) => error.code === "ORIGIN_NOT_ALLOWED",
  );
  assert.throws(
    () => assertAllowedPageUrl("file:///C:/private/page.html", allowedOrigins),
    (error) => error.code === "UNSUPPORTED_PAGE_URL",
  );
  assert.throws(
    () => assertAllowedPageUrl("http://[", allowedOrigins),
    (error) => error.code === "INVALID_PAGE_URL",
  );
  assert.deepEqual(
    [...getAllowedPageOrigins("https://owned.test,http://localhost:3000")],
    ["https://owned.test", "http://localhost:3000"],
  );
  assert.throws(
    () => getAllowedPageOrigins("https://owned.test/private"),
    (error) => error.code === "INVALID_AGENT_ORIGIN",
  );

  let writeRequestCount = 0;
  const server = http.createServer((request, response) => {
    if (request.url === "/redirect") {
      response.writeHead(302, { Location: "https://example.invalid/" });
      response.end();
      return;
    }

    if (request.url === "/inspect") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(`<!doctype html>
        <html>
          <head><title>Local test page</title></head>
          <body>
            <h1>Test heading</h1>
            <p>Text available for a read-only summary.</p>
            <a href="/details">Local details</a>
            <a href="https://example.invalid/private">External link</a>
            <img src="/local-pixel.png" alt="">
            <img src="https://assets.example.invalid/pixel.png" alt="">
            <script>fetch("/write", { method: "POST" }).catch(() => {});</script>
          </body>
        </html>`);
      return;
    }

    if (request.method === "POST") writeRequestCount += 1;
    response.writeHead(204);
    response.end();
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;

  try {
    await assert.rejects(
      () => inspectAllowedPage({
        url: `${origin}/redirect`,
        allowedOrigins: new Set([origin]),
      }),
      (error) => error.code === "REDIRECT_NOT_FOLLOWED",
    );

    const result = await inspectAllowedPage({
      url: `${origin}/inspect`,
      question: "Summarize this test page",
      allowedOrigins: new Set([origin]),
      analyzePageContent: async ({ content, question, metadata }) => ({
        reply: `${metadata.title}: ${question} (${content.length} chars)`,
        model: "test",
      }),
    });

    assert.equal(result.success, true);
    assert.equal(result.mode, "read-only");
    assert.equal(result.page.title, "Local test page");
    assert.match(result.page.text, /Text available for a read-only summary/);
    assert.deepEqual(result.page.headings, ["Test heading"]);
    assert.deepEqual(result.page.links, [{ text: "Local details", path: "/details" }]);
    assert.match(result.answer, /^Local test page: Summarize this test page/);
    assert.match(result.screenshotDataUrl, /^data:image\/png;base64,/);
    assert.equal(
      result.blockedRequests.some((request) => request.method === "POST"),
      false,
      "scripts are disabled, so the page cannot submit its form",
    );
    assert.ok(result.blockedRequests.some((request) => request.origin === origin));
    assert.equal(writeRequestCount, 0, "the page's write request should not reach the local server");
  } finally {
    server.close();
    await once(server, "close");
  }

  console.log("Page agent allowlist and read-only inspection tests passed");
}

main().catch((error) => {
  console.error("Page agent tests failed:", error);
  process.exitCode = 1;
});
