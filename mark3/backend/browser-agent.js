function pageOperation(payload) {
  const isVisible = (element) => {
    const rect = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
  };
  const isSensitive = (element) =>
    /password|passcode|one.?time|verification|security.?code|otp|credit|debit|card.?number|cvv|cvc|social.?security|ssn|email|e-mail|phone|mobile|address|username|user.?name|account.?number|bank/i.test(
      `${element.name || ""} ${element.id || ""} ${element.getAttribute("aria-label") || ""} ${element.placeholder || ""} ${element.autocomplete || ""}`,
    );
  const elements = [];
  const elementTargets = [];

  for (const element of document.querySelectorAll("a[href], button, [role='button'], input, textarea")) {
    if (!isVisible(element) || element.disabled || element.getAttribute("aria-disabled") === "true") continue;
    const tag = element.tagName.toLowerCase();
    let kind = "";
    let href = "";
    let placeholder = "";

    if (tag === "a") {
      if (element.hasAttribute("download")) continue;
      try {
        const link = new URL(element.href);
        if (!["http:", "https:"].includes(link.protocol)) continue;
        href = link.href.slice(0, 2048);
      } catch {
        continue;
      }
      kind = "link";
    } else if (tag === "button" || element.getAttribute("role") === "button") {
      if (element.closest("form")) continue;
      kind = "button";
    } else {
      const inputType = (element.type || "").toLowerCase();
      if (tag === "input" && !["text", "search", "url"].includes(inputType)) continue;
      if (isSensitive(element)) continue;
      kind = tag === "textarea" ? "textarea" : "input";
      placeholder = String(element.placeholder || "").trim().slice(0, 120);
    }

    const label = String(
      element.innerText ||
      element.getAttribute("aria-label") ||
      element.getAttribute("title") ||
      element.placeholder ||
      "",
    ).trim().replace(/\s+/g, " ").slice(0, 120);
    if (!label && kind !== "input" && kind !== "textarea") continue;

    elements.push({
      id: elements.length,
      kind,
      label,
      href,
      placeholder,
    });
    elementTargets.push(element);
    if (elements.length >= 40) break;
  }

  if (payload.operation === "snapshot") {
    return {
      url: location.href,
      title: document.title.slice(0, 200),
      text: String(document.body?.innerText || "").slice(0, 8000),
      elements,
    };
  }

  if (payload.operation === "scroll") {
    window.scrollBy({ top: payload.direction === "down" ? payload.pixels : -payload.pixels, behavior: "instant" });
    return { success: true, description: `Scrolled ${payload.direction} ${payload.pixels} pixels.` };
  }

  const target = elements[payload.target?.id];
  if (
    !target ||
    target.kind !== payload.target.kind ||
    target.label !== payload.target.label ||
    target.href !== payload.target.href ||
    target.placeholder !== payload.target.placeholder
  ) {
    return { success: false, error: "The page changed after Jarvis proposed this action. Ask it to inspect the page again." };
  }

  const element = elementTargets[target.id];

  if (!element) {
    return { success: false, error: "The page control is no longer available." };
  }

  if (payload.operation === "click") {
    element.click();
    return { success: true, description: `Clicked “${target.label}”.` };
  }

  if (payload.operation === "type") {
    if (target.kind !== "input" && target.kind !== "textarea") {
      return { success: false, error: "Jarvis can only enter text in a visible, non-sensitive text field." };
    }
    const prototype = target.kind === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const valueSetter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (valueSetter) valueSetter.call(element, payload.value);
    else element.value = payload.value;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
    return { success: true, description: `Entered text in “${target.label || target.placeholder || "text field"}”.` };
  }

  return { success: false, error: "Unsupported browser action." };
}

function assertExpectedPage(webContents, expectedUrl) {
  if (typeof expectedUrl !== "string" || !expectedUrl || webContents.getURL() !== expectedUrl) {
    throw new Error("The active page changed. Ask Jarvis to inspect the current page again.");
  }
}

function normalizeNavigationUrl(value) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    throw new Error("Jarvis proposed an invalid navigation URL.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Jarvis can only navigate to HTTP or HTTPS URLs without credentials.");
  }
  return url.href;
}

