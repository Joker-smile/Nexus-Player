package com.nexus.player;

import android.app.Activity;
import android.app.Dialog;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;
import org.json.JSONTokener;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * hd.rip 的 Cloudflare 浏览器验证桥接：
 * - 先使用隐藏 WebView 加载 hd.rip，让页面脚本自动完成 Managed Challenge，
 *   并把 cf_clearance / hdrip_s 写入系统 CookieManager；
 * - 若隐藏窗口超时仍未通过，则弹出原生验证窗口让用户手动完成（支持触屏与遥控器）；
 * - 验证结果连同 WebView 的真实 User-Agent 一起返回 JS，供后续网络请求复用同一套
 *   UA + Cookie（cf_clearance 与 UA / IP 绑定，必须保持一致）。
 */
@CapacitorPlugin(name = "HdripAuth")
public class HdripAuthPlugin extends Plugin {
    private static final String TAG = "HdripAuth";
    private static final String HDRIP_URL = "https://hd.rip/";
    private static final long HIDDEN_TIMEOUT_MS = 9000L;
    private static final long VISIBLE_TIMEOUT_MS = 180000L;
    private static final long POLL_INTERVAL_MS = 500L;
    private static final long VERIFIED_CACHE_MS = 10 * 60 * 1000L;

    private static final Pattern CHALLENGE_PATTERN = Pattern.compile(
        "just a moment|请稍候|attention required|verify you are human|checking your browser|正在验证|验证您是人类|确认您是真人|安全验证|challenge-platform|__cf_chl",
        Pattern.CASE_INSENSITIVE
    );

    // 返回 JSON 字符串；evaluateJavascript 会把字符串结果再 JSON 编码一层，解析时兼容两种形式
    private static final String PAGE_STATE_JS =
        "(function(){try{" +
        "var body=(document.body&&document.body.innerText)||'';" +
        "var t=(document.title||'')+' '+body.slice(0,400);" +
        "var href=location.href||'';" +
        "return JSON.stringify({href:href,ready:document.readyState||''," +
        "challenge:/just a moment|请稍候|attention required|verify you are human|checking your browser|正在验证|验证您是人类|确认您是真人|安全验证|challenge-platform|__cf_chl/i.test(t+' '+href)," +
        "blocked:/you have been blocked|error 1020|access denied|sorry, you have been blocked|已被阻止|访问被拒绝|访问被阻断/i.test(t+' '+href)" +
        "});}catch(e){return JSON.stringify({href:'',ready:'',challenge:false,blocked:false});}})()";

    private static final String TAP_TURNSTILE_JS =
        "(function(){try{" +
        "var dpr=window.devicePixelRatio||1;" +
        "var fs=document.querySelectorAll('iframe');" +
        "for(var i=0;i<fs.length;i++){" +
        "var f=fs[i];var src=(f.src||'')+' '+(f.getAttribute('title')||'');" +
        "if(/challenges\\.cloudflare\\.com|turnstile|cloudflare/i.test(src)){" +
        "var r=f.getBoundingClientRect();" +
        "if(r.width>10&&r.height>10){" +
        "var x=r.left+Math.min(32,Math.max(12,r.width*0.12));" +
        "var y=r.top+r.height/2;" +
        "return JSON.stringify({x:x*dpr,y:y*dpr,found:true});" +
        "}}}" +
        "return JSON.stringify({x:(window.innerWidth/2)*dpr,y:(window.innerHeight/2)*dpr,found:false});" +
        "}catch(e){return JSON.stringify({x:0,y:0,found:false});}})()";

    private static long lastVerifiedAt = 0L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final List<PendingCall> pendingCalls = new ArrayList<>();

    private boolean verifying = false;
    private boolean allowPrompt = true;
    private boolean promptShown = false;
    private long verifyStartedAt = 0L;
    private long promptShownAt = 0L;
    private PluginCall currentCall;
    private WebView webView;
    private Dialog dialog;
    private Runnable pollRunnable;

    private static final class PendingCall {
        final PluginCall call;

        PendingCall(PluginCall call) {
            this.call = call;
        }
    }

