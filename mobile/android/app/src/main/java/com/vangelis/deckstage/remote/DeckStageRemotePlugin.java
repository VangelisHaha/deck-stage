package com.vangelis.deckstage.remote;

import android.content.Intent;
import android.net.Uri;
import android.webkit.CookieManager;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.ActivityCallback;
import com.google.zxing.client.android.Intents;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

@CapacitorPlugin(name = "DeckStageRemote")
public class DeckStageRemotePlugin extends Plugin {
    @PluginMethod
    public void scan(PluginCall call) {
        IntentIntegrator scanner = new IntentIntegrator(getActivity());
        scanner.setCaptureActivity(ScanActivity.class);
        scanner.setDesiredBarcodeFormats(IntentIntegrator.QR_CODE);
        scanner.setPrompt("将电脑遥控二维码放入框内");
        scanner.setOrientationLocked(false);
        scanner.setBeepEnabled(false);
        scanner.addExtra(Intents.Scan.SHOW_MISSING_CAMERA_PERMISSION_DIALOG, false);
        getActivity().runOnUiThread(() -> startActivityForResult(call, scanner.createScanIntent(), "scanResult"));
    }

    @ActivityCallback
    private void scanResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (data != null && data.getBooleanExtra(Intents.Scan.MISSING_CAMERA_PERMISSION, false)) {
            call.reject("相机权限未开启，请允许相机权限后重试，或使用手动输入地址");
            return;
        }
        IntentResult scanned = IntentIntegrator.parseActivityResult(result.getResultCode(), data);
        JSObject response = new JSObject();
        boolean cancelled = scanned == null || scanned.getContents() == null;
        response.put("cancelled", cancelled);
        if (!cancelled) response.put("url", scanned.getContents());
        call.resolve(response);
    }

    @PluginMethod
    public void connect(PluginCall call) {
        String url = call.getString("url", "");
        Uri uri = Uri.parse(url);
        String path = uri.getPath();
        if (path == null || path.isEmpty()) path = "/";
        if (!("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))
                || uri.getHost() == null || uri.getUserInfo() != null
                || !("/".equals(path) || "/pad.html".equals(path)) || uri.getFragment() != null) {
            call.reject("请输入有效的电脑地址");
            return;
        }
        getActivity().runOnUiThread(() -> {
            Intent intent = new Intent(getContext(), RemoteActivity.class);
            intent.putExtra("url", url);
            getActivity().startActivity(intent);
            call.resolve();
        });
    }

    @PluginMethod
    public void probe(PluginCall call) {
        String value = call.getString("url", "");
        Uri uri = Uri.parse(value);
        if (!("http".equals(uri.getScheme()) || "https".equals(uri.getScheme()))
                || uri.getHost() == null || uri.getUserInfo() != null) {
            call.reject("电脑地址无效");
            return;
        }
        final String base = uri.getScheme() + "://" + uri.getAuthority() + "/";
        final String cookie = CookieManager.getInstance().getCookie(base);
        new Thread(() -> {
            JSObject out = new JSObject();
            try {
                HttpJson hello = requestJson(base + "api/hello", null);
                if (hello.status != 200 || !hello.json.optBoolean("ok")) throw new IOException("hello");
                out.put("ok", true);
                out.put("online", true);
                out.put("name", hello.json.optString("name", uri.getHost()));
                out.put("host", hello.json.optString("host", uri.getHost()));
                out.put("version", hello.json.optString("version", ""));

                HttpJson me = requestJson(base + "api/me", cookie);
                boolean paired = me.status == 200 && me.json.optBoolean("ok");
                out.put("paired", paired);
                if (paired) out.put("role", me.json.optString("role", ""));
                call.resolve(out);
            } catch (Exception e) {
                out.put("ok", false);
                out.put("online", false);
                out.put("error", "连不上电脑，请检查同一 Wi-Fi 和 DeckStage 是否开启");
                call.resolve(out);
            }
        }, "deckstage-probe").start();
    }

    private static HttpJson requestJson(String target, String cookie) throws Exception {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(target).openConnection();
            conn.setConnectTimeout(2500);
            conn.setReadTimeout(2500);
            conn.setRequestMethod("GET");
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("Connection", "close");
            if (cookie != null && !cookie.isEmpty()) conn.setRequestProperty("Cookie", cookie);
            int status = conn.getResponseCode();
            InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String body = readAll(stream);
            JSONObject json;
            try { json = body.isEmpty() ? new JSONObject() : new JSONObject(body); }
            catch (Exception e) { json = new JSONObject(); }
            return new HttpJson(status, json);
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String readAll(InputStream stream) throws IOException {
        if (stream == null) return "";
        StringBuilder out = new StringBuilder();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) out.append(line);
        }
        return out.toString();
    }

    private static final class HttpJson {
        final int status;
        final JSONObject json;

        HttpJson(int status, JSONObject json) {
            this.status = status;
            this.json = json;
        }
    }
}
