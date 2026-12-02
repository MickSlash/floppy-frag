// FLOPPY FRAG for Android: a native shell around the game, which is bundled as an asset (offline play
// works with no network; online play connects to the public server).
//
// The system WebView can run the game from Android 5.0 on (WebGL arrived in the WebView with that
// release). On Android 4.1 - 4.4 the WebView has no WebGL, so the app offers to open the game in the
// phone's browser instead: Chrome 71 and Firefox 68, the last versions for those systems, can run it.
// Built without Gradle: see .github/workflows/android.yml.
package com.floppyfrag.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {
    static final String SERVER = "https://floppy-frag-eu.onrender.com/";
    private WebView web;
    private long lastBack;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT < 21) { tooOld(); return; }

        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(27, 31, 59));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        web.setLongClickable(false);
        web.setHapticFeedbackEnabled(false);
        web.setOnLongClickListener(new View.OnLongClickListener() { public boolean onLongClick(View v) { return true; } });   // no text-selection popup
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);                          // settings, saved maps and weapons
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);          // sound without an extra tap
        s.setAllowFileAccess(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setTextZoom(100);                                    // ignore the system font-size setting: the HUD is laid out in pixels
        web.setWebChromeClient(new WebChromeClient());         // alert / confirm / prompt dialogs
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, String url) {
                if (url.startsWith("file:")) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception e) { /* no browser installed */ }
                return true;
            }
        });
        setContentView(web);
        if (state != null) web.restoreState(state); else web.loadUrl("file:///android_asset/index.html");
    }

    /** Android 4.x: explain and hand over to the browser. */
    private void tooOld() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setBackgroundColor(Color.rgb(27, 31, 59));
        box.setPadding(48, 32, 48, 32);
        TextView t = new TextView(this);
        t.setTextColor(Color.WHITE);
        t.setTextSize(18);
        t.setGravity(Gravity.CENTER);
        t.setText("FLOPPY FRAG\n\nThis Android version cannot run 3D graphics inside an app.\nThe game opens in your browser instead: use Chrome or Firefox.\n\n"
            + "Questa versione di Android non può mostrare la grafica 3D dentro un'app.\nIl gioco si apre nel browser: usa Chrome o Firefox.\n");
        Button b = new Button(this);
        b.setText("Play / Gioca");
        b.setTextSize(22);
        b.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(SERVER))); }
                catch (Exception e) { Toast.makeText(MainActivity.this, "No browser found / Nessun browser trovato", Toast.LENGTH_LONG).show(); }
            }
        });
        box.addView(t);
        box.addView(b);
        setContentView(box);
    }

    private void immersive() {
        if (Build.VERSION.SDK_INT >= 19) getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    @Override public void onWindowFocusChanged(boolean has) { super.onWindowFocusChanged(has); if (has) immersive(); }
    @Override protected void onResume() { super.onResume(); if (web != null) { web.onResume(); web.resumeTimers(); } immersive(); }
    @Override protected void onPause() { if (web != null) { web.onPause(); web.pauseTimers(); } super.onPause(); }
    @Override protected void onSaveInstanceState(Bundle out) { super.onSaveInstanceState(out); if (web != null) web.saveState(out); }
    @Override protected void onDestroy() { if (web != null) web.destroy(); super.onDestroy(); }

    /** Back pauses a running match (same as Esc); pressed twice within two seconds it leaves the app. */
    @Override
    public void onBackPressed() {
        if (web == null) { super.onBackPressed(); return; }
        long now = System.currentTimeMillis();
        if (now - lastBack < 2000) { finish(); return; }
        lastBack = now;
        web.evaluateJavascript("(function(){var e=document.createEvent('Event');e.initEvent('keydown',true,true);e.code='Escape';e.key='Escape';e.keyCode=27;window.dispatchEvent(e);return 1})()", new ValueCallback<String>() {
            public void onReceiveValue(String v) { }
        });
        Toast.makeText(this, "Back again to quit / Ancora indietro per uscire", Toast.LENGTH_SHORT).show();
    }
}
