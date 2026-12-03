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
        // CPU and Wi-Fi locks are held only while at least one bot is starting or running; a monitor thread
        // polls the local manager every 20 s and releases them when no bot is active (no idle battery drain).
        wake = (getSystemService(POWER_SERVICE) as PowerManager).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "afk:node").apply { setReferenceCounted(false) }
        wifi = (applicationContext.getSystemService(WIFI_SERVICE) as WifiManager).createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "afk:wifi").apply { setReferenceCounted(false) }
        wake?.acquire(10 * 60 * 1000L); wifi?.acquire()
        Thread(null, {
            while (true) {
                try {
                    Thread.sleep(20000)
                    val c = java.net.URL("http://127.0.0.1:3000/api/bots").openConnection() as java.net.HttpURLConnection
                    c.setRequestProperty("x-admin-token", token(this)); c.connectTimeout = 3000; c.readTimeout = 5000
                    val body = c.inputStream.bufferedReader().readText()
                    val active = body.contains("\"state\":\"running\"") || body.contains("\"state\":\"starting\"")
                    if (active) { if (wake?.isHeld == false) wake?.acquire(); if (wifi?.isHeld == false) wifi?.acquire() }
                    else { if (wake?.isHeld == true) wake?.release(); if (wifi?.isHeld == true) wifi?.release() }
                } catch (_: InterruptedException) { return@Thread } catch (_: Exception) {}
            }
        }, "afk-wakelock-monitor").start()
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

    override fun onDestroy() { try { if (wake?.isHeld == true) wake?.release() } catch (e: Exception) {}; try { if (wifi?.isHeld == true) wifi?.release() } catch (e: Exception) {}; super.onDestroy(); android.os.Process.killProcess(android.os.Process.myPid()) }
}