    @PluginMethod
    public void ensureVerified(PluginCall call) {
        final boolean force = Boolean.TRUE.equals(call.getBoolean("force", false));
        final boolean prompt = !Boolean.FALSE.equals(call.getBoolean("allowPrompt", true));
        final Activity activity = getActivity();
        if (activity == null) {
            JSObject ret = new JSObject();
            ret.put("verified", false);
            ret.put("error", "Activity not available");
            call.resolve(ret);
            return;
        }

        activity.runOnUiThread(() -> {
            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            String cookie = cookieManager.getCookie(HDRIP_URL);
            boolean hasSession = hasCookie(cookie, "hdrip_s=");
            boolean hasClearance = hasCookie(cookie, "cf_clearance=");
            boolean recentlyVerified = SystemClock.uptimeMillis() - lastVerifiedAt < VERIFIED_CACHE_MS;

            if (!force && hasSession && (hasClearance || recentlyVerified)) {
                call.resolve(buildResult(cookie, activity, true, null));
                return;
            }

            if (verifying) {
                // 已有验证在跑：升级为允许弹窗，等待同一结果，避免重复创建 WebView
                pendingCalls.add(new PendingCall(call));
                if (prompt) allowPrompt = true;
                return;
            }

            pendingCalls.clear();
            startVerification(call, prompt, force, activity);
        });
    }

    private void startVerification(PluginCall call, boolean prompt, boolean force, Activity activity) {
        verifying = true;
        currentCall = call;
        allowPrompt = prompt;
        promptShown = false;
        verifyStartedAt = SystemClock.uptimeMillis();
        promptShownAt = 0L;

        try {
            CookieManager cookieManager = CookieManager.getInstance();
            cookieManager.setAcceptCookie(true);
            if (force) {
                expireCookie(cookieManager, "cf_clearance");
                expireCookie(cookieManager, "hdrip_s");
                cookieManager.flush();
            }

            WebView view = new WebView(activity);
            webView = view;
            view.setBackgroundColor(Color.TRANSPARENT);
            WebSettings settings = view.getSettings();
            settings.setJavaScriptEnabled(true);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            settings.setMediaPlaybackRequiresUserGesture(false);
            String normalizedUa = MainActivity.normalizeHdripUserAgent(settings.getUserAgentString());
            if (!normalizedUa.isEmpty()) {
                settings.setUserAgentString(normalizedUa);
                MainActivity.setHdripUserAgent(normalizedUa);
            }
            cookieManager.setAcceptThirdPartyCookies(view, true);

            view.setWebViewClient(new WebViewClient() {
                @Override
                public void onPageFinished(WebView v, String url) {
                    Log.d(TAG, "verify page finished: " + url);
                    schedulePoll(250L);
                }

                @Override
                public void onReceivedError(WebView v, WebResourceRequest request, WebResourceError error) {
                    if (request != null && request.isForMainFrame()) {
                        Log.w(TAG, "verify load error: " + error.getDescription());
                    }
                }
            });
            view.setWebChromeClient(new WebChromeClient());

            view.setFocusable(true);
            view.setFocusableInTouchMode(true);
            view.setClickable(true);
            view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
            // 遥控器：OK/确认键模拟点击 Cloudflare 复选框；返回键关闭；菜单键重新加载
            view.setOnKeyListener((v, keyCode, event) -> {
                if (dialog == null || !dialog.isShowing()) return false;
                if (keyCode == KeyEvent.KEYCODE_BACK) {
                    if (event.getAction() == KeyEvent.ACTION_UP) {
                        dialog.cancel();
                    }
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_MENU) {
                    if (event.getAction() == KeyEvent.ACTION_UP) {
                        promptShownAt = SystemClock.uptimeMillis();
                        view.reload();
                    }
                    return true;
                }
                if (keyCode == KeyEvent.KEYCODE_DPAD_CENTER
                    || keyCode == KeyEvent.KEYCODE_ENTER
                    || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER
                    || keyCode == KeyEvent.KEYCODE_BUTTON_A) {
                    if (event.getAction() == KeyEvent.ACTION_UP) {
                        tapTurnstile();
                    }
                    return true;
                }
                return false;
            });

            // 隐藏挂载到 DecorView 的 1x1 区域，保证页面脚本与定时器正常运行
            ViewGroup decor = (ViewGroup) activity.getWindow().getDecorView();
            FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(1, 1);
            lp.gravity = Gravity.TOP | Gravity.START;
            view.setAlpha(0.01f);
            decor.addView(view, lp);

            view.loadUrl(HDRIP_URL);
            schedulePoll(POLL_INTERVAL_MS);
        } catch (Exception e) {
            Log.e(TAG, "start verification failed", e);
            finish(false, "无法启动 hd.rip 安全验证: " + e.getMessage());
        }
    }

