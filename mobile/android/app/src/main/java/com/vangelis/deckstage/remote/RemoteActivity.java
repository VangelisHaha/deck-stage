package com.vangelis.deckstage.remote;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 平板入口：先显示 /pad.html 选片，用户点开始后才进入真实 Deck。
 * 接 HDMI 时默认平板演讲者视图、外接屏访客视图；关闭双屏或没有外接屏时平板直接访客全屏。
 */
public class RemoteActivity extends Activity {
    private static final String PREFS = "deckstage";
    private static final String PREF_DUAL = "pad_dual";

    private WebView web;
    private FrameLayout root;
    private TextView switchDecks;
    private String url;
    private String stageTokenUrl;
    private String stageOrigin;
    private String configuredOrigin;
    private SharedPreferences prefs;
    private boolean errorShown;
    private boolean bundledDocument;
    private boolean tabletFlow;
    private boolean resumed;
    private boolean deckActive;
    private boolean presenterMode;
    private boolean dualWanted = true;
    private boolean padVisible;
    private boolean pageKnown;
    private int currentPage;
    private String padInfo = "{}";
    private final Map<Integer, FrameState> frameStates = new HashMap<>();
    private DeckPresentation presentation;
    private int presentationDisplayId = -1;
    private DisplayManager displayManager;
    private boolean displayListenerRegistered;
    private Object backCallback;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final Runnable connectionTimeout = () -> showError("连接超时。请确认电脑「设备连接」已开启，平板与电脑连接同一个 Wi-Fi。");

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        url = getIntent().getStringExtra("url");
        if (url == null) { finish(); return; }
        Uri initial = Uri.parse(url);
        tabletFlow = initial.getQueryParameter("p") != null || "/pad.html".equals(initial.getPath());
        stageOrigin = origin(initial);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        dualWanted = prefs.getBoolean(PREF_DUAL, true);
        if (tabletFlow) {
            stageTokenUrl = url;
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            if (Build.VERSION.SDK_INT >= 28) {
                WindowManager.LayoutParams attrs = getWindow().getAttributes();
                attrs.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                getWindow().setAttributes(attrs);
            }
            hideBars();
        }

