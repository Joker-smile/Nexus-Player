package com.nexus.player;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.media.AudioManager;
import android.os.Bundle;
import android.util.Log;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.media3.common.MediaItem;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;
import androidx.media3.ui.PlayerView;
import com.tvbus.engine.TvBusEngine;

import org.json.JSONObject;

/**
 * TVBus P2P 原生全屏播放页：
 * - 接收引擎 onPrepared 返回的本地 http-mpegts 流地址，用 ExoPlayer 硬解播放；
 * - BACK / OK 以外的按键交给系统，BACK 退出并通知前端；
 * - 生命周期结束时自动 stop 引擎并向前端广播 closed 事件。
 */
public class TvBusActivity extends Activity {
    private static final String TAG = "TvBusActivity";
    private static final String EXTRA_URL = "tvbus_url";
    private static final String EXTRA_NAME = "tvbus_name";

    private static TvBusActivity sInstance;

    private ExoPlayer player;
    private PlayerView playerView;
    private TextView loadingView;
    private TextView titleView;
    private String channelName = "";
    private boolean notifiedClosed = false;
    private boolean playbackStarted = false;

    /** 供插件打开全屏 P2P 播放页 */
    public static void open(Context context, String url, String name) {
        Intent intent = new Intent(context, TvBusActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        intent.putExtra(EXTRA_URL, url);
        intent.putExtra(EXTRA_NAME, name);
        context.startActivity(intent);
    }

    /** 插件 stop() 时关闭当前播放页 */
    public static void closeInstance() {
        TvBusActivity activity = sInstance;
        if (activity != null && !activity.isFinishing()) {
            activity.finish();
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        sInstance = this;

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        playerView = new PlayerView(this);
        playerView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        playerView.setUseController(false);
        playerView.setFocusable(false);
        root.addView(playerView);

        titleView = new TextView(this);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(16);
        titleView.setPadding(28, 40, 28, 8);
        FrameLayout.LayoutParams titleLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
        root.addView(titleView, titleLp);

        loadingView = new TextView(this);
        loadingView.setTextColor(Color.WHITE);
        loadingView.setTextSize(14);
        loadingView.setGravity(Gravity.CENTER);
        loadingView.setText("P2P 引擎连接中，请稍候（首次连接可能需要数秒）...");
        FrameLayout.LayoutParams loadingLp = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER);
        root.addView(loadingView, loadingLp);

        setContentView(root);

        String url = getIntent() == null ? null : getIntent().getStringExtra(EXTRA_URL);
        channelName = getIntent() == null ? "" : getIntent().getStringExtra(EXTRA_NAME);
        titleView.setText(channelName.isEmpty() ? "P2P 直播" : channelName + " · P2P 直播");

        // 引擎回调：拿到本地 http-mpegts 地址后立即起播；引擎报错自动退出，避免卡死在加载页
        TvBusEngine.get().addListener((event, data) -> {
            if (isFinishing() || isDestroyed()) return;
            if ("prepared".equals(event) && data != null) {
                String http = data.optString("http", "");
                if (!http.isEmpty()) {
                    runOnUiThread(() -> startPlayback(http));
                }
            } else if ("error".equals(event)) {
                String message = data == null ? "P2P 引擎错误" : data.optString("message", "P2P 引擎错误");
                runOnUiThread(() -> {
                    loadingView.setText(message + "，即将返回...");
                    notifyFront("error", message);
                    // 延迟 1.5 秒返回，让用户能看到错误信息
                    new android.os.Handler(android.os.Looper.getMainLooper())
                            .postDelayed(this::finish, 1500);
                });
            }
        });

        // 连接超时兜底：30 秒仍未起播（P2P 冷启动/节点失联）自动返回，不让用户干等
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            if (!isFinishing() && !isDestroyed() && !playbackStarted) {
                notifyFront("error", "P2P 频道连接超时（冷启动较慢或节点不可用），请稍后重试");
                finish();
            }
        }, 30_000L);

        if (url != null && !url.isEmpty()) {
            TvBusEngine.get().start(getApplicationContext(), url);
        } else {
            finish();
        }
    }

    private void startPlayback(String httpUrl) {
        if (isFinishing() || isDestroyed()) return;
        try {
            if (player == null) {
                player = new ExoPlayer.Builder(this).build();
                playerView.setPlayer(player);
                player.addListener(new Player.Listener() {
                    @Override
                    public void onPlaybackStateChanged(int state) {
                        if (state == Player.STATE_READY) {
                            loadingView.setVisibility(android.view.View.GONE);
                            if (!playbackStarted) {
                                playbackStarted = true;
                                notifyFront("started", null);
                            }
                        }
                    }

                    @Override
                    public void onPlayerError(PlaybackException error) {
                        Log.w(TAG, "player error", error);
                        notifyFront("error", "P2P 流播放失败: " + (error.getMessage() == null ? error.getErrorCodeName() : error.getMessage()));
                        finish();
                    }
                });
            }
            ProgressiveMediaSource source = new ProgressiveMediaSource.Factory(
                    new androidx.media3.datasource.DefaultDataSource.Factory(this))
                    .createMediaSource(MediaItem.fromUri(httpUrl));
            player.setMediaSource(source);
            player.prepare();
            player.setPlayWhenReady(true);
            setVolumeControlStream(AudioManager.STREAM_MUSIC);
        } catch (Throwable t) {
            Log.e(TAG, "startPlayback error", t);
            notifyFront("error", "P2P 播放器启动失败: " + t.getMessage());
            finish();
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        // BACK 退出；音量键交给系统；其余按键忽略（防止误触 WebView）
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            finish();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        // singleTop 复用：切台时携带新 url
        if (intent != null && intent.getStringExtra(EXTRA_URL) != null) {
            String url = intent.getStringExtra(EXTRA_URL);
            String name = intent.getStringExtra(EXTRA_NAME);
            channelName = name == null ? "" : name;
            titleView.setText(channelName.isEmpty() ? "P2P 直播" : channelName + " · P2P 直播");
            playbackStarted = false;
            loadingView.setVisibility(android.view.View.VISIBLE);
            if (player != null) {
                player.stop();
            }
            TvBusEngine.get().start(getApplicationContext(), url);
        }
    }

    private synchronized void notifyFront(String type, String message) {
        if (notifiedClosed && "closed".equals(type)) return;
        if ("closed".equals(type)) {
            notifiedClosed = true;
        }
        TvBusEventHub.emit(type, message);
    }

    @Override
    protected void onDestroy() {
        if (player != null) {
            try {
                player.stop();
                player.release();
            } catch (Throwable ignored) {
            }
            player = null;
        }
        if (playerView != null) {
            playerView.setPlayer(null);
        }
        TvBusEngine.get().stop();
        if (sInstance == this) {
            sInstance = null;
            notifyFront("closed", null);
        }
        super.onDestroy();
    }
}
