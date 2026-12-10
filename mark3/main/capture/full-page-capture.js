//==========================================================
//
// main/capture/full-page-capture.js
//
// Full-Page Screenshot Capture using Chromium DevTools
// Protocol (CDP) with automatic Scroll-and-Stitch fallback,
// lazy-load hydration, sticky-header protection, and
// worker-thread image stitching.
//
//==========================================================

const path = require("node:path");
const sharp = require("sharp");

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function ensurePageReadyAndHydrateLazyContent(
  webContents,
  {
    signal = null,
    onProgress = null,
    hydrateLazy = true,
    maxLazyScrollSteps = 24,
  } = {},
) {
  const throwIfCancelled = () => {
    if (signal?.aborted) throw new Error("Capture cancelled.");
  };

  throwIfCancelled();
  onProgress?.({
    stage: "preparing",
    percent: 5,
    message: "Waiting for fonts and initial images...",
  });

  await webContents.executeJavaScript(
    `
      (async () => {
        if (document.readyState !== "complete") {
          await new Promise((resolve) => {
            const done = () => resolve();
            window.addEventListener("load", done, { once: true });
            setTimeout(done, 4000);
          });
        }
        try {
          await Promise.race([
            document.fonts?.ready || Promise.resolve(),
            new Promise((r) => setTimeout(r, 2500))
          ]);
        } catch {}
        const imgs = Array.from(document.images || []).slice(0, 80);
        await Promise.all(
          imgs.map((img) => {
            if (img.complete) return Promise.resolve();
            return new Promise((resolve) => {
              img.addEventListener("load", resolve, { once: true });
              img.addEventListener("error", resolve, { once: true });
              setTimeout(resolve, 2500);
            });
          })
        );
      })();
    `,
    true,
  );

  const metrics = await webContents.executeJavaScript(
    `({
      scrollX: window.scrollX || 0,
      scrollY: window.scrollY || 0,
      viewportWidth: window.innerWidth || 1200,
      viewportHeight: window.innerHeight || 800,
      scrollWidth: Math.max(document.documentElement.scrollWidth || 0, document.body?.scrollWidth || 0),
      scrollHeight: Math.max(document.documentElement.scrollHeight || 0, document.body?.scrollHeight || 0),
      scrollBehavior: document.documentElement.style.scrollBehavior || ""
    })`,
    true,
  );

  if (!hydrateLazy || metrics.scrollHeight <= metrics.viewportHeight * 1.15) {
    return metrics;
  }

  // Temporarily disable smooth scroll so hydration steps are deterministic
  await webContents.executeJavaScript(
    `document.documentElement.style.scrollBehavior = "auto";`,
    true,
  );

  try {
    const step = Math.max(300, Math.round(metrics.viewportHeight * 0.85));
    const maxY = Math.min(metrics.scrollHeight, step * maxLazyScrollSteps);
    for (let y = 0; y <= maxY; y += step) {
      throwIfCancelled();
      await webContents.executeJavaScript(`window.scrollTo(0, ${y});`, true);
      await delay(140);
      const pct = 8 + Math.round((y / Math.max(1, maxY)) * 14);
      onProgress?.({
        stage: "lazy-loading",
        percent: pct,
        message: "Triggering lazy-loaded images and dynamic content...",
      });
    }

    // Wait briefly for newly triggered lazy images
    await webContents.executeJavaScript(
      `
        (async () => {
          const imgs = Array.from(document.images || []).filter((i) => !i.complete).slice(0, 60);
          await Promise.all(
            imgs.map((img) => new Promise((resolve) => {
              img.addEventListener("load", resolve, { once: true });
              img.addEventListener("error", resolve, { once: true });
              setTimeout(resolve, 2000);
            }))
          );
          window.scrollTo(0, 0);
        })();
      `,
      true,
    );
    await delay(150);
  } finally {
    await webContents
      .executeJavaScript(
        `document.documentElement.style.scrollBehavior = ${JSON.stringify(metrics.scrollBehavior || "")};`,
        true,
      )
      .catch(() => {});
  }

  // Re-measure after lazy hydration
  const updated = await webContents.executeJavaScript(
    `({
      scrollX: ${metrics.scrollX},
      scrollY: ${metrics.scrollY},
      viewportWidth: window.innerWidth || 1200,
      viewportHeight: window.innerHeight || 800,
      scrollWidth: Math.max(document.documentElement.scrollWidth || 0, document.body?.scrollWidth || 0),
      scrollHeight: Math.max(document.documentElement.scrollHeight || 0, document.body?.scrollHeight || 0),
      scrollBehavior: ${JSON.stringify(metrics.scrollBehavior || "")}
    })`,
    true,
  );

  return updated;
}

