/**
 * Built-in search engines and URL/search query formatting utilities.
 */

export const SEARCH_ENGINES = Object.freeze({
  google: {
    id: "google",
    name: "Google",
    searchUrlTemplate: "https://www.google.com/search?q={query}",
    homeUrl: "https://www.google.com",
  },
  duckduckgo: {
    id: "duckduckgo",
    name: "DuckDuckGo",
    searchUrlTemplate: "https://duckduckgo.com/?q={query}",
    homeUrl: "https://duckduckgo.com",
  },
  bing: {
    id: "bing",
    name: "Bing",
    searchUrlTemplate: "https://www.bing.com/search?q={query}",
    homeUrl: "https://www.bing.com",
  },
  brave: {
    id: "brave",
    name: "Brave Search",
    searchUrlTemplate: "https://search.brave.com/search?q={query}",
    homeUrl: "https://search.brave.com",
  },
  ecosia: {
    id: "ecosia",
    name: "Ecosia",
    searchUrlTemplate: "https://www.ecosia.org/search?q={query}",
    homeUrl: "https://www.ecosia.org",
  },
});

const BLOCKED_SCHEMES = ["javascript:", "data:", "vbscript:"];

/**
 * Validate whether a string is an http/https web URL.
 */
export function isValidWebUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Check whether a URL is safe to navigate inside a browser tab.
 */
export function isSafeNavigationUrl(value, { allowFile = false } = {}) {
  const raw = String(value || "").trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  if (BLOCKED_SCHEMES.some((scheme) => lower.startsWith(scheme))) {
    return false;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") return true;
    if (allowFile && parsed.protocol === "file:") return true;
    if (raw === "about:blank") return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * Resolve search engine template URL for a given engine ID or custom template.
 */
export function getSearchEngine(engineId = "google", customTemplate = "") {
  if (engineId === "custom" && customTemplate && customTemplate.includes("{query}")) {
    return {
      id: "custom",
      name: "Custom",
      searchUrlTemplate: customTemplate,
      homeUrl: "https://example.com",
    };
  }
  return SEARCH_ENGINES[engineId] || SEARCH_ENGINES.google;
}

/**
 * Format raw address bar input into a navigable URL or search query URL.
 */
export function formatNavigationTarget(
  rawInput,
  { engineId = "google", customSearchUrl = "", defaultUrl = "https://example.com", allowFile = false } = {},
) {
  const input = String(rawInput || "").trim();
  if (!input) return defaultUrl;

  const lower = input.toLowerCase();
  if (BLOCKED_SCHEMES.some((scheme) => lower.startsWith(scheme))) {
    throw new Error("Blocked unsafe URL scheme.");
  }

  if (
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    (allowFile && lower.startsWith("file://")) ||
    lower === "about:blank"
  ) {
    return input;
  }

  // Localhost / IP / domain without spaces
  const looksLikeHost =
    !input.includes(" ") &&
    !input.startsWith("?") &&
    (input.includes(".") || /^localhost(:\d+)?(\/|$)/i.test(input));

  if (looksLikeHost) {
    const protocol = /^localhost(:\d+)?(\/|$)/i.test(input) || /^127\.0\.0\.1(:\d+)?(\/|$)/.test(input)
      ? "http://"
      : "https://";
    return protocol + input;
  }

  const engine = getSearchEngine(engineId, customSearchUrl);
  return engine.searchUrlTemplate.replace("{query}", encodeURIComponent(input));
}

/**
 * Extract readable hostname/label for a tab or site item.
 */
export function getSiteLabel(url) {
  try {
    const parsed = new URL(String(url || ""));
    if (parsed.protocol === "file:") return "Local File";
    return parsed.hostname.replace(/^www\./, "") || "New Tab";
  } catch {
    return "New Tab";
  }
}
