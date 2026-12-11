import { randomUUID } from "node:crypto";
import { chromium } from "playwright";

const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:4173",
  "http://127.0.0.1:4173",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];
const MAX_URL_LENGTH = 2048;
const MAX_QUESTION_LENGTH = 500;
const MAX_PAGE_TEXT_LENGTH = 12000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const NAVIGATION_TIMEOUT_MS = 10000;

export class PageAgentError extends Error {
  constructor(message, { code = "PAGE_AGENT_ERROR", statusCode = 500, cause } = {}) {
    super(message, { cause });
    this.name = "PageAgentError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

function normalizeOrigin(value, { statusCode = 500 } = {}) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch (cause) {
    throw new PageAgentError("An allowed origin is not a valid URL.", {
      code: "INVALID_AGENT_ORIGIN",
      statusCode,
      cause,
    });
  }

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new PageAgentError(
      "Allowed origins must be HTTP or HTTPS origins without a path, query, or credentials.",
      { code: "INVALID_AGENT_ORIGIN", statusCode },
    );
  }

  return url.origin;
}

export function getAllowedPageOrigins(configuredOrigins = process.env.JARVIS_AGENT_ALLOWED_ORIGINS) {
  const entries = typeof configuredOrigins === "string" && configuredOrigins.trim()
    ? configuredOrigins.split(",").map((origin) => origin.trim()).filter(Boolean)
    : DEFAULT_ALLOWED_ORIGINS;

  if (entries.length === 0) {
    throw new PageAgentError("Configure at least one allowed origin before using the page agent.", {
      code: "AGENT_ORIGINS_REQUIRED",
      statusCode: 503,
    });
  }

  return new Set(entries.map((origin) => normalizeOrigin(origin)));
}

function toOriginSet(allowedOrigins) {
  const values = allowedOrigins instanceof Set
    ? [...allowedOrigins]
    : Array.isArray(allowedOrigins)
      ? allowedOrigins
      : [...getAllowedPageOrigins()];

  return new Set(values.map((origin) => normalizeOrigin(origin)));
}

export function assertAllowedPageUrl(rawUrl, allowedOrigins) {
  if (typeof rawUrl !== "string" || !rawUrl.trim() || rawUrl.length > MAX_URL_LENGTH) {
    throw new PageAgentError("Enter a valid page URL.", {
      code: "INVALID_PAGE_URL",
      statusCode: 400,
    });
  }

  let url;
  try {
    url = new URL(rawUrl.trim());
  } catch (cause) {
    throw new PageAgentError("Enter a valid page URL.", {
      code: "INVALID_PAGE_URL",
      statusCode: 400,
      cause,
    });
  }

  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new PageAgentError("Only HTTP or HTTPS page URLs without credentials are supported.", {
      code: "UNSUPPORTED_PAGE_URL",
      statusCode: 400,
    });
  }

  if (!toOriginSet(allowedOrigins).has(url.origin)) {
    throw new PageAgentError(
      "This site is not allowlisted. Add its exact origin to JARVIS_AGENT_ALLOWED_ORIGINS.",
      { code: "ORIGIN_NOT_ALLOWED", statusCode: 403 },
    );
  }

  return url;
}

async function readLimitedResponse(response) {
  if (!response.body) return Buffer.alloc(0);

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new PageAgentError("The page response is larger than the 2 MB inspection limit.", {
        code: "PAGE_RESPONSE_TOO_LARGE",
        statusCode: 413,
      });
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function fetchPageDocument(url) {
  let response;
  try {
    response = await fetch(url.href, {
      headers: { Accept: "text/html, text/plain;q=0.9" },
      redirect: "manual",
      signal: AbortSignal.timeout(NAVIGATION_TIMEOUT_MS),
    });
  } catch (cause) {
    throw new PageAgentError("Unable to load the allowlisted page. Check that it is reachable.", {
      code: "NAVIGATION_FAILED",
      statusCode: 502,
      cause,
    });
  }

  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new PageAgentError(
      "The page returned a redirect. Open its final URL directly; redirects are not followed.",
      { code: "REDIRECT_NOT_FOLLOWED", statusCode: 403 },
    );
  }

  const contentType = response.headers.get("content-type") || "";
  if (!/^(text\/html|text\/plain|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType)) {
    await response.body?.cancel();
    throw new PageAgentError("Only HTML or plain-text pages can be inspected.", {
      code: "UNSUPPORTED_CONTENT_TYPE",
      statusCode: 415,
    });
  }

  let body;
  try {
    body = await readLimitedResponse(response);
  } catch (cause) {
    if (cause instanceof PageAgentError) throw cause;
    throw new PageAgentError("Unable to read the page response.", {
      code: "PAGE_RESPONSE_READ_FAILED",
      statusCode: 502,
      cause,
    });
  }

  return {
    status: response.status,
    contentType,
    body,
  };
}