async function restoreScrollPosition(webContents, original) {
  if (!webContents || webContents.isDestroyed() || !original) return;
  await webContents
    .executeJavaScript(
      `
        (() => {
          document.querySelectorAll("[data-jarvis-capture-hidden]").forEach((el) => {
            el.style.visibility = el.dataset.jarvisOrigVisibility || "";
            delete el.dataset.jarvisOrigVisibility;
            delete el.dataset.jarvisCaptureHidden;
          });
          document.documentElement.style.scrollBehavior = ${JSON.stringify(original.scrollBehavior || "")};
          window.scrollTo(${Number(original.scrollX || 0)}, ${Number(original.scrollY || 0)});
        })();
      `,
      true,
    )
    .catch(() => {});
}

async function captureViewportTile(webContents, useCdp) {
  if (useCdp && webContents.debugger?.isAttached()) {
    const res = await webContents.debugger.sendCommand("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
    });
    if (res?.data) {
      return Buffer.from(res.data, "base64");
    }
  }
  const image = await webContents.capturePage();
  return image.toPNG();
}

async function captureScrollAndStitch({
  webContents,
  useCdp,
  runWorkerTask,
  targetPath,
  signal,
  onProgress,
  maxCaptureHeight = 28000,
}) {
  const throwIfCancelled = () => {
    if (signal?.aborted) throw new Error("Capture cancelled.");
  };

  await webContents.executeJavaScript(
    `document.documentElement.style.scrollBehavior = "auto"; window.scrollTo(0, 0);`,
    true,
  );
  await delay(120);

  const info = await webContents.executeJavaScript(
    `({
      viewportWidth: window.innerWidth || 1200,
      viewportHeight: window.innerHeight || 800,
      scrollHeight: Math.max(document.documentElement.scrollHeight || 0, document.body?.scrollHeight || 0)
    })`,
    true,
  );

  const totalCssHeight = Math.min(Math.max(info.scrollHeight, info.viewportHeight), maxCaptureHeight);
  const stepCss = Math.max(100, info.viewportHeight);
  const tiles = [];

  let prevBottomCss = 0;
  let fixedHidden = false;
  let targetY = 0;

  while (targetY < totalCssHeight) {
    throwIfCancelled();

    if (tiles.length === 1 && !fixedHidden) {
      // Hide sticky/fixed bars after the first tile so headers don't repeat down the stitched screenshot
      await webContents.executeJavaScript(
        `
          (() => {
            document.querySelectorAll("*").forEach((el) => {
              const style = window.getComputedStyle(el);
              if (style.position === "fixed" || style.position === "sticky") {
                el.dataset.jarvisCaptureHidden = "1";
                el.dataset.jarvisOrigVisibility = el.style.visibility || "";
                el.style.visibility = "hidden";
              }
            });
          })();
        `,
        true,
      );
      fixedHidden = true;
    }

    await webContents.executeJavaScript(`window.scrollTo(0, ${targetY});`, true);
    await webContents.executeJavaScript(
      `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`,
      true,
    );
    await delay(80);

    const actualScrollY = await webContents.executeJavaScript(`window.scrollY || 0`, true);
    const pngBuffer = await captureViewportTile(webContents, useCdp);
    const tileMeta = await sharp(pngBuffer, { limitInputPixels: false }).metadata();
    const scaleY = (tileMeta.height || info.viewportHeight) / Math.max(1, info.viewportHeight);

    const overlapCss = tiles.length === 0 ? 0 : Math.max(0, prevBottomCss - actualScrollY);
    const cropTop = Math.round(overlapCss * scaleY);

    tiles.push({
      buffer: pngBuffer,
      cropTop,
      width: tileMeta.width || info.viewportWidth,
      height: tileMeta.height || info.viewportHeight,
    });

    prevBottomCss = actualScrollY + info.viewportHeight;

    const pct = 25 + Math.min(55, Math.round((prevBottomCss / Math.max(1, totalCssHeight)) * 55));
    onProgress?.({
      stage: "capturing",
      percent: pct,
      message: `Captured section ${tiles.length} (${Math.min(Math.round(prevBottomCss), totalCssHeight)} / ${totalCssHeight} px)`,
    });

    if (prevBottomCss >= totalCssHeight - 2) {
      break;
    }
    targetY = actualScrollY + stepCss;
    if (tiles.length >= 60) break;
  }

  throwIfCancelled();
  onProgress?.({
    stage: "stitching",
    percent: 82,
    message: `Stitching ${tiles.length} sections in background worker...`,
  });

  const stitched = await runWorkerTask("stitch", {
    tiles,
    targetPath,
    previewMaxWidth: 1100,
    maxOutputHeight: maxCaptureHeight,
  });

  return {
    ...stitched,
    method: "scroll-stitch",
    tileCount: tiles.length,
  };
}

