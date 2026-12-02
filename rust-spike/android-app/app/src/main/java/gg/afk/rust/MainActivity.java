package gg.afk.rust;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.provider.Settings;
import android.os.Looper;
import android.text.InputType;
import android.util.Log;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.GridLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.HashMap;
import java.util.Map;

public class MainActivity extends Activity {
    static final String TAG = "AFKRUST";
    EditText host, count, prefix, env, macros;
    TextView status, log, invTitle, invStatus, msaBanner;
    Button updateBtn, closeWin, msaOpen;
    GridLayout invGrid;
    EditText chatIn;
    String msaUrl = "";
    SharedPreferences sp;
    Handler h = new Handler(Looper.getMainLooper());
    String updateApi = Updater.DEFAULT_API;
    Updater.Info pending;
    String lastState = "";
    final Map<Integer, JSONObject> slotItems = new HashMap<>();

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

        // Inventory / server-menu panel. Shows the open window (or player inventory)
        // pushed by the binary; tap = left click, long-press = more click types.
        invTitle = new TextView(this);
        invTitle.setText("Inventory: (no window open)");
        invTitle.setTextSize(16);
        invTitle.setPadding(0, 24, 0, 8);
        root.addView(invTitle);
        closeWin = new Button(this);
        closeWin.setText("Close window");
        closeWin.setVisibility(View.GONE);
        closeWin.setOnClickListener(v -> BotService.sendCommand("{\"cmd\":\"close\"}"));
        root.addView(closeWin);
        invGrid = new GridLayout(this);
        invGrid.setColumnCount(9);
        root.addView(invGrid);
        invStatus = new TextView(this);
        invStatus.setTextSize(12);
        root.addView(invStatus);

        // Hotbar: select slot 1-9 and right-click ("use") the held item (compass menus).
        HorizontalScrollView hbScroll = new HorizontalScrollView(this);
        LinearLayout hb = new LinearLayout(this);
        hb.setOrientation(LinearLayout.HORIZONTAL);
        for (int i = 0; i < 9; i++) {
            final int slot = i;
            Button hbtn = new Button(this);
            hbtn.setText(String.valueOf(i + 1));
            hbtn.setMinWidth(0);
            hbtn.setMinimumWidth(0);
            hbtn.setOnClickListener(v -> BotService.sendCommand("{\"cmd\":\"select\",\"slot\":" + slot + "}"));
            hb.addView(hbtn);
        }
        Button use = new Button(this);
        use.setText("Use item");
        use.setOnClickListener(v -> BotService.sendCommand("{\"cmd\":\"use\"}"));
        hb.addView(use);
        hbScroll.addView(hb);
        root.addView(hbScroll);

