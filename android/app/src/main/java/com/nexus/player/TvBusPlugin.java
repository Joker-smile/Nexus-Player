package com.nexus.player;

import android.content.Context;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.tvbus.engine.TvBusEngine;

import org.json.JSONObject;

/**
 * TVBus P2P 播放插件：
 * - play: 启动 TVBus 引擎并打开原生全屏播放页（TvBusActivity），立即返回；
 * - stop: 停止当前 P2P 流并关闭原生播放页；
 * - 引擎事件（开播/退出/出错）通过 "tvbusEvent" 事件通知前端。
 */
@CapacitorPlugin(name = "TvBus")
public class TvBusPlugin extends Plugin {
    private static final String TAG = "TvBusPlugin";

    @Override
    public void load() {
        super.load();
        // 引擎级错误（TVCore 回调）转发给前端
        TvBusEngine.get().addListener((event, data) -> {
            if (!"error".equals(event)) return;
            JSObject payload = new JSObject();
            payload.put("type", "error");
            payload.put("message", data == null ? "P2P 播放失败" : data.optString("message", "P2P 播放失败"));
            notifyListeners("tvbusEvent", payload);
        });
        // 播放页生命周期事件（开播/退出/播放器错误）转发给前端
        TvBusEventHub.addListener((type, message) -> {
            JSObject payload = new JSObject();
            payload.put("type", type);
            if (message != null) payload.put("message", message);
            notifyListeners("tvbusEvent", payload);
        });
    }

    @PluginMethod
    public void play(PluginCall call) {
        String url = call.getString("url");
        String name = call.getString("name", "");
        if (url == null || !url.startsWith("tvbus://")) {
            call.reject("无效的 P2P 频道地址");
            return;
        }
        Context context = bridge.getActivity().getApplicationContext();
        TvBusActivity.open(context, url, name == null ? "" : name);
        JSObject result = new JSObject();
        result.put("started", true);
        call.resolve(result);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            TvBusActivity.closeInstance();
        } catch (Throwable t) {
            Log.w(TAG, "stop error", t);
        }
        TvBusEngine.get().stop();
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() {
        super.handleOnDestroy();
        TvBusEngine.get().quit();
    }
}
