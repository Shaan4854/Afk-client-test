package gg.afk.jvm.app;

import android.app.*;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.*;
import android.util.Log;

import gg.afk.jvm.Engine;

import java.io.*;

/** Foreground service in the ":engine" process: runs the JVM AFK engine (MCProtocolLib) and its local web API. */
public class BotService extends Service {
    static final String TAG = "AFKJVM";
    static Engine engine;
    PowerManager.WakeLock wl;

    @Override public IBinder onBind(Intent i) { return null; }

    @Override public int onStartCommand(Intent i, int flags, int id) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("afk", "AFK engine", NotificationManager.IMPORTANCE_LOW));
        Notification n = new Notification.Builder(this, "afk").setContentTitle("AFK Client (JVM)")
                .setContentText("Bots are running").setSmallIcon(android.R.drawable.stat_notify_sync).setOngoing(true).build();
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(1, n);
        if (engine == null) {
            try {
                System.setProperty("io.netty.transport.noNative", "true");
                System.setProperty("io.netty.noUnsafe", "true");
                PowerManager pm = getSystemService(PowerManager.class);
                wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "afkjvm:engine");
                wl.acquire();
                engine = new Engine(new File(getFilesDir(), "afk"), name -> {
                    try (InputStream in = Engine.class.getResourceAsStream("/ui/" + name)) {
                        if (in == null) throw new FileNotFoundException(name);
                        ByteArrayOutputStream bo = new ByteArrayOutputStream();
                        byte[] b = new byte[8192];
                        int r;
                        while ((r = in.read(b)) > 0) bo.write(b, 0, r);
                        return bo.toByteArray();
                    }
                }, 8765);
                engine.start();
                Log.i(TAG, "engine started pid=" + android.os.Process.myPid());
            } catch (Throwable t) {
                Log.e(TAG, "engine failed: " + t, t);
            }
        }
        return START_STICKY;
    }

    @Override public void onDestroy() {
        if (engine != null) engine.stopAll();
        engine = null;
        if (wl != null && wl.isHeld()) wl.release();
        super.onDestroy();
    }
}
