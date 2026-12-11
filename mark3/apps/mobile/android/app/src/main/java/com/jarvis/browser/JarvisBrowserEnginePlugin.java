package com.jarvis.browser;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.util.Base64;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@CapacitorPlugin(name = "JarvisBrowserEngine")
public class JarvisBrowserEnginePlugin extends Plugin {

    private static class TabRecord {
        final String id;
        final WebView webView;
        final boolean isPrivate;
        String url;
        String title;
        boolean isLoading = true;
        boolean canGoBack = false;
        boolean canGoForward = false;

        TabRecord(String id, WebView webView, String url, boolean isPrivate) {
            this.id = id;
            this.webView = webView;
            this.url = url;
            this.isPrivate = isPrivate;
            this.title = isPrivate ? "Private Tab" : "New Tab";
        }

        JSObject toJS(String activeId) {
            JSObject obj = new JSObject();
            obj.put("id", id);
            obj.put("url", url);
            obj.put("title", title);
            obj.put("isLoading", isLoading);
            obj.put("isPrivate", isPrivate);
            obj.put("canGoBack", canGoBack);
            obj.put("canGoForward", canGoForward);
            obj.put("isActive", id.equals(activeId));
            return obj;
        }
    }

    private final Map<String, TabRecord> tabs = new LinkedHashMap<>();
    private final Map<Long, String> downloadIds = new LinkedHashMap<>();
    private String activeTabId = null;
    private int tabSequence = 0;
    private FrameLayout hostContainer;
    private boolean isVisible = false;
    private int boundX = 0;
    private int boundY = 0;
    private int boundWidth = 0;
    private int boundHeight = 0;

    private boolean javascriptEnabled = true;
    private boolean blockPopups = true;
    private boolean httpsOnlyMode = false;

    private ValueCallback<Uri[]> pendingFileCallback;
    private ActivityResultLauncher<Intent> fileChooserLauncher;

