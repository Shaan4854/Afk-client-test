package gg.afk.rust;

import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.io.File;

import android.app.Activity;

/**
 * The whole app UI is the web UI served by the Rust binary on 127.0.0.1:8765
 * (same pages and themes as the Node track). This activity is a fullscreen
 * WebView shell: it starts BotService, loads the UI once the binary is up,
 * and keeps the native updater (logcat UPDATE-* lines stay for CI).
 */
public class MainActivity extends Activity {
    static final String TAG = "AFKRUST";
    static final String UI_URL = "http://127.0.0.1:8765/";
    WebView web;
    LinearLayout updateBar;
    TextView updateTxt;
    Handler h = new Handler(Looper.getMainLooper());
    String updateApi = Updater.DEFAULT_API;
    Updater.Info pending;
    SharedPreferences sp;
    long lastUpdateCheck = 0L;

    /** Android 13+ notification permission and the battery-optimisation exemption,
     *  asked once each so the foreground service stays visible and alive. */
    private void askKeepAlive() {
        try {
            if (android.os.Build.VERSION.SDK_INT >= 33
                    && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED
                    && !sp.getBoolean("asked_notif", false)) {
                sp.edit().putBoolean("asked_notif", true).apply();
                requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 77);
            }
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName()) && !sp.getBoolean("asked_batt", false)) {
                sp.edit().putBoolean("asked_batt", true).apply();
                startActivity(new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName())));
            }
        } catch (Exception e) {
            Log.w("AFKRUST", "keep-alive prompt failed: " + e);
        }
    }

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        sp = getSharedPreferences("cfg", MODE_PRIVATE);
        // Skipped for adb test launches (autostart/update_api extras) so CI dialogs never cover the UI.
        if (!getIntent().hasExtra("autostart") && !getIntent().hasExtra("update_api") && !getIntent().hasExtra("stop")) askKeepAlive();
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        web = new WebView(this);
        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient() {
            @Override public void onReceivedError(WebView v, int code, String err, String url) {
                // The binary is still starting; retry until the UI answers.
                h.postDelayed(() -> web.loadUrl(UI_URL), 800);
            }
        });
        // Update notice: a dismissible banner above the WebView. It takes its own
        // row in the layout, so it never covers the d-pad or other controls.
        updateBar = new LinearLayout(this);
        updateBar.setOrientation(LinearLayout.HORIZONTAL);
        updateBar.setGravity(Gravity.CENTER_VERTICAL);
        updateBar.setPadding(16, 4, 8, 4);
        updateBar.setBackgroundColor(0xFF22304A);
        updateTxt = new TextView(this);
        updateTxt.setTextColor(0xFF79C0FF);
        LinearLayout.LayoutParams tw = new LinearLayout.LayoutParams(0, -2, 1f);
        updateBar.addView(updateTxt, tw);
        Button install = new Button(this);
        install.setText("Install");
        install.setOnClickListener(v -> { updateBar.setVisibility(View.GONE); installPending(); });
        updateBar.addView(install, new LinearLayout.LayoutParams(-2, -2));
        Button dismiss = new Button(this);
        dismiss.setText("X");
        dismiss.setOnClickListener(v -> updateBar.setVisibility(View.GONE));
        updateBar.addView(dismiss, new LinearLayout.LayoutParams(-2, -2));
        updateBar.setVisibility(View.GONE);
        root.addView(updateBar, new LinearLayout.LayoutParams(-1, -2));
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1f));
        setContentView(root);
        boolean stopped = handleIntent(getIntent());
        if (!stopped && !BotService.running) startBots();
        web.loadUrl(UI_URL);
        checkUpdate(getIntent().getBooleanExtra("update_download", false));
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        handleIntent(i);
        if (i != null && i.hasExtra("update_api")) checkUpdate(i.getBooleanExtra("update_download", false));
    }

    // The app can stay alive for days as a foreground service, so re-check for
    // an update when the activity comes back to the front (at most hourly).
    @Override protected void onResume() {
        super.onResume();
        if (System.currentTimeMillis() - lastUpdateCheck > 3600_000L) checkUpdate(false);
    }

    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    /** Test hooks (adb): autostart, stop, update_api, update_download. */
    boolean handleIntent(Intent in) {
        if (in == null) return false;
        if (in.hasExtra("update_api")) updateApi = in.getStringExtra("update_api");
        if (in.getBooleanExtra("stop", false)) {
            startService(new Intent(this, BotService.class).setAction(BotService.STOP));
            return true;
        }
        if (in.getBooleanExtra("autostart", false)) {
            String host = in.hasExtra("host") ? in.getStringExtra("host") : sp.getString("host", "127.0.0.1");
            int n = in.getIntExtra("count", 0);
            String prefix = in.hasExtra("prefix") ? in.getStringExtra("prefix") : sp.getString("prefix", "rs");
            sp.edit().putString("host", host).putInt("count", n).putString("prefix", prefix).apply();
            if (in.hasExtra("env")) sp.edit().putString("env", in.getStringExtra("env")).apply();
            startBots();
        }
        return false;
    }

    /** Start the service (and so the binary + web UI) from the saved config. */
    void startBots() {
        Intent i = new Intent(this, BotService.class).setAction(BotService.START)
                .putExtra("host", sp.getString("host", "127.0.0.1"))
                .putExtra("count", sp.getInt("count", 0))
                .putExtra("prefix", sp.getString("prefix", "rs"))
                .putExtra("env", sp.getString("env", ""))
                .putExtra("macros", sp.getString("macros", ""));
        startForegroundService(i);
    }

    void checkUpdate(final boolean download) {
        lastUpdateCheck = System.currentTimeMillis();
        new Thread(() -> {
            try {
                Updater.Info inf = Updater.latest(updateApi);
                int cur = BuildConfig.VERSION_CODE;
                boolean newer = inf != null && Updater.isNewer(inf.code, cur);
                Log.i(TAG, "UPDATE-CHECK latest=" + (inf == null ? -1 : inf.code) + " current=" + cur + " newer=" + newer);
                if (newer) {
                    pending = inf;
                    runOnUiThread(() -> {
                        updateTxt.setText("Update v" + pending.code + " available");
                        updateBar.setVisibility(View.VISIBLE);
                    });
                    if (download) {
                        File f = Updater.download(this, inf.url);
                        boolean hashOk = Updater.verify(f, inf);
                        Log.i(TAG, hashOk ? "UPDATE-SHA256-OK" : "UPDATE-SHA256-MISMATCH");
                        PackageInfo pi = getPackageManager().getPackageArchiveInfo(f.getAbsolutePath(), 0);
                        Log.i(TAG, "UPDATE-DOWNLOADED bytes=" + f.length() + " pkg=" + (pi == null ? "none" : pi.packageName)
                                + " apkVersionCode=" + (pi == null ? -1 : pi.versionCode));
                    }
                }
            } catch (Exception e) {
                Log.e(TAG, "UPDATE-CHECK failed: " + e);
            }
        }).start();
    }

    void installPending() {
        final Updater.Info inf = pending;
        if (inf == null) return;
        new Thread(() -> {
            try {
                final File f = Updater.download(this, inf.url);
                if (!Updater.verify(f, inf)) {
                    Log.e(TAG, "UPDATE-SHA256-MISMATCH: refusing to install");
                    return;
                }
                Log.i(TAG, "UPDATE-SHA256-OK");
                runOnUiThread(() -> Updater.install(this, f));
            } catch (Exception e) {
                Log.e(TAG, "update download failed: " + e);
            }
        }).start();
    }
}
