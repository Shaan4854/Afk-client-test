package com.afk.client

import android.app.*
import android.content.Context
import android.content.Intent
import android.net.wifi.WifiManager
import android.os.IBinder
import android.os.PowerManager
import android.system.Os
import java.io.File
import java.security.SecureRandom
import java.util.zip.ZipInputStream

/** Foreground service that hosts the embedded Node runtime (the AFK manager + dashboard on 127.0.0.1:3000). */
class NodeService : Service() {
    companion object {
        @Volatile var started = false
        fun token(ctx: Context): String {
            val p = ctx.getSharedPreferences("afk", MODE_PRIVATE)
            var t = p.getString("token", null)
            if (t == null) { val b = ByteArray(24); SecureRandom().nextBytes(b); t = android.util.Base64.encodeToString(b, android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP or android.util.Base64.NO_PADDING); p.edit().putString("token", t).apply() }
            return t!!
        }
    }
    private var wake: PowerManager.WakeLock? = null
    private var wifi: WifiManager.WifiLock? = null

    override fun onBind(i: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val nm = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        nm.createNotificationChannel(NotificationChannel("afk", "AFK bots", NotificationManager.IMPORTANCE_LOW))
        val n = Notification.Builder(this, "afk").setContentTitle("AFK Client running").setContentText("Your bots stay connected while this is shown")
            .setSmallIcon(android.R.drawable.stat_notify_sync).setOngoing(true).build()
        startForeground(1, n)
        if (!started) { started = true; startNode() }
        return START_STICKY
    }

    private fun startNode() {
        // Held only while the service runs, which the user starts and stops.
        wake = (getSystemService(POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "afk:node").also { it.acquire() }
        wifi = (applicationContext.getSystemService(WIFI_SERVICE) as WifiManager).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "afk:wifi").also { it.acquire() }
        Thread(null, {
            val root = File(filesDir, "nodejs-project")
            val marker = File(filesDir, "nodejs-project.ver")
            val ver = packageManager.getPackageInfo(packageName, 0).lastUpdateTime.toString()
            if (!marker.exists() || marker.readText() != ver) {
                root.deleteRecursively(); root.mkdirs()
                ZipInputStream(assets.open("nodejs-project.zip")).use { z ->
                    var e = z.nextEntry
                    while (e != null) {
                        val f = File(root, e.name)
                        if (e.isDirectory) f.mkdirs() else { f.parentFile?.mkdirs(); f.outputStream().use { o -> z.copyTo(o) } }
                        e = z.nextEntry
                    }
                }
                marker.writeText(ver)
            }
            Os.setenv("TMPDIR", cacheDir.absolutePath, true)
            Os.setenv("HOME", filesDir.absolutePath, true)
            val data = File(filesDir, "data").absolutePath
            NodeBridge.startNode(arrayOf("node", File(root, "android-main.js").absolutePath, data, token(this)))
        }, "node-main", 4 * 1024 * 1024).start()
    }

    override fun onDestroy() { wake?.release(); wifi?.release(); super.onDestroy(); android.os.Process.killProcess(android.os.Process.myPid()) }
}
