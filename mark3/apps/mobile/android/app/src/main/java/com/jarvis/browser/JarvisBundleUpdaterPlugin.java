package com.jarvis.browser;

import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@CapacitorPlugin(name = "JarvisBundleUpdater")
public class JarvisBundleUpdaterPlugin extends Plugin {

    public static final String PREFS = "jarvis_bundle_updater";
    public static final String KEY_ACTIVE_PATH = "active_bundle_path";
    public static final String KEY_PENDING_VERIFY = "pending_verify";

    @PluginMethod
    public void stageVerifiedBundle(PluginCall call) {
        String version = call.getString("version", "");
        String bundleUrl = call.getString("bundleUrl", "");
        String expectedSha256 = call.getString("sha256", "");

        if (version.isEmpty() || !bundleUrl.startsWith("https://") || expectedSha256.length() != 64) {
            call.reject("Invalid verified bundle parameters");
            return;
        }

        new Thread(() -> {
            File tmpZip = new File(getContext().getCacheDir(), "jarvis-web-" + version + ".zip");
            File stageDir = new File(getContext().getFilesDir(), "jarvis_web_bundle/" + version);
            try {
                HttpURLConnection conn = (HttpURLConnection) new URL(bundleUrl).openConnection();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                if (conn.getResponseCode() != 200) {
                    throw new RuntimeException("HTTP " + conn.getResponseCode());
                }

                MessageDigest digest = MessageDigest.getInstance("SHA-256");
                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(tmpZip)) {
                    byte[] buf = new byte[8192];
                    int len;
                    while ((len = in.read(buf)) != -1) {
                        digest.update(buf, 0, len);
                        out.write(buf, 0, len);
                    }
                }

                StringBuilder hex = new StringBuilder();
                for (byte b : digest.digest()) {
                    hex.append(String.format("%02x", b));
                }
                if (!hex.toString().equalsIgnoreCase(expectedSha256)) {
                    throw new SecurityException("Bundle SHA-256 checksum mismatch");
                }

                deleteRecursive(stageDir);
                stageDir.mkdirs();
                unzipSafely(tmpZip, stageDir);

                File indexHtml = new File(stageDir, "index.html");
                if (!indexHtml.exists()) {
                    throw new IllegalStateException("Staged bundle missing index.html");
                }

                SharedPreferences prefs = getContext().getSharedPreferences(PREFS, 0);
                prefs.edit()
                        .putString(KEY_ACTIVE_PATH, stageDir.getAbsolutePath())
                        .putBoolean(KEY_PENDING_VERIFY, true)
                        .apply();

                JSObject res = new JSObject();
                res.put("staged", true);
                res.put("version", version);
                call.resolve(res);
            } catch (Exception e) {
                deleteRecursive(stageDir);
                call.reject("Failed to stage web bundle: " + e.getMessage(), e);
            } finally {
                if (tmpZip.exists()) tmpZip.delete();
            }
        }).start();
    }

    @PluginMethod
    public void confirmBundleHealthy(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS, 0);
        prefs.edit().putBoolean(KEY_PENDING_VERIFY, false).apply();
        call.resolve();
    }

    private void unzipSafely(File zipFile, File targetDir) throws Exception {
        String canonicalRoot = targetDir.getCanonicalPath() + File.separator;
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            byte[] buf = new byte[8192];
            while ((entry = zis.getNextEntry()) != null) {
                File outFile = new File(targetDir, entry.getName());
                if (!outFile.getCanonicalPath().startsWith(canonicalRoot)) {
                    throw new SecurityException("Blocked zip path traversal: " + entry.getName());
                }
                if (entry.isDirectory()) {
                    outFile.mkdirs();
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null) parent.mkdirs();
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int count;
                        while ((count = zis.read(buf)) != -1) {
                            fos.write(buf, 0, count);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursive(child);
            }
        }
        file.delete();
    }
}
