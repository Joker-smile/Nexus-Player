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
    private static volatile String lastHdripQuery = "";
    private static volatile String hdripUserAgent = "";

    /** 去掉 WebView 标识 wv 的统一 UA，验证与后续 API/CapacitorHttp 必须使用同一个 UA */
    public static String normalizeHdripUserAgent(String ua) {
        if (ua == null) return "";
        String normalized = ua.replace("; wv", "").replace(" wv", "").trim();
        return normalized.isEmpty() ? ua.trim() : normalized;
    }

    public static void setHdripUserAgent(String ua) {
        String normalized = normalizeHdripUserAgent(ua);
        if (!normalized.isEmpty()) {
            hdripUserAgent = normalized;
        }
    }

    public String getHdripUserAgent() {
        if (hdripUserAgent != null && !hdripUserAgent.isEmpty()) {
            return hdripUserAgent;
        }
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                String ua = normalizeHdripUserAgent(this.bridge.getWebView().getSettings().getUserAgentString());
                if (!ua.isEmpty()) {
                    hdripUserAgent = ua;
                    return ua;
                }
            }
        } catch (Exception ignored) {}
        return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
    }

    /** 关闭原生验证窗口后，把遥控器焦点还给主 WebView */
    public void restoreMainWebViewFocus() {
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                WebView mainWebView = this.bridge.getWebView();
                mainWebView.requestFocus();
            }
        } catch (Exception ignored) {}
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SSDPPlugin.class);
        registerPlugin(ScreenOrientationPlugin.class);
        registerPlugin(CachePlugin.class);
        registerPlugin(HdripAuthPlugin.class);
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
            String normalizedUa = normalizeHdripUserAgent(settings.getUserAgentString());
            if (!normalizedUa.isEmpty()) {
                settings.setUserAgentString(normalizedUa);
                setHdripUserAgent(normalizedUa);
            }

            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            cookieManager.setAcceptThirdPartyCookies(webView, true);

            webView.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                private View customView;
                private WebChromeClient.CustomViewCallback customViewCallback;

                @Override
                public void onShowCustomView(View view, CustomViewCallback callback) {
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

            this.bridge.setWebViewClient(new BridgeWebViewClient(this.bridge) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    if (request != null && request.getUrl() != null) {
                        String url = request.getUrl().toString();
                        try {
                            String host = Uri.parse(url).getHost();
                            if (host != null && (host.equals("hd.rip") || host.endsWith(".hd.rip"))) {
                                WebResourceResponse resp = handleHdripRequest(request);
                                if (resp != null) {
                                    return resp;
                                }
                            }
                        } catch (Exception ignored) {}
                    }
                    return super.shouldInterceptRequest(view, request);
                }
            });
        }
    }

    private WebResourceResponse handleHdripRequest(WebResourceRequest request) {
        try {
            String urlStr = request.getUrl().toString();
            String method = request.getMethod();

            if (urlStr.contains("/stream/") && urlStr.contains(".m3u8") && urlStr.contains("?")) {
                int qIdx = urlStr.indexOf('?');
                if (qIdx != -1) {
                    lastHdripQuery = urlStr.substring(qIdx);
                }
            } else if (urlStr.contains("/stream/") && (urlStr.contains(".ts") || urlStr.contains(".m4s")) && !urlStr.contains("?") && !lastHdripQuery.isEmpty()) {
                urlStr = urlStr + lastHdripQuery;
            }

            // 预检请求直接放行并注入跨域头
            if ("OPTIONS".equalsIgnoreCase(method)) {
                Map<String, String> headers = new HashMap<>();
                headers.put("Access-Control-Allow-Origin", "*");
                headers.put("Access-Control-Allow-Methods", "GET, POST, OPTIONS, HEAD");
                headers.put("Access-Control-Allow-Headers", "*");
                return new WebResourceResponse("text/plain", "UTF-8", 200, "OK", headers, new ByteArrayInputStream(new byte[0]));
            }

            URL url = new URL(urlStr);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod(method != null ? method : "GET");
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(15000);
            conn.setInstanceFollowRedirects(true);

            // 透传请求头
            Map<String, String> reqHeaders = request.getRequestHeaders();
            if (reqHeaders != null) {
                for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                    String k = entry.getKey();
                    if (!"Origin".equalsIgnoreCase(k) && !"Referer".equalsIgnoreCase(k)) {
                        conn.setRequestProperty(k, entry.getValue());
                    }
                }
            }

            // 强制注入合法的 Referer 与与验证会话一致的 User-Agent
            conn.setRequestProperty("Referer", "https://hd.rip/");
            conn.setRequestProperty("User-Agent", getHdripUserAgent());

            // 同步 WebKit Cookie 到原生网络请求（完整携带 cf_clearance / hdrip_s），若会话不存在则自动握手拉取
            CookieManager cookieManager = CookieManager.getInstance();
            String cookie = cookieManager.getCookie("https://hd.rip/");
            if (cookie == null || !cookie.contains("hdrip_s=")) {
                try {
                    HttpURLConnection initConn = (HttpURLConnection) new URL("https://hd.rip/").openConnection();
                    initConn.setRequestMethod("GET");
                    initConn.setRequestProperty("User-Agent", getHdripUserAgent());
                    initConn.setRequestProperty("Referer", "https://hd.rip/");
                    initConn.setConnectTimeout(5000);
                    initConn.setReadTimeout(5000);
                    initConn.connect();
                    Map<String, List<String>> initHeaders = initConn.getHeaderFields();
                    if (initHeaders != null) {
                        for (Map.Entry<String, List<String>> entry : initHeaders.entrySet()) {
                            if ("Set-Cookie".equalsIgnoreCase(entry.getKey()) && entry.getValue() != null) {
                                for (String c : entry.getValue()) {
                                    cookieManager.setCookie("https://hd.rip/", c);
                                }
                            }
                        }
                        cookieManager.flush();
                    }
                    cookie = cookieManager.getCookie("https://hd.rip/");
                    initConn.disconnect();
                } catch (Exception ignored) {}
            }
            if (cookie != null && !cookie.isEmpty()) {
                conn.setRequestProperty("Cookie", cookie);
            }

            conn.connect();

            int statusCode = conn.getResponseCode();
            String statusMessage = conn.getResponseMessage();
            if (statusMessage == null || statusMessage.isEmpty()) {
                statusMessage = "OK";
            }

            // 拦截并持久化 Set-Cookie 到 CookieManager
            Map<String, List<String>> headerFields = conn.getHeaderFields();
            if (headerFields != null) {
                for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
                    if ("Set-Cookie".equalsIgnoreCase(entry.getKey()) && entry.getValue() != null) {
                        for (String c : entry.getValue()) {
                            cookieManager.setCookie("https://hd.rip/", c);
                        }
                    }
                }
                cookieManager.flush();
            }

            // 构建响应头并注入 CORS 标头，彻底解除 Android WebView 对直链的拦截
            Map<String, String> resHeaders = new HashMap<>();
            if (headerFields != null) {
                for (Map.Entry<String, List<String>> entry : headerFields.entrySet()) {
                    if (entry.getKey() != null && entry.getValue() != null && !entry.getValue().isEmpty()) {
                        resHeaders.put(entry.getKey(), entry.getValue().get(0));
                    }
                }
            }
            resHeaders.put("Access-Control-Allow-Origin", "*");
            resHeaders.put("Access-Control-Allow-Methods", "GET, POST, OPTIONS, HEAD");
            resHeaders.put("Access-Control-Allow-Headers", "*");

            String contentType = conn.getContentType();
            String mimeType = "text/plain";
            String encoding = "UTF-8";

            if (contentType != null) {
                String[] parts = contentType.split(";");
                mimeType = parts[0].trim();
                for (int i = 1; i < parts.length; i++) {
                    String part = parts[i].trim();
                    if (part.toLowerCase().startsWith("charset=")) {
                        encoding = part.substring(8).trim();
                    }
                }
            } else if (urlStr.endsWith(".m3u8") || urlStr.contains(".m3u8?")) {
                mimeType = "application/vnd.apple.mpegurl";
                encoding = "UTF-8";
            } else if (urlStr.endsWith(".ts") || urlStr.contains(".ts?")) {
                mimeType = "video/mp2t";
                encoding = null;
            } else if (urlStr.contains(".json") || urlStr.contains("config.php") || urlStr.contains("play.php")) {
                mimeType = "application/json";
                encoding = "UTF-8";
            }

            // 非文本流 (如 TS 切片、视频、音频) 必须设置 encoding 为 null，否则 Android WebView 会强行以 UTF-8 字符解码破坏二进制数据流
            if (mimeType.startsWith("video/") || mimeType.startsWith("audio/") || mimeType.equals("video/mp2t") || mimeType.equals("application/octet-stream") || urlStr.contains(".ts")) {
                mimeType = "video/mp2t";
                encoding = null;
            }

            InputStream in = (statusCode >= 200 && statusCode < 400) ? conn.getInputStream() : conn.getErrorStream();
            if (in == null) {
                in = new ByteArrayInputStream(new byte[0]);
            }

            return new WebResourceResponse(mimeType, encoding, statusCode, statusMessage, resHeaders, in);
        } catch (Exception e) {
            Log.e(TAG, "Proxy hd.rip error: " + e.getMessage());
            return null;
        }
    }
}
