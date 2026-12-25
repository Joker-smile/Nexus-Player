package com.nexus.player;

import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class MainActivity extends BridgeActivity {
    private static final String TAG = "NexusPlayer";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SSDPPlugin.class);
        registerPlugin(ScreenOrientationPlugin.class);
        registerPlugin(CachePlugin.class);
        registerPlugin(TvBusPlugin.class);
        super.onCreate(savedInstanceState);

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            settings.setAllowFileAccess(true);
            settings.setAllowContentAccess(true);
            settings.setDomStorageEnabled(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setTextZoom(100);
            settings.setUseWideViewPort(true);
            settings.setLoadWithOverviewMode(true);

            // 去掉 WebView 标识 wv，统一 UA（部分视频源会拦截 wv 请求）
            String ua = settings.getUserAgentString();
            if (ua != null) {
                String normalized = ua.replace("; wv", "").replace(" wv", "").trim();
                if (!normalized.isEmpty()) {
                    settings.setUserAgentString(normalized);
                }
            }

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            webView.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                private View customView;
                private WebChromeClient.CustomViewCallback customViewCallback;

                @Override
                public void onShowCustomView(View view, WebChromeClient.CustomViewCallback callback) {
                    if (this.customView != null) {
                        onHideCustomView();
                        return;
                    }
                    this.customView = view;
                    this.customViewCallback = callback;
                    View decorView = getWindow().getDecorView();
                    if (decorView instanceof FrameLayout) {
                        view.setBackgroundColor(Color.BLACK);
                        ((FrameLayout) decorView).addView(
                            view,
                            new FrameLayout.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT
                            )
                        );
                    }
                }

                @Override
                public void onHideCustomView() {
                    if (this.customView == null) return;
                    View decorView = getWindow().getDecorView();
                    if (decorView instanceof FrameLayout) {
                        ((FrameLayout) decorView).removeView(this.customView);
                    }
                    this.customView = null;
                    if (this.customViewCallback != null) {
                        this.customViewCallback.onCustomViewHidden();
                        this.customViewCallback = null;
                    }
                }
            });

            // 通用流资源代理： Capacitor WebView（http://localhost 源）跨源拉取
            // m3u8/TS/MP4 等直播与点播流会被 CORS 拦截，这里改由原生 HttpURLConnection
            // 转发并注入 Access-Control-Allow-Origin，让任意自定义 M3U 源都能播放。
            this.bridge.setWebViewClient(new BridgeWebViewClient(this.bridge) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    if (request != null) {
                        try {
                            WebResourceResponse resp = handleStreamRequest(request);
                            if (resp != null) {
                                return resp;
                            }
                        } catch (Exception ignored) {
                        }
                    }
                    // 未拦截的请求（含 http://localhost 应用本体）必须交给 Capacitor 资产加载器
                    return super.shouldInterceptRequest(view, request);
                }
            });
        }
    }

    /**
     * 对外部 http(s) 的 GET 请求走原生转发并注入 CORS 头。
     * POST 等带请求体的方法原样放行；应用自身资源（localhost）直接放行。
     */
    private WebResourceResponse handleStreamRequest(WebResourceRequest request) {
        String urlStr = request.getUrl().toString();
        try {
            if (!"GET".equalsIgnoreCase(request.getMethod())) {
                return null; // POST 等带请求体的方法原样放行，避免丢请求体
            }
            Uri parsed = request.getUrl();
            String scheme = parsed.getScheme() == null ? "" : parsed.getScheme().toLowerCase();
            if (!"http".equals(scheme) && !"https".equals(scheme)) {
                return null;
            }
            String host = parsed.getHost() == null ? "" : parsed.getHost().toLowerCase();
            if (host.equals("localhost") || host.isEmpty()) {
                return null; // 应用自身资源（Capacitor 本地服务）
            }
            return pipeRequest(urlStr, request.getRequestHeaders(), 3);
        } catch (Throwable t) {
            Log.w(TAG, "Stream proxy failed [" + urlStr + "]: " + t.getMessage());
            return null; // 失败回退 WebView 原生请求
        }
    }

    /** 原生转发请求；手动跟随重定向（HttpURLConnection 不跟随 http↔https 跨协议跳转） */
    private WebResourceResponse pipeRequest(String urlStr, Map<String, String> reqHeaders, int redirectsLeft) throws Exception {
        URL url = new URL(urlStr);
        HttpURLConnection conn = (HttpURLConnection) url.openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(20000);
        conn.setInstanceFollowRedirects(false);
        conn.setUseCaches(false);

        // 透传请求头（去掉会导致防盗链/CORS 失败的字段）
        CookieManager cookieManager = CookieManager.getInstance();
        if (reqHeaders != null) {
            for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                String key = entry.getKey();
                if (key == null) continue;
                if ("Origin".equalsIgnoreCase(key)
                        || "Referer".equalsIgnoreCase(key)
                        || "Accept-Encoding".equalsIgnoreCase(key)
                        || "Cookie".equalsIgnoreCase(key)) {
                    continue;
                }
                conn.setRequestProperty(key, entry.getValue());
            }
        }
        // Referer 与资源自身同源，规避防盗链
        conn.setRequestProperty("Referer", url.getProtocol() + "://" + url.getHost() + "/");
        // 同步 WebView Cookie，部分直播源需要会话
        String cookieHeader = cookieManager.getCookie(urlStr);
        if (cookieHeader != null && !cookieHeader.isEmpty()) {
            conn.setRequestProperty("Cookie", cookieHeader);
        }

        conn.connect();
        int statusCode = conn.getResponseCode();
        String location = conn.getHeaderField("Location");

        // 手动跟随 3xx（含 http↔https 跨协议）
        if (statusCode >= 300 && statusCode < 400 && location != null && !location.isEmpty() && redirectsLeft > 0) {
            String nextUrl = new URL(url, location).toString();
            Uri next = Uri.parse(nextUrl);
            String nextScheme = next.getScheme() == null ? "" : next.getScheme().toLowerCase();
            if ("http".equals(nextScheme) || "https".equals(nextScheme)) {
                conn.disconnect();
                return pipeRequest(nextUrl, reqHeaders, redirectsLeft - 1);
            }
        }

        String statusMessage = conn.getResponseMessage();
        if (statusMessage == null || statusMessage.isEmpty()) {
            statusMessage = "OK";
        }

        Map<String, String> resHeaders = new HashMap<>();
        Map<String, List<String>> headerFields = conn.getHeaderFields();
        if (headerFields != null) {
            for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
                String key = entry.getKey();
                if (key == null || entry.getValue() == null || entry.getValue().isEmpty()) {
                    continue;
                }
                // 逐跳头/长度头全部剥离：
                // - Content-Encoding：HttpURLConnection 已透明解压，保留会令 WebView 二次解码失败
                // - Content-Length：解压后长度改变，保留会导致流被截断
                if ("Transfer-Encoding".equalsIgnoreCase(key)
                        || "Content-Encoding".equalsIgnoreCase(key)
                        || "Content-Length".equalsIgnoreCase(key)
                        || "Connection".equalsIgnoreCase(key)
                        || "Keep-Alive".equalsIgnoreCase(key)
                        || "Access-Control-Allow-Origin".equalsIgnoreCase(key)
                        || "Access-Control-Allow-Methods".equalsIgnoreCase(key)
                        || "Access-Control-Allow-Headers".equalsIgnoreCase(key)) {
                    continue;
                }
                resHeaders.put(key, entry.getValue().get(0));
                if ("Set-Cookie".equalsIgnoreCase(key)) {
                    cookieManager.setCookie(urlStr, entry.getValue().get(0));
                }
            }
            // 注意：不要在每条流请求上调用 flush()（同步磁盘 IO，高并发切片时会拖慢网络线程）
        }
        resHeaders.put("Access-Control-Allow-Origin", "*");
        resHeaders.put("Access-Control-Allow-Methods", "GET, POST, OPTIONS, HEAD");
        resHeaders.put("Access-Control-Allow-Headers", "*");

        String contentType = conn.getContentType();
        String mimeType = "text/plain";
        String encoding = "UTF-8";
        String lowerUrl = urlStr.toLowerCase();
        if (contentType != null) {
            String[] parts = contentType.split(";");
            mimeType = parts[0].trim();
            for (int i = 1; i < parts.length; i++) {
                String part = parts[i].trim();
                if (part.toLowerCase().startsWith("charset=")) {
                    encoding = part.substring(8).trim();
                }
            }
        } else if (lowerUrl.contains(".m3u8")) {
            mimeType = "application/vnd.apple.mpegurl";
        }

        // 二进制流（TS/MP4 等）必须 encoding=null，否则 WebView 会按 UTF-8 解码破坏数据
        if (mimeType.startsWith("video/") || mimeType.startsWith("audio/")
                || mimeType.equals("video/mp2t") || mimeType.equals("application/octet-stream")
                || lowerUrl.contains(".ts") || lowerUrl.contains(".m4s")) {
            mimeType = mimeType.equals("text/plain") ? "video/mp2t" : mimeType;
            encoding = null;
        }

        InputStream in = (statusCode >= 200 && statusCode < 400)
                ? conn.getInputStream() : conn.getErrorStream();
        if (in == null) {
            in = new ByteArrayInputStream(new byte[0]);
        }
        Log.i(TAG, "Stream proxy " + statusCode + " [" + mimeType + "] " + urlStr);
        return new WebResourceResponse(mimeType, encoding, statusCode, statusMessage, resHeaders, in);
    }
}