    private final BroadcastReceiver downloadCompleteReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            long dlId = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1L);
            String trackedId = downloadIds.get(dlId);
            if (trackedId == null) return;

            DownloadManager dm = (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE);
            if (dm == null) return;
            DownloadManager.Query q = new DownloadManager.Query().setFilterById(dlId);
            try (Cursor c = dm.query(q)) {
                if (c != null && c.moveToFirst()) {
                    int statusIdx = c.getColumnIndex(DownloadManager.COLUMN_STATUS);
                    int uriIdx = c.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI);
                    int titleIdx = c.getColumnIndex(DownloadManager.COLUMN_TITLE);
                    int totalIdx = c.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES);
                    int soFarIdx = c.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR);

                    int status = statusIdx >= 0 ? c.getInt(statusIdx) : DownloadManager.STATUS_FAILED;
                    JSObject payload = new JSObject();
                    payload.put("id", trackedId);
                    payload.put("filename", titleIdx >= 0 ? c.getString(titleIdx) : "download");
                    payload.put("savePath", uriIdx >= 0 ? c.getString(uriIdx) : "");
                    payload.put("totalBytes", totalIdx >= 0 ? c.getLong(totalIdx) : 0);
                    payload.put("receivedBytes", soFarIdx >= 0 ? c.getLong(soFarIdx) : 0);
                    payload.put("state", status == DownloadManager.STATUS_SUCCESSFUL ? "completed" : "failed");
                    payload.put("completedAt", System.currentTimeMillis());
                    notifyListeners("downloadUpdated", payload);
                }
            } catch (Exception ignored) {}
        }
    };

    @Override
    public void load() {
        super.load();
        fileChooserLauncher = getBridge().registerForActivityResult(
                new ActivityResultContracts.StartActivityForResult(),
                result -> {
                    if (pendingFileCallback == null) return;
                    Uri[] uris = null;
                    if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
                        uris = WebChromeClient.FileChooserParams.parseResult(
                                result.getResultCode(), result.getData());
                    }
                    pendingFileCallback.onReceiveValue(uris);
                    pendingFileCallback = null;
                });

        getActivity().runOnUiThread(() -> {
            hostContainer = new FrameLayout(getContext());
            hostContainer.setVisibility(View.GONE);
            ViewGroup root = getActivity().findViewById(android.R.id.content);
            if (root != null) {
                root.addView(hostContainer, new FrameLayout.LayoutParams(0, 0));
            }
        });

        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getContext().registerReceiver(downloadCompleteReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            getContext().registerReceiver(downloadCompleteReceiver, filter);
        }
    }

    @Override
    protected void handleOnDestroy() {
        try {
            getContext().unregisterReceiver(downloadCompleteReceiver);
        } catch (Exception ignored) {}
        super.handleOnDestroy();
    }

    private boolean isSafeWebUrl(String url) {
        if (url == null) return false;
        String lower = url.trim().toLowerCase();
        return lower.startsWith("https://") || lower.startsWith("http://") || lower.equals("about:blank");
    }

    private String applyHttpsUpgrade(String url) {
        if (httpsOnlyMode && url != null && url.startsWith("http://")
                && !url.startsWith("http://localhost") && !url.startsWith("http://127.0.0.1")) {
            return "https://" + url.substring("http://".length());
        }
        return url;
    }

    private void configureWebView(WebView webView, boolean isPrivate, String tabId) {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(javascriptEnabled);
        settings.setJavaScriptCanOpenWindowsAutomatically(!blockPopups);
        settings.setSupportMultipleWindows(false);
        settings.setDomStorageEnabled(!isPrivate);
        settings.setDatabaseEnabled(!isPrivate);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(true);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        if (isPrivate) {
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
            settings.setSaveFormData(false);
        } else {
            settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings.setSafeBrowsingEnabled(true);
        }

        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, !isPrivate);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String target = request.getUrl() != null ? request.getUrl().toString() : "";
                if (!isSafeWebUrl(target)) {
                    return true;
                }
                String upgraded = applyHttpsUpgrade(target);
                if (!upgraded.equals(target)) {
                    view.loadUrl(upgraded);
                    return true;
                }
                return false;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                TabRecord rec = tabs.get(tabId);
                if (rec != null) {
                    rec.isLoading = true;
                    rec.url = url != null ? url : rec.url;
                    rec.canGoBack = view.canGoBack();
                    rec.canGoForward = view.canGoForward();
                    emitTabLoading(tabId, true);
                    emitTabsUpdated();
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                TabRecord rec = tabs.get(tabId);
                if (rec != null) {
                    rec.isLoading = false;
                    rec.url = url != null ? url : rec.url;
                    if (view.getTitle() != null && !view.getTitle().isEmpty()) {
                        rec.title = view.getTitle();
                    }
                    rec.canGoBack = view.canGoBack();
                    rec.canGoForward = view.canGoForward();
                    emitTabLoading(tabId, false);
                    emitTabsUpdated();
                    if (tabId.equals(activeTabId)) {
                        emitUrlChanged(rec);
                    }
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onReceivedTitle(WebView view, String title) {
                TabRecord rec = tabs.get(tabId);
                if (rec != null && title != null && !title.isEmpty()) {
                    rec.title = title;
                    emitTabsUpdated();
                }
            }

            @Override
            public boolean onShowFileChooser(
                    WebView webView,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams) {
                if (pendingFileCallback != null) {
                    pendingFileCallback.onReceiveValue(null);
                }
                if (fileChooserLauncher == null) {
                    return false;
                }
                pendingFileCallback = filePathCallback;
                try {
                    Intent intent = fileChooserParams.createIntent();
                    fileChooserLauncher.launch(intent);
                    return true;
                } catch (ActivityNotFoundException e) {
                    pendingFileCallback = null;
                    return false;
                }
            }

            @Override
            public void onGeolocationPermissionsShowPrompt(
                    String origin,
                    GeolocationPermissions.Callback callback) {
                getActivity().runOnUiThread(() -> new AlertDialog.Builder(getActivity())
                        .setTitle("Location Permission")
                        .setMessage("Allow " + origin + " to access your location?")
                        .setPositiveButton("Allow", (d, w) -> callback.invoke(origin, true, !isPrivate))
                        .setNegativeButton("Deny", (d, w) -> callback.invoke(origin, false, false))
                        .setOnCancelListener(d -> callback.invoke(origin, false, false))
                        .show());
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                getActivity().runOnUiThread(() -> {
                    String origin = request.getOrigin() != null ? request.getOrigin().toString() : "This site";
                    new AlertDialog.Builder(getActivity())
                            .setTitle("Website Permission")
                            .setMessage("Allow " + origin + " to access requested device features?")
                            .setPositiveButton("Allow", (d, w) -> request.grant(request.getResources()))
                            .setNegativeButton("Deny", (d, w) -> request.deny())
                            .setOnCancelListener(d -> request.deny())
                            .show();
                });
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
            if (!isSafeWebUrl(url)) return;
            try {
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                String filename = URLUtil.guessFileName(url, contentDisposition, mimetype);
                req.setMimeType(mimetype);
                req.addRequestHeader("User-Agent", userAgent);
                req.setTitle(filename);
                req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, filename);

                DownloadManager dm = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) {
                    long dmId = dm.enqueue(req);
                    String trackedId = "dl_" + dmId;
                    downloadIds.put(dmId, trackedId);

                    JSObject payload = new JSObject();
                    payload.put("id", trackedId);
                    payload.put("url", url);
                    payload.put("filename", filename);
                    payload.put("mimeType", mimetype != null ? mimetype : "application/octet-stream");
                    payload.put("totalBytes", Math.max(0L, contentLength));
                    payload.put("receivedBytes", 0);
                    payload.put("state", "in_progress");
                    payload.put("isPrivate", isPrivate);
                    payload.put("startedAt", System.currentTimeMillis());
                    notifyListeners("downloadUpdated", payload);
                }
            } catch (Exception ignored) {}
        });
    }

    private void emitTabsUpdated() {
        JSArray list = new JSArray();
        for (TabRecord rec : tabs.values()) {
            list.put(rec.toJS(activeTabId));
        }
        JSObject payload = new JSObject();
        payload.put("tabs", list);
        payload.put("activeTabId", activeTabId);
        notifyListeners("tabsUpdated", payload);
    }

    private void emitTabLoading(String tabId, boolean loading) {
        JSObject payload = new JSObject();
        payload.put("tabId", tabId);
        payload.put("isLoading", loading);
        notifyListeners("tabLoadingState", payload);
    }

    private void emitUrlChanged(TabRecord rec) {
        JSObject payload = new JSObject();
        payload.put("url", rec.url);
        payload.put("title", rec.title);
        payload.put("tabId", rec.id);
        payload.put("isPrivate", rec.isPrivate);
        notifyListeners("urlChanged", payload);
    }

    private void applyActiveVisibilityAndBounds() {
        if (hostContainer == null) return;
        hostContainer.setVisibility(isVisible && boundWidth > 0 && boundHeight > 0 ? View.VISIBLE : View.GONE);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(boundWidth, boundHeight);
        params.leftMargin = boundX;
        params.topMargin = boundY;
        hostContainer.setLayoutParams(params);

        for (TabRecord rec : tabs.values()) {
            rec.webView.setVisibility(rec.id.equals(activeTabId) ? View.VISIBLE : View.GONE);
        }
    }

    @PluginMethod
    public void createTab(PluginCall call) {
        String rawUrl = call.getString("url", "https://example.com");
        boolean isPrivate = Boolean.TRUE.equals(call.getBoolean("isPrivate", false));
        boolean makeActive = Boolean.TRUE.equals(call.getBoolean("makeActive", true));
        String targetUrl = applyHttpsUpgrade(isSafeWebUrl(rawUrl) ? rawUrl : "https://example.com");

        getActivity().runOnUiThread(() -> {
            tabSequence += 1;
            String tabId = "tab_" + System.currentTimeMillis() + "_" + tabSequence;
            WebView webView = new WebView(getContext());
            configureWebView(webView, isPrivate, tabId);

            TabRecord rec = new TabRecord(tabId, webView, targetUrl, isPrivate);
            tabs.put(tabId, rec);
            if (hostContainer != null) {
                hostContainer.addView(
                        webView,
                        new FrameLayout.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT));
            }
            if (makeActive || activeTabId == null) {
                activeTabId = tabId;
            }
            applyActiveVisibilityAndBounds();
            webView.loadUrl(targetUrl);
            emitTabsUpdated();
            call.resolve(rec.toJS(activeTabId));
        });
    }

    @PluginMethod
    public void closeTab(PluginCall call) {
        String tabId = call.getString("tabId", "");
        getActivity().runOnUiThread(() -> {
            TabRecord closing = tabs.remove(tabId);
            if (closing == null) {
                JSObject res = new JSObject();
                res.put("success", false);
                call.resolve(res);
                return;
            }
            if (hostContainer != null) {
                hostContainer.removeView(closing.webView);
            }
            closing.webView.stopLoading();
            if (closing.isPrivate) {
                closing.webView.clearCache(true);
                closing.webView.clearHistory();
                closing.webView.clearFormData();
                WebStorage.getInstance().deleteAllData();
                CookieManager.getInstance().removeSessionCookies(null);
            }
            closing.webView.destroy();

            if (tabs.isEmpty()) {
                activeTabId = null;
                tabSequence += 1;
                String fallbackId = "tab_" + System.currentTimeMillis() + "_" + tabSequence;
                WebView webView = new WebView(getContext());
                configureWebView(webView, false, fallbackId);
                TabRecord rec = new TabRecord(fallbackId, webView, "https://example.com", false);
                tabs.put(fallbackId, rec);
                if (hostContainer != null) {
                    hostContainer.addView(webView, new FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                }
                activeTabId = fallbackId;
                webView.loadUrl("https://example.com");
            } else if (tabId.equals(activeTabId)) {
                List<String> keys = new ArrayList<>(tabs.keySet());
                activeTabId = keys.get(keys.size() - 1);
            }
            applyActiveVisibilityAndBounds();
            emitTabsUpdated();
            JSObject res = new JSObject();
            res.put("success", true);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void switchTab(PluginCall call) {
        String tabId = call.getString("tabId", "");
        getActivity().runOnUiThread(() -> {
            TabRecord target = tabs.get(tabId);
            if (target == null) {
                call.reject("Tab not found");
                return;
            }
            activeTabId = tabId;
            applyActiveVisibilityAndBounds();
            emitTabsUpdated();
            emitUrlChanged(target);
            call.resolve(target.toJS(activeTabId));
        });
    }

    @PluginMethod
    public void getTabs(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            JSArray list = new JSArray();
            for (TabRecord rec : tabs.values()) {
                list.put(rec.toJS(activeTabId));
            }
            JSObject res = new JSObject();
            res.put("tabs", list);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void getActiveTab(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            TabRecord rec = activeTabId != null ? tabs.get(activeTabId) : null;
            JSObject res = new JSObject();
            if (rec != null) res.put("tab", rec.toJS(activeTabId));
            call.resolve(res);
        });
    }

    @PluginMethod
    public void navigate(PluginCall call) {
        String url = call.getString("url", "");
        if (!isSafeWebUrl(url)) {
            call.reject("Blocked unsafe URL");
            return;
        }
        String target = applyHttpsUpgrade(url);
        getActivity().runOnUiThread(() -> {
            TabRecord rec = activeTabId != null ? tabs.get(activeTabId) : null;
            if (rec == null) {
                JSObject res = new JSObject();
                res.put("success", false);
                call.resolve(res);
                return;
            }
            rec.webView.loadUrl(target);
            JSObject res = new JSObject();
            res.put("success", true);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void goBack(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            TabRecord rec = activeTabId != null ? tabs.get(activeTabId) : null;
            boolean ok = rec != null && rec.webView.canGoBack();
            if (ok) rec.webView.goBack();
            JSObject res = new JSObject();
            res.put("success", ok);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void goForward(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            TabRecord rec = activeTabId != null ? tabs.get(activeTabId) : null;
            boolean ok = rec != null && rec.webView.canGoForward();
            if (ok) rec.webView.goForward();
            JSObject res = new JSObject();
            res.put("success", ok);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void reload(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            TabRecord rec = activeTabId != null ? tabs.get(activeTabId) : null;
            if (rec != null) rec.webView.reload();
            JSObject res = new JSObject();
            res.put("success", rec != null);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            TabRecord rec = activeTabId != null ? tabs.get(activeTabId) : null;
            if (rec != null) rec.webView.stopLoading();
            JSObject res = new JSObject();
            res.put("success", rec != null);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void setViewportBounds(PluginCall call) {
        float dpr = call.getFloat("devicePixelRatio", 1.0f);
        int x = Math.round(call.getInt("x", 0) * dpr);
        int y = Math.round(call.getInt("y", 0) * dpr);
        int width = Math.round(call.getInt("width", 0) * dpr);
        int height = Math.round(call.getInt("height", 0) * dpr);

        getActivity().runOnUiThread(() -> {
            boundX = Math.max(0, x);
            boundY = Math.max(0, y);
            boundWidth = Math.max(0, width);
            boundHeight = Math.max(0, height);
            applyActiveVisibilityAndBounds();
            call.resolve();
        });
    }

    @PluginMethod
    public void setVisible(PluginCall call) {
        boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", false));
        getActivity().runOnUiThread(() -> {
            isVisible = visible;
            applyActiveVisibilityAndBounds();
            call.resolve();
        });
    }

    @PluginMethod
    public void executeScript(PluginCall call) {
        String script = call.getString("script", "");
        getActivity().runOnUiThread(() -> {
            TabRecord rec = activeTabId != null ? tabs.get(activeTabId) : null;
            if (rec == null) {
                call.resolve(new JSObject());
                return;
            }
            rec.webView.evaluateJavascript(script, value -> {
                JSObject res = new JSObject();
                res.put("result", value);
                call.resolve(res);
            });
        });
    }

    @PluginMethod
    public void applySettings(PluginCall call) {
        javascriptEnabled = Boolean.TRUE.equals(call.getBoolean("javascriptEnabled", true));
        blockPopups = Boolean.TRUE.equals(call.getBoolean("blockPopups", true));
        httpsOnlyMode = Boolean.TRUE.equals(call.getBoolean("httpsOnlyMode", false));
        getActivity().runOnUiThread(() -> {
            for (TabRecord rec : tabs.values()) {
                rec.webView.getSettings().setJavaScriptEnabled(javascriptEnabled);
                rec.webView.getSettings().setJavaScriptCanOpenWindowsAutomatically(!blockPopups);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        String id = call.getString("id", "");
        boolean cancelled = false;
        if (id.startsWith("dl_")) {
            try {
                long dmId = Long.parseLong(id.substring(3));
                DownloadManager dm = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) {
                    cancelled = dm.remove(dmId) > 0;
                }
            } catch (Exception ignored) {}
        }
        JSObject res = new JSObject();
        res.put("success", cancelled);
        call.resolve(res);
    }

    @PluginMethod
    public void openDownload(PluginCall call) {
        String savePath = call.getString("savePath", "");
        boolean opened = false;
        if (savePath != null && !savePath.isEmpty()) {
            try {
                Intent viewIntent = new Intent(Intent.ACTION_VIEW);
                viewIntent.setData(Uri.parse(savePath));
                viewIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(viewIntent);
                opened = true;
            } catch (Exception ignored) {}
        }
        JSObject res = new JSObject();
        res.put("success", opened);
        call.resolve(res);
    }

    @PluginMethod
    public void captureSnapshot(PluginCall call) {
        int maxWidth = Math.max(320, call.getInt("maxWidth", 1200));
        int quality = Math.max(30, Math.min(95, call.getInt("quality", 80)));

        getActivity().runOnUiThread(() -> {
            TabRecord rec = activeTabId != null ? tabs.get(activeTabId) : null;
            if (rec == null) {
                call.reject("No active tab available for capture.");
                return;
            }
            int rawW = rec.webView.getWidth();
            int rawH = rec.webView.getHeight();
            if (rawW <= 0 || rawH <= 0) {
                call.reject("WebView has no visible bounds to capture.");
                return;
            }

            Bitmap bitmap = null;
            try {
                float scale = rawW > maxWidth ? ((float) maxWidth / (float) rawW) : 1.0f;
                int targetW = Math.max(1, Math.round(rawW * scale));
                int targetH = Math.max(1, Math.round(rawH * scale));
                bitmap = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bitmap);
                canvas.scale(scale, scale);
                rec.webView.draw(canvas);

                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                bitmap.compress(Bitmap.CompressFormat.JPEG, quality, baos);
                byte[] bytes = baos.toByteArray();
                String base64 = Base64.encodeToString(bytes, Base64.NO_WRAP);

                JSObject res = new JSObject();
                res.put("success", true);
                res.put("width", targetW);
                res.put("height", targetH);
                res.put("mimeType", "image/jpeg");
                res.put("fileSize", bytes.length);
                res.put("dataUrl", "data:image/jpeg;base64," + base64);
                call.resolve(res);
            } catch (Throwable err) {
                call.reject("Snapshot capture failed: " + err.getMessage());
            } finally {
                if (bitmap != null && !bitmap.isRecycled()) {
                    bitmap.recycle();
                }
            }
        });
    }
}
