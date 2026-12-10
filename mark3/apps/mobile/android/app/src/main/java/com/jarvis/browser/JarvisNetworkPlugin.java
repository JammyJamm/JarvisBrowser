package com.jarvis.browser;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "JarvisNetwork")
public class JarvisNetworkPlugin extends Plugin {

    @PluginMethod
    public void getCurrentNetwork(PluginCall call) {
        ConnectivityManager cm =
                (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        if (cm == null) {
            call.resolve(buildEmpty());
            return;
        }

        Network active = cm.getActiveNetwork();
        NetworkCapabilities caps = active != null ? cm.getNetworkCapabilities(active) : null;
        if (caps == null) {
            call.resolve(buildEmpty());
            return;
        }

        boolean isWifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
        boolean isCell = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR);
        String ssid = "";

        if (isWifi && ContextCompat.checkSelfPermission(
                getContext(), Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
            WifiManager wm = (WifiManager) getContext().getApplicationContext().getSystemService(Context.WIFI_SERVICE);
            if (wm != null) {
                WifiInfo info = wm.getConnectionInfo();
                if (info != null && info.getSSID() != null) {
                    String raw = info.getSSID().replace("\"", "");
                    if (!"<unknown ssid>".equalsIgnoreCase(raw)) {
                        ssid = raw;
                    }
                }
            }
        }

        String type = isWifi ? "wifi" : isCell ? "cellular" : "other";
        String name = !ssid.isEmpty() ? ssid : type.toUpperCase();

        JSArray identifiers = new JSArray();
        if (!ssid.isEmpty()) identifiers.put(ssid);
        identifiers.put(type);

        JSObject res = new JSObject();
        res.put("connected", true);
        res.put("type", type);
        res.put("name", name);
        res.put("ssid", ssid);
        res.put("profile", ssid);
        res.put("identifiers", identifiers);
        res.put("detectedAt", System.currentTimeMillis());
        call.resolve(res);
    }

    private JSObject buildEmpty() {
        JSObject res = new JSObject();
        res.put("connected", false);
        res.put("type", "none");
        res.put("name", "");
        res.put("ssid", "");
        res.put("profile", "");
        res.put("identifiers", new JSArray());
        res.put("detectedAt", System.currentTimeMillis());
        return res;
    }
}
