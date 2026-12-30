import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  CamofoxBrowserProvider,
} = require("../main/camofox-browser-provider.js");
const {
  resolveBrowserProvider,
} = require("../main/browser-provider.js");

const originalViewerUrl = process.env.CAMOFOX_VNC_URL;
const requests = [];
const tabs = new Map();
const png = Buffer.alloc(24);
Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(png);
png.writeUInt32BE(1280, 16);
png.writeUInt32BE(720, 20);
let healthRecoveries = 0;
let browserDisconnected = false;
let nextTabId = 0;
let failNextAction = false;
let failNextMemoryCheck = false;

function writeJson(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

async function readBody(request) {
  let raw = "";
  for await (const chunk of request) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://localhost");
  const body = await readBody(request);
  requests.push({
    method: request.method,
    pathname: url.pathname,
    query: Object.fromEntries(url.searchParams),
    body,
    authorization: request.headers.authorization,
  });
  if (request.headers.authorization !== "Bearer test-access-key") {
    writeJson(response, 401, { error: "unauthorized" });
    return;
  }

  if (request.method === "GET" && url.pathname === "/health") {
    if (healthRecoveries > 0) {
      healthRecoveries -= 1;
      writeJson(response, 503, { ok: false, recovering: true });
      return;
    }
    writeJson(response, 200, {
      ok: true,
      engine: "camoufox",
      browserConnected: !browserDisconnected,
      browserRunning: !browserDisconnected,
      activeTabs: tabs.size,
      activeSessions: 1,
      memory: { rssMb: 100, heapUsedMb: 50 },
    });
    return;
  }

  if (request.method === "POST" && url.pathname === "/tabs") {
    const tabId = `tab-${++nextTabId}`;
    const tab = {
      tabId,
      userId: body.userId,
      sessionKey: body.sessionKey,
      url: body.url || "about:blank",
    };
    tabs.set(tabId, tab);
    writeJson(response, 200, { tabId, url: tab.url });
    return;
  }

  if (request.method === "GET" && url.pathname === "/tabs") {
    const userTabs = [...tabs.values()]
      .filter((tab) => tab.userId === url.searchParams.get("userId"))
      .map((tab) => ({
        tabId: tab.tabId,
        targetId: tab.tabId,
        url: tab.url,
        title: "Camofox test page",
      }));
    writeJson(response, 200, { running: true, tabs: userTabs });
    return;
  }

  const tabMatch = url.pathname.match(/^\/tabs\/([^/]+)(?:\/(.*))?$/);
  if (!tabMatch) {
    writeJson(response, 404, { error: "not found" });
    return;
  }
  const [, tabId, action] = tabMatch;
  const tab = tabs.get(tabId);
  if (!tab || url.searchParams.get("userId") !== tab.userId && body.userId !== tab.userId) {
    writeJson(response, 404, { error: "Tab not found" });
    return;
  }

  if (request.method === "DELETE" && !action) {
    tabs.delete(tabId);
    writeJson(response, 200, { ok: true });
  } else if (request.method === "GET" && action === "snapshot") {
    if (failNextMemoryCheck) {
      failNextMemoryCheck = false;
      writeJson(response, 500, { error: "out of memory while taking snapshot" });
      return;
    }
    writeJson(response, 200, {
      url: tab.url,
      snapshot:
        '- heading "Camofox test page" [level=1]\n' +
        '- button "Continue" [ref=e1]\n' +
        '- textbox "Search" [ref=e2]\n' +
        '- textbox "Password" [ref=e3]',
    });
  } else if (request.method === "GET" && action === "stats") {
    writeJson(response, 200, { tabId, url: tab.url });
  } else if (request.method === "GET" && action === "screenshot") {
    response.writeHead(200, { "Content-Type": "image/png" });
    response.end(png);
  } else if (request.method === "GET" && action === "downloads") {
    writeJson(response, 200, {
      tabId,
      downloads: [{ url: "https://files.example/report.csv", state: "completed" }],
    });
  } else if (request.method === "POST" && action === "navigate") {
    tab.previousUrl = tab.url;
    tab.url = body.url;
    writeJson(response, 200, { ok: true, url: tab.url });
  } else if (request.method === "POST" && action === "back") {
    tab.url = tab.previousUrl || tab.url;
    writeJson(response, 200, { ok: true, url: tab.url });
  } else if (request.method === "POST" && ["click", "type", "scroll"].includes(action)) {
    if (failNextAction) {
      failNextAction = false;
      writeJson(response, 500, { error: "temporary action failure" });
      return;
    }
    writeJson(response, 200, { ok: true, url: tab.url });
  } else {
    writeJson(response, 404, { error: "route not found" });
  }
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const provider = new CamofoxBrowserProvider({
  baseUrl,
  accessKey: "test-access-key",
  userId: "camofox-provider-test",
  connectAttempts: 3,
  retryDelayMs: 1,
});

try {
  assert.throws(
    () => new CamofoxBrowserProvider({ baseUrl: "" }),
    /CAMOFOX_BASE_URL/,
  );
  assert.throws(
    () => new CamofoxBrowserProvider({ baseUrl: "file:///invalid" }),
    /HTTP or HTTPS/,
  );
  assert.throws(
    () => new CamofoxBrowserProvider({ baseUrl: "http://camofox.example" }),
    /must use HTTPS/,
  );
  let unusedFactoryCalls = 0;
  const selected = resolveBrowserProvider("camofox", {
    camofox: () => provider,
    "playwright-mcp": () => {
      unusedFactoryCalls += 1;
      return {};
    },
  });
  assert.equal(selected.name, "camofox");
  assert.equal(selected.provider, provider);
  assert.equal(unusedFactoryCalls, 0);
  assert.throws(
    () => resolveBrowserProvider("missing", {}),
    /Unsupported browser provider/,
  );

  healthRecoveries = 1;
  const session = await provider.openSession(null, {
    taskId: "provider-test",
    initialUrl: "https://example.test/start",
  });
  assert.equal(session.provider, "camofox");
  assert.equal(session.currentUrl, "https://example.test/start");
  assert.equal(
    requests.filter(({ method, pathname }) => method === "POST" && pathname === "/tabs").length,
    1,
    "Concurrent health retries must not create duplicate tabs.",
  );
  assert.equal(
    requests.some(({ method, pathname }) => method === "GET" && pathname === "/health"),
    true,
  );
  assert(
    requests
      .filter(({ pathname }) => pathname !== "/health")
      .every(({ authorization }) => authorization === "Bearer test-access-key"),
  );

  const connection = await provider.checkConnectionHealth(session);
  assert.equal(connection.connected, true);
  assert.equal(connection.tabAvailable, true);
  assert.equal(connection.memory.rssMb, 100);
  browserDisconnected = true;
  const disconnected = await provider.checkConnectionHealth(session);
  assert.equal(disconnected.browserConnected, false);
  assert.equal(disconnected.connected, false);
  browserDisconnected = false;

  const snapshot = await provider.getPageSnapshot(session);
  assert.equal(snapshot.url, "https://example.test/start");
  assert.equal(snapshot.title, "Camofox test page");
  assert(snapshot.elements.some(({ ref }) => ref === "e1"));
  assert.equal(snapshot.elements.some(({ ref }) => ref === "e3"), false);
  failNextMemoryCheck = true;
  await assert.rejects(
    provider.getPageSnapshot(session),
    { code: "CAMOFOX_MEMORY_FAILURE" },
  );
  const targetedSnapshot = await provider.getPageSnapshot(session, { target: "e2" });
  assert.equal(targetedSnapshot.elements.length, 1);
  assert.equal(targetedSnapshot.elements[0].ref, "e2");
  const missingTarget = await provider.getPageSnapshot(session, { target: "e99" });
  assert.equal(missingTarget.targetMissing, true);

  const capture = await provider.captureViewportScreenshot(session);
  assert.equal(capture.viewport.width, 1280);
  assert.equal(capture.viewport.height, 720);
  assert.equal(capture.url, session.currentUrl);

  await provider.executeAction(session, {
    plan: { type: "navigate", url: "https://example.test/next" },
    target: null,
  });
  assert.equal(session.currentUrl, "https://example.test/next");
  await provider.executeAction(session, {
    plan: { type: "back" },
    target: null,
  });
  assert.equal(session.currentUrl, "https://example.test/start");
  await provider.executeAction(session, {
    plan: { type: "click" },
    target: { ref: "e1", label: "Continue" },
  });
  failNextAction = true;
  await assert.rejects(
    provider.executeAction(session, {
      plan: { type: "click" },
      target: { ref: "e1", label: "Continue" },
    }),
    (error) => error.status === 500 && error.mayHaveCompleted === true,
    "A failed non-idempotent action must be surfaced as potentially completed, not replayed.",
  );
  await provider.executeAction(session, {
    plan: { type: "type", value: "query" },
    target: { ref: "e2", label: "Search" },
  });
  await provider.executeAction(session, {
    plan: { type: "scroll", direction: "down" },
    target: null,
  });
  await assert.rejects(
    provider.executeAction(session, {
      plan: { type: "type", value: "secret" },
      target: { ref: "e3", label: "Password" },
    }),
    /credential or payment fields/,
  );
  await assert.rejects(
    provider.executeAction(session, {
      plan: { type: "select", value: "one" },
      target: { ref: "e2", label: "Search" },
    }),
    /does not expose a select-option/,
  );
  await assert.rejects(
    provider.executeAction(session, {
      plan: { type: "upload", paths: [] },
      target: { ref: "e1", label: "Upload" },
    }),
    /does not expose a file-upload/,
  );
  await assert.rejects(
    provider.clickViewportCoordinates(session, { x: 10, y: 10 }),
    { code: "CAMOFOX_COORDINATE_CLICK_UNSUPPORTED" },
  );
  await assert.rejects(
    provider.typeAtFocusedElement(session, { text: "recovery query" }),
    { code: "CAMOFOX_COORDINATE_TYPE_UNSUPPORTED" },
  );
  const downloads = await provider.getTaskDownloads(session);
  assert.equal(downloads[0].state, "completed");

  const secondSession = await provider.openSession(null, {
    taskId: "concurrent-task",
  });
  assert.notEqual(session.tabId, secondSession.tabId);
  assert.notEqual(session.sessionKey, secondSession.sessionKey);
  assert.equal(
    requests.filter(({ method, pathname }) => method === "POST" && pathname === "/tabs").length,
    2,
  );
  const parallelSessions = await Promise.all([
    provider.openSession(null, { taskId: "parallel-one" }),
    provider.openSession(null, { taskId: "parallel-two" }),
  ]);
  assert.notEqual(parallelSessions[0].tabId, parallelSessions[1].tabId);
  assert.notEqual(parallelSessions[0].sessionKey, parallelSessions[1].sessionKey);
  const createdTabs = requests.filter(
    ({ method, pathname }) => method === "POST" && pathname === "/tabs",
  );
  assert(
    createdTabs.every(
      ({ body: createBody }) => createBody.userId === "camofox-provider-test",
    ),
    "Task tabs must share the provider profile identity to retain session state.",
  );

  process.env.CAMOFOX_VNC_URL = "https://viewer.example/session";
  assert.equal(
    provider.getInteractiveViewerUrl(),
    "https://viewer.example/session",
  );
  process.env.CAMOFOX_VNC_URL = "javascript:alert(1)";
  assert.throws(() => provider.getInteractiveViewerUrl(), /HTTP or HTTPS/);

  await provider.closeSession(session);
  assert.equal(tabs.has(session.tabId), false);
  await Promise.all([
    provider.closeSession(secondSession),
    ...parallelSessions.map((parallelSession) =>
      provider.closeSession(parallelSession),
    ),
  ]);
  assert(
    !requests.some(({ method, pathname }) =>
      method === "DELETE" && pathname.startsWith("/sessions/"),
    ),
    "Closing a task must not delete the shared browser profile session.",
  );

  const restartedSession = await provider.openSession(null, {
    taskId: "restart-task",
  });
  tabs.delete(restartedSession.tabId);
  await assert.rejects(
    provider.getPageSnapshot(restartedSession),
    { code: "CAMOFOX_TAB_NOT_FOUND" },
    "A lost tab after a server restart must not silently create a replacement session.",
  );

  const unauthorizedProvider = new CamofoxBrowserProvider({
    baseUrl,
    accessKey: "incorrect-key",
    userId: "unauthorized-test",
    connectAttempts: 1,
  });
  await assert.rejects(
    unauthorizedProvider.ensureServiceReady(),
    /HTTP 401/,
  );

  const delayedServer = createServer((_request, response) => {
    setTimeout(() => writeJson(response, 200, { ok: true }), 100);
  });
  await new Promise((resolve) =>
    delayedServer.listen(0, "127.0.0.1", resolve),
  );
  const delayedProvider = new CamofoxBrowserProvider({
    baseUrl: `http://127.0.0.1:${delayedServer.address().port}`,
    healthTimeoutMs: 10,
    connectAttempts: 1,
  });
  try {
    await assert.rejects(
      delayedProvider.getHealth(),
      { code: "CAMOFOX_TIMEOUT" },
    );
  } finally {
    await new Promise((resolve, reject) =>
      delayedServer.close((error) => (error ? reject(error) : resolve())),
    );
  }

  console.log("[Tests] Camofox browser provider passed");
} finally {
  if (originalViewerUrl === undefined) delete process.env.CAMOFOX_VNC_URL;
  else process.env.CAMOFOX_VNC_URL = originalViewerUrl;
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
