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
        public String shaUrl;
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
            String sha = null;
            for (int j = 0; assets != null && j < assets.length(); j++) {
                JSONObject a = assets.getJSONObject(j);
                String an = a.optString("name");
                if (an.endsWith(".apk")) url = a.optString("browser_download_url");
                if (an.endsWith(".apk.sha256")) sha = a.optString("browser_download_url");
            }
            if (url == null) continue;
            if (best == null || code > best.code) {
                best = new Info();
                best.code = code;
                best.tag = tag;
                best.url = url;
                best.shaUrl = sha;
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

    /** Fetch "<sha256>  name" text for the release's .sha256 asset; null when the release has none. */
    public static String fetchSha(String shaUrl) throws Exception {
        if (shaUrl == null) return null;
        HttpURLConnection c = open(shaUrl);
        StringBuilder sb = new StringBuilder();
        try (InputStream in = c.getInputStream()) {
            byte[] b = new byte[1024];
            int n;
            while ((n = in.read(b)) > 0) sb.append(new String(b, 0, n, "UTF-8"));
        }
        String t = sb.toString().trim();
        return t.isEmpty() ? null : t.split("\\s+")[0].toLowerCase();
    }

    /** Hex SHA-256 of a file. */
    public static String sha256(File f) throws Exception {
        java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
        try (InputStream in = new java.io.FileInputStream(f)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) md.update(b, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte x : md.digest()) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    /** true when the release carries no hash asset (nothing to check) or the file matches it. */
    public static boolean verify(File apk, Info inf) throws Exception {
        String want = fetchSha(inf.shaUrl);
        if (want == null) return true;
        return want.equals(sha256(apk));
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
