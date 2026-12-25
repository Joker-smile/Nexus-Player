package com.nexus.player;

import android.app.Activity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.tvbus.engine.TvBusEngine;

import org.json.JSONObject;

/**
 * TVBus P2P 播放插件（内嵌覆盖层模式）：
 * - play: 在直播页播放框位置展示原生视频覆盖层并启动引擎，频道列表/换台/全屏沿用 WebView 原有 UI；
 * - layout: 更新覆盖层位置（宽高为 0 时隐藏画面，引擎继续运行）；
 * - stop: 停止 P2P 播放并移除覆盖层；
 * - 引擎事件（开播/退出/出错/点击视频）通过 "tvbusEvent" 事件通知前端。
 */
@CapacitorPlugin(name = "TvBus")
public class TvBusPlugin extends Plugin {
    private static final String TAG = "TvBusPlugin";

    @Override
    public void load() {
        super.load();
        // 引擎回调路由到覆盖层；错误同时转发给前端
        TvBusEngine.get().addListener((event, data) -> {
            if ("prepared".equals(event) && data != null) {
                String http = data.optString("http", "");
                if (!http.isEmpty()) {
                    TvBusPlayerOverlay.get().onEnginePrepared(http);
                }
            } else if ("error".equals(event)) {
                String message = data == null ? "P2P 播放失败" : data.optString("message", "P2P 播放失败");
                TvBusPlayerOverlay.get().onEngineError(message);
                notifyEvent("error", message);
            }
        });
        // 覆盖层生命周期事件（开播/点击/退出）转发给前端
        TvBusEventHub.addListener((type, message) -> notifyEvent(type, message));
    }

    private void notifyEvent(String type, String message) {
        try {
            JSObject payload = new JSObject();
            payload.put("type", type);
            if (message != null) payload.put("message", message);
            notifyListeners("tvbusEvent", payload);
        } catch (Throwable t) {
            android.util.Log.w(TAG, "notify error", t);
        }
    }

    @PluginMethod
    public void play(PluginCall call) {
        String url = call.getString("url");
        String name = call.getString("name", "");
        double x = call.getDouble("x", 0.0);
        double y = call.getDouble("y", 0.0);
        double w = call.getDouble("w", 0.0);
        double h = call.getDouble("h", 0.0);
        if (url == null || !url.startsWith("tvbus://")) {
            call.reject("无效的 P2P 频道地址");
            return;
        }
        Activity activity = bridge.getActivity();
        if (activity == null || activity.isFinishing()) {
            call.reject("窗口不可用");
            return;
        }
        TvBusPlayerOverlay.get().show(activity, url, (float) x, (float) y, (float) w, (float) h);
        JSObject result = new JSObject();
        result.put("started", true);
        call.resolve(result);
    }

    @PluginMethod
    public void layout(PluginCall call) {
        double x = call.getDouble("x", 0.0);
        double y = call.getDouble("y", 0.0);
        double w = call.getDouble("w", 0.0);
        double h = call.getDouble("h", 0.0);
        TvBusPlayerOverlay.get().layout((float) x, (float) y, (float) w, (float) h);
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        TvBusPlayerOverlay.get().stop();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        TvBusPlayerOverlay.get().stop();
        TvBusEngine.get().quit();
    }
}
