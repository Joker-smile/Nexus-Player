package com.nexus.player;

import android.content.Context;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

/**
 * 视频缓存桥接插件：
 * - JS 通过 enqueue 把剧集交给原生前台服务后台下载（退出页面/锁屏不中断）；
 * - list() 返回注册表快照；downloadProgress 事件推送进度；
 * - getLocalUrl 返回已缓存剧集的本地回放地址（http://127.0.0.1:port）。
 */
@CapacitorPlugin(name = "CachePlugin")
public class CachePlugin extends Plugin {

    private static volatile CachePlugin instance;

    @Override
    public void load() {
        instance = this;
        Context ctx = getContext();
        CacheServer.ensureStarted(ctx);
    }

    @PluginMethod
    public void enqueue(PluginCall call) {
        String key = call.getString("key");
        String url = call.getString("url");
        if (key == null || url == null || key.isEmpty() || url.isEmpty()) {
            call.reject("key/url required");
            return;
        }
        JSONObject task = new JSONObject();
        try {
            task.put("key", key);
            task.put("url", url);
            task.put("videoId", call.getString("videoId", ""));
            task.put("title", call.getString("title", ""));
            task.put("episode", call.getString("episode", ""));
            task.put("line", call.getString("line", ""));
            task.put("kind", call.getString("kind", "hls"));
            task.put("createdAt", System.currentTimeMillis());
        } catch (Exception e) {
            call.reject("build task failed");
            return;
        }
        Context ctx = getContext().getApplicationContext();
        DownloadService.enqueue(ctx, task);
        call.resolve();
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("key required");
            return;
        }
        DownloadService.cancel(getContext().getApplicationContext(), key);
        call.resolve();
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("key required");
            return;
        }
        DownloadService.remove(getContext().getApplicationContext(), key);
        call.resolve();
    }

    @PluginMethod
    public void clearAll(PluginCall call) {
        DownloadService.clearAll(getContext().getApplicationContext());
        call.resolve();
    }

    @PluginMethod
    public void list(PluginCall call) {
        JSArray arr = new JSArray();
        try {
            // 服务未运行时静态注册表为空，先从磁盘懒加载，避免缓存列表「消失」
            DownloadService.ensureLoaded(getContext());
            org.json.JSONArray snapshot = DownloadService.snapshot();
            for (int i = 0; i < snapshot.length(); i++) {
                JSONObject t = snapshot.optJSONObject(i);
                if (t != null) arr.put(JSObject.fromJSONObject(t));
            }
        } catch (Exception e) {
            call.reject("list failed: " + e.getMessage());
            return;
        }
        JSObject result = new JSObject();
        result.put("tasks", arr);
        call.resolve(result);
    }

    /** 已完成缓存剧集的本地回放地址 */
    @PluginMethod
    public void getLocalUrl(PluginCall call) {
        String key = call.getString("key");
        String kind = call.getString("kind", "hls");
        if (key == null || key.isEmpty()) {
            call.reject("key required");
            return;
        }
        DownloadService.ensureLoaded(getContext());
        JSONObject task = findTask(key);
        if (task == null || !"done".equals(task.optString("status"))) {
            call.reject("not cached");
            return;
        }
        CacheServer.ensureStarted(getContext().getApplicationContext());
        int port = CacheServer.port();
        if (port <= 0) {
            call.reject("cache server not ready");
            return;
        }
        String file = "mp4".equals(kind) ? "video.mp4" : "index.m3u8";
        JSObject result = new JSObject();
        result.put("url", "http://127.0.0.1:" + port + "/cache/" + DownloadService.hashKey(key) + "/" + file);
        call.resolve(result);
    }

    private static JSONObject findTask(String key) {
        org.json.JSONArray snapshot = DownloadService.snapshot();
        for (int i = 0; i < snapshot.length(); i++) {
            JSONObject t = snapshot.optJSONObject(i);
            if (t != null && key.equals(t.optString("key"))) return t;
        }
        return null;
    }

    /** 下载服务 → WebView 进度推送（按快照整包发送，简单可靠） */
    public static void emitProgressSnapshot() {
        CachePlugin plugin = instance;
        if (plugin == null) return;
        try {
            JSArray arr = new JSArray();
            org.json.JSONArray snapshot = DownloadService.snapshot();
            for (int i = 0; i < snapshot.length(); i++) {
                JSONObject t = snapshot.optJSONObject(i);
                if (t != null) arr.put(JSObject.fromJSONObject(t));
            }
            JSObject data = new JSObject();
            data.put("tasks", arr);
            plugin.notifyListeners("downloadProgress", data);
        } catch (Exception e) {
            // 事件失败不影响下载
        }
    }
}