        web = new WebView(this);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.setBackgroundColor(RemoteTheme.color(this, R.color.deckstage_ink));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setSupportMultipleWindows(false);
        CookieManager.getInstance().setAcceptCookie(true);
        web.addJavascriptInterface(new PadBridge(), "DeckStageHost");
        configurePadBridge();
        registerBackCallback();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                if (tabletFlow) return null;
                if (!"GET".equals(request.getMethod()) || !origin(target).equals(origin(Uri.parse(url)))) return null;
                // 配对令牌由电脑验证并设置 cookie；只替换界面，API 仍请求电脑。
                if (target.getQueryParameter("t") != null) return null;
                String asset;
                String mime;
                switch (target.getPath()) {
                    case "/": asset = "index.html"; mime = "text/html"; break;
                    case "/remote.css": asset = "remote.css"; mime = "text/css"; break;
                    case "/remote.js": asset = "remote.js"; mime = "application/javascript"; break;
                    default: return null;
                }
                try {
                    java.io.InputStream content = getAssets().open("public/remote/" + asset);
                    if (request.isForMainFrame() && "/".equals(target.getPath())) bundledDocument = true;
                    return new WebResourceResponse(mime, "UTF-8", content);
                } catch (java.io.IOException error) { return null; }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !origin(request.getUrl()).equals(origin(Uri.parse(url)));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showError("连不上电脑。请检查同一 Wi-Fi、「设备连接」开关、地址和电脑防火墙。");
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame()) showError(response.getStatusCode() == 403
                    ? "二维码链接已失效，请返回并输入电脑遥控地址，用最新的平板链接连接。"
                    : "电脑服务暂时不可用，请重试。");
            }

            @Override
            public void onPageFinished(WebView view, String pageUrl) {
                web.removeCallbacks(connectionTimeout);
                CookieManager.getInstance().flush();
                if (tabletFlow) {
                    view.requestFocus();
                    padVisible = pageUrl != null && pageUrl.contains("/pad.html");
                    if (deckActive) {
                        padVisible = false;
                        view.evaluateJavascript("window.__cur?window.__cur():0", value -> {
                            try {
                                currentPage = Integer.parseInt(String.valueOf(value).replaceAll("[^0-9-]", ""));
                                pageKnown = true;
                                syncExternalPage();
                            } catch (Exception ignored) { }
                        });
                        updatePadInfo();
                        syncDisplays();
                    } else {
                        padVisible = true;
                        updatePadInfo();
                        notifyPadDisplay();
                    }
                    return;
                }
                // 部分 WebView 不拦截重定向后的文档；令牌配对完成后显式打开内置界面。
                if (!bundledDocument && !errorShown && origin(Uri.parse(pageUrl)).equals(origin(Uri.parse(url)))) {
                    view.loadUrl(origin(Uri.parse(url)) + "/");
                }
            }
        });

        root = new FrameLayout(this);
        root.setBackgroundColor(RemoteTheme.color(this, R.color.deckstage_ink));
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        switchDecks = new TextView(this);
        switchDecks.setTextSize(12);
        switchDecks.setTextColor(0xFFF5F1E8);
        switchDecks.setGravity(Gravity.CENTER);
        switchDecks.setPadding(dp(12), dp(7), dp(12), dp(7));
        switchDecks.setBackgroundColor(0xCC0F0F0E);
        switchDecks.setOnClickListener(v -> {
            if (tabletFlow && deckActive) exitStage();
            else finish();
        });
        switchDecks.setVisibility(View.GONE);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP | Gravity.START);
        lp.setMargins(dp(12), tabletFlow ? dp(12) : RemoteTheme.statusBarHeight(this) + dp(8), 0, 0);
        root.addView(switchDecks, lp);
        setContentView(root);
        applyFlowUi();
        web.loadUrl(url);
        web.postDelayed(connectionTimeout, 12000);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String next = intent.getStringExtra("url");
        if (next == null) return;
        Uri initial = Uri.parse(next);
        url = next;
        tabletFlow = initial.getQueryParameter("p") != null || "/pad.html".equals(initial.getPath());
        if (tabletFlow) {
            stageTokenUrl = next;
            stageOrigin = origin(initial);
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            hideBars();
        }
        deckActive = false;
        presenterMode = false;
        padVisible = false;
        pageKnown = false;
        currentPage = 0;
        errorShown = false;
        bundledDocument = false;
        dismissPresentation();
        applyFlowUi();
        configurePadBridge();
        web.removeCallbacks(connectionTimeout);
        web.loadUrl(next);
        web.postDelayed(connectionTimeout, 12000);
    }

    private void configurePadBridge() {
        if (stageOrigin == null || stageOrigin.equals(configuredOrigin)) return;
        configuredOrigin = stageOrigin;
        PadFrameSync.install(web, this, stageOrigin, "presenter");
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(web,
                "(function(){if(window.top!==window)return;"
                    + "window.DeckStageNative={volumeKeys:true,enableVolumeKeys:function(){}};"
                    + "window.__DeckStagePad={onPage:function(n){try{window.DeckStageHost.onPage(n)}catch(e){}}};"
                    + "document.addEventListener('deck:slide',function(e){try{window.DeckStageHost.onPage(e.detail.index)}catch(_){}});"
                    + "})();",
                Collections.singleton(stageOrigin));
        }
    }

    private int dp(int n) {
        return Math.round(n * getResources().getDisplayMetrics().density);
    }

    private void applyFlowUi() {
        if (switchDecks == null) return;
        if (!tabletFlow) {
            switchDecks.setText("← 更换电脑");
            switchDecks.setVisibility(View.VISIBLE);
        } else if (deckActive) {
            switchDecks.setText("选片");
            switchDecks.setVisibility(View.VISIBLE);
        } else {
            switchDecks.setVisibility(View.GONE);
        }
    }

    private void startStageInternal(boolean dual) {
        Display display = findPresentationDisplay();
        // 没有外屏时只影响本次全屏放映，不把用户的双屏偏好误写成关闭；
        // 这样会中插上 HDMI 仍能自动切到演讲者 / 访客双屏。
        if (display != null) {
            dualWanted = dual;
            prefs.edit().putBoolean(PREF_DUAL, dualWanted).apply();
        }
        deckActive = true;
        pageKnown = false;
        currentPage = 0;
        padVisible = false;
        applyFlowUi();
        presenterMode = dualWanted && display != null;
        loadDeck(presenterMode);
    }

    private void exitStage() {
        if (!tabletFlow) { finish(); return; }
        deckActive = false;
        presenterMode = false;
        dismissPresentation();
        applyFlowUi();
        if (web != null) web.loadUrl(stageOrigin + "/pad.html");
    }

    private void loadDeck(boolean presenter) {
        if (web == null) return;
        String hash = pageKnown && currentPage > 0 ? "#p" + (currentPage + 1) : "";
        web.loadUrl(stageOrigin + "/deck/index.html" + (presenter ? "?notes=1" : "") + hash);
    }

    private Display findPresentationDisplay() {
        if (displayManager == null) displayManager = (DisplayManager) getSystemService(DISPLAY_SERVICE);
        if (displayManager == null) return null;
        Display[] listed = displayManager.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION);
        if (listed != null) {
            for (Display d : listed) {
                if (d != null && d.isValid() && d.getDisplayId() != Display.DEFAULT_DISPLAY) return d;
            }
        }
        for (Display d : displayManager.getDisplays()) {
            if (d != null && d.isValid() && d.getDisplayId() != Display.DEFAULT_DISPLAY) return d;
        }
        return null;
    }

    private void syncDisplays() {
        if (!tabletFlow || !deckActive) {
            dismissPresentation();
            updatePadInfo();
            notifyPadDisplay();
            return;
        }
        Display display = findPresentationDisplay();
        boolean wantPresenter = dualWanted && display != null;
        updatePadInfo();
        if (wantPresenter) {
            if (!presenterMode) {
                presenterMode = true;
                loadDeck(true);
            }
            ensurePresentation(display);
        } else {
            if (presenterMode) {
                presenterMode = false;
                loadDeck(false);
            }
            dismissPresentation();
        }
        notifyPadDisplay();
    }

    private void ensurePresentation(Display display) {
        if (display == null) return;
        if (presentation != null && presentationDisplayId == display.getDisplayId()) {
            matchFrames();
            return;
        }
        dismissPresentation();
        try {
            presentation = new DeckPresentation(this, display, stageOrigin + "/deck/index.html", stageOrigin);
            presentationDisplayId = display.getDisplayId();
            presentation.show();
            if (pageKnown) presentation.goPage(currentPage);
            matchFrames();
        } catch (Exception ignored) {
            presentation = null;
            presentationDisplayId = -1;
        }
    }

    private void dismissPresentation() {
        if (presentation != null) {
            try { presentation.dismiss(); } catch (Exception ignored) { }
            presentation = null;
        }
        presentationDisplayId = -1;
    }

    private void syncExternalPage() {
        if (!pageKnown || presentation == null) return;
        presentation.goPage(currentPage);
    }

    private void matchFrames() {
        if (presentation == null) return;
        for (Map.Entry<Integer, FrameState> entry : frameStates.entrySet()) {
            FrameState state = entry.getValue();
            presentation.matchFrame(entry.getKey(), state.src, state.title, 0);
        }
    }

    private void updatePadInfo() {
        try {
            JSONObject info = new JSONObject();
            Display display = findPresentationDisplay();
            info.put("external", display != null);
            info.put("dual", dualWanted);
            if (display != null) {
                String label = display.getName();
                info.put("label", label == null ? "" : label);
                Display.Mode mode = display.getMode();
                if (mode != null) {
                    info.put("width", mode.getPhysicalWidth());
                    info.put("height", mode.getPhysicalHeight());
                } else {
                    info.put("width", display.getWidth());
                    info.put("height", display.getHeight());
                }
            }
            padInfo = info.toString();
        } catch (Exception ignored) {
            padInfo = "{\"external\":false,\"dual\":" + dualWanted + "}";
        }
    }

    private void notifyPadDisplay() {
        if (web == null || !padVisible) return;
        web.evaluateJavascript("window.__padDisplayChanged&&window.__padDisplayChanged("
            + JSONObject.quote(padInfo) + ")", null);
    }

    private final class PadBridge {
        @JavascriptInterface
        public String getPadInfo() {
            return padInfo;
        }

        @JavascriptInterface
        public void setDual(boolean dual) {
            mainHandler.post(() -> {
                dualWanted = dual;
                prefs.edit().putBoolean(PREF_DUAL, dualWanted).apply();
                updatePadInfo();
                if (deckActive) syncDisplays();
                notifyPadDisplay();
            });
        }

        @JavascriptInterface
        public void startStage(boolean dual) {
            mainHandler.post(() -> startStageInternal(dual));
        }

        @JavascriptInterface
        public void exitStage() {
            mainHandler.post(RemoteActivity.this::exitStage);
        }

        @JavascriptInterface
        public void onPage(int index) {
            mainHandler.post(() -> {
                currentPage = index;
                pageKnown = true;
                syncExternalPage();
            });
        }

        @JavascriptInterface
        public void onFrame(String payload) {
            if (payload == null || payload.length() > 200000) return;
            mainHandler.post(() -> {
                if (presentation != null) presentation.replayFrame(payload);
            });
        }

        @JavascriptInterface
        public void onFrameState(String payload) {
            if (payload == null || payload.length() > 200000) return;
            mainHandler.post(() -> {
                try {
                    JSONArray list = new JSONArray(payload);
                    for (int i = 0; i < list.length(); i++) {
                        JSONObject item = list.optJSONObject(i);
                        if (item == null) continue;
                        int fi = item.optInt("fi", -1);
                        if (fi < 0) continue;
                        frameStates.put(fi, new FrameState(
                            item.optString("src", ""),
                            item.optString("title", "")));
                    }
                    matchFrames();
                } catch (Exception ignored) { }
            });
        }
    }

    private static final class FrameState {
        final String src;
        final String title;

        FrameState(String src, String title) {
            this.src = src;
            this.title = title;
        }
    }

    private static String origin(Uri uri) {
        int port = uri.getPort();
        if (port == -1) port = "https".equals(uri.getScheme()) ? 443 : 80;
        return uri.getScheme() + "://" + uri.getHost() + ":" + port;
    }

    private void showError(String message) {
        if (errorShown || !resumed || isFinishing()) return;
        errorShown = true;
        web.removeCallbacks(connectionTimeout);
        RemoteTheme.showDialog(this, "连接失败", message, "重试", () -> {
            errorShown = false;
            if (deckActive) loadDeck(presenterMode);
            else web.loadUrl(url);
            web.postDelayed(connectionTimeout, 12000);
        }, "更换电脑", () -> finish());
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (tabletFlow) {
            if (event.getKeyCode() == KeyEvent.KEYCODE_BACK) return super.dispatchKeyEvent(event);
            if (event.getAction() == KeyEvent.ACTION_DOWN && web != null && deckActive) web.requestFocus();
            return super.dispatchKeyEvent(event);
        }
        int key = event.getKeyCode();
        if (key == KeyEvent.KEYCODE_VOLUME_UP || key == KeyEvent.KEYCODE_VOLUME_DOWN) {
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                String detail = key == KeyEvent.KEYCODE_VOLUME_UP ? "volumeUp" : "volumeDown";
                web.evaluateJavascript("if(document.getElementById('live') && !document.getElementById('live').hidden)"
                    + "window.dispatchEvent(new CustomEvent('deckstage:key',{detail:'" + detail + "'}));", null);
            }
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onBackPressed() {
        handleBack();
    }

    private void handleBack() {
        if (tabletFlow && deckActive) { exitStage(); return; }
        finish();
    }

    private void registerBackCallback() {
        if (Build.VERSION.SDK_INT < 33) return;
        OnBackInvokedCallback callback = this::handleBack;
        backCallback = callback;
        getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
            OnBackInvokedDispatcher.PRIORITY_DEFAULT, callback);
    }

    @Override
    protected void onPause() {
        resumed = false;
        if (displayListenerRegistered && displayManager != null) {
            displayManager.unregisterDisplayListener(displayListener);
            displayListenerRegistered = false;
        }
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        if (web != null) web.onResume();
        if (tabletFlow) {
            hideBars();
            if (!displayListenerRegistered) {
                if (displayManager == null) displayManager = (DisplayManager) getSystemService(DISPLAY_SERVICE);
                if (displayManager != null) {
                    displayManager.registerDisplayListener(displayListener, mainHandler);
                    displayListenerRegistered = true;
                }
            }
            updatePadInfo();
            if (deckActive) syncDisplays();
            else notifyPadDisplay();
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && tabletFlow) {
            hideBars();
            if (web != null && deckActive) web.requestFocus();
        }
    }

    private final DisplayManager.DisplayListener displayListener = new DisplayManager.DisplayListener() {
        @Override public void onDisplayAdded(int displayId) { onDisplayChange(); }
        @Override public void onDisplayRemoved(int displayId) { onDisplayChange(); }
        @Override public void onDisplayChanged(int displayId) { onDisplayChange(); }
    };

    private void onDisplayChange() {
        mainHandler.post(() -> {
            updatePadInfo();
            if (deckActive) syncDisplays();
            else notifyPadDisplay();
        });
    }

    private void hideBars() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        controller.hide(WindowInsetsCompat.Type.systemBars());
        controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
        );
    }

    @Override
    protected void onDestroy() {
        if (Build.VERSION.SDK_INT >= 33 && backCallback instanceof OnBackInvokedCallback) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback((OnBackInvokedCallback) backCallback);
            backCallback = null;
        }
        if (displayListenerRegistered && displayManager != null) {
            displayManager.unregisterDisplayListener(displayListener);
            displayListenerRegistered = false;
        }
        dismissPresentation();
        if (web != null) { web.removeCallbacks(connectionTimeout); web.stopLoading(); web.destroy(); }
        super.onDestroy();
    }
}
