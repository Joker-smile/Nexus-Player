package com.nexus.player;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * 原生 P2P 播放事件总线：TvBusActivity（started/closed）与 TvBusPlugin（转发 JS）解耦。
 */
public final class TvBusEventHub {
    public interface Listener {
        void onEvent(String type, String message);
    }

    private static final List<Listener> LISTENERS = new CopyOnWriteArrayList<>();

    private TvBusEventHub() {
    }

    public static void addListener(Listener listener) {
        if (listener != null && !LISTENERS.contains(listener)) {
            LISTENERS.add(listener);
        }
    }

    public static void removeListener(Listener listener) {
        LISTENERS.remove(listener);
    }

    public static void emit(String type, String message) {
        for (Listener l : LISTENERS) {
            try {
                l.onEvent(type, message);
            } catch (Throwable ignored) {
            }
        }
    }
}