export function classifyAccessRestriction(snapshot = {}) {
  const title = String(snapshot.title || "");
  const text = String(snapshot.text || "").slice(0, 14000);
  const url = String(snapshot.url || "");
  const status = Number(snapshot.httpStatus || snapshot.statusCode || 0);
  const pageContext = `${title}\n${url}\n${text}`;

  if (
    /\b(?:human|security)\s+verification(?:\s+(?:required|challenge))?\b|\b(?:captcha|robot|security)\s+challenge(?:\s+required)?\b|\bcaptcha\s+(?:required|verification)\b|\brobot check\b|\b(?:verify|confirm)\s+(?:that\s+)?you(?:'re| are)\s+human\b/i.test(
      `${title}\n${url}`,
    ) ||
    /\/(?:challenge|human-check|verification)(?:\/|$)/i.test(url) ||
    /\b(?:complete|solve|pass|finish)\s+(?:the\s+)?(?:captcha|security challenge|(?:human )?verification|security check)\b|\b(?:verify|confirm|prove)\s+(?:that\s+)?you(?:'re| are)\s+(?:a\s+)?human\b|\bconfirm\s+(?:that\s+)?you(?:'re| are)\s+not\s+(?:a\s+)?robot\b|\bi am not a robot\b|\bunusual\s+traffic\b|\bautomated\s+(?:requests|traffic)\b|\bchecking your browser\b|\bhuman verification required\b/i.test(
      text,
    )
  ) {
    return {
      type: "human_verification",
      message:
        "The page is asking for human verification. Complete it in the browser; automation is paused.",
    };
  }

  if (
    status === 429 ||
    /\b(?:too many requests|rate[ -]limit(?:ed)?|request limit exceeded|temporarily blocked due to (?:high traffic|rate))\b/i.test(
      pageContext,
    )
  ) {
    return {
      type: "rate_limit",
      message:
        "The destination is rate-limiting requests. Automation is paused to avoid further traffic.",
    };
  }

  if (
    /\b(?:access denied|request blocked|access restricted|temporarily blocked|automated access is not allowed|you do not have permission to access)\b/i.test(
      pageContext,
    ) ||
    (status === 403 && !text.trim())
  ) {
    return {
      type: "access_restricted",
      message:
        "The destination is restricting access. Automation is paused; no retry will be sent automatically.",
    };
  }

  return null;
}

export async function getBrowserPageSnapshot(webContents) {
  if (!webContents || webContents.isDestroyed()) {
    throw new Error("There is no active browser page to inspect.");
  }
  return await webContents.executeJavaScript(
    `(${pageOperation.toString()})(${JSON.stringify({ operation: "snapshot" })})`,
  );
}

export async function executeBrowserAction({
  webContents,
  expectedUrl,
  action,
  target,
  navigate,
} = {}) {
  if (!webContents || webContents.isDestroyed()) {
    throw new Error("There is no active browser page for this action.");
  }
  assertExpectedPage(webContents, expectedUrl);

  if (!action || typeof action !== "object" || Array.isArray(action)) {
    throw new Error("Jarvis proposed an invalid browser action.");
  }

  if (action.type === "navigate") {
    const url = normalizeNavigationUrl(action.url);
    if (typeof navigate !== "function") throw new Error("Browser navigation is unavailable.");
    await navigate(url);
    return { success: true, description: `Navigated to ${url}.` };
  }

  if (action.type === "scroll") {
    if (!["up", "down"].includes(action.direction) || !Number.isInteger(action.pixels) || action.pixels < 100 || action.pixels > 900) {
      throw new Error("Jarvis proposed an invalid scroll action.");
    }
    return await webContents.executeJavaScript(
      `(${pageOperation.toString()})(${JSON.stringify({
        operation: "scroll",
        direction: action.direction,
        pixels: action.pixels,
      })})`,
    );
  }

  if (!["click", "type"].includes(action.type)) {
    throw new Error("Jarvis proposed an unsupported browser action.");
  }
  if (!target || !Number.isInteger(target.id) || target.id < 0 || target.id >= 40) {
    throw new Error("The page control is invalid.");
  }
  if (action.type === "click" && !["link", "button"].includes(target.kind)) {
    throw new Error("Jarvis can only click a visible link or non-submit button.");
  }
  if (action.type === "type" && !["input", "textarea"].includes(target.kind)) {
    throw new Error("Jarvis can only enter text in a visible, non-sensitive text field.");
  }
  if (action.type === "type" && (typeof action.value !== "string" || action.value.length > 500)) {
    throw new Error("Jarvis can only enter text up to 500 characters.");
  }

  const result = await webContents.executeJavaScript(
    `(${pageOperation.toString()})(${JSON.stringify({
      operation: action.type,
      target,
      ...(action.type === "type" ? { value: action.value } : {}),
    })})`,
  );
  if (!result?.success) throw new Error(result?.error || "The browser action could not be completed.");
  return result;
}
