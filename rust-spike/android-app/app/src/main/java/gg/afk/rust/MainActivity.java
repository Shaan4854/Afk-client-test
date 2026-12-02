package gg.afk.rust;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.graphics.Typeface;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.util.Log;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.File;

public class MainActivity extends Activity {
    static final String TAG = "AFKRUST";
    EditText host, count, prefix, env, macros;
    TextView status, log;
    Button updateBtn;
    SharedPreferences sp;
    Handler h = new Handler(Looper.getMainLooper());
    String updateApi = Updater.DEFAULT_API;
    Updater.Info pending;

    EditText field(LinearLayout root, String label, String key, String def, boolean multi) {
        TextView t = new TextView(this);
        t.setText(label);
        root.addView(t);
        EditText e = new EditText(this);
        e.setText(sp.getString(key, def));
        if (multi) {
            e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_MULTI_LINE);
            e.setMinLines(2);
            e.setTypeface(Typeface.MONOSPACE);
        } else {
            e.setSingleLine(true);
        }
        root.addView(e);
        return e;
    }

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        sp = getSharedPreferences("cfg", MODE_PRIVATE);
        ScrollView sv = new ScrollView(this);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setPadding(32, 48, 32, 32);
        sv.addView(root);
        TextView title = new TextView(this);
        title.setText("AFK Client (Rust)  v" + BuildConfig.VERSION_NAME);
        title.setTextSize(20);
        root.addView(title);
        host = field(root, "Server (host or host:port)", "host", "127.0.0.1", false);
        count = field(root, "Number of bots", "count", "1", false);
        prefix = field(root, "Bot name prefix", "prefix", "rs", false);
        env = field(root, "Options, one KEY=VALUE per line (ANTIAFK=1, JOIN_CMD=..., RECONNECT=1)", "env", "ANTIAFK=1\nRECONNECT=1", true);
        macros = field(root, "Macros JSON (optional)", "macros", "", true);
        Button start = new Button(this);
        start.setText("Start");
        start.setOnClickListener(v -> start());
        root.addView(start);
        Button stop = new Button(this);
        stop.setText("Stop");
        stop.setOnClickListener(v -> stopBots());
        root.addView(stop);
        Button chk = new Button(this);
        chk.setText("Check for update");
        chk.setOnClickListener(v -> checkUpdate(false));
        root.addView(chk);
        updateBtn = new Button(this);
        updateBtn.setVisibility(View.GONE);
        updateBtn.setOnClickListener(v -> installPending());
        root.addView(updateBtn);
        status = new TextView(this);
        root.addView(status);
        log = new TextView(this);
        log.setTypeface(Typeface.MONOSPACE);
        log.setTextSize(11);
        root.addView(log);
        setContentView(sv);
        tick.run();
        handleIntent(getIntent());
        checkUpdate(getIntent().getBooleanExtra("update_download", false));
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        handleIntent(i);
        if (i != null && i.hasExtra("update_api")) checkUpdate(i.getBooleanExtra("update_download", false));
    }

    /** Test hooks (adb): autostart, stop, update_api, update_download. */
    void handleIntent(Intent in) {
        if (in == null) return;
        if (in.hasExtra("update_api")) updateApi = in.getStringExtra("update_api");
        if (in.getBooleanExtra("stop", false)) stopBots();
        if (in.getBooleanExtra("autostart", false)) {
            if (in.hasExtra("host")) host.setText(in.getStringExtra("host"));
            if (in.hasExtra("count")) count.setText(String.valueOf(in.getIntExtra("count", 1)));
            if (in.hasExtra("prefix")) prefix.setText(in.getStringExtra("prefix"));
            start();
        }
    }

    final Runnable tick = new Runnable() {
        @Override public void run() {
            status.setText(BotService.running ? "Status: running" : "Status: stopped");
            log.setText(BotService.snapshot());
            h.postDelayed(this, 1000);
        }
    };

    void start() {
        int n = 1;
        try { n = Integer.parseInt(count.getText().toString().trim()); } catch (Exception ignored) { }
        sp.edit().putString("host", host.getText().toString()).putString("count", String.valueOf(n))
                .putString("prefix", prefix.getText().toString()).putString("env", env.getText().toString())
                .putString("macros", macros.getText().toString()).apply();
        Intent i = new Intent(this, BotService.class).setAction(BotService.START)
                .putExtra("host", host.getText().toString().trim()).putExtra("count", n)
                .putExtra("prefix", prefix.getText().toString()).putExtra("env", env.getText().toString())
                .putExtra("macros", macros.getText().toString());
        startForegroundService(i);
    }

    void stopBots() {
        startService(new Intent(this, BotService.class).setAction(BotService.STOP));
    }

    void checkUpdate(final boolean download) {
        new Thread(() -> {
            try {
                Updater.Info inf = Updater.latest(updateApi);
                int cur = BuildConfig.VERSION_CODE;
                boolean newer = inf != null && Updater.isNewer(inf.code, cur);
                Log.i(TAG, "UPDATE-CHECK latest=" + (inf == null ? -1 : inf.code) + " current=" + cur + " newer=" + newer);
                if (newer) {
                    pending = inf;
                    runOnUiThread(() -> {
                        updateBtn.setText("Install update v" + pending.code);
                        updateBtn.setVisibility(View.VISIBLE);
                    });
                    if (download) {
                        File f = Updater.download(this, inf.url);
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
                runOnUiThread(() -> Updater.install(this, f));
            } catch (Exception e) {
                Log.e(TAG, "update download failed: " + e);
            }
        }).start();
    }
}
