/**
 * Policy-compliant remote web-asset bundle updater.
 *
 * Updates ONLY static UI/CSS/shared-JS web bundles published by GitHub Actions,
 * gated by semantic version compatibility (`minNativeVersion`) and SHA-256 verification.
 * Native plugins, permissions, and browser engines always require a full native build.
 */

function compareSemver(a, b) {
  const pa = String(a || "0.0.0").replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "0.0.0").replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

export async function checkForCompatibleWebUpdate({
  manifestUrl,
  currentWebVersion = "3.0.0",
  currentNativeVersion = "3.0.0",
  nativeUpdater = null,
} = {}) {
  if (!manifestUrl || !manifestUrl.startsWith("https://")) {
    return { updated: false, reason: "missing_or_insecure_manifest_url" };
  }

  try {
    const res = await fetch(manifestUrl, { cache: "no-store" });
    if (!res.ok) return { updated: false, reason: `http_${res.status}` };
    const manifest = await res.json();

    if (!manifest?.bundleUrl || !String(manifest.bundleUrl).startsWith("https://")) {
      return { updated: false, reason: "invalid_bundle_url" };
    }
    if (!manifest?.sha256 || !/^[a-f0-9]{64}$/i.test(manifest.sha256)) {
      return { updated: false, reason: "missing_sha256" };
    }
    if (manifest.minNativeVersion && compareSemver(currentNativeVersion, manifest.minNativeVersion) < 0) {
      return {
        updated: false,
        reason: "native_update_required",
        minNativeVersion: manifest.minNativeVersion,
      };
    }
    if (compareSemver(manifest.version, currentWebVersion) <= 0) {
      return { updated: false, reason: "already_latest" };
    }

    if (nativeUpdater && typeof nativeUpdater.stageVerifiedBundle === "function") {
      const stageResult = await nativeUpdater.stageVerifiedBundle({
        version: manifest.version,
        bundleUrl: manifest.bundleUrl,
        sha256: manifest.sha256,
      });
      return {
        updated: Boolean(stageResult?.staged),
        version: manifest.version,
        requiresReload: Boolean(stageResult?.staged),
      };
    }

    return { updated: false, reason: "no_native_updater" };
  } catch (err) {
    return { updated: false, reason: err.message };
  }
}

export async function confirmWebBundleHealthy(nativeUpdater) {
  if (nativeUpdater && typeof nativeUpdater.confirmBundleHealthy === "function") {
    try {
      await nativeUpdater.confirmBundleHealthy();
    } catch {}
  }
}
