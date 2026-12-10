/**
 * @jarvis/page-intelligence
 *
 * Cross-platform text normalization, OCR layout structuring (columns, headings,
 * tables), hybrid DOM+OCR deduplication, local page search, CSV export, and
 * grounded AI prompt builders.
 */

export const SUPPORTED_OCR_LANGUAGES = [
  { code: "eng", label: "English (eng)" },
  { code: "eng+spa", label: "English + Spanish" },
  { code: "eng+fra", label: "English + French" },
  { code: "eng+deu", label: "English + German" },
  { code: "eng+hin", label: "English + Hindi" },
  { code: "eng+tam", label: "English + Tamil" },
  { code: "eng+jpn", label: "English + Japanese" },
  { code: "eng+chi_sim", label: "English + Chinese (Simplified)" },
];

export function normalizeWhitespace(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function normalizeComparisonKey(line) {
  return String(line || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Deduplicates consecutive or repeated lines using normalized comparison keys,
 * preserving original reading order.
 */
export function dedupeLines(lines = [], { windowSize = 12 } = {}) {
  const result = [];
  const recentKeys = [];

  for (const raw of lines) {
    const clean = String(raw || "").replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = normalizeComparisonKey(clean);
    if (!key) continue;

    const isRecentDuplicate = recentKeys.some(
      (prev) =>
        prev === key ||
        (key.length >= 16 && prev.length >= 16 && (prev.includes(key) || key.includes(prev))),
    );
    if (isRecentDuplicate) continue;

    result.push(clean);
    recentKeys.push(key);
    if (recentKeys.length > windowSize) {
      recentKeys.shift();
    }
  }

  return result;
}

/**
 * Estimates whether OCR lines fall into multi-column vertical bands based on
 * horizontal bounding-box gaps.
 */
export function detectColumnsAndOrderLines(lines = [], pageWidth = 1200) {
  const valid = (Array.isArray(lines) ? lines : [])
    .filter((l) => l && typeof l.text === "string" && l.text.trim() && l.bbox)
    .map((l) => ({
      ...l,
      text: l.text.replace(/\s+/g, " ").trim(),
      x0: Number(l.bbox.x0 || 0),
      y0: Number(l.bbox.y0 || 0),
      x1: Number(l.bbox.x1 || 0),
      y1: Number(l.bbox.y1 || 0),
      height: Math.max(1, Number(l.bbox.y1 || 0) - Number(l.bbox.y0 || 0)),
    }));

  if (valid.length < 4) {
    const sorted = [...valid].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
    return { columnsDetected: 1, orderedLines: sorted };
  }

  const width = Math.max(pageWidth || 1200, ...valid.map((l) => l.x1));
  const midX = width * 0.5;

  // Check if substantial non-spanning lines exist cleanly on left vs right halves
  const leftLines = valid.filter((l) => l.x1 < midX * 1.04 && l.x0 < midX * 0.85);
  const rightLines = valid.filter((l) => l.x0 > midX * 0.96);
  const spanningLines = valid.filter((l) => l.x0 < midX * 0.8 && l.x1 > midX * 1.2);

  const hasTwoColumns =
    leftLines.length >= 3 &&
    rightLines.length >= 3 &&
    spanningLines.length < Math.min(leftLines.length, rightLines.length);

  if (!hasTwoColumns) {
    const sorted = [...valid].sort((a, b) => {
      if (Math.abs(a.y0 - b.y0) <= Math.min(a.height, b.height) * 0.45) {
        return a.x0 - b.x0;
      }
      return a.y0 - b.y0;
    });
    return { columnsDetected: 1, orderedLines: sorted };
  }

  const spanSorted = [...spanningLines].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const leftSorted = [...leftLines].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const rightSorted = [...rightLines].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);

  // Place top-spanning headers first, then left column, then right column
  const topCutoffY =
    Math.min(leftSorted[0]?.y0 ?? Infinity, rightSorted[0]?.y0 ?? Infinity) + 10;
  const topSpan = spanSorted.filter((l) => l.y0 <= topCutoffY);
  const bottomSpan = spanSorted.filter((l) => l.y0 > topCutoffY);

  return {
    columnsDetected: 2,
    orderedLines: [...topSpan, ...leftSorted, ...rightSorted, ...bottomSpan],
  };
}

/**
 * Groups OCR lines that share horizontal Y bands and have >=2 separated X cells
 * into candidate tables.
 */
export function extractTablesFromOcrLines(lines = []) {
  const valid = (Array.isArray(lines) ? lines : [])
    .filter((l) => l && l.text && l.bbox)
    .map((l) => ({
      text: l.text.replace(/\s+/g, " ").trim(),
      x0: Number(l.bbox.x0 || 0),
      y0: Number(l.bbox.y0 || 0),
      x1: Number(l.bbox.x1 || 0),
      y1: Number(l.bbox.y1 || 0),
    }))
    .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);

  if (valid.length < 4) return [];

  // Group into visual rows
  const rows = [];
  for (const item of valid) {
    const rowHeight = Math.max(10, item.y1 - item.y0);
    const lastRow = rows[rows.length - 1];
    if (lastRow && Math.abs(lastRow.y0 - item.y0) <= rowHeight * 0.55) {
      lastRow.cells.push(item);
      lastRow.y0 = Math.min(lastRow.y0, item.y0);
    } else {
      rows.push({ y0: item.y0, cells: [item] });
    }
  }

  const tables = [];
  let currentTableRows = [];

  const flushTable = () => {
    if (currentTableRows.length >= 2) {
      const colCount = Math.max(...currentTableRows.map((r) => r.length));
      if (colCount >= 2) {
        const normalized = currentTableRows.map((r) => {
          const copy = [...r];
          while (copy.length < colCount) copy.push("");
          return copy;
        });
        tables.push({
          source: "ocr",
          caption: `OCR Detected Table ${tables.length + 1}`,
          headers: normalized[0],
          rows: normalized.slice(1),
        });
      }
    }
    currentTableRows = [];
  };

  for (const row of rows) {
    const sortedCells = row.cells.sort((a, b) => a.x0 - b.x0);
    // Merge cells that are very close horizontally; split only on column-like gaps (>= 28px)
    const merged = [];
    for (const cell of sortedCells) {
      const prev = merged[merged.length - 1];
      if (prev && cell.x0 - prev.x1 < 28) {
        prev.text = `${prev.text} ${cell.text}`.trim();
        prev.x1 = Math.max(prev.x1, cell.x1);
      } else {
        merged.push({ ...cell });
      }
    }

    if (merged.length >= 2) {
      currentTableRows.push(merged.map((c) => c.text));
    } else {
      flushTable();
    }
  }
  flushTable();

  return tables;
}

/**
 * Structures raw OCR lines (with bounding boxes) into ordered paragraphs,
 * detected headings, column count, and candidate tables.
 */
export function structureOcrLayout(lines = [], pageWidth = 1200) {
  const { columnsDetected, orderedLines } = detectColumnsAndOrderLines(lines, pageWidth);
  if (!orderedLines.length) {
    return {
      columnsDetected: 1,
      headings: [],
      tables: [],
      paragraphs: [],
      orderedText: "",
    };
  }

  const heights = orderedLines.map((l) => l.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] || 16;

  const headings = [];
  const paragraphs = [];
  let currentParagraph = [];
  let prevLine = null;

  for (const line of orderedLines) {
    const clean = line.text.trim();
    if (!clean) continue;

    const isLargerFont = line.height >= medianHeight * 1.32 && clean.length <= 120;
    const isUpperHeading =
      clean.length >= 3 &&
      clean.length <= 70 &&
      clean === clean.toUpperCase() &&
      /[A-Z]/.test(clean) &&
      !/[.!?]$/.test(clean);

    if (isLargerFont || isUpperHeading) {
      headings.push({
        level: line.height >= medianHeight * 1.65 ? 1 : 2,
        text: clean,
        bbox: line.bbox,
      });
    }

    const verticalGap = prevLine ? line.y0 - prevLine.y1 : 0;
    const columnSwitch = prevLine && prevLine.x0 > line.x1 + 120;
    if (currentParagraph.length && (verticalGap > medianHeight * 0.9 || columnSwitch)) {
      paragraphs.push(currentParagraph.join(" "));
      currentParagraph = [];
    }

    currentParagraph.push(clean);
    prevLine = line;
  }

  if (currentParagraph.length) {
    paragraphs.push(currentParagraph.join(" "));
  }

  const dedupedParagraphs = dedupeLines(paragraphs, { windowSize: 20 });
  const tables = extractTablesFromOcrLines(orderedLines);

  return {
    columnsDetected,
    headings,
    tables,
    paragraphs: dedupedParagraphs,
    orderedText: dedupedParagraphs.join("\n\n"),
  };
}

/**
 * Merges DOM-extracted text and OCR-extracted text without duplicating content
 * already present in the DOM.
 */
export function mergeDomAndOcr({ dom = null, ocr = null } = {}) {
  const domLines = [];
  if (dom?.metadata?.title) {
    domLines.push(`# ${dom.metadata.title}`);
  }
  if (Array.isArray(dom?.blocks) && dom.blocks.length) {
    domLines.push(...dom.blocks);
  } else if (typeof dom?.text === "string" && dom.text.trim()) {
    domLines.push(...dom.text.split(/\n+/));
  }

  const cleanDomLines = dedupeLines(domLines, { windowSize: 25 });
  const domKeySet = new Set(cleanDomLines.map((l) => normalizeComparisonKey(l)).filter(Boolean));
  const fullDomKey = normalizeComparisonKey(cleanDomLines.join(" "));

  const ocrSourceLines =
    Array.isArray(ocr?.structured?.paragraphs) && ocr.structured.paragraphs.length
      ? ocr.structured.paragraphs
      : typeof ocr?.text === "string"
        ? ocr.text.split(/\n+/)
        : [];

  const uniqueOcrLines = [];
  for (const raw of ocrSourceLines) {
    const clean = String(raw || "").replace(/\s+/g, " ").trim();
    if (!clean) continue;
    const key = normalizeComparisonKey(clean);
    if (!key || key.length < 2) continue;
    if (domKeySet.has(key)) continue;
    if (key.length >= 12 && fullDomKey.includes(key)) continue;
    uniqueOcrLines.push(clean);
  }

  const dedupedOcr = dedupeLines(uniqueOcrLines, { windowSize: 20 });
  const domText = cleanDomLines.join("\n\n");
  const ocrUniqueText = dedupedOcr.join("\n\n");

  let combinedText = domText;
  if (ocrUniqueText) {
    combinedText = domText
      ? `${domText}\n\n--- OCR Extracted Visual Text ---\n\n${ocrUniqueText}`
      : ocrUniqueText;
  }

  const tables = [
    ...(Array.isArray(dom?.tables) ? dom.tables : []),
    ...(Array.isArray(ocr?.structured?.tables) ? ocr.structured.tables : []),
  ];

  const headings = [
    ...(Array.isArray(dom?.headings) ? dom.headings : []),
    ...(Array.isArray(ocr?.structured?.headings) ? ocr.structured.headings : []),
  ];

  const links = Array.isArray(dom?.links) ? dom.links : [];

  return {
    domText,
    ocrUniqueText,
    combinedText: normalizeWhitespace(combinedText),
    tables,
    headings,
    links,
  };
}

function escapeCsvCell(value) {
  const str = String(value ?? "").replace(/\r?\n/g, " ");
  if (/[",]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serializes one or more structured tables into RFC-4180 CSV text.
 */
export function tablesToCsv(tables = []) {
  if (!Array.isArray(tables) || tables.length === 0) return "";
  const sections = tables.map((table, idx) => {
    const lines = [];
    if (tables.length > 1) {
      lines.push(`# ${table.caption || `Table ${idx + 1}`}`);
    }
    if (Array.isArray(table.headers) && table.headers.length) {
      lines.push(table.headers.map(escapeCsvCell).join(","));
    }
    if (Array.isArray(table.rows)) {
      for (const row of table.rows) {
        if (Array.isArray(row)) {
          lines.push(row.map(escapeCsvCell).join(","));
        }
      }
    }
    return lines.join("\n");
  });
  return sections.filter(Boolean).join("\n\n");
}

/**
 * Searches extracted page text locally and returns matched lines with context.
 */
export function searchExtractedContent(text, query, { maxMatches = 50 } = {}) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) return { query: "", totalMatches: 0, matches: [] };

  const needle = cleanQuery.toLowerCase();
  const lines = String(text || "").split(/\r?\n/);
  const matches = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lower = line.toLowerCase();
    const index = lower.indexOf(needle);
    if (index >= 0) {
      matches.push({
        lineNumber: i + 1,
        text: line.trim(),
        index,
      });
      if (matches.length >= maxMatches) break;
    }
  }

  return {
    query: cleanQuery,
    totalMatches: matches.length,
    matches,
  };
}

/**
 * Builds a strictly grounded prompt for Jarvis AI using only extracted webpage content.
 */
export function buildGroundedAiPrompt({
  action = "ask",
  content = "",
  question = "",
  targetLanguage = "English",
  metadata = {},
  tables = [],
  links = [],
  maxContextChars = 14000,
} = {}) {
  const clippedContent = String(content || "").trim().slice(0, maxContextChars);
  const title = metadata?.title || "Current Webpage";
  const url = metadata?.url || "";

  let taskInstruction = "";
  switch (action) {
    case "summarize":
      taskInstruction =
        "Provide a clear, structured summary of the webpage (Overview, Key Points, Important Takeaways) using ONLY the extracted content below.";
      break;
    case "translate":
      taskInstruction = `Translate the extracted webpage content accurately into ${targetLanguage || "English"}. Preserve headings, structure, and meaning without adding new facts.`;
      break;
    case "explain":
      taskInstruction =
        "Explain the concepts and complex parts of this webpage in clear, simple terms using ONLY the provided content.";
      break;
    case "notes":
      taskInstruction =
        "Generate clean, organized Markdown study/reference notes with bullet points, key facts, and action items from the webpage content.";
      break;
    case "tables":
      taskInstruction =
        "Extract and summarize the tabular/structured data from the webpage content. Present any clear tables in Markdown and highlight key numbers.";
      break;
    case "links_headings":
      taskInstruction =
        "List the most important headings and links from the webpage context and briefly describe what each section covers.";
      break;
    case "find":
    case "search":
      taskInstruction = `Find all information relevant to: "${question}". Quote or reference exact details from the webpage context. If not present, say so explicitly.`;
      break;
    case "ask":
    default:
      taskInstruction = `Answer the user's question: "${question}".`;
      break;
  }

  const tableHint =
    Array.isArray(tables) && tables.length
      ? `\nDetected tables (${tables.length}):\n${tablesToCsv(tables.slice(0, 3)).slice(0, 2000)}\n`
      : "";

  const linkHint =
    Array.isArray(links) && links.length
      ? `\nTop links:\n${links
          .slice(0, 20)
          .map((l) => `- ${l.text || l.href}: ${l.href}`)
          .join("\n")}\n`
      : "";

  return [
    "You are Jarvis, an accurate local webpage intelligence assistant.",
    "STRICT GROUNDING RULE: Answer ONLY using the extracted webpage context provided below.",
    "If the requested information is not present in the extracted content, clearly state that it was not found on the page. Do NOT invent or assume facts.",
    `Page Title: ${title}`,
    url ? `Page URL: ${url}` : "",
    "",
    `Task: ${taskInstruction}`,
    "",
    "--- EXTRACTED WEBPAGE CONTENT ---",
    clippedContent || "(No text extracted from page.)",
    tableHint,
    linkHint,
    "--- END EXTRACTED CONTENT ---",
  ]
    .filter((line) => line !== undefined && line !== null)
    .join("\n");
}

/**
 * Deterministic offline extractive fallback when local Ollama is not running.
 */
export function buildOfflinePageAnalysis({
  action = "ask",
  content = "",
  question = "",
  targetLanguage = "English",
  metadata = {},
  tables = [],
  links = [],
} = {}) {
  const clean = normalizeWhitespace(content);
  const lines = clean.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const title = metadata?.title || "Current Webpage";
  const notice =
    "[Offline Extractive Mode — start local Ollama (`ollama serve`) for full AI generation]";

  if (action === "tables") {
    const csv = tablesToCsv(tables);
    return csv
      ? `${notice}\n\nExtracted ${tables.length} table(s) for ${title}:\n\n${csv}`
      : `${notice}\n\nNo structured tables were detected on ${title}.`;
  }

  if (action === "links_headings") {
    const headings = lines.filter((l) => l.startsWith("#")).slice(0, 25);
    const topLinks = (links || []).slice(0, 20).map((l) => `- ${l.text || l.href}: ${l.href}`);
    return [
      notice,
      "",
      `Headings (${headings.length}):`,
      ...(headings.length ? headings : ["(None detected)"]),
      "",
      `Links (${topLinks.length}):`,
      ...(topLinks.length ? topLinks : ["(None detected)"]),
    ].join("\n");
  }

  if (action === "find" || action === "search" || action === "ask") {
    const query = String(question || "").trim();
    if (query) {
      const terms = query
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length >= 3);
      const scored = lines
        .map((line) => {
          const lower = line.toLowerCase();
          const score = terms.reduce((acc, term) => acc + (lower.includes(term) ? 1 : 0), 0);
          return { line, score };
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);

      if (scored.length) {
        return `${notice}\n\nRelevant excerpts from ${title}:\n\n${scored
          .map((s) => `- ${s.line}`)
          .join("\n")}`;
      }
      return `${notice}\n\nNo lines matching "${query}" were found in the extracted page content.`;
    }
  }

  if (action === "translate") {
    return `${notice}\n\nOffline translation to ${targetLanguage} requires local Ollama running (\`ollama serve\`).`;
  }

  // summarize / explain / notes extractive overview
  const headings = lines.filter((l) => l.startsWith("#")).slice(0, 10);
  const bodyLines = lines.filter((l) => !l.startsWith("#") && l.length >= 30).slice(0, 8);
  return [
    notice,
    "",
    `Page: ${title}`,
    headings.length ? `\nKey Sections:\n${headings.map((h) => `- ${h.replace(/^#+\s*/, "")}`).join("\n")}` : "",
    bodyLines.length ? `\nKey Excerpts:\n${bodyLines.map((b) => `- ${b.slice(0, 260)}`).join("\n")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Returns the self-contained DOM extraction script string shared across
 * Electron WebContents and Capacitor Android/iOS WebViews.
 */
export function getDomExtractionScript() {
  return `
    (() => {
      const IGNORE_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "IFRAME", "OBJECT"]);
      const BLOCK_TAGS = new Set([
        "P", "H1", "H2", "H3", "H4", "H5", "H6", "LI", "BLOCKQUOTE",
        "PRE", "CODE", "TD", "TH", "FIGCAPTION", "CAPTION", "DT", "DD", "SUMMARY"
      ]);

      function isVisible(el) {
        if (!el || el.nodeType !== 1) return false;
        if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return false;
        const style = window.getComputedStyle(el);
        if (!style || style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
          return false;
        }
        return true;
      }

      function cleanText(value) {
        return String(value || "").replace(/\\s+/g, " ").trim();
      }

      function trInThead(table, rowIdx) {
        const allTrs = Array.from(table.querySelectorAll("tr"));
        const tr = allTrs[rowIdx];
        return Boolean(tr && tr.closest("thead"));
      }

      function extractDocument(doc, _docUrl, result) {
        if (!doc || !doc.body) return;

        doc.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((el) => {
          if (!isVisible(el)) return;
          const text = cleanText(el.innerText || el.textContent);
          if (!text) return;
          const rect = el.getBoundingClientRect();
          result.headings.push({
            level: Number(el.tagName.slice(1)),
            text,
            y: Math.round(rect.top + window.scrollY),
          });
        });

        doc.querySelectorAll("table").forEach((table) => {
          if (!isVisible(table)) return;
          const caption = cleanText(table.querySelector("caption")?.innerText || "") || ("Table " + (result.tables.length + 1));
          const rows = [];
          table.querySelectorAll("tr").forEach((tr) => {
            const cells = Array.from(tr.querySelectorAll("th, td")).map((cell) => cleanText(cell.innerText || cell.textContent));
            if (cells.some(Boolean)) rows.push(cells);
          });
          if (rows.length >= 1) {
            const headerRow = table.querySelector("thead tr");
            const headers = headerRow
              ? Array.from(headerRow.querySelectorAll("th, td")).map((c) => cleanText(c.innerText || c.textContent))
              : rows[0];
            const bodyRows = headerRow ? rows.filter((_, i) => i > 0 || !trInThead(table, i)) : rows.slice(1);
            result.tables.push({
              source: "dom",
              caption,
              headers,
              rows: bodyRows.length ? bodyRows : (headerRow ? [] : rows.slice(1)),
            });
          }
        });

        const seenBlockText = new Set();
        const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT, {
          acceptNode(node) {
            if (IGNORE_TAGS.has(node.tagName)) return NodeFilter.FILTER_REJECT;
            if (!isVisible(node)) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          }
        });

        let current;
        while ((current = walker.nextNode())) {
          if (current.closest("table") && current.tagName !== "CAPTION") continue;
          const hasBlockChild = Array.from(current.children).some((c) => BLOCK_TAGS.has(c.tagName) || c.tagName === "DIV" || c.tagName === "SECTION" || c.tagName === "ARTICLE");
          if (BLOCK_TAGS.has(current.tagName) || (!hasBlockChild && ["DIV", "SPAN", "ARTICLE", "SECTION", "MAIN", "HEADER", "ASIDE"].includes(current.tagName))) {
            const text = cleanText(current.innerText || current.textContent);
            if (text && text.length >= 2 && !seenBlockText.has(text)) {
              seenBlockText.add(text);
              if (/^H[1-6]$/.test(current.tagName)) {
                const level = Number(current.tagName.slice(1));
                result.blocks.push("#".repeat(level) + " " + text);
              } else {
                result.blocks.push(text);
              }
            }
          }
        }

        const seenLinks = new Set();
        doc.querySelectorAll("a[href]").forEach((a) => {
          if (!isVisible(a)) return;
          const href = a.href || "";
          if (!/^https?:\\/\\//i.test(href)) return;
          const text = cleanText(a.innerText || a.getAttribute("aria-label") || a.title || "");
          if (!text || text.length < 2) return;
          const key = href + "::" + text;
          if (seenLinks.has(key)) return;
          seenLinks.add(key);
          if (result.links.length < 150) {
            result.links.push({ text: text.slice(0, 140), href });
          }
        });

        const imgs = Array.from(doc.querySelectorAll("img")).filter(isVisible);
        result.visualSignals.imageCount += imgs.length;
        for (const img of imgs) {
          const rect = img.getBoundingClientRect();
          const alt = cleanText(img.getAttribute("alt"));
          if (rect.width >= 160 && rect.height >= 80) {
            result.visualSignals.largeImages += 1;
            if (!alt || alt.length < 8) {
              result.visualSignals.imagesWithoutAlt += 1;
            }
          }
        }
        const canvases = Array.from(doc.querySelectorAll("canvas")).filter((c) => {
          if (!isVisible(c)) return false;
          const r = c.getBoundingClientRect();
          return r.width >= 100 && r.height >= 60;
        });
        result.visualSignals.canvasCount += canvases.length;

        const svgs = Array.from(doc.querySelectorAll("svg")).filter((s) => {
          if (!isVisible(s)) return false;
          const r = s.getBoundingClientRect();
          return r.width >= 120 && r.height >= 60 && s.querySelectorAll("text, tspan").length > 0;
        });
        result.visualSignals.svgTextCount += svgs.length;
      }

      const metaDesc = document.querySelector('meta[name="description"]')?.getAttribute("content") || "";
      const metaLang = document.documentElement.getAttribute("lang") || "";
      const canonical = document.querySelector('link[rel="canonical"]')?.getAttribute("href") || "";
      const contentType = document.contentType || "";
      const isPdfViewer =
        contentType === "application/pdf" ||
        Boolean(document.querySelector('embed[type="application/pdf"]'));

      const result = {
        metadata: {
          title: cleanText(document.title) || location.hostname || "Untitled Page",
          url: location.href,
          description: cleanText(metaDesc),
          lang: cleanText(metaLang),
          canonical,
          contentType,
          isPdfViewer,
          scrollWidth: Math.max(document.documentElement.scrollWidth || 0, document.body?.scrollWidth || 0),
          scrollHeight: Math.max(document.documentElement.scrollHeight || 0, document.body?.scrollHeight || 0),
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          devicePixelRatio: window.devicePixelRatio || 1,
        },
        headings: [],
        blocks: [],
        tables: [],
        links: [],
        visualSignals: {
          imageCount: 0,
          largeImages: 0,
          imagesWithoutAlt: 0,
          canvasCount: 0,
          svgTextCount: 0,
          domCharCount: 0,
          needsOcrRecommendation: false,
          reasons: [],
        },
      };

      extractDocument(document, location.href, result);

      document.querySelectorAll("iframe").forEach((iframe) => {
        try {
          const iDoc = iframe.contentDocument || iframe.contentWindow?.document;
          if (iDoc) extractDocument(iDoc, iframe.src || location.href, result);
        } catch {}
      });

      const joined = result.blocks.join("\\n\\n");
      result.text = joined;
      result.visualSignals.domCharCount = joined.length;

      const reasons = [];
      if (result.visualSignals.domCharCount < 160 && (result.visualSignals.largeImages > 0 || result.visualSignals.canvasCount > 0)) {
        reasons.push("Low DOM text with large images or canvas elements");
      }
      if (result.visualSignals.imagesWithoutAlt >= 2) {
        reasons.push(result.visualSignals.imagesWithoutAlt + " large images lack descriptive alt text");
      }
      if (result.visualSignals.canvasCount > 0) {
        reasons.push(result.visualSignals.canvasCount + " canvas element(s) detected");
      }
      if (result.metadata.isPdfViewer) {
        reasons.push("PDF viewer document detected");
      }

      result.visualSignals.reasons = reasons;
      result.visualSignals.needsOcrRecommendation = reasons.length > 0;
      return result;
    })();
  `;
}

