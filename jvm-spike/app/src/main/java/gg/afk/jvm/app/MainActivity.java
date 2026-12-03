package gg.afk.jvm.app;

import android.app.Activity;
import android.content.Intent;
import android.os.*;
import android.webkit.*;

/** Fullscreen WebView on the engine's local web UI (same UI as the Rust app). */
public class MainActivity extends Activity {
    static final String UI_URL = "http://127.0.0.1:8765/";
    WebView web;
    Handler h = new Handler(Looper.getMainLooper());

    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission("android.permission.POST_NOTIFICATIONS") != 0 && !getIntent().hasExtra("autostart"))
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
        startForegroundService(new Intent(this, BotService.class));
        web = new WebView(this);
        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public void onReceivedError(WebView v, int code, String err, String url) {
                h.postDelayed(() -> web.loadUrl(UI_URL), 800); // engine still starting
            }
        });
        setContentView(web);
        web.loadUrl(UI_URL);
    }

    @Override public void onBackPressed() {
        if (web.canGoBack()) web.goBack(); else super.onBackPressed();
    }
}
