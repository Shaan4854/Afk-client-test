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

    @Deprecated("back goes to the previous page or closes the drawer")
    override fun onBackPressed() { web.evaluateJavascript("(function(){var d=document.getElementById('drawer');if(d&&d.classList.contains('on')){d.classList.remove('on');return 1}return 0})()") { r -> if (r == "1") return@evaluateJavascript; if (web.canGoBack()) web.goBack() else moveTaskToBack(true) } }

    override fun onCreate(b: Bundle?) {
        super.onCreate(b)
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        modeBtn = Button(this).apply { setOnClickListener { chooseMode() } }
        bar.addView(modeBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(Button(this).apply { text = "Update"; setOnClickListener { Updater.check(this@MainActivity, quiet = false) } })
        bar.addView(Button(this).apply { text = "Stop"; setOnClickListener { stopService(Intent(this@MainActivity, NodeService::class.java)); finish() } })
        col.addView(bar)
        web = WebView(this).apply { settings.javaScriptEnabled = true; settings.domStorageEnabled = true; webChromeClient = android.webkit.WebChromeClient(); settings.userAgentString = settings.userAgentString + " AfkAndroid" }
        col.addView(web, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))
        setContentView(col)
        load()
        askBattery()
    }

    // Android may kill background bots to save battery. Ask once to be exempted (the system shows its own confirm dialog).
    private fun askBattery() {
        if (intent.getBooleanExtra("noprompt", false) || intent.hasExtra("url") || remote()) return
        val pm = getSystemService(POWER_SERVICE) as android.os.PowerManager
        if (pm.isIgnoringBatteryOptimizations(packageName) || prefs().getBoolean("battery_asked", false)) return
        prefs().edit().putBoolean("battery_asked", true).apply()
        android.app.AlertDialog.Builder(this).setTitle("Keep bots running")
            .setMessage("Android can stop this app in the background to save battery, which would disconnect your bots. Allow it to run without battery limits?")
            .setPositiveButton("Allow") { _, _ -> try { startActivity(Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android.net.Uri.parse("package:" + packageName))) } catch (_: Exception) {} }
            .setNegativeButton("Not now", null).show()
    }

    private fun prefs() = getSharedPreferences("afk", MODE_PRIVATE)
    private fun remote() = prefs().getString("mode", "local") == "remote" && !prefs().getString("rurl", "").isNullOrBlank()

    private fun showRemoteFallback(reason: String) {
        modeBtn.text = "Mode: Remote (VPS required)"
        val safe = android.text.TextUtils.htmlEncode(reason)
        web.loadDataWithBaseURL(null, "<html><body style='background:#0d1117;color:#c9d1d9;font-family:sans-serif;padding:28px;line-height:1.5'><h3 style='color:#f0883e;margin-top:0'>Local mode unavailable</h3><p>$safe</p><p>Tap <b>Mode</b> above to connect to your own VPS dashboard in Remote mode.</p></body></html>", "text/html", "utf-8", null)
        if (!intent.getBooleanExtra("noprompt", false)) chooseMode()
    }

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
        val forceLocal = intent.getBooleanExtra("forceLocal", false)
        NodeService.localUnsupportedReason(this, forceLocal)?.let { reason ->
            showRemoteFallback(reason)
            return
        }
        web.loadDataWithBaseURL(null, "<html><body style='background:#0d1117;color:#9aa8bb;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0'><div>Starting the AFK engine...<br><small>first start takes a few seconds</small></div></body></html>", "text/html", "utf-8", null)
        startForegroundService(Intent(this, NodeService::class.java).putExtra("forceLocal", forceLocal))
        val tok = NodeService.token(this)
        Thread {
            var up = false
            for (i in 0 until 120) {
                try { if ((URL("http://127.0.0.1:3000/api/health").openConnection() as HttpURLConnection).responseCode == 200) { up = true; break } } catch (_: Exception) {}
                Thread.sleep(500)
            }
            if (up) {
                prefs().edit().putBoolean("local_starting", false).apply()
                runOnUiThread { web.loadUrl("http://127.0.0.1:3000/app.html#t=$tok") }
            } else {
                runOnUiThread { showRemoteFallback("The local Node engine did not respond within 60 seconds.") }
            }
        }.start()
    }

    private fun chooseMode() {
        val url = EditText(this).apply { hint = "https://your-vps.example"; setText(prefs().getString("rurl", "")) }
        val tok = EditText(this).apply { hint = "VPS admin token"; setText(prefs().getString("rtoken", "")) }
        val lay = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(40, 20, 40, 0); addView(url); addView(tok) }
        AlertDialog.Builder(this).setTitle("Connect mode").setView(lay)
            .setPositiveButton("Use my VPS") { _, _ -> prefs().edit().putString("mode", "remote").putString("rurl", url.text.toString()).putString("rtoken", tok.text.toString()).apply(); if (url.text.toString().isBlank()) { android.widget.Toast.makeText(this, "Enter your VPS address first", android.widget.Toast.LENGTH_LONG).show(); return@setPositiveButton }; load() }
            .setNegativeButton("Use this phone") { _, _ -> prefs().edit().putString("mode", "local").putBoolean("local_starting", false).apply(); load() }.show()
    }
}
