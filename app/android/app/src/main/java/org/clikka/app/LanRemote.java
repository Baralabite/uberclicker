package org.clikka.app;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import org.json.JSONObject;
import java.net.InetSocketAddress;
import java.net.StandardSocketOptions;
import java.nio.ByteBuffer;
import java.nio.channels.ServerSocketChannel;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.HashSet;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

// All socket operations run on the plugin's single scheduled executor.
final class LanRemote implements AutoCloseable {
    private final String id, name;
    private final ServerSocketChannel server;
    private final NsdManager nsd;
    private final ArrayList<SocketChannel> peers = new ArrayList<>();
    private final HashSet<SocketChannel> pointers = new HashSet<>();
    private final ScheduledFuture<?> poll;
    private volatile boolean registered, closed;
    private volatile String error;
    private long heartbeatAt;

    private final NsdManager.RegistrationListener registration = new NsdManager.RegistrationListener() {
        @Override public void onServiceRegistered(NsdServiceInfo info) {
            if (closed) unregister();
            else registered = true;
        }
        @Override public void onRegistrationFailed(NsdServiceInfo info, int code) {
            error = "LAN discovery unavailable. Check Wi-Fi and local network access.";
        }
        @Override public void onServiceUnregistered(NsdServiceInfo info) { registered = false; }
        @Override public void onUnregistrationFailed(NsdServiceInfo info, int code) { registered = false; }
    };

    LanRemote(Context context, ScheduledExecutorService executor, String id, String name) throws Exception {
        this.id = id;
        this.name = name;
        nsd = (NsdManager) context.getSystemService(Context.NSD_SERVICE);
        server = ServerSocketChannel.open();
        try {
            server.configureBlocking(false);
            server.bind(new InetSocketAddress(0));
            NsdServiceInfo info = new NsdServiceInfo();
            info.setServiceName("Clikka-" + id);
            info.setServiceType("_clikka._tcp.");
            info.setPort(server.socket().getLocalPort());
            info.setAttribute("v", "1");
            info.setAttribute("pointer", "1");
            info.setAttribute("id", id);
            info.setAttribute("name", name);
            nsd.registerService(info, NsdManager.PROTOCOL_DNS_SD, registration);
            poll = executor.scheduleWithFixedDelay(this::poll, 0, 100, TimeUnit.MILLISECONDS);
        } catch (Exception e) {
            closed = true;
            unregister();
            server.close();
            throw e;
        }
    }

    boolean ready() { return registered && !closed; }
    String error() { return error; }
    int receivers() { return peers.size() - pointers.size(); }
    int pointers() { return pointers.size(); }
    boolean validKey(String key) {
        return key.matches(id + ":[a-f0-9]{8}:[a-f0-9]{8}") &&
                !key.substring(id.length()).contains(":00000000");
    }

    private byte[] frame(String button, String key) {
        JSONObject json = new JSONObject();
        try {
            json.put("v", 1);
            json.put("type", button == null ? "hello" : "cue");
            json.put("transmitterId", id);
            json.put("transmitterName", name);
            if (button != null) {
                json.put("button", button);
                json.put("idempotencyKey", key);
            }
        } catch (Exception e) { throw new IllegalStateException(e); }
        return (json.toString() + "\n").getBytes(StandardCharsets.UTF_8);
    }

    private boolean send(SocketChannel peer, byte[] data) {
        try {
            // Incomplete sends close immediately rather than queuing old cues.
            return peer.write(ByteBuffer.wrap(data)) == data.length;
        } catch (Exception e) { return false; }
    }

    int broadcast(String button, String key) {
        return broadcast(frame(button, key), button == null, false);
    }

    void point(boolean active, double x, double y) {
        String fields = active ? ",\"x\":" + x + ",\"y\":" + y : "";
        String line = "{\"v\":1,\"type\":\"pointer\",\"transmitterId\":\"" + id +
                "\",\"active\":" + active + fields + "}\n";
        broadcast(line.getBytes(StandardCharsets.UTF_8), false, true);
    }

    private int broadcast(byte[] data, boolean heartbeat, boolean pointer) {
        int sent = 0;
        Iterator<SocketChannel> iterator = peers.iterator();
        while (iterator.hasNext()) {
            SocketChannel peer = iterator.next();
            if (!heartbeat && pointers.contains(peer) != pointer) continue;
            if (send(peer, data)) sent++;
            else { closePeer(peer); iterator.remove(); }
        }
        return sent;
    }

    private void poll() {
        if (closed) return;
        try {
            Iterator<SocketChannel> iterator = peers.iterator();
            while (iterator.hasNext()) {
                SocketChannel peer = iterator.next();
                try {
                    ByteBuffer request = ByteBuffer.allocate(1);
                    int count = peer.read(request);
                    if (count == 0) continue;
                    // Only explicitly subscribed connections receive pointer frames.
                    if (count == 1 && request.get(0) == 'P' && pointers.add(peer)) continue;
                } catch (Exception ignored) {}
                closePeer(peer);
                iterator.remove();
            }
            SocketChannel peer = server.accept();
            if (peer != null) {
                try {
                    peer.configureBlocking(false);
                    peer.setOption(StandardSocketOptions.TCP_NODELAY, true);
                    if (peers.size() < 8 && send(peer, frame(null, null))) peers.add(peer);
                    else closePeer(peer);
                } catch (Exception e) { closePeer(peer); }
            }
            long now = android.os.SystemClock.elapsedRealtime();
            if (now - heartbeatAt >= 5000) {
                heartbeatAt = now;
                broadcast(null, null);
            }
        } catch (Exception e) {
            error = "LAN listener stopped. Check Wi-Fi.";
        }
    }

    private void unregister() {
        try { nsd.unregisterService(registration); }
        catch (Exception ignored) {}
    }

    private void closePeer(SocketChannel peer) {
        pointers.remove(peer);
        try { peer.close(); } catch (Exception ignored) {}
    }

    @Override public void close() {
        closed = true;
        poll.cancel(false);
        unregister();
        for (SocketChannel peer : peers) closePeer(peer);
        peers.clear();
        try { server.close(); } catch (Exception ignored) {}
    }
}
