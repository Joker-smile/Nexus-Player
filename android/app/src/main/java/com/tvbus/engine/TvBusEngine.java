package com.tvbus.engine;

import android.content.Context;
import android.util.Log;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * TVBus P2P 引擎封装（进程内单例）。
 * 注意：必须放在 com.tvbus.engine 包内，TVCore 的 init(Context)/run() 为包级可见。
 * - init + run 只执行一次，后台线程常驻，切台时用 start/stop 复用同一引擎；
 * - 回调统一转发给所有已注册监听者（Plugin 转发到 JS，Activity 接收播放地址）；
 * - onPrepared 返回 {"http": "http://127.0.0.1:port/..."} 的本地 http-mpegts 流地址。
 */
public final class TvBusEngine {
    private static final String TAG = "TvBusEngine";
    /** TVBus 本地播放/服务端口，避开 CacheServer 等动态端口 */
    private static final int PLAY_PORT = 28900;
    private static final int SERV_PORT = 28901;

    public interface Listener {
        void onEvent(String event, JSONObject data);
    }

    private static final Object LOCK = new Object();
    private static volatile TvBusEngine sInstance;

    private TVCore core;
    private volatile boolean inited;
    private volatile boolean starting;
    private volatile String pendingUrl;
    private volatile int pendingChannelSerial = 0;
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();

    public static TvBusEngine get() {
        if (sInstance == null) {
            synchronized (LOCK) {
                if (sInstance == null) {
                    sInstance = new TvBusEngine();
                }
            }
        }
        return sInstance;
    }

    private TvBusEngine() {
    }

    public void addListener(Listener listener) {
        if (listener != null && !listeners.contains(listener)) {
            listeners.add(listener);
        }
    }

    public void removeListener(Listener listener) {
        listeners.remove(listener);
    }

    private void emit(String event, JSONObject data) {
        for (Listener l : listeners) {
            try {
                l.onEvent(event, data);
            } catch (Throwable t) {
                Log.w(TAG, "listener error", t);
            }
        }
    }

    /** 启动指定 tvbus:// 频道（幂等：同一频道重复调用只触发一次） */
    public synchronized void start(Context context, String url) {
        if (url == null || !url.startsWith("tvbus://")) {
            emit("error", single("message", "无效的 P2P 频道地址"));
            return;
        }
        pendingUrl = url;
        pendingChannelSerial++;
        if (inited && core != null) {
            core.start(url);
        } else {
            prepareAsync(context);
        }
    }

    /** 停止当前频道（引擎保持运行，方便快速切台） */
    public synchronized void stop() {
        pendingUrl = null;
        pendingChannelSerial++;
        if (core != null) {
            try {
                core.stop();
            } catch (Throwable t) {
                Log.w(TAG, "stop error", t);
            }
        }
    }

    /** 彻底退出引擎（App 销毁时调用） */
    public synchronized void quit() {
        pendingUrl = null;
        inited = false;
        if (core != null) {
            try {
                core.quit();
            } catch (Throwable t) {
                Log.w(TAG, "quit error", t);
            }
            core = null;
        }
    }

    private void prepareAsync(Context context) {
        if (starting) return;
        starting = true;
        Thread thread = new Thread(() -> {
            synchronized (TvBusEngine.this) {
                try {
                    if (inited) return;
                    core = TVCore.getInstance();
                    if (core == null) {
                        emit("error", single("message", "P2P 引擎初始化失败（libtvcore 加载失败）"));
                        return;
                    }
                    core.setPlayPort(PLAY_PORT);
                    core.setServPort(SERV_PORT);
                    core.setTVListener(new TVListener() {
                        @Override
                        public void onInited(String result) {
                            JSONObject json = parse(result);
                            if (json != null && json.optInt("tvcore", 1) != 0) {
                                emit("error", single("message", "P2P 引擎初始化失败"));
                            }
                        }

                        @Override
                        public void onStart(String result) {
                            JSONObject json = parse(result);
                            if (json != null && json.optInt("errno", 0) < 0) {
                                emit("error", single("message", "P2P 频道连接失败 (errno " + json.optInt("errno") + ")"));
                            }
                        }

                        @Override
                        public void onPrepared(String result) {
                            JSONObject json = parse(result);
                            String http = json == null ? null : json.optString("http", null);
                            if (http != null && !http.isEmpty()) {
                                JSONObject payload = single("http", http);
                                payload.optString("url", "");
                                emit("prepared", payload);
                            }
                        }

                        @Override
                        public void onInfo(String result) {
                            emit("info", parse(result));
                        }

                        @Override
                        public void onStop(String result) {
                            JSONObject json = parse(result);
                            if (json != null && json.optInt("errno", 1) < 0) {
                                // 主动切台时也会触发 stop(-1)，仅在仍有待播频道时报错
                                if (pendingUrl != null) {
                                    emit("error", single("message", "P2P 频道中断 (errno " + json.optInt("errno") + ")"));
                                }
                            }
                        }

                        @Override
                        public void onQuit(String result) {
                            // 引擎退出，无处理
                        }
                    });
                    int retv = core.init(context.getApplicationContext());
                    if (retv != 0) {
                        emit("error", single("message", "P2P 引擎初始化失败 (" + retv + ")"));
                        return;
                    }
                    inited = true;
                    // 引擎就绪后立刻补发等待中的频道（start() 在 init 完成前被调用过）
                    String pending = pendingUrl;
                    if (pending != null && !pending.isEmpty()) {
                        core.start(pending);
                    }
                    core.run();
                } catch (Throwable t) {
                    Log.e(TAG, "engine error", t);
                    emit("error", single("message", "P2P 引擎运行异常: " + t.getMessage()));
                } finally {
                    starting = false;
                }
            }
        }, "tvbus-engine");
        thread.setDaemon(true);
        thread.start();
    }

    private static JSONObject parse(String result) {
        try {
            return new JSONObject(result);
        } catch (Exception e) {
            return null;
        }
    }

    private static JSONObject single(String key, Object value) {
        JSONObject json = new JSONObject();
        try {
            json.put(key, value);
        } catch (Exception ignored) {
        }
        return json;
    }
}
