package gg.afk.rust;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileWriter;
import java.io.InputStreamReader;
import java.util.ArrayDeque;
import java.util.Map;

/** Runs the Rust azalea binary (packaged as libazalea_spike.so) as a child process in a foreground service. */
public class BotService extends Service {
    public static final String START = "gg.afk.rust.START";
    public static final String STOP = "gg.afk.rust.STOP";
    static final String TAG = "AFKRUST";
    static final ArrayDeque<String> LOG = new ArrayDeque<>();
    static volatile boolean running = false;
    private Process proc;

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
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        else startForeground(1, n);
    }

    @Override public int onStartCommand(Intent in, int flags, int startId) {
        if (in != null && STOP.equals(in.getAction())) {
            stopBots();
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        goForeground();
        if (in == null || running) return START_NOT_STICKY;
        final String host = in.getStringExtra("host") == null ? "127.0.0.1" : in.getStringExtra("host");
        final int count = Math.max(1, in.getIntExtra("count", 1));
        final String prefix = in.getStringExtra("prefix");
        final String env = in.getStringExtra("env");
        final String macros = in.getStringExtra("macros");
        new Thread(() -> runBots(host, count, prefix, env, macros), "bots").start();
        return START_NOT_STICKY;
    }

    private void runBots(String host, int count, String prefix, String env, String macros) {
        running = true;
        try {
            String bin = getApplicationInfo().nativeLibraryDir + "/libazalea_spike.so";
            ProcessBuilder pb = new ProcessBuilder(bin, String.valueOf(count), host);
            Map<String, String> e = pb.environment();
            e.put("HOME", getFilesDir().getAbsolutePath());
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
            try (BufferedReader r = new BufferedReader(new InputStreamReader(proc.getInputStream()))) {
                String line;
                while ((line = r.readLine()) != null) log(line);
            }
            log("bots exited with code " + proc.waitFor());
        } catch (Exception ex) {
            log("failed to start bots: " + ex);
        } finally {
            running = false;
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
        super.onDestroy();
    }
}
