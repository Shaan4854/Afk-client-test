package com.afk.client

import android.app.Activity
import android.app.AlertDialog
import android.app.ProgressDialog
import android.content.Intent
import android.util.Log
import android.widget.Toast
import androidx.core.content.FileProvider
import org.json.JSONArray
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/** Checks GitHub Releases for a newer signed APK, downloads it and opens the system installer.
 *  Android always shows the user one install confirmation; there is no silent route for a normal app.
 *  Updates only install over the old app because every release is signed with the same key. */
object Updater {
    private const val REPO = "Shaan4854/Afk-client-test"
    private const val API = "https://api.github.com/repos/$REPO/releases"
    private const val APK_NAME = "AFK-Client-release.apk"
    private const val VER_NAME = "version.txt"

    private fun get(url: String): String {
        val c = URL(url).openConnection() as HttpURLConnection
        c.setRequestProperty("Accept", "application/vnd.github+json")
        c.setRequestProperty("User-Agent", "afk-client-updater")
        c.connectTimeout = 10000; c.readTimeout = 20000
        return c.inputStream.bufferedReader().readText()
    }

    /** apiUrl override is used by the CI emulator test to point at a mock releases feed. */
    fun check(act: Activity, apiUrl: String = API, quiet: Boolean = true) {
        Thread {
            try {
                // Pick the first release that carries both assets. The list is sorted by creation date, and other
                // prereleases (debug builds) can sit above android-latest, so never assume index 0.
                val list = JSONArray(get(apiUrl))
                var rel: org.json.JSONObject? = null
                var apkUrl: String? = null; var verUrl: String? = null; var shaUrl: String? = null
                for (r in 0 until list.length()) {
                    val cand = list.getJSONObject(r)
                    if (cand.optBoolean("draft")) continue
                    val assets = cand.getJSONArray("assets")
                    var a1: String? = null; var v1: String? = null; var s1: String? = null
                    for (i in 0 until assets.length()) {
                        val a = assets.getJSONObject(i)
                        when (a.getString("name")) {
                            APK_NAME -> a1 = a.getString("browser_download_url")
                            VER_NAME -> v1 = a.getString("browser_download_url")
                            "sha256.txt" -> s1 = a.getString("browser_download_url")
                        }
                    }
                    if (a1 != null && v1 != null) { rel = cand; apkUrl = a1; verUrl = v1; shaUrl = s1; break }
                }
                if (rel == null) { Log.i("update", "no release with apk+version assets"); return@Thread }
                val apk = apkUrl!!; val ver = verUrl!!
                val sha = shaUrl
                val code = get(ver).trim().toInt()
                val mine = act.packageManager.getPackageInfo(act.packageName, 0).longVersionCode
                Log.i("update", "latest=$code mine=$mine")
                if (code <= mine) { Log.i("update", "up to date"); if (!quiet) act.runOnUiThread { Toast.makeText(act, "You have the latest version (v$mine)", Toast.LENGTH_SHORT).show() }; return@Thread }
                val name = rel!!.optString("name", "v$code")
                act.runOnUiThread {
                    AlertDialog.Builder(act).setTitle("Update available").setMessage("$name is ready. Download and install now? Android will ask once to confirm.")
                        .setPositiveButton("Update") { _, _ -> download(act, apk, sha) }
                        .setNegativeButton("Later", null).show()
                }
            } catch (e: Exception) {
                Log.w("update", "check failed: ${e.message}")
                if (!quiet) act.runOnUiThread { Toast.makeText(act, "Update check failed", Toast.LENGTH_SHORT).show() }
            }
        }.start()
    }

    private fun download(act: Activity, url: String, shaUrl: String?) {
        val dlg = ProgressDialog(act).apply { setTitle("Downloading update"); setProgressStyle(ProgressDialog.STYLE_HORIZONTAL); max = 100; setCancelable(false); show() }
        Thread {
            try {
                val c = URL(url).openConnection() as HttpURLConnection
                c.setRequestProperty("User-Agent", "afk-client-updater")
                c.connectTimeout = 10000; c.readTimeout = 60000
                val total = c.contentLengthLong
                val md = java.security.MessageDigest.getInstance("SHA-256")
                val f = File(act.getExternalFilesDir(null), "update.apk")
                c.inputStream.use { inp -> f.outputStream().use { out ->
                    val buf = ByteArray(65536); var done = 0L; var n: Int
                    while (inp.read(buf).also { n = it } != -1) {
                        out.write(buf, 0, n); md.update(buf, 0, n); done += n
                        if (total > 0) { val pct = (done * 100 / total).toInt(); act.runOnUiThread { dlg.progress = pct } }
                    }
                } }
                Log.i("update", "downloaded ${f.length()} bytes")
                // Check the file against the published sha256.txt when the release has one (a truncated or tampered download is never installed).
                if (shaUrl != null) {
                    val want = get(shaUrl).trim().split(Regex("\\s+"))[0].lowercase()
                    val got = md.digest().joinToString("") { "%02x".format(it) }
                    if (want.length == 64 && want != got) { f.delete(); throw Exception("checksum mismatch, update not installed") }
                    Log.i("update", "sha256 ok")
                }
                Log.i("update", "installing")
                act.runOnUiThread { dlg.dismiss(); install(act, f) }
            } catch (e: Exception) {
                Log.w("update", "download failed: ${e.message}")
                act.runOnUiThread { dlg.dismiss(); Toast.makeText(act, "Download failed: ${e.message}", Toast.LENGTH_LONG).show() }
            }
        }.start()
    }

    private fun install(act: Activity, f: File) {
        val uri = FileProvider.getUriForFile(act, act.packageName + ".fileprovider", f)
        val i = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        act.startActivity(i) // the system package installer shows its one-tap confirm here
    }
}
