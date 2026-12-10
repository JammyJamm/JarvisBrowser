package com.jarvis.browser;

import android.content.SharedPreferences;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

import java.io.File;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(JarvisBrowserEnginePlugin.class);
        registerPlugin(JarvisSecureStoragePlugin.class);
        registerPlugin(JarvisNetworkPlugin.class);
        registerPlugin(JarvisBundleUpdaterPlugin.class);

        super.onCreate(savedInstanceState);

        // Apply staged OTA web bundle if present and healthy (or rollback if previous boot crashed)
        SharedPreferences prefs = getSharedPreferences(JarvisBundleUpdaterPlugin.PREFS, 0);
        String activePath = prefs.getString(JarvisBundleUpdaterPlugin.KEY_ACTIVE_PATH, null);
        boolean pendingVerify = prefs.getBoolean(JarvisBundleUpdaterPlugin.KEY_PENDING_VERIFY, false);

        if (activePath != null) {
            File bundleDir = new File(activePath);
            if (bundleDir.exists() && new File(bundleDir, "index.html").exists()) {
                if (pendingVerify) {
                    // Previous staged bundle did not confirm healthy; roll back to embedded assets
                    prefs.edit().remove(JarvisBundleUpdaterPlugin.KEY_ACTIVE_PATH)
                            .putBoolean(JarvisBundleUpdaterPlugin.KEY_PENDING_VERIFY, false)
                            .apply();
                } else if (this.bridge != null) {
                    this.bridge.setServerBasePath(activePath);
                }
            }
        }
    }
}