        // Chat / command input.
        LinearLayout chatRow = new LinearLayout(this);
        chatRow.setOrientation(LinearLayout.HORIZONTAL);
        chatIn = new EditText(this);
        chatIn.setHint("Chat or /command");
        chatIn.setSingleLine(true);
        LinearLayout.LayoutParams clp = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1);
        chatIn.setLayoutParams(clp);
        chatRow.addView(chatIn);
        Button send = new Button(this);
        send.setText("Send");
        send.setOnClickListener(v -> sendChat());
        chatRow.addView(send);
        root.addView(chatRow);

        // Microsoft device-code login banner (appears while MSA_EMAIL login waits for linking).
        msaBanner = new TextView(this);
        msaBanner.setTextIsSelectable(true);
        msaBanner.setTextSize(15);
        msaBanner.setVisibility(View.GONE);
        root.addView(msaBanner);
        msaOpen = new Button(this);
        msaOpen.setText("Open Microsoft login");
        msaOpen.setVisibility(View.GONE);
        msaOpen.setOnClickListener(v -> {
            if (!msaUrl.isEmpty()) startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(msaUrl)));
        });
        root.addView(msaOpen);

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
        Button bat = new Button(this);
        bat.setText("Keep running in background (battery)");
        bat.setOnClickListener(v -> {
            try {
                startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                        Uri.parse("package:" + getPackageName())));
            } catch (Exception e) {
                startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            }
        });
        root.addView(bat);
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

    /** Test hooks (adb): autostart, stop, update_api, update_download, use_item, click_slot(+click_button,click_hotbar). */
    void handleIntent(Intent in) {
        if (in == null) return;
        if (in.hasExtra("update_api")) updateApi = in.getStringExtra("update_api");
        if (in.getBooleanExtra("stop", false)) stopBots();
        if (in.hasExtra("use_item")) {
            try {
                JSONObject c = new JSONObject();
                c.put("cmd", "use");
                c.put("item", in.getStringExtra("use_item"));
                BotService.sendCommand(c.toString());
            } catch (Exception ignored) { }
        }
        if (in.hasExtra("click_slot")) {
            try {
                JSONObject c = new JSONObject();
                c.put("cmd", "click");
                c.put("slot", in.getIntExtra("click_slot", 0));
                c.put("button", in.getStringExtra("click_button") == null ? "left" : in.getStringExtra("click_button"));
                c.put("hotbar", in.getIntExtra("click_hotbar", 0));
                BotService.sendCommand(c.toString());
            } catch (Exception ignored) { }
        }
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
            scanMsa();
            String s = BotService.stateJson;
            if (!s.equals(lastState)) {
                lastState = s;
                renderInv(s);
            }
            h.postDelayed(this, 1000);
        }
    };

    void renderInv(String s) {
        invGrid.removeAllViews();
        slotItems.clear();
        if (s.isEmpty()) {
            invTitle.setText("Inventory: (no window open)");
            closeWin.setVisibility(View.GONE);
            return;
        }
        try {
            JSONObject o = new JSONObject(s);
            int window = o.optInt("window", 0);
            String title = o.optString("title", "Inventory");
            int total = o.optInt("total", 0);
            int containerSlots = o.optInt("container_slots", 0);
            boolean open = window != 0;
            invTitle.setText((open ? "Server menu open: " : "Inventory: ") + (title.isEmpty() ? (open ? "(untitled)" : "player") : title));
            invTitle.setBackgroundColor(open ? Color.rgb(30, 80, 30) : Color.TRANSPARENT);
            closeWin.setVisibility(open ? View.VISIBLE : View.GONE);
            invStatus.setText(o.optString("bot", "") + "  hp " + o.optDouble("health", 0)
                    + "  food " + o.optInt("food", 0)
                    + "  @ " + o.optDouble("x", 0) + " " + o.optDouble("y", 0) + " " + o.optDouble("z", 0));
            JSONArray arr = o.optJSONArray("slots");
            if (arr != null) {
                for (int k = 0; k < arr.length(); k++) {
                    JSONObject it = arr.getJSONObject(k);
                    slotItems.put(it.getInt("i"), it);
                }
            }
            int avail = getResources().getDisplayMetrics().widthPixels - 16;
            int cell = Math.min(72, Math.max(28, avail / 9 - 4)); // 4 = 2px margins both sides; must fit 9 columns on narrow screens
            for (int i = 0; i < total; i++) {
                JSONObject it = slotItems.get(i);
                TextView tv = new TextView(this);
                GridLayout.LayoutParams lp = new GridLayout.LayoutParams();
                lp.width = cell;
                lp.height = cell;
                lp.setMargins(2, 2, 2, 2);
                tv.setLayoutParams(lp);
                tv.setGravity(Gravity.CENTER);
                tv.setTextSize(9);
                tv.setMaxLines(2);
                tv.setBackgroundColor(i < containerSlots ? Color.rgb(60, 60, 90) : Color.rgb(45, 45, 45));
                final int slot = i;
                if (it != null) {
                    String nm = it.optString("name", it.optString("item", ""));
                    if (nm.length() > 8) nm = nm.substring(0, 8);
                    int cnt = it.optInt("count", 1);
                    tv.setText(nm + (cnt > 1 ? "\n" + cnt : ""));
                    tv.setTextColor(Color.WHITE);
                } else {
                    tv.setText("\u00b7");
                    tv.setTextColor(Color.GRAY);
                }
                tv.setOnClickListener(v -> clickSlot(slot, "left", 0));
                tv.setOnLongClickListener(v -> { slotMenu(slot); return true; });
                invGrid.addView(tv);
            }
        } catch (Exception e) {
            invTitle.setText("Inventory: (state parse error)");
        }
    }

    void clickSlot(int slot, String button, int hotbar) {
        try {
            JSONObject c = new JSONObject();
            c.put("cmd", "click");
            c.put("slot", slot);
            c.put("button", button);
            c.put("hotbar", hotbar);
            BotService.sendCommand(c.toString());
        } catch (Exception ignored) { }
    }

    void slotMenu(final int slot) {
        final String[] opts = {"Right click", "Shift-click", "Shift-right-click", "Drop one", "Drop all", "Swap to hotbar...", "Details"};
        new AlertDialog.Builder(this).setTitle("Slot " + slot).setItems(opts, (d, which) -> {
            switch (which) {
                case 0: clickSlot(slot, "right", 0); break;
                case 1: clickSlot(slot, "shift", 0); break;
                case 2: clickSlot(slot, "shift_right", 0); break;
                case 3: clickSlot(slot, "drop", 0); break;
                case 4: clickSlot(slot, "drop_all", 0); break;
                case 5: swapMenu(slot); break;
                case 6: details(slot); break;
            }
        }).show();
    }

    void swapMenu(final int slot) {
        final String[] hb = {"1", "2", "3", "4", "5", "6", "7", "8", "9"};
        new AlertDialog.Builder(this).setTitle("Swap slot " + slot + " with hotbar").setItems(hb, (d, which) ->
                clickSlot(slot, "swap", which)).show();
    }

    void details(int slot) {
        JSONObject it = slotItems.get(slot);
        if (it == null) {
            new AlertDialog.Builder(this).setTitle("Slot " + slot).setMessage("(empty)").show();
            return;
        }
        StringBuilder sb = new StringBuilder();
        sb.append(it.optString("name", "")).append("\n");
        sb.append(it.optString("item", "")).append(" x").append(it.optInt("count", 1)).append("\n");
        JSONArray lore = it.optJSONArray("lore");
        if (lore != null) {
            for (int k = 0; k < lore.length(); k++) sb.append(lore.optString(k)).append("\n");
        }
        new AlertDialog.Builder(this).setTitle("Slot " + slot).setMessage(sb.toString()).show();
    }

    void sendChat() {
        String t = chatIn.getText().toString().trim();
        if (t.isEmpty()) return;
        try {
            JSONObject c = new JSONObject();
            c.put("cmd", "chat");
            c.put("text", t);
            BotService.sendCommand(c.toString());
            chatIn.setText("");
        } catch (Exception ignored) { }
    }

    /** Surface the MSA device-code line from the raw log as a selectable banner + open button. */
    void scanMsa() {
        String snap = BotService.snapshot();
        int i = snap.lastIndexOf("enter the code");
        if (i < 0) return;
        int from = Math.max(0, snap.lastIndexOf('\n', i) + 1);
        int to = snap.indexOf('\n', i);
        String line = to > from ? snap.substring(from, to) : snap.substring(from);
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(https?://\\S+)").matcher(line);
        String url = m.find() ? m.group(1) : "";
        java.util.regex.Matcher mc = java.util.regex.Pattern.compile("code[:\\s]+([A-Z0-9-]{4,})", java.util.regex.Pattern.CASE_INSENSITIVE).matcher(line);
        String code = mc.find() ? mc.group(1) : "";
        if (code.isEmpty()) return;
        if (!line.equals(msaBanner.getText().toString())) {
            msaUrl = url;
            msaBanner.setText("Microsoft login: " + line + "\n(tap and hold to copy the code)");
            msaBanner.setVisibility(View.VISIBLE);
            if (!url.isEmpty()) msaOpen.setVisibility(View.VISIBLE);
        }
    }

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
