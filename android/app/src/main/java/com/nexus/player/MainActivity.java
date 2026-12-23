package com.nexus.player;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;

public class MainActivity extends BridgeActivity {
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
        }
    }
}
