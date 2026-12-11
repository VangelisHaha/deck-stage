package com.vangelis.deckstage.remote;

import android.app.Presentation;
import android.content.Context;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONArray;
import org.json.JSONObject;

/** 外接屏只当观众屏：加载真实 Deck 的观众视图，和主线平板舞台共用 cookie 与页码桥。 */
public class DeckPresentation extends Presentation {
    private final String url;
    private final String origin;
    private WebView web;
    private final Handler handler = new Handler(Looper.getMainLooper());

    DeckPresentation(Context context, Display display, String url, String origin) {
        super(context, display);
        this.url = url;
        this.origin = origin;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(getContext());
        web.setBackgroundColor(Color.BLACK);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.getSettings().setAllowFileAccess(false);
        web.setFocusable(false);
        web.setWebViewClient(new WebViewClient());
        PadFrameSync.install(web, getContext(), origin, "audience");
        setContentView(web);
        web.loadUrl(url);
    }

    WebView webView() {
        return web;
    }

    void goPage(int page) {
        if (web == null) return;
        String n = String.valueOf(page);
        web.evaluateJavascript("(function(){var n=" + n + ";var i=0;"
            + "function f(){try{if(window.__go){if(!window.__cur||window.__cur()!==n)window.__go(n,true);return;}"
            + "if(++i<60)setTimeout(f,100)}catch(e){}}f();})()", null);
    }

    /**
     * 外接屏的内嵌网页是独立 WebView，首次加载可能落到控制台默认路由。
     * 用主线页面上报的 iframe 标题做比对，不一致就按稿子里的 src 重新加载。
     */
    void matchFrame(int fi, String src, String expectedTitle, int attempt) {
        if (web == null || src == null || src.isEmpty() || expectedTitle == null || expectedTitle.isEmpty()) return;
        if (attempt > 8) return;
        web.evaluateJavascript("(function(){try{var f=document.querySelectorAll('#slides iframe')[" + fi + "];"
            + "return f&&f.contentDocument?(f.contentDocument.title||''):''}catch(e){return ''}})()",
            value -> {
                String actual = jsString(value);
                if (expectedTitle.equals(actual)) return;
                if (actual.isEmpty() && attempt < 3) {
                    handler.postDelayed(() -> matchFrame(fi, src, expectedTitle, attempt + 1), 1200);
                    return;
                }
                reloadFrame(fi, src);
                handler.postDelayed(() -> matchFrame(fi, src, expectedTitle, attempt + 1), 1800);
            });
    }

    private void reloadFrame(int fi, String src) {
        if (web == null) return;
        String quoted = JSONObject.quote(src);
        web.evaluateJavascript("(function(){var f=document.querySelectorAll('#slides iframe')[" + fi + "];if(!f)return;"
            + "var s=" + quoted + ";try{f.contentWindow.location.replace(new URL(s,location.href).href)}"
            + "catch(e){f.src=s}})()", null);
    }

    private static String jsString(String value) {
        if (value == null || "null".equals(value)) return "";
        try {
            return new JSONArray("[" + value + "]").getString(0);
        } catch (Exception ignored) {
            return value;
        }
    }

    void replayFrame(String payload) {
        if (web == null) return;
        web.evaluateJavascript("window.__dsPadReplayFrame&&window.__dsPadReplayFrame("
            + JSONObject.quote(payload) + ")", null);
    }

    @Override
    public void dismiss() {
        handler.removeCallbacksAndMessages(null);
        if (web != null) {
            web.stopLoading();
            web.destroy();
            web = null;
        }
        super.dismiss();
    }
}