    private void schedulePoll(long delay) {
        if (!verifying) return;
        if (pollRunnable == null) {
            pollRunnable = () -> {
                if (verifying) pollVerification();
            };
        }
        handler.removeCallbacks(pollRunnable);
        handler.postDelayed(pollRunnable, delay);
    }

    private void pollVerification() {
        WebView view = webView;
        if (!verifying || view == null) return;

        view.evaluateJavascript(PAGE_STATE_JS, rawValue -> {
            if (!verifying || webView == null) return;
            JSONObject obj = parseJsObject(rawValue);
            String href = obj.optString("href", "");
            String ready = obj.optString("ready", "");
            boolean challenge = obj.optBoolean("challenge", false);
            boolean blocked = obj.optBoolean("blocked", false);

            if (blocked) {
                finish(false, "hd.rip 上游风控拦截（IP 可能被临时限制），请稍后重试");
                return;
            }

            CookieManager cookieManager = CookieManager.getInstance();
            String cookie = cookieManager.getCookie(HDRIP_URL);
            boolean hasSession = hasCookie(cookie, "hdrip_s=");
            boolean onHdrip = href.startsWith("https://hd.rip");
            boolean loaded = "complete".equals(ready);

            if (onHdrip && loaded && !challenge && hasSession) {
                finish(true, null);
                return;
            }

            long now = SystemClock.uptimeMillis();
            if (!promptShown) {
                if (now - verifyStartedAt >= HIDDEN_TIMEOUT_MS) {
                    if (allowPrompt) {
                        showPromptDialog();
                    } else {
                        finish(false, "需要完成 hd.rip 安全验证");
                        return;
                    }
                }
            } else if (now - promptShownAt >= VISIBLE_TIMEOUT_MS) {
                finish(false, "hd.rip 安全验证超时");
                return;
            }
            schedulePoll(POLL_INTERVAL_MS);
        });
    }

    private void tapTurnstile() {
        WebView view = webView;
        if (view == null) return;
        view.evaluateJavascript(TAP_TURNSTILE_JS, rawValue -> {
            if (!verifying || webView == null) return;
            WebView target = webView;
            JSONObject obj = parseJsObject(rawValue);
            float x = (float) obj.optDouble("x", target.getWidth() / 2.0);
            float y = (float) obj.optDouble("y", target.getHeight() / 2.0);
            if (Float.isNaN(x) || Float.isNaN(y) || (x <= 0 && y <= 0)) {
                x = target.getWidth() / 2f;
                y = target.getHeight() / 2f;
            }
            x = Math.max(1f, Math.min(target.getWidth() - 1f, x));
            y = Math.max(1f, Math.min(target.getHeight() - 1f, y));
            long now = SystemClock.uptimeMillis();
            MotionEvent down = MotionEvent.obtain(now, now, MotionEvent.ACTION_DOWN, x, y, 0);
            MotionEvent up = MotionEvent.obtain(now, now + 60, MotionEvent.ACTION_UP, x, y, 0);
            try {
                target.dispatchTouchEvent(down);
                target.dispatchTouchEvent(up);
            } catch (Exception e) {
                Log.w(TAG, "simulate tap failed", e);
            } finally {
                down.recycle();
                up.recycle();
            }
        });
    }

