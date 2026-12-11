package com.vangelis.deckstage.remote;

import android.content.Context;
import android.webkit.WebView;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

/** 给平板舞台和 HDMI 访客屏注入同一套 iframe 同步脚本。 */
final class PadFrameSync {
    private PadFrameSync() {}

    static String script(Context context, String role) {
        try (InputStream in = context.getAssets().open("pad-frame-sync.js")) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) >= 0) out.write(buffer, 0, read);
            return new String(out.toByteArray(), StandardCharsets.UTF_8)
                .replace("__DS_ROLE__", role);
        } catch (Exception ignored) {
            return "";
        }
    }

    static void install(WebView web, Context context, String allowedOrigin, String role) {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return;
        String script = script(context, role);
        if (script.isEmpty()) return;
        WebViewCompat.addDocumentStartJavaScript(web, script, Collections.singleton(allowedOrigin));
    }
}