/**
 * Captures the full webpage currently loaded in `webContents`.
 */
async function captureFullPage({
  webContents,
  runWorkerTask,
  targetPath,
  signal = null,
  onProgress = null,
  forceScrollStitch = false,
  hydrateLazy = true,
}) {
  if (!webContents || webContents.isDestroyed()) {
    throw new Error("No active browser tab available to capture.");
  }

  const currentUrl = webContents.getURL() || "";
  if (!currentUrl || currentUrl === "about:blank") {
    throw new Error("Cannot capture an empty tab.");
  }

  let attachedByUs = false;
  let originalScroll = null;

  try {
    originalScroll = await ensurePageReadyAndHydrateLazyContent(webContents, {
      signal,
      onProgress,
      hydrateLazy,
    });

    if (signal?.aborted) throw new Error("Capture cancelled.");

    // Attach CDP debugger cleanly without disrupting any existing attached debugger
    let useCdp = false;
    if (webContents.debugger) {
      try {
        if (!webContents.debugger.isAttached()) {
          webContents.debugger.attach("1.3");
          attachedByUs = true;
        }
        useCdp = webContents.debugger.isAttached();
      } catch (err) {
        console.warn("[FullPageCapture] CDP attach unavailable, using scroll-stitch:", err.message);
      }
    }

    if (useCdp && !forceScrollStitch) {
      try {
        const metrics = await webContents.debugger.sendCommand("Page.getLayoutMetrics");
        const contentSize = metrics?.cssContentSize || metrics?.contentSize || {
          width: originalScroll.scrollWidth || originalScroll.viewportWidth,
          height: originalScroll.scrollHeight || originalScroll.viewportHeight,
        };

        const width = Math.max(1, Math.ceil(contentSize.width || originalScroll.viewportWidth));
        const height = Math.max(1, Math.ceil(contentSize.height || originalScroll.viewportHeight));

        if (height <= 11500) {
          onProgress?.({
            stage: "capturing",
            percent: 45,
            message: `Capturing full page via CDP (${width}x${height} px)...`,
          });

          const shot = await webContents.debugger.sendCommand("Page.captureScreenshot", {
            format: "png",
            fromSurface: true,
            captureBeyondViewport: true,
            clip: {
              x: 0,
              y: 0,
              width,
              height,
              scale: 1,
            },
          });

          if (signal?.aborted) throw new Error("Capture cancelled.");

          if (shot?.data) {
            const pngBuf = Buffer.from(shot.data, "base64");
            const meta = await sharp(pngBuf, { limitInputPixels: false }).metadata();
            if ((meta.height || 0) >= height * 0.9) {
              onProgress?.({
                stage: "stitching",
                percent: 82,
                message: "Generating screenshot preview...",
              });
              const prepared = await runWorkerTask("prepare-single", {
                imageBuffer: pngBuf,
                targetPath,
                previewMaxWidth: 1100,
              });
              return {
                ...prepared,
                method: "cdp-full-page",
                tileCount: 1,
              };
            }
          }
        }
      } catch (cdpErr) {
        if (signal?.aborted) throw cdpErr;
        console.warn("[FullPageCapture] CDP full-page fallback to scroll-stitch:", cdpErr.message);
      }
    }

    // Scroll-and-stitch fallback (tall pages, sticky headers, or non-CDP fallback)
    return await captureScrollAndStitch({
      webContents,
      useCdp,
      runWorkerTask,
      targetPath,
      signal,
      onProgress,
    });
  } finally {
    await restoreScrollPosition(webContents, originalScroll);
    if (attachedByUs && webContents && !webContents.isDestroyed()) {
      try {
        if (webContents.debugger.isAttached()) {
          webContents.debugger.detach();
        }
      } catch {}
    }
  }
}

module.exports = {
  captureFullPage,
};