    private void showPromptDialog() {
        Activity activity = getActivity();
        WebView view = webView;
        if (activity == null || view == null || dialog != null) {
            finish(false, "无法显示 hd.rip 安全验证窗口");
            return;
        }

        promptShown = true;
        promptShownAt = SystemClock.uptimeMillis();

        try {
            if (view.getParent() instanceof ViewGroup) {
                ((ViewGroup) view.getParent()).removeView(view);
            }
        } catch (Exception ignored) {}
        view.setAlpha(1f);
        view.setFocusable(true);
        view.setFocusableInTouchMode(true);
        view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);

        Dialog d = new Dialog(activity);
        dialog = d;
        d.requestWindowFeature(Window.FEATURE_NO_TITLE);

        LinearLayout root = new LinearLayout(activity);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#11141B"));
        int pad = dp(activity, 20);
        root.setPadding(pad, pad, pad, pad);

        TextView title = new TextView(activity);
        title.setText("hd.rip 安全验证");
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setGravity(Gravity.CENTER);
        root.addView(title, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        TextView hint = new TextView(activity);
        hint.setText("请在下方完成安全验证，通过后会自动继续播放。\n遥控器：方向键滚动页面 / OK 点按验证框 / 菜单键刷新 / 返回键关闭");
        hint.setTextColor(Color.parseColor("#9AA0A8"));
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        hint.setPadding(0, dp(activity, 8), 0, dp(activity, 8));
        root.addView(hint, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        root.addView(view, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            0,
            1f
        ));

        LinearLayout actions = new LinearLayout(activity);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);

        Button tapBtn = new Button(activity);
        tapBtn.setText("点按验证");
        tapBtn.setFocusable(true);
        tapBtn.setOnClickListener(v -> tapTurnstile());

        Button refresh = new Button(activity);
        refresh.setText("刷新页面");
        refresh.setFocusable(true);
        refresh.setOnClickListener(v -> {
            promptShownAt = SystemClock.uptimeMillis();
            view.reload();
            view.requestFocus();
        });

        Button close = new Button(activity);
        close.setText("关闭");
        close.setFocusable(true);
        close.setOnClickListener(v -> d.cancel());

        LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
            0,
            ViewGroup.LayoutParams.WRAP_CONTENT,
            1f
        );
        btnLp.setMargins(dp(activity, 6), dp(activity, 12), dp(activity, 6), 0);
        actions.addView(tapBtn, new LinearLayout.LayoutParams(btnLp));
        actions.addView(refresh, new LinearLayout.LayoutParams(btnLp));
        actions.addView(close, new LinearLayout.LayoutParams(btnLp));
        root.addView(actions, new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));

        d.setContentView(root);
        d.setCancelable(true);
        d.setCanceledOnTouchOutside(false);
        d.setOnCancelListener(x -> finish(false, "已取消 hd.rip 安全验证"));
        d.setOnDismissListener(x -> {
            if (dialog == d) {
                dialog = null;
                if (verifying) {
                    finish(false, "hd.rip 安全验证窗口已关闭");
                }
            }
        });

        Window window = d.getWindow();
        if (window != null) {
            window.setLayout(
                WindowManager.LayoutParams.MATCH_PARENT,
                WindowManager.LayoutParams.MATCH_PARENT
            );
            window.setBackgroundDrawable(new ColorDrawable(Color.parseColor("#11141B")));
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }

        try {
            // 从 1x1 隐藏尺寸切换到全屏尺寸，等 WebView 真正获得完整布局后再重新加载一次，
            // 确保 Cloudflare 控件按完整尺寸渲染；初始焦点给 WebView 方便遥控器操作。
            view.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
                @Override
                public void onLayoutChange(
                    View v, int left, int top, int right, int bottom,
                    int oldLeft, int oldTop, int oldRight, int oldBottom
                ) {
                    WebView current = webView;
                    if (!verifying || current == null || current != v) return;
                    if (right - left > 10 && bottom - top > 10) {
                        current.removeOnLayoutChangeListener(this);
                        promptShownAt = SystemClock.uptimeMillis();
                        current.requestFocus();
                        current.reload();
                    }
                }
            });
            d.show();
        } catch (Exception e) {
            Log.e(TAG, "show prompt dialog failed", e);
            finish(false, "无法显示 hd.rip 安全验证窗口: " + e.getMessage());
            return;
        }
    }

    private void finish(boolean success, String error) {
        if (!verifying) return;
        verifying = false;

        PluginCall call = currentCall;
        currentCall = null;
        List<PendingCall> queued = new ArrayList<>(pendingCalls);
        pendingCalls.clear();

        if (pollRunnable != null) {
            handler.removeCallbacks(pollRunnable);
            pollRunnable = null;
        }

        Dialog d = dialog;
        dialog = null;
        if (d != null) {
            try {
                d.dismiss();
            } catch (Exception ignored) {}
        }

        WebView view = webView;
        webView = null;
        if (view != null) {
            try {
                if (view.getParent() instanceof ViewGroup) {
                    ((ViewGroup) view.getParent()).removeView(view);
                }
            } catch (Exception ignored) {}
            try {
                view.stopLoading();
                view.removeAllViews();
                view.destroy();
            } catch (Exception ignored) {}
        }

        try {
            CookieManager.getInstance().flush();
        } catch (Exception ignored) {}

        Activity activity = getActivity();
        if (activity instanceof MainActivity) {
            ((MainActivity) activity).restoreMainWebViewFocus();
        }

        String cookie = "";
        try {
            cookie = CookieManager.getInstance().getCookie(HDRIP_URL);
        } catch (Exception ignored) {}
        boolean ok = success && hasCookie(cookie, "hdrip_s=");
        if (ok) {
            lastVerifiedAt = SystemClock.uptimeMillis();
        }
        String finalError = error;
        if (success && !ok) {
            finalError = "hd.rip 安全验证未完成";
        }
        finishResultToCalls(call, queued, ok, finalError, cookie, activity);
    }

    private void finishResultToCalls(
        PluginCall call,
        List<PendingCall> queued,
        boolean verified,
        String error,
        String cookie,
        Activity activity
    ) {
        if (call != null) {
            call.resolve(buildResult(cookie, activity, verified, error));
        }
        for (PendingCall pending : queued) {
            if (pending.call != null) {
                pending.call.resolve(buildResult(cookie, activity, verified, error));
            }
        }
    }

    private JSObject buildResult(String cookie, Activity activity, boolean verified, String error) {
        JSObject ret = new JSObject();
        ret.put("verified", verified);
        if (cookie != null && !cookie.isEmpty()) {
            ret.put("cookie", cookie);
        }
        String ua = "";
        if (activity instanceof MainActivity) {
            ua = ((MainActivity) activity).getHdripUserAgent();
        } else if (activity != null) {
            ua = MainActivity.normalizeHdripUserAgent(WebSettings.getDefaultUserAgent(activity));
        }
        if (ua != null && !ua.isEmpty()) {
            ret.put("userAgent", ua);
        }
        if (error != null && !error.isEmpty()) {
            ret.put("error", error);
        }
        return ret;
    }

    private void expireCookie(CookieManager cookieManager, String name) {
        try {
            String expired = name + "=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/";
            cookieManager.setCookie(HDRIP_URL, expired);
            cookieManager.setCookie("https://hd.rip", expired);
        } catch (Exception ignored) {}
    }

    private static JSONObject parseJsObject(String rawValue) {
        if (rawValue == null || rawValue.isEmpty() || "null".equals(rawValue)) {
            return new JSONObject();
        }
        try {
            Object decoded = new JSONTokener(rawValue).nextValue();
            String json = decoded instanceof String ? (String) decoded : rawValue;
            if (json == null || json.isEmpty()) return new JSONObject();
            return new JSONObject(json);
        } catch (Exception ignored) {
            return new JSONObject();
        }
    }

    private static boolean hasCookie(String cookie, String prefix) {
        return cookie != null && cookie.contains(prefix);
    }

    private static int dp(Activity activity, int value) {
        return Math.round(value * activity.getResources().getDisplayMetrics().density);
    }
}
