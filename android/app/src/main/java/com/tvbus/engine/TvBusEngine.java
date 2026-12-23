package com.tvbus.engine;

import android.content.Context;
import android.util.Log;

import org.json.JSONObject;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * TVBus P2P 引擎封装（进程内单例）。
 * 必须放在 com.tvbus.engine 包内：TVCore 的 init(Context)/run() 为包级可见。
 *
 * 线程模型（TVCore 原生调用在弱网下可能长时间阻塞，绝不能出现在 Android 主线程）：
 * - init + run 在独立的 "tvbus-engine" 线程执行，run() 常驻阻塞；
 * - start/stop/quit 经由单线程 controlExecutor 串行调用（可在 run() 阻塞期间从其他线程发起）；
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
    private volatile String activeUrl;
    private final List<Listener> listeners = new CopyOnWriteArrayList<>();
    private final ExecutorService controlExecutor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "tvbus-control");
        t.setDaemon(true);
        return t;
    });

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

    /**
     * 启动指定 tvbus:// 频道（幂等：同一频道重复调用只触发一次；首启时待 init 完成后补发）。
     * 可在任意线程调用，不会阻塞调用方。
     */
    public void start(Context context, String url) {
        if (url == null || !url.startsWith("tvbus://")) {
            emit("error", single("message", "无效的 P2P 频道地址"));
            return;
        }
        final Context appContext = context.getApplicationContext();
        boolean needPrepare;
        synchronized (this) {
            if (inited && url.equals(activeUrl)) {
                return; // 已在播同一频道
            }
            activeUrl = url;
            pendingUrl = url;
            needPrepare = !inited;
        }
        if (needPrepare) {
            prepareAsync(appContext);
        }
        dispatchStart(url);
    }

    /** 停止当前频道（引擎保持运行，方便快速切台）。可在任意线程调用。 */
    public void stop() {
        controlExecutor.execute(() -> {
            synchronized (this) {
                pendingUrl = null;
                activeUrl = null;
            }
            TVCore c;
            synchronized (this) {
                c = core;
            }
            if (c != null) {
                try {
                    c.stop();
                } catch (Throwable t) {
                    Log.w(TAG, "stop error", t);
                }
            }
        });
    }

    /** 彻底退出引擎（App 销毁时调用）。可在任意线程调用。 */
    public void quit() {
        controlExecutor.execute(() -> {
            synchronized (this) {
                pendingUrl = null;
                activeUrl = null;
                inited = false;
            }
            TVCore c;
            synchronized (this) {
                c = core;
                core = null;
            }
            if (c != null) {
                try {
                    c.quit();
                } catch (Throwable t) {
                    Log.w(TAG, "quit error", t);
                }
            }
        });
    }

    /** 在 control 线程补发待播频道（仅当频道仍是 pending 且引擎已就绪） */
    private void dispatchStart(String url) {
        if (url == null) return;
        controlExecutor.execute(() -> {
            String pending;
            TVCore c;
            synchronized (this) {
                pending = pendingUrl;
                c = core;
            }
            if (!inited || c == null || pending == null || !pending.equals(url)) {
                return; // 引擎未就绪或已切台/停止
            }
            try {
                c.start(pending);
            } catch (Throwable t) {
                Log.e(TAG, "start error", t);
                emit("error", single("message", "P2P 引擎启动失败: " + t.getMessage()));
            }
        });
    }

    private void prepareAsync(Context context) {
        if (starting) return;
        starting = true;
        Thread thread = new Thread(() -> {
            String pending;
            try {
                synchronized (this) {
                    if (inited) {
                        starting = false;
                        return;
                    }
                    core = TVCore.getInstance();
                    if (core == null) {
                        starting = false;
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
                                emit("error", single("message", p2pErrorMessage(json.optInt("errno"), "P2P 频道连接失败")));
                            }
                        }

                        @Override
                        public void onPrepared(String result) {
                            JSONObject json = parse(result);
                            String http = json == null ? null : json.optString("http", null);
                            if (http != null && !http.isEmpty()) {
                                emit("prepared", single("http", http));
                            }
                        }

                        @Override
                        public void onInfo(String result) {
                            emit("info", parse(result));
                        }

                        @Override
                        public void onStop(String result) {
                            JSONObject json = parse(result);
                            int errno = json == null ? 1 : json.optInt("errno", 1);
                            if (errno < 0) {
                                // 主动切台时也会触发 stop(-1)，仅在仍有待播频道时报错
                                if (pendingUrl != null) {
                                    emit("error", single("message", p2pErrorMessage(errno, "P2P 频道中断")));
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
                        starting = false;
                        emit("error", single("message", "P2P 引擎初始化失败 (" + retv + ")"));
                        return;
                    }
                    inited = true;
                }
                } catch (Throwable t) {
                    starting = false;
                    Log.e(TAG, "engine error", t);
                    emit("error", single("message", "P2P 引擎运行异常: " + t.getMessage()));
                    return;
                } finally {
                    starting = false;
                }
                // init 完成后补发待播频道，随后 run() 常驻本线程
                synchronized (this) {
                    pending = pendingUrl;
                }
                dispatchStart(pending);
                TVCore c;
                synchronized (this) {
                    c = core;
                }
                if (c != null) {
                    try {
                        c.run();
                    } catch (Throwable t) {
                        Log.w(TAG, "run error", t);
                    }
                }
            }, "tvbus-engine");
        thread.setDaemon(true);
        thread.start();
    }

    /** 把 TVBus errno 翻译成用户可理解的提示 */
    private static String p2pErrorMessage(int errno, String prefix) {
        String suffix = "";
        if (errno == -113) {
            // EHOSTUNREACH：P2P 需要 UDP 直连，模拟器 NAT / 部分受限网络不可用
            suffix = "（P2P 需要 UDP 直连网络，模拟器或受限网络可能无法使用）";
        }
        return prefix + " (errno " + errno + ")" + suffix;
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
