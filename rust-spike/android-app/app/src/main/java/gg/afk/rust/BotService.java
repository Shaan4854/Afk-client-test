package gg.afk.rust;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import android.util.Log;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileWriter;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.Map;

/** Runs the Rust azalea binary (packaged as libazalea_spike.so) as a child process in a foreground service. */
public class BotService extends Service {
    public static final String START = "gg.afk.rust.START";
    public static final String STOP = "gg.afk.rust.STOP";
    static final String TAG = "AFKRUST";
    static final ArrayDeque<String> LOG = new ArrayDeque<>();
    static volatile boolean running = false;
    /** Latest window/inventory snapshot JSON pushed by the binary (@@STATE ...). */
    static volatile String stateJson = "";
    private static volatile OutputStream childIn;
    private Process proc;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;

    static void log(String line) {
        Log.i(TAG, line);
        synchronized (LOG) {
            LOG.addLast(line);
            while (LOG.size() > 400) LOG.removeFirst();
        }
    }

    static String snapshot() {
        synchronized (LOG) {
            return String.join("\n", LOG);
        }
    }

    /** Send one JSON control command line to the bots' stdin (CONTROL=1 channel). */
    public static synchronized void sendCommand(String json) {
        OutputStream in = childIn;
        if (in == null) {
            log("ctrl: not running, dropped: " + json);
            return;
        }
        try {
            in.write((json + "\n").getBytes("UTF-8"));
            in.flush();
        } catch (Exception e) {
            log("ctrl: send failed: " + e);
        }
    }

    @Override public IBinder onBind(Intent i) { return null; }

    private void goForeground() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("bots", "Bots", NotificationManager.IMPORTANCE_LOW));
        Notification n = new Notification.Builder(this, "bots")
                .setContentTitle("AFK Client (Rust)")
                .setContentText("Bots running")
                .setSmallIcon(android.R.drawable.stat_notify_sync)
                .setOngoing(true)
                .build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, n);
    }

    private void lockCpu() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "afkrust:bots");
                wakeLock.setReferenceCounted(false);
            }
            if (!wakeLock.isHeld()) wakeLock.acquire();
        } catch (Exception e) {
            log("wakelock failed: " + e);
        }
        try {
            if (wifiLock == null) {
                WifiManager wm = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
                wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "afkrust:bots");
                wifiLock.setReferenceCounted(false);
            }
            if (!wifiLock.isHeld()) wifiLock.acquire();
        } catch (Exception e) {
            log("wifilock failed: " + e);
        }
    }

    private void unlockCpu() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) wakeLock.release();
        } catch (Exception ignored) { }
        try {
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        } catch (Exception ignored) { }
    }

    @Override public int onStartCommand(Intent in, int flags, int startId) {
        if (in != null && STOP.equals(in.getAction())) {
            getSharedPreferences("cfg", MODE_PRIVATE).edit().putBoolean("was_running", false).apply();
            stopBots();
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        goForeground();
        synchronized (BotService.class) {
            // Two START intents arriving together (app onCreate + autostart
            // extra) must not launch the binary twice: the second instance's
            // bot joins, kicks the first with duplicate_login, and both
            // binaries race for the web UI port.
            if (running) return START_STICKY;
            running = true;
        }
        final String host;
        final int count;
        final String prefix;
        final String env;
        final String macros;
        if (in == null) {
            // Restarted by the system after a kill (START_STICKY): resume from the last config.
            SharedPreferences sp = getSharedPreferences("cfg", MODE_PRIVATE);
            if (!sp.getBoolean("was_running", false)) return START_STICKY;
            host = sp.getString("host", "127.0.0.1");
            int c0 = 0;
            try { c0 = sp.getInt("count", 0); } catch (ClassCastException e) { try { c0 = Integer.parseInt(sp.getString("count", "0")); } catch (Exception e2) { c0 = 0; } }
            count = Math.max(0, c0);
            prefix = sp.getString("prefix", "rs");
            env = sp.getString("env", "");
            macros = sp.getString("macros", "");
            log("restarting bots after service restart");
        } else {
            host = in.getStringExtra("host") == null ? "127.0.0.1" : in.getStringExtra("host");
            count = Math.max(0, in.getIntExtra("count", 0));
            prefix = in.getStringExtra("prefix");
            env = in.getStringExtra("env");
            macros = in.getStringExtra("macros");
        }
        new Thread(() -> runBots(host, count, prefix, env, macros), "bots").start();
        return START_STICKY;
    }

    private void runBots(String host, int count, String prefix, String env, String macros) {
        stateJson = "";
        getSharedPreferences("cfg", MODE_PRIVATE).edit().putBoolean("was_running", true).apply();
        lockCpu();
        try {
            String bin = getApplicationInfo().nativeLibraryDir + "/libazalea_spike.so";
            ProcessBuilder pb = new ProcessBuilder(bin, String.valueOf(count), host);
            Map<String, String> e = pb.environment();
            e.put("HOME", getFilesDir().getAbsolutePath());
            e.put("CONTROL", "1");
            e.put("WEBUI", "1");
            e.put("WEBUI_PORT", "8765");
            if (prefix != null && !prefix.trim().isEmpty()) e.put("BOT_PREFIX", prefix.trim());
            if (env != null) {
                for (String l : env.split("\n")) {
                    int k = l.indexOf('=');
                    if (k > 0 && !l.trim().startsWith("#")) e.put(l.substring(0, k).trim(), l.substring(k + 1).trim());
                }
            }
            if (macros != null && !macros.trim().isEmpty()) {
                File f = new File(getFilesDir(), "macros.json");
                try (FileWriter w = new FileWriter(f)) { w.write(macros); }
                e.put("MACROS_FILE", f.getAbsolutePath());
            }
            pb.redirectErrorStream(true);
            log("start: " + count + " bot(s) -> " + host);
            proc = pb.start();
            childIn = proc.getOutputStream();
            try (BufferedReader r = new BufferedReader(new InputStreamReader(proc.getInputStream()))) {
                String line;
                while ((line = r.readLine()) != null) {
                    if (line.startsWith("@@STATE ")) {
                        stateJson = line.substring(8);
                        String s = stateJson.length() > 3000 ? stateJson.substring(0, 3000) : stateJson;
                        Log.i(TAG, "INVENTORY " + s);
                    } else {
                        log(line);
                    }
                }
            }
            log("bots exited with code " + proc.waitFor());
        } catch (Exception ex) {
            log("failed to start bots: " + ex);
        } finally {
            childIn = null;
            running = false;
            unlockCpu();
            getSharedPreferences("cfg", MODE_PRIVATE).edit().putBoolean("was_running", false).apply();
            stopForeground(true);
            stopSelf();
        }
    }

    private void stopBots() {
        if (proc != null) {
            proc.destroy();
            log("stop requested");
        }
    }

    @Override public void onDestroy() {
        stopBots();
        unlockCpu();
        super.onDestroy();
    }
}
