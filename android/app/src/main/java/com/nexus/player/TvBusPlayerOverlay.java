package com.nexus.player;

import android.app.Activity;
import android.content.Context;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;

import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.ui.PlayerView;
import com.tvbus.engine.TvBusEngine;

import org.json.JSONObject;

/**
 * TVBus P2P 原生视频覆盖层：
 * 以内嵌 View 的方式叠加在 MainActivity 的 WebView 之上，位置由前端按播放框
 * 实际位置传入（dp 坐标），频道列表/换台/全屏等交互全部保留在 WebView 原有 UI。
 * - 点击视频区域 → 通知前端切换 HUD（与应用内点播放器的行为一致）；
 * - 频道抽屉/弹窗打开时，前端调用 layout(0,0,0,0) 暂时隐藏画面（声音继续）。
 */
public final class TvBusPlayerOverlay {
    private static final String TAG = "TvBusPlayerOverlay";
    private static final long CONNECT_TIMEOUT_MS = 60_000L;

    private static volatile TvBusPlayerOverlay sInstance;

    private Activity activity;
    private FrameLayout container;
    private PlayerView playerView;
    private ExoPlayer player;
    private String currentUrl = "";
    private boolean started = false;
    private boolean stopping = false;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public static TvBusPlayerOverlay get() {
        if (sInstance == null) {
            synchronized (TvBusPlayerOverlay.class) {
                if (sInstance == null) {
                    sInstance = new TvBusPlayerOverlay();
                }
            }
        }
        return sInstance;
    }

    private TvBusPlayerOverlay() {
    }

    /** 在主 Activity 上展示 P2P 视频覆盖层并启动引擎 */
    public synchronized void show(Activity host, String url, float xDp, float yDp, float wDp, float hDp) {
        if (host == null || url == null || !url.startsWith("tvbus://")) {
            TvBusEventHub.emit("error", "无效的 P2P 频道地址");
            return;
        }
        this.activity = host;
        this.stopping = false;

        if (container == null) {
            container = new FrameLayout(host) {
                @Override
                public boolean dispatchTouchEvent(MotionEvent ev) {
                    // 只消费单击用于切换 HUD，其余手势屏蔽，避免误触 WebView
                    if (ev.getActionMasked() == MotionEvent.ACTION_UP) {
                        if (ev.getEventTime() - ev.getDownTime() < 250
                                && ev.getX() >= 0 && ev.getY() >= 0
                                && ev.getX() <= getWidth() && ev.getY() <= getHeight()) {
                            TvBusEventHub.emit("tap", null);
                        }
                    }
                    return true;
                }
            };
            container.setBackgroundColor(Color.BLACK);
            playerView = new PlayerView(host);
            playerView.setUseController(false);
            playerView.setFocusable(false);
            container.addView(playerView, new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }

        ViewGroup decor = (ViewGroup) host.getWindow().getDecorView();
        if (container.getParent() != decor) {
            if (container.getParent() instanceof ViewGroup) {
                ((ViewGroup) container.getParent()).removeView(container);
            }
            decor.addView(container, buildLayoutParams(host, xDp, yDp, wDp, hDp));
        } else {
            layout(xDp, yDp, wDp, hDp);
        }
        container.setVisibility(View.VISIBLE);

        if (player == null) {
            player = new ExoPlayer.Builder(host).build();
            playerView.setPlayer(player);
            player.addListener(new Player.Listener() {
                @Override
                public void onPlaybackStateChanged(int state) {
                    if (state == Player.STATE_READY && !started) {
                        started = true;
                        TvBusEventHub.emit("started", null);
                    }
                }

                @Override
                public void onPlayerError(PlaybackException error) {
                    Log.w(TAG, "player error", error);
                    TvBusEventHub.emit("error", "P2P 流播放失败: "
                            + (error.getMessage() == null ? error.getErrorCodeName() : error.getMessage()));
                    stop();
                }
            });
        }

        boolean sameChannel = url.equals(currentUrl) && started;
        currentUrl = url;
        started = false;

        if (!sameChannel) {
            player.stop();
            TvBusEngine.get().start(host.getApplicationContext(), url);
        }

        mainHandler.removeCallbacksAndMessages(null);
        mainHandler.postDelayed(() -> {
            if (!started && !stopping && container != null) {
                TvBusEventHub.emit("error", "P2P 频道连接超时（节点不可达或网络受限），请换台或稍后重试");
                stop();
            }
        }, CONNECT_TIMEOUT_MS);
    }

    /** 更新覆盖层位置（dp；宽高为 0 时隐藏画面，引擎继续运行） */
    public synchronized void layout(float xDp, float yDp, float wDp, float hDp) {
        if (container == null || activity == null) return;
        if (wDp <= 0 || hDp <= 0) {
            container.setVisibility(View.GONE);
            return;
        }
        container.setVisibility(View.VISIBLE);
        container.setLayoutParams(buildLayoutParams(activity, xDp, yDp, wDp, hDp));
    }

    private FrameLayout.LayoutParams buildLayoutParams(Context context, float xDp, float yDp, float wDp, float hDp) {
        float density = context.getResources().getDisplayMetrics().density;
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                Math.round(wDp * density), Math.round(hDp * density),
                Gravity.TOP | Gravity.START);
        lp.leftMargin = Math.round(xDp * density);
        lp.topMargin = Math.round(yDp * density);
        return lp;
    }

    /** 引擎回调：拿到本地 http-mpegts 地址后起播 */
    public void onEnginePrepared(String httpUrl) {
        mainHandler.post(() -> {
            if (player == null || activity == null || stopping) return;
            try {
                ProgressiveMediaSource source = new ProgressiveMediaSource.Factory(
                        new androidx.media3.datasource.DefaultDataSource.Factory(activity))
                        .createMediaSource(MediaItem.fromUri(httpUrl));
                player.setMediaSource(source);
                player.prepare();
                player.setPlayWhenReady(true);
            } catch (Throwable t) {
                Log.e(TAG, "startPlayback error", t);
                TvBusEventHub.emit("error", "P2P 播放器启动失败: " + t.getMessage());
                stop();
            }
        });
    }

    /** 引擎错误：只上报（P2P 冷启动慢，不立刻停止） */
    public void onEngineError(String message) {
        mainHandler.post(() -> {
            if (!started && message != null) {
                TvBusEventHub.emit("error", message + "（仍在等待连接，可换台或稍后再试）");
            }
        });
    }

    /** 停止播放并移除覆盖层 */
    public synchronized void stop() {
        stopping = true;
        mainHandler.removeCallbacksAndMessages(null);
        if (player != null) {
            try {
                player.stop();
                player.release();
            } catch (Throwable ignored) {
            }
            if (playerView != null) {
                playerView.setPlayer(null);
            }
            player = null;
        }
        if (container != null && container.getParent() instanceof ViewGroup) {
            ((ViewGroup) container.getParent()).removeView(container);
        }
        container = null;
        playerView = null;
        currentUrl = "";
        started = false;
        TvBusEngine.get().stop();
        TvBusEventHub.emit("closed", null);
    }
}
