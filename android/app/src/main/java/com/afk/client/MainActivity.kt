package com.afk.client

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.*
import java.net.HttpURLConnection
import java.net.URL

/** Local mode: dashboard served by the embedded Node on 127.0.0.1. Remote mode: the user's own VPS dashboard (https URL + token). */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var modeBtn: Button

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        modeBtn = Button(this).apply { setOnClickListener { chooseMode() } }
        bar.addView(modeBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(Button(this).apply { text = "Stop"; setOnClickListener { stopService(Intent(this@MainActivity, NodeService::class.java)); finish() } })
        col.addView(bar)
        web = WebView(this).apply { settings.javaScriptEnabled = true; settings.domStorageEnabled = true }
        col.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(col)
        load()
    }

    private fun prefs() = getSharedPreferences("afk", MODE_PRIVATE)
    private fun remote() = prefs().getString("mode", "local") == "remote" && !prefs().getString("rurl", "").isNullOrBlank()

    private fun load() {
        // CI screenshots can deep-link a page+tab: am start --es url "http://127.0.0.1:3000/app.html#t=<tok>&tab=map"
        intent.getStringExtra("url")?.let { web.loadUrl(it); return }
        modeBtn.text = if (remote()) "Mode: Remote (VPS)" else "Mode: Local (this phone)"
        // Auto-update: check GitHub Releases in the background. --es updateUrl overrides the feed (CI emulator test).
        intent.getStringExtra("updateUrl")?.let { Updater.check(this, it) } ?: Updater.check(this)
        if (remote()) {
            val u = prefs().getString("rurl", "")!!.trimEnd('/')
            web.loadUrl("$u/app.html#t=" + prefs().getString("rtoken", ""))
            return
        }
        startForegroundService(Intent(this, NodeService::class.java))
        val tok = NodeService.token(this)
        Thread {
            for (i in 0 until 120) {
                try { if ((URL("http://127.0.0.1:3000/api/health").openConnection() as HttpURLConnection).responseCode == 200) break } catch (_: Exception) {}
                Thread.sleep(500)
            }
            runOnUiThread { web.loadUrl("http://127.0.0.1:3000/app.html#t=$tok") }
        }.start()
    }

    private fun chooseMode() {
        val url = EditText(this).apply { hint = "https://your-vps.example"; setText(prefs().getString("rurl", "")) }
        val tok = EditText(this).apply { hint = "VPS admin token"; setText(prefs().getString("rtoken", "")) }
        val lay = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(40, 20, 40, 0); addView(url); addView(tok) }
        AlertDialog.Builder(this).setTitle("Connect mode").setView(lay)
            .setPositiveButton("Use my VPS") { _, _ -> prefs().edit().putString("mode", "remote").putString("rurl", url.text.toString()).putString("rtoken", tok.text.toString()).apply(); load() }
            .setNegativeButton("Use this phone") { _, _ -> prefs().edit().putString("mode", "local").apply(); load() }.show()
    }
}
