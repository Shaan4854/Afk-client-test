package gg.afk.rust;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** In-app updater: newest "rust-v<versionCode>" GitHub release with an .apk asset. */
public class Updater {
    public static final String DEFAULT_API = "https://api.github.com/repos/Shaan4854/Afk-client-test/releases?per_page=30";

    public static class Info {
        public int code;
        public String tag;
        public String url;
    }

    /** Pure version rule so it can be unit-checked: a release is newer when its code is higher than ours. */
    public static boolean isNewer(int latest, int current) { return latest > current; }

    static HttpURLConnection open(String u) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
        c.setRequestProperty("User-Agent", "afk-client-rust-updater");
        c.setRequestProperty("Accept", "application/vnd.github+json");
        c.setConnectTimeout(15000);
        c.setReadTimeout(60000);
        c.setInstanceFollowRedirects(true);
        return c;
    }

    public static Info latest(String api) throws Exception {
        HttpURLConnection c = open(api);
        StringBuilder sb = new StringBuilder();
        try (InputStream in = c.getInputStream()) {
            byte[] b = new byte[8192];
            int n;
            while ((n = in.read(b)) > 0) sb.append(new String(b, 0, n, "UTF-8"));
        }
        JSONArray rels = new JSONArray(sb.toString());
        Info best = null;
        for (int i = 0; i < rels.length(); i++) {
            JSONObject r = rels.getJSONObject(i);
            String tag = r.optString("tag_name", "");
            if (!tag.startsWith("rust-v") || r.optBoolean("draft") || r.optBoolean("prerelease")) continue;
            int code;
            try { code = Integer.parseInt(tag.substring(6)); } catch (Exception e) { continue; }
            JSONArray assets = r.optJSONArray("assets");
            String url = null;
            for (int j = 0; assets != null && j < assets.length(); j++) {
                JSONObject a = assets.getJSONObject(j);
                if (a.optString("name").endsWith(".apk")) { url = a.optString("browser_download_url"); break; }
            }
            if (url == null) continue;
            if (best == null || code > best.code) {
                best = new Info();
                best.code = code;
                best.tag = tag;
                best.url = url;
            }
        }
        return best;
    }

    public static File download(Context ctx, String url) throws Exception {
        File dir = new File(ctx.getExternalFilesDir(null), "updates");
        dir.mkdirs();
        File f = new File(dir, "update.apk");
        HttpURLConnection c = open(url);
        try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(f)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
        }
        return f;
    }

    /** Opens the system installer for the downloaded APK (one tap; the first time Android asks to allow installs from this app). */
    public static void install(Activity a, File apk) {
        if (!a.getPackageManager().canRequestPackageInstalls()) {
            a.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + a.getPackageName())));
            return;
        }
        Uri u = FileProvider.getUriForFile(a, a.getPackageName() + ".fp", apk);
        Intent i = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(u, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        a.startActivity(i);
    }
}