export async function inspectAllowedPage({
  url: rawUrl,
  question = "",
  allowedOrigins,
  analyzePageContent,
} = {}) {
  const url = assertAllowedPageUrl(rawUrl, allowedOrigins);
  const normalizedQuestion = String(question || "").trim().slice(0, MAX_QUESTION_LENGTH);
  const startedAt = Date.now();
  const document = await fetchPageDocument(url);

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (cause) {
    throw new PageAgentError(
      "Playwright Chromium could not start. Install the project dependencies and run `npx playwright install chromium`.",
      { code: "PLAYWRIGHT_UNAVAILABLE", statusCode: 503, cause },
    );
  }

  const blockedRequests = [];

  try {
    const context = await browser.newContext({
      acceptDownloads: false,
      javaScriptEnabled: false,
      serviceWorkers: "block",
      viewport: { width: 1280, height: 800 },
    });
    const page = await context.newPage();
    page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
    let documentFulfilled = false;
    const requestTarget = new URL(url.href);
    requestTarget.hash = "";

    await page.route("**/*", async (route) => {
      const request = route.request();
      const requestUrl = new URL(request.url());
      const nonNetworkResource = ["about:", "blob:", "data:"].includes(requestUrl.protocol);
      const initialDocumentRequest =
        !documentFulfilled &&
        request.isNavigationRequest() &&
        request.method().toUpperCase() === "GET" &&
        requestUrl.href === requestTarget.href;

      if (nonNetworkResource) {
        await route.continue();
        return;
      }

      if (initialDocumentRequest) {
        documentFulfilled = true;
        await route.fulfill({
          status: document.status,
          contentType: document.contentType,
          headers: {
            "content-security-policy": "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; font-src data:; form-action 'none'; connect-src 'none'; frame-src 'none'; base-uri 'none';",
            "x-content-type-options": "nosniff",
          },
          body: document.body,
        });
        return;
      }

      blockedRequests.push({
        origin: requestUrl.origin || requestUrl.protocol,
        method: request.method().toUpperCase(),
        navigation: request.isNavigationRequest(),
        resourceType: request.resourceType(),
      });
      await route.abort("blockedbyclient");
    });

    page.on("dialog", (dialog) => {
      dialog.dismiss().catch((error) => {
        console.warn("[Page Agent] Unable to dismiss a page dialog:", error.message);
      });
    });
    page.on("popup", (popup) => {
      popup.close().catch((error) => {
        console.warn("[Page Agent] Unable to close a page popup:", error.message);
      });
    });

    await page.goto(url.href, { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS });

    const finalUrl = new URL(page.url());
    if (finalUrl.origin !== url.origin) {
      throw new PageAgentError("The page navigated outside its allowlisted origin.", {
        code: "ORIGIN_REDIRECT_BLOCKED",
        statusCode: 403,
      });
    }

    const pageDetails = await page.evaluate(() => {
      const links = [...document.querySelectorAll("a[href]")]
        .slice(0, 30)
        .map((link) => {
          const href = new URL(link.href, location.href);
          if (href.origin !== location.origin) return null;
          return {
            text: (link.innerText || link.getAttribute("aria-label") || "Link").trim().slice(0, 160),
            path: href.pathname,
          };
        })
        .filter(Boolean);

      return {
        url: location.href,
        title: document.title.trim(),
        text: document.body?.innerText || "",
        headings: [...document.querySelectorAll("h1, h2, h3")]
          .slice(0, 20)
          .map((heading) => heading.innerText.trim())
          .filter(Boolean),
        links,
      };
    });

    const content = pageDetails.text.slice(0, MAX_PAGE_TEXT_LENGTH);
    let analysis = null;
    if (content.trim() && typeof analyzePageContent === "function") {
      analysis = await analyzePageContent({
        action: normalizedQuestion ? "ask" : "summarize",
        content,
        question: normalizedQuestion || "Summarize the page content.",
        metadata: { title: pageDetails.title, url: pageDetails.url },
      });
    }

    const screenshot = await page.screenshot({ type: "png", fullPage: false });
    const completedAt = Date.now();

    return {
      success: true,
      taskId: randomUUID(),
      mode: "read-only",
      startedAt,
      completedAt,
      durationMs: completedAt - startedAt,
      page: {
        url: pageDetails.url,
        title: pageDetails.title,
        status: document.status,
        text: content,
        truncated: pageDetails.text.length > content.length,
        headings: pageDetails.headings,
        links: pageDetails.links,
      },
      answer: analysis?.reply || (content.trim() ? "Page content extracted." : "No visible page text was found."),
      model: analysis?.model || "page-extraction",
      offlineFallback: Boolean(analysis?.offlineFallback),
      blockedRequests,
      screenshotDataUrl: `data:image/png;base64,${screenshot.toString("base64")}`,
      plan: [
        { id: "navigate", description: "Fetch the allowlisted page without following redirects.", status: "completed" },
        { id: "inspect", description: "Read the page DOM and capture a screenshot.", status: "completed" },
        { id: "answer", description: "Answer from the extracted page content.", status: "completed" },
      ],
    };
  } catch (error) {
    if (error instanceof PageAgentError) throw error;

    console.error("[Page Agent] Inspection failed:", {
      origin: url.origin,
      error: error?.message || String(error),
    });
    throw new PageAgentError("The page could not be inspected. Check local diagnostics for details.", {
      code: "INSPECTION_FAILED",
      statusCode: 500,
      cause: error,
    });
  } finally {
    await browser.close();
  }
}
