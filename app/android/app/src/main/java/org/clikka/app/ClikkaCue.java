package org.clikka.app;

import android.graphics.Color;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.net.Uri;
import android.util.Patterns;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.install.model.UpdateAvailability;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ScheduledThreadPoolExecutor;

@CapacitorPlugin(name = "ClikkaCue")
public class ClikkaCue extends Plugin {
    private final ScheduledThreadPoolExecutor lanExecutor = new ScheduledThreadPoolExecutor(1);
    private LanRemote lan;

    @PluginMethod
    public void lanStart(PluginCall call) {
        String id = call.getString("transmitterId", "");
        String name = call.getString("transmitterName", "");
        if (!id.matches("[a-f0-9]{32}") || name.trim().isEmpty() || name.getBytes(StandardCharsets.UTF_8).length > 80 ||
                name.chars().anyMatch(c -> c < 32 || c == 127)) {
            call.reject("Invalid LAN remote identity");
            return;
        }
        lanExecutor.execute(() -> {
            if (lan != null) lan.close();
            lan = null;
            try {
                lan = new LanRemote(getContext(), lanExecutor, id, name);
                call.resolve();
            } catch (Exception error) {
                call.reject("Could not start LAN discovery", error);
            }
        });
    }

    @PluginMethod
    public void lanStop(PluginCall call) {
        lanExecutor.execute(() -> {
            if (lan != null) lan.close();
            lan = null;
            call.resolve();
        });
    }

    @PluginMethod
    public void lanStatus(PluginCall call) {
        lanExecutor.execute(() -> {
            JSObject status = new JSObject();
            status.put("ready", lan != null && lan.ready());
            status.put("receivers", lan == null ? 0 : lan.receivers());
            status.put("pointers", lan == null ? 0 : lan.pointers());
            if (lan != null && lan.error() != null) status.put("error", lan.error());
            call.resolve(status);
        });
    }

    @PluginMethod
    public void lanPointer(PluginCall call) {
        double x = call.getDouble("x", -1.0), y = call.getDouble("y", -1.0);
        boolean active = call.getBoolean("active", false);
        if (active && !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) {
            call.reject("Invalid pointer position");
            return;
        }
        lanExecutor.execute(() -> {
            if (lan != null) lan.point(active, x, y);
            call.resolve();
        });
    }

    @PluginMethod
    public void lanSend(PluginCall call) {
        String button = call.getString("button", "");
        String key = call.getString("idempotencyKey", "");
        lanExecutor.execute(() -> {
            if (lan == null || !lan.validKey(key) || !("previous".equals(button) || "next".equals(button))) {
                call.reject("LAN remote is stopped or the cue is invalid");
                return;
            }
            JSObject result = new JSObject();
            result.put("receivers", lan.broadcast(button, key));
            call.resolve(result);
        });
    }

    @Override
    protected void handleOnDestroy() {
        lanExecutor.execute(() -> {
            if (lan != null) lan.close();
            lan = null;
        });
        lanExecutor.shutdown();
        super.handleOnDestroy();
    }

    @PluginMethod
    public void checkPlayUpdate(PluginCall call) {
        AppUpdateManagerFactory.create(getContext()).getAppUpdateInfo()
            .addOnSuccessListener(info -> {
                int availability = info.updateAvailability();
                JSObject result = new JSObject();
                if (availability == UpdateAvailability.UPDATE_AVAILABLE ||
                    availability == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS) {
                    result.put("available", true);
                    result.put("versionCode", info.availableVersionCode());
                } else if (availability == UpdateAvailability.UPDATE_NOT_AVAILABLE) {
                    result.put("available", false);
                } else {
                    call.reject("Google Play update status unavailable");
                    return;
                }
                call.resolve(result);
            })
            .addOnFailureListener(error -> call.reject("Google Play update status unavailable", error));
    }

    @PluginMethod
    public void openAppStore(PluginCall call) {
        try {
            try {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW,
                    Uri.parse("market://details?id=com.uberclicker.app")));
            } catch (ActivityNotFoundException error) {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW,
                    Uri.parse("https://play.google.com/store/apps/details?id=com.uberclicker.app")));
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not open Google Play", error);
        }
    }

    @PluginMethod
    public void setBackground(PluginCall call) {
        String colour = call.getString("colour", "");
        if (!colour.matches("#[0-9A-Fa-f]{6}")) {
            call.reject("Invalid background colour");
            return;
        }
        getActivity().runOnUiThread(() -> {
            getActivity().getWindow().getDecorView().setBackgroundColor(Color.parseColor(colour));
            call.resolve();
        });
    }

    @PluginMethod
    public void send(PluginCall call) {
        String host = call.getString("host", "");
        int port = call.getInt("port", 0);
        JSArray bytes = call.getArray("bytes");
        if (!Patterns.IP_ADDRESS.matcher(host).matches() || port < 1 || port > 65535 ||
                bytes == null || bytes.length() < 8 || bytes.length() > 204 || bytes.length() % 4 != 0) {
            call.reject("Invalid OSC destination or message");
            return;
        }
        try (DatagramSocket socket = new DatagramSocket()) {
            byte[] data = new byte[bytes.length()];
            for (int i = 0; i < data.length; i++) data[i] = (byte) bytes.getInt(i);
            socket.send(new DatagramPacket(data, data.length, InetAddress.getByName(host), port));
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not send OSC", error);
        }
    }
}
